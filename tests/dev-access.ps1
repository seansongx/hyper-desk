$ErrorActionPreference='Stop'
. ([scriptblock]::Create([IO.File]::ReadAllText("$PSScriptRoot\..\src-tauri\dev-access.ps1")))
$source=[IO.File]::ReadAllText("$PSScriptRoot\..\src-tauri\guard.ps1")
$source += [Environment]::NewLine + @'
function Run-Guard($op,$id,$targets,$hash) {
    if ($op -eq 'list') { return ,@(@{name='test';id='1'}) }
    if ($op -eq 'read') { throw 'mock read failure' }
    return @{op=$op;pid=$PID;count=@($targets).Count}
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
    $lines=foreach ($op in 'list','read','preview','apply','preview_clear','clear','invalid','list') {
        $targets=if ($op -in @('preview','apply')) { @(@{ip='1.1.1.1';port=8388}, @{ip='2.2.2.2';port=0}) } else { @() }
        ConvertTo-Json -Compress -InputObject @{op=$op;id=[guid]::Empty;targets=$targets;hash=''}
    }
    $reader=[IO.StringReader]::new(($lines -join [Environment]::NewLine))
    $writer=[IO.StringWriter]::new()
    Invoke-DevSession $source $reader $writer
    $writer.ToString().Trim() -split '\r?\n' | ForEach-Object { ConvertFrom-Json $_ }
}
$out=@(Test-Relay)
if ($starts -ne 1 -or $out.Count -ne 8) {throw 'session not reused'}
if ($out[0].value -isnot [array] -or $out[7].value[0].name -ne 'test') {throw 'list shape'}
if ($out[1].error -ne 'mock read failure' -or $out[6].error -ne 'Invalid operation') {throw 'error handling'}
if ($out[2].value.pid -ne $process.Id -or $out[3].value.pid -ne $process.Id -or $out[2].value.count -ne 2) {throw 'child changed'}
if ($out[4].value.op -ne 'preview_clear' -or $out[5].value.op -ne 'clear') {throw 'clear relay'}
if (!$process.WaitForExit(5000)) {throw 'child still running'}
$cancel=$true
$failed=$false
try { Test-Relay } catch { $failed=$true }
if (!$failed) {throw 'cancel ignored'}
'Dev session checks passed'
