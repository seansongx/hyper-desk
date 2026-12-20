$ErrorActionPreference='Stop'
. ([scriptblock]::Create([IO.File]::ReadAllText("$PSScriptRoot\..\src-tauri\guard.ps1")))
$nic=[pscustomobject]@{Id='adapter';Name='test';SwitchId='switch';SwitchName='default';Connected=$true}
$rules=@()
$fail=$false
$multi=$false
function Get-VM($Id) { [pscustomobject]@{Id=$Id;Name='test';State='Running'} }
function Get-VMNetworkAdapter($VM){ $nic; if ($multi) { $nic } }
function Get-VMNetworkAdapterAcl($VMNetworkAdapter){}
function Get-VMNetworkAdapterExtendedAcl($VMNetworkAdapter){ $script:rules }
function Add-VMNetworkAdapterExtendedAcl($VMNetworkAdapter,$Direction,$Action,$RemoteIPAddress,$Protocol,$RemotePort,$Weight,[bool]$Stateful,$IdleSessionTimeout,[switch]$Passthru){
    $r=[pscustomobject]@{Direction=$Direction;Action=$Action;RemoteIPAddress=$RemoteIPAddress;LocalIPAddress='Any';LocalPort='Any';RemotePort=$RemotePort;Protocol=$Protocol;Weight=$Weight;Stateful=$Stateful;IdleSessionTimeout=$IdleSessionTimeout;IsolationID=0}
    if ($script:fail -and $Protocol -eq 'UDP') { throw 'injected' }
    $script:rules+=$r
    if ($Passthru){$r}
}
function Remove-VMNetworkAdapterExtendedAcl($InputObject){
    $script:rules=@($script:rules | Where-Object { $_ -ne $InputObject })
}
$id=[guid]::NewGuid()
function Assert-State($status) {
    $v=(Inspect $id).view
    if ($v.status -ne $status) { throw (ConvertTo-Json $v -Depth 9) }
}
function Replace-Node($addr) {
    $p=Run-Guard preview $id $addr 8388 ''
    $null=Run-Guard apply $id $addr 8388 $p.hash
}
Assert-State open
Replace-Node '1.1.1.1'
Assert-State protected
$before=Fingerprint (Inspect $id)
Add-VMNetworkAdapterExtendedAcl $nic Outbound Allow '172.18.0.1/32' UDP 67 500
$rules[-1].LocalPort='68'
Assert-State protected
try { Change $id '1.1.1.2' 80 $before; throw 'accepted stale' } catch { if ($_.Exception.Message -eq 'accepted stale'){throw} }
Assert-State protected
Replace-Node '1.1.1.2'
if ($rules.Count -ne 5 -or (Inspect $id).view.endpoint -ne '1.1.1.2:8388'){throw 'replace'}
$multi=$true
Assert-State check
$multi=$false
$fail=$true
try { Replace-Node '1.1.1.3' } catch { if ($_.Exception.Message -notmatch 'injected'){ throw } }
Assert-State blocked
if ($rules.Count -ne 3){throw 'dhcp'}
$fail=$false
Replace-Node '1.1.1.3'
Assert-State protected
Add-VMNetworkAdapterExtendedAcl $nic Outbound Allow '0.0.0.0/0' TCP 443 888
Assert-State check
'All simulated ACL checks passed.'
