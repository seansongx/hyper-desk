$ErrorActionPreference='Stop'
. ([scriptblock]::Create([IO.File]::ReadAllText("$PSScriptRoot\..\src-tauri\dev-access.ps1")))
$bundle=@(
    "$PSScriptRoot\..\src-tauri\scripts\common.ps1",
    "$PSScriptRoot\..\src-tauri\scripts\acl.ps1",
    "$PSScriptRoot\..\src-tauri\scripts\vm.ps1",
    "$PSScriptRoot\..\src-tauri\guard.ps1"
) | ForEach-Object { [IO.File]::ReadAllText($_).TrimStart([char]0xFEFF) }
$source=$bundle -join [Environment]::NewLine
$source += [Environment]::NewLine + @'
function Run-Guard($op,$id,$payload,$hash) {
    if ($op -eq 'list') { return ,@(@{name='test';id='1'}) }
    if ($op -eq 'read') { throw 'mock read failure' }
    if ($op -in @('preview','apply')) { return @{op=$op;pid=$PID;count=@($payload).Count} }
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
    $lines=foreach ($op in 'list','read','preview','apply','preview_clear','clear','host_info','list_vhds','create_vm','inspect_delete','delete_vm','power_vm','update_vm','invalid','list') {
        $payload=if ($op -in @('preview','apply')) { @(@{ip='1.1.1.1';port=8388}, @{ip='2.2.2.2';port=0}) } else { @{} }
        ConvertTo-Json -Compress -InputObject @{op=$op;id=[guid]::Empty;payload=$payload;hash=''}
    }
    $reader=[IO.StringReader]::new(($lines -join [Environment]::NewLine))
    $writer=[IO.StringWriter]::new()
    Invoke-DevSession $source $reader $writer
    $writer.ToString().Trim() -split '\r?\n' | ForEach-Object { ConvertFrom-Json $_ }
}
$out=@(Test-Relay)
if ($starts -ne 1 -or $out.Count -ne 15) {throw 'session not reused'}
if ($out[0].value -isnot [array] -or $out[14].value[0].name -ne 'test') {throw 'list shape'}
if ($out[1].error -ne 'mock read failure' -or $out[13].error -ne 'Invalid operation') {throw 'error handling'}
if ($out[2].value.pid -ne $process.Id -or $out[3].value.pid -ne $process.Id -or $out[2].value.count -ne 2) {throw 'child changed'}
if ($out[4].value.op -ne 'preview_clear' -or $out[5].value.op -ne 'clear') {throw 'clear relay'}
if ($out[6].value.op -ne 'host_info' -or $out[7].value.op -ne 'list_vhds' -or $out[8].value.op -ne 'create_vm' -or $out[9].value.op -ne 'inspect_delete' -or $out[10].value.op -ne 'delete_vm' -or $out[11].value.op -ne 'power_vm' -or $out[12].value.op -ne 'update_vm') {throw 'vm lifecycle relay'}
if (!$process.WaitForExit(5000)) {throw 'child still running'}
$cancel=$true
$failed=$false
try { Test-Relay } catch { $failed=$true }
if (!$failed) {throw 'cancel ignored'}
'Dev session checks passed'
