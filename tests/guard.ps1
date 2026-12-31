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
function Add-VMNetworkAdapterExtendedAcl($VMNetworkAdapter,$Direction,$Action,$RemoteIPAddress,$Protocol,$RemotePort='Any',$Weight,[bool]$Stateful,$IdleSessionTimeout,[switch]$Passthru){
    $port=if ($null -eq $RemotePort -or $RemotePort -eq '') { 'Any' } else { [string]$RemotePort }
    $r=[pscustomobject]@{Direction=$Direction;Action=$Action;RemoteIPAddress=$RemoteIPAddress;LocalIPAddress='Any';LocalPort='Any';RemotePort=$port;Protocol=$Protocol;Weight=$Weight;Stateful=$Stateful;IdleSessionTimeout=$IdleSessionTimeout;IsolationID=0}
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
function Set-Nodes($targets) {
    $p=Run-Guard preview $id $targets ''
    $null=Run-Guard apply $id $targets $p.hash
}
Assert-State open
# DHCP-only rules are treated as open and preserved when enabling allowlist
Add-VMNetworkAdapterExtendedAcl $nic Outbound Allow '172.29.208.1/32' UDP 67 400
$rules[-1].LocalPort='68'
Add-VMNetworkAdapterExtendedAcl $nic Inbound Allow '172.29.208.1/32' UDP 67 400
$rules[-1].LocalPort='68'
Assert-State open
# Enable with a single IP (all ports) while preserving existing DHCP rules
Set-Nodes @(@{ip='1.1.1.1';port=0})
Assert-State protected
if (((Inspect $id).view.endpoints -join ',') -ne '1.1.1.1' -or $rules.Count -ne 6) { throw 'all-port enable with dhcp' }
$cp=Run-Guard preview_clear $id @() ''
$null=Run-Guard clear $id @() $cp.hash
Assert-State open
# Enable from clean open state
Set-Nodes @(@{ip='1.1.1.1';port=0})
Assert-State protected
if (((Inspect $id).view.endpoints -join ',') -ne '1.1.1.1') { throw 'all-port enable' }
$before=Fingerprint (Inspect $id)
# Add DHCP rule and verify stale preview is rejected
Add-VMNetworkAdapterExtendedAcl $nic Outbound Allow '172.18.0.1/32' UDP 67 500
$rules[-1].LocalPort='68'
Assert-State protected
try { Change $id @(@{ip='1.1.1.2';port=80}) $before; throw 'accepted stale' } catch { if ($_.Exception.Message -eq 'accepted stale'){throw} }
Assert-State protected
# Replace with multiple nodes (mixed all-port and specific-port)
Set-Nodes @(@{ip='1.1.1.2';port=8388}, @{ip='2.2.2.2';port=0})
$v=(Inspect $id).view
if ($rules.Count -ne 7 -or ($v.endpoints -join ',') -ne '1.1.1.2:8388,2.2.2.2'){throw 'multi replace'}
# Multiple connected adapters -> check
$multi=$true
Assert-State check
try { $null=Run-Guard preview_clear $id @() ''; throw 'cleared in check' } catch { if ($_.Exception.Message -eq 'cleared in check'){throw} }
$multi=$false
# Partial write failure -> rollback to blocked, preserve DHCP
$fail=$true
try { Set-Nodes @(@{ip='1.1.1.3';port=8388}) } catch { if ($_.Exception.Message -notmatch 'injected'){ throw } }
Assert-State blocked
if ($rules.Count -ne 3){throw 'dhcp'}
$fail=$false
# Recover from blocked
Set-Nodes @(@{ip='1.1.1.3';port=8388})
Assert-State protected
# Clear all rules -> open, and reject stale clear preview
$cp=Run-Guard preview_clear $id @() ''
Add-VMNetworkAdapterExtendedAcl $nic Outbound Allow '10.0.0.1/32' UDP 67 501
$rules[-1].LocalPort='68'
try { $null=Run-Guard clear $id @() $cp.hash; throw 'accepted stale clear' } catch { if ($_.Exception.Message -eq 'accepted stale clear'){throw} }
$cp=Run-Guard preview_clear $id @() ''
$null=Run-Guard clear $id @() $cp.hash
Assert-State open
if ($rules.Count -ne 0) { throw 'clear incomplete' }
# Unknown rule -> check, but single-NIC clear can reset it to open
Set-Nodes @(@{ip='1.1.1.4';port=0})
Add-VMNetworkAdapterExtendedAcl $nic Outbound Allow '0.0.0.0/0' TCP 443 888
Assert-State check
$cp=Run-Guard preview_clear $id @() ''
$null=Run-Guard clear $id @() $cp.hash
Assert-State open
if ($rules.Count -ne 0) { throw 'clear from check incomplete' }
'All simulated ACL checks passed.'
