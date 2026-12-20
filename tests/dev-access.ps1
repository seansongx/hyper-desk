$ErrorActionPreference='Stop'
. ([scriptblock]::Create([IO.File]::ReadAllText("$PSScriptRoot\..\src-tauri\dev-access.ps1")))
$source=[IO.File]::ReadAllText("$PSScriptRoot\..\src-tauri\guard.ps1")
$source += [Environment]::NewLine + @'
function Run-Guard($op,$id,$ip,$port,$hash) {
    if ($op -eq 'list') { return ,@(@{name='test';id='1'}) }
    if ($op -eq 'read') { throw 'mock read failure' }
    return @{op=$op;pid=$PID}
}
'@
$starts=0
$cancel=$false
function Start-Process($FilePath,$Verb,$WindowStyle,$ArgumentList,[switch]$PassThru) {
    if ($Verb -ne 'RunAs' -or $script:cancel) { throw 'cancel' }
    $script:starts++
    $script:process=Microsoft.PowerShell.Management\Start-Process -FilePath $FilePath -ArgumentList $ArgumentList -WindowStyle Hidden -PassThru
    return $script:process
}
function Test-Relay {
    $lines=foreach ($op in 'list','read','preview','apply','invalid','list') {
        ConvertTo-Json -Compress -InputObject @{op=$op;id=[guid]::Empty;ip='1.1.1.1';port=8388;hash=''}
    }
    $reader=[IO.StringReader]::new(($lines -join [Environment]::NewLine))
    $writer=[IO.StringWriter]::new()
    Invoke-DevSession $source $reader $writer
    $writer.ToString().Trim() -split '\r?\n' | ForEach-Object { ConvertFrom-Json $_ }
}
$out=@(Test-Relay)
if ($starts -ne 1 -or $out.Count -ne 6) {throw 'session not reused'}
if ($out[0].value -isnot [array] -or $out[5].value[0].name -ne 'test') {throw 'list shape'}
if ($out[1].error -ne 'mock read failure' -or $out[4].error -ne 'Invalid operation') {throw 'error handling'}
if ($out[2].value.pid -ne $process.Id -or $out[3].value.pid -ne $process.Id) {throw 'child changed'}
if (!$process.WaitForExit(5000)) {throw 'child still running'}
$cancel=$true
$failed=$false
try { Test-Relay } catch { $failed=$true }
if (!$failed) {throw 'cancel ignored'}
'Dev session checks passed'
