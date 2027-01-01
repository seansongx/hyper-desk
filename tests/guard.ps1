$ErrorActionPreference='Stop'
$bundle=@(
    "$PSScriptRoot\..\src-tauri\scripts\common.ps1",
    "$PSScriptRoot\..\src-tauri\scripts\acl.ps1",
    "$PSScriptRoot\..\src-tauri\scripts\vm.ps1",
    "$PSScriptRoot\..\src-tauri\guard.ps1"
) | ForEach-Object { [IO.File]::ReadAllText($_).TrimStart([char]0xFEFF) }
. ([scriptblock]::Create(($bundle -join [Environment]::NewLine)))
$nic=[pscustomobject]@{Id='adapter';Name='test';SwitchId='switch';SwitchName='default';Connected=$true}
$rules=@()
$fail=$false
$multi=$false
function Get-VM($Id) { [pscustomobject]@{Id=$Id;Name='test';State='Running'} }
function Get-VMNetworkAdapter($VM){ $nic; if ($multi) { $nic } }
function Get-VMNetworkAdapterAcl($VMNetworkAdapter){}
function Get-VMNetworkAdapterExtendedAcl($VMNetworkAdapter){ $script:rules }
function Get-NetIPAddress([string]$InterfaceAlias,[string]$AddressFamily) {
    if ($InterfaceAlias -eq 'vEthernet (default)' -and $AddressFamily -eq 'IPv4') {
        return [pscustomobject]@{ IPAddress='172.22.224.1' }
    }
    return @()
}
function Add-VMNetworkAdapterExtendedAcl($VMNetworkAdapter,$Direction,$Action,$RemoteIPAddress,$Protocol,$RemotePort='Any',$Weight,[bool]$Stateful,$IdleSessionTimeout,[string]$LocalPort='Any',[switch]$Passthru){
    $lp=if ($null -eq $LocalPort -or $LocalPort -eq '') { 'Any' } else { [string]$LocalPort }
    $port=if ($null -eq $RemotePort -or $RemotePort -eq '') { 'Any' } else { [string]$RemotePort }
    $r=[pscustomobject]@{Direction=$Direction;Action=$Action;RemoteIPAddress=$RemoteIPAddress;LocalIPAddress='Any';LocalPort=$lp;RemotePort=$port;Protocol=$Protocol;Weight=$Weight;Stateful=$Stateful;IdleSessionTimeout=$IdleSessionTimeout;IsolationID=0}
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
# Auto-add RFC1918 + broadcast DHCP allow rules when allowDhcp=$true
$dhcpPayload=@{ targets=@(@{ip='1.1.1.5';port=443}); allowDhcp=$true }
$dp=Run-Guard preview $id $dhcpPayload ''
$null=Run-Guard apply $id $dhcpPayload $dp.hash
$dv=(Inspect $id).view
if ($dv.status -ne 'protected' -or !$dv.dhcp -or !$dv.dhcpComplete -or $dv.dhcpCount -ne 7 -or $rules.Count -ne 11) {
    throw "auto dhcp failed: $($rules.Count) dhcp=$($dv.dhcpCount) complete=$($dv.dhcpComplete)"
}
# Applying again with same targets and complete DHCP is rejected as unchanged
$unchangedFailed=$false
try { $null=Run-Guard preview $id $dhcpPayload '' } catch { $unchangedFailed=$true }
if (!$unchangedFailed) { throw 'should reject unchanged targets + dhcp' }
# Legacy single-IP DHCP rules keep protected status, report dhcpComplete=$false, and can be upgraded in-place
$cp=Run-Guard preview_clear $id @() ''
$null=Run-Guard clear $id @() $cp.hash
Add-VMNetworkAdapterExtendedAcl $nic Outbound Allow '172.22.224.1/32' UDP 67 51
$rules[-1].LocalPort='68'
Add-VMNetworkAdapterExtendedAcl $nic Inbound Allow '172.22.224.1/32' UDP 67 52
$rules[-1].LocalPort='68'
Set-Nodes @(@{ip='1.1.1.5';port=443})
$legacyView=(Inspect $id).view
if ($legacyView.status -ne 'protected' -or !$legacyView.dhcp -or $legacyView.dhcpComplete) {
    throw 'legacy dhcp should be protected with dhcpComplete=$false'
}
$dpUpgrade=Run-Guard preview $id $dhcpPayload ''
$null=Run-Guard apply $id $dhcpPayload $dpUpgrade.hash
$upgradedView=(Inspect $id).view
if ($upgradedView.status -ne 'protected' -or !$upgradedView.dhcp -or !$upgradedView.dhcpComplete -or $upgradedView.dhcpCount -ne 9) {
    throw "legacy dhcp upgrade failed: count=$($upgradedView.dhcpCount) complete=$($upgradedView.dhcpComplete)"
}
# Adding DHCP to an already-protected VM without DHCP succeeds with same targets
$cp=Run-Guard preview_clear $id @() ''
$null=Run-Guard clear $id @() $cp.hash
Set-Nodes @(@{ip='1.1.1.5';port=443})
if ((Inspect $id).view.dhcp) { throw 'should not have dhcp yet' }
$dp2=Run-Guard preview $id $dhcpPayload ''
$null=Run-Guard apply $id $dhcpPayload $dp2.hash
$dv2=(Inspect $id).view
if ($dv2.status -ne 'protected' -or !$dv2.dhcp -or !$dv2.dhcpComplete -or $dv2.dhcpCount -ne 7) {
    throw 'failed adding dhcp to existing protected vm'
}
# Non-private CIDR on DHCP port is still rejected as check
Add-VMNetworkAdapterExtendedAcl $nic Outbound Allow '8.8.8.0/24' UDP 67 600
$rules[-1].LocalPort='68'
Assert-State check
$cp=Run-Guard preview_clear $id @() ''
$null=Run-Guard clear $id @() $cp.hash
Assert-State open
# --- Restrictions must survive adapter changes (child scope keeps these mocks local) ---
& {
    $script:acl=@{}
    $script:guardNics=@()
    $script:starts=0
    $script:guardVm=[pscustomobject]@{Id=[guid]::NewGuid();Name='guarded';State='Off';Generation=1;ProcessorCount=2;MemoryStartup=4GB;DynamicMemoryEnabled=$false}
    $gid=$script:guardVm.Id
    function New-Nic($name,$switch) { [pscustomobject]@{Id=$name;Name=$name;SwitchId=$switch;SwitchName=$switch;Connected=[bool]$switch} }
    function Get-VM($Id) { $script:guardVm }
    function Get-VMNetworkAdapter($VM) { $script:guardNics }
    function Get-VMNetworkAdapterExtendedAcl($VMNetworkAdapter) { $script:acl[$VMNetworkAdapter.Id] | Where-Object { $_ } }
    function Add-VMNetworkAdapterExtendedAcl($VMNetworkAdapter,$Direction,$Action,$RemoteIPAddress,$Protocol,$RemotePort='Any',$Weight,[bool]$Stateful,$IdleSessionTimeout,[string]$LocalPort='Any',[switch]$Passthru) {
        $r=[pscustomobject]@{Direction=$Direction;Action=$Action;RemoteIPAddress=$RemoteIPAddress;LocalIPAddress='Any';LocalPort=$LocalPort;RemotePort=[string]$RemotePort;Protocol=$Protocol;Weight=$Weight;Stateful=$Stateful;IdleSessionTimeout=$IdleSessionTimeout;IsolationID=0}
        $script:acl[$VMNetworkAdapter.Id]=@($script:acl[$VMNetworkAdapter.Id] | Where-Object { $_ })+$r
        if ($Passthru) { $r }
    }
    function Get-VMProcessor($VM) { [pscustomobject]@{ExposeVirtualizationExtensions=$false} }
    function Get-VMDvdDrive($VM) {}
    function Get-VMSwitch { [pscustomobject]@{Name='LAN'}; [pscustomobject]@{Name='LAN2'} }
    function Connect-VMNetworkAdapter($VMNetworkAdapter,$SwitchName) { $VMNetworkAdapter.SwitchName=$SwitchName; $VMNetworkAdapter.SwitchId=$SwitchName; $VMNetworkAdapter.Connected=$true }
    function Disconnect-VMNetworkAdapter($VMNetworkAdapter) { $VMNetworkAdapter.SwitchName=''; $VMNetworkAdapter.SwitchId=''; $VMNetworkAdapter.Connected=$false }
    function Add-VMNetworkAdapter($VM,$SwitchName) { $script:guardNics=@($script:guardNics)+(New-Nic 'new' $SwitchName) }
    function Start-VM($VM) { $script:starts++; $VM.State='Running' }
    function Open-VmConsole($vmName,$vmId) {}
    function Reset-Guarded($nics) {
        $script:acl=@{}; $script:guardNics=@($nics); $script:guardVm.State='Off'; $script:starts=0
    }
    function Protect-Guarded {
        $payload=@{ targets=@(@{ip='1.1.1.1';port=8388}); allowDhcp=$true }
        $plan=Run-Guard preview $gid $payload ''
        $null=Run-Guard apply $gid $payload $plan.hash
    }
    function Switch-Guarded($switch,$required=$true) {
        Run-Guard update_vm $gid ([pscustomobject]@{name='guarded';cpu=2;memoryGb=4;dynamicMemory=$false;switchName=$switch;isoPath='';requireRestricted=$required}) ''
    }
    function Start-Guarded($required) { Run-Guard power_vm $gid ([pscustomobject]@{action='start';requireRestricted=$required}) '' }
    function Assert-Fails([string]$label,[scriptblock]$body) {
        $failed=$false
        try { $null=& $body } catch { $failed=$true }
        if (!$failed) { throw "should be refused: $label" }
    }
    function Assert-Guarded([string]$status,[bool]$restricted,[string]$label) {
        $item=@(Machines)[0]
        if ($item.status -ne $status -or $item.restricted -ne $restricted) { throw "$label => $($item.status) / $($item.restricted)" }
        $item
    }

    # Editing the switch changes the connected, restricted adapter and not the spare one listed first
    Reset-Guarded @((New-Nic 'spare' ''),(New-Nic 'main' 'LAN'))
    Protect-Guarded
    $item=Assert-Guarded protected $true 'spare adapter'
    if ($item.currentSwitch -ne 'LAN' -or ($item.spares -join ',') -ne 'spare') { throw 'spare adapter not reported' }
    $null=Switch-Guarded 'LAN2'
    if ($script:guardNics[0].Connected -or $script:guardNics[1].SwitchName -ne 'LAN2') { throw 'edited the wrong adapter' }
    $null=Assert-Guarded protected $true 'after switching'

    # Disconnecting and reconnecting keeps using the adapter that carries the rules
    $null=Switch-Guarded ''
    if ($script:guardNics[1].Connected) { throw 'not disconnected' }
    $null=Assert-Guarded check $true 'disconnected VM cannot leak'
    $null=Start-Guarded $true
    $null=Switch-Guarded 'LAN'
    if ($script:guardNics[0].Connected) { throw 'reconnected the spare adapter' }
    $null=Assert-Guarded protected $true 'after reconnecting'

    # Restarting leaves every rule untouched
    $before=ConvertTo-Json $script:acl -Depth 5
    $script:guardVm.State='Off'
    $null=Start-Guarded $true
    if ($script:guardVm.State -ne 'Running' -or (ConvertTo-Json $script:acl -Depth 5) -ne $before) { throw 'restart changed rules' }

    # An unrestricted adapter cannot bypass the restriction on another one, marked or not
    Reset-Guarded @((New-Nic 'open' 'LAN'),(New-Nic 'main' ''))
    foreach ($direction in 'Inbound','Outbound') { Add-VMNetworkAdapterExtendedAcl $script:guardNics[1] $direction Deny -Weight 1 }
    Assert-Fails 'bypass through second adapter' { Switch-Guarded 'LAN2' $false }
    if ($script:guardNics[0].SwitchName -ne 'LAN') { throw 'refused change was applied' }

    # Two connected adapters are ambiguous
    Reset-Guarded @((New-Nic 'a' 'LAN'),(New-Nic 'b' 'LAN'))
    Assert-Fails 'ambiguous adapter' { Switch-Guarded 'LAN2' $false }
    Assert-Fails 'start with two open adapters' { Start-Guarded $true }

    # A replaced adapter has no rules: refused while running, and the VM cannot start until it is restricted again
    Reset-Guarded @()
    $script:guardVm.State='Running'
    Assert-Fails 'hot-add open adapter' { Switch-Guarded 'LAN' }
    if ($script:guardNics.Count) { throw 'adapter was added anyway' }
    $script:guardVm.State='Off'
    $null=Switch-Guarded 'LAN'
    $null=Assert-Guarded open $false 'replaced adapter'
    Assert-Fails 'start without rules' { Start-Guarded $true }
    if ($script:starts) { throw 'VM was started without rules' }
    Protect-Guarded
    $null=Start-Guarded $true
    if ($script:starts -ne 1) { throw 'restricted VM did not start' }

    # Partly lost rules also block the start; VMs that were never restricted are unaffected
    $script:guardVm.State='Off'
    $script:acl['new']=@($script:acl['new'] | Where-Object { $_.Action -ne 'Deny' -or $_.Direction -ne 'Inbound' })
    $null=Assert-Guarded check $false 'partly lost rules'
    Assert-Fails 'start with partly lost rules' { Start-Guarded $true }
    Reset-Guarded @((New-Nic 'plain' 'LAN'))
    $null=Switch-Guarded 'LAN2' $false
    $null=Start-Guarded $false
    if ($script:starts -ne 1) { throw 'unrestricted VM did not start' }
}
'All simulated ACL checks passed.'

# --- VM lifecycle simulation ---
$tempRoot=Join-Path ([IO.Path]::GetTempPath()) ("hyperdesk-test-" + [guid]::NewGuid().ToString('N'))
$baseDir=Join-Path $tempRoot 'VMs'
$isoFile=Join-Path $tempRoot 'win.iso'
$vms=@{}
$vhds=@{}
$hdds=@{}
$dvds=@{}
$nics=@{}
$snaps=@{}
try {
    New-Item -ItemType Directory -Path $baseDir -Force | Out-Null
    [IO.File]::WriteAllText($isoFile,'iso')

    function Get-VMHost {
        [pscustomobject]@{
            VirtualMachinePath=Join-Path $script:tempRoot 'HostVMs'
            VirtualHardDiskPath=Join-Path $script:tempRoot 'HostVHDs'
        }
    }
    function Get-VMSwitch {
        [pscustomobject]@{ Name='Default Switch'; SwitchType='Internal' }
    }
    function Get-VM([guid]$Id) {
        if ($PSBoundParameters.ContainsKey('Id')) {
            return $script:vms[[string]$Id]
        }
        return $script:vms.Values
    }
    function Get-VMNetworkAdapter($VM) {
        if ($script:nics.ContainsKey([string]$VM.Id)) { return $script:nics[[string]$VM.Id] }
        return $script:nic
    }
    function Get-VMHardDiskDrive($VM) {
        if ($script:hdds.ContainsKey([string]$VM.Id)) { return $script:hdds[[string]$VM.Id] }
        return @()
    }
    function Get-VHD([string]$Path) {
        if ($script:vhds.ContainsKey($Path.ToLowerInvariant())) { return $script:vhds[$Path.ToLowerInvariant()] }
        return [pscustomobject]@{ Path=$Path; ParentPath='' }
    }
    function New-VHD([string]$Path,[int64]$SizeBytes=0,[string]$ParentPath='',[switch]$Dynamic,[switch]$Differencing) {
        [IO.File]::WriteAllText($Path,'vhd')
        $script:vhds[$Path.ToLowerInvariant()]=[pscustomobject]@{ Path=$Path; ParentPath=$ParentPath }
    }
    function New-VM([string]$Name,[int]$Generation,[int64]$MemoryStartupBytes,[string]$Path,[string]$VHDPath,[string]$SwitchName='') {
        $newId=[guid]::NewGuid()
        $vmPath=Join-Path $Path $Name
        New-Item -ItemType Directory -Path $vmPath -Force | Out-Null
        $obj=[pscustomobject]@{ Id=$newId; Name=$Name; State='Off'; Path=$vmPath; Generation=$Generation; MemoryStartup=$MemoryStartupBytes; ProcessorCount=1; DynamicMemoryEnabled=$false; ExposeVirtualizationExtensions=$false; TpmEnabled=$false; HasKeyProtector=$false }
        $script:vms[[string]$newId]=$obj
        $script:hdds[[string]$newId]=@([pscustomobject]@{ Path=$VHDPath })
        $script:nics[[string]$newId]=@([pscustomobject]@{ Id=[string]$newId+'-nic'; Name='Network Adapter'; SwitchId='sw'; SwitchName=$SwitchName; Connected=[bool]$SwitchName })
        $script:snaps[[string]$newId]=@()
        return $obj
    }
    function Remove-VM($VM,[switch]$Force) {
        $key=[string]$VM.Id
        $script:vms.Remove($key) | Out-Null
        $script:hdds.Remove($key) | Out-Null
        $script:nics.Remove($key) | Out-Null
        $script:snaps.Remove($key) | Out-Null
    }
    $script:kpCalls=0
    function Get-VMSecurity($VM) { [pscustomobject]@{ TpmEnabled=[bool]$VM.TpmEnabled } }
    function Get-VMKeyProtector($VM) { return [byte[]]@(0,0,0) }
    function Set-VMKeyProtector($VM,[switch]$NewLocalKeyProtector) {
        $script:kpCalls++
        $VM.HasKeyProtector=$true
    }
    function Enable-VMTPM($VM) {
        if (!$VM.HasKeyProtector) {
            throw 'The selected security settings of a virtual machine cannot be changed without a valid key protector configured.'
        }
        $VM.TpmEnabled=$true
    }
    function Disable-VMTPM($VM) { $VM.TpmEnabled=$false }
    function Get-VMProcessor($VM) { [pscustomobject]@{ ExposeVirtualizationExtensions=[bool]$VM.ExposeVirtualizationExtensions } }
    function Set-VMProcessor($VM,[int]$Count=0,[bool]$ExposeVirtualizationExtensions=$false) {
        if ($PSBoundParameters.ContainsKey('Count') -and $Count -gt 0) { $VM.ProcessorCount=$Count }
        if ($PSBoundParameters.ContainsKey('ExposeVirtualizationExtensions')) { $VM.ExposeVirtualizationExtensions=$ExposeVirtualizationExtensions }
    }
    function Set-VMMemory($VM,[bool]$DynamicMemoryEnabled,[int64]$StartupBytes=0,[int64]$MinimumBytes=0,[int64]$MaximumBytes=0) {
        $VM.DynamicMemoryEnabled=$DynamicMemoryEnabled
        if ($PSBoundParameters.ContainsKey('StartupBytes') -and $StartupBytes -gt 0) { $VM.MemoryStartup=$StartupBytes }
    }
    function Rename-VM($VM,[string]$NewName) { $VM.Name=$NewName }
    function Connect-VMNetworkAdapter($VMNetworkAdapter,[string]$SwitchName) {
        $VMNetworkAdapter.SwitchName=$SwitchName
        $VMNetworkAdapter.Connected=$true
    }
    function Disconnect-VMNetworkAdapter($VMNetworkAdapter) {
        $VMNetworkAdapter.SwitchName=''
        $VMNetworkAdapter.Connected=$false
    }
    function Add-VMNetworkAdapter($VM,[string]$SwitchName='') {
        $script:nics[[string]$VM.Id]=@([pscustomobject]@{ Id=[string]$VM.Id+'-nic'; Name='Network Adapter'; SwitchId='sw'; SwitchName=$SwitchName; Connected=[bool]$SwitchName })
    }
    function Add-VMDvdDrive($VM,[string]$Path) { $script:dvds[[string]$VM.Id]=[pscustomobject]@{ Path=$Path } }
    function Set-VMDvdDrive($VMDvdDrive,[AllowNull()][string]$Path) { $VMDvdDrive.Path=$Path }
    function Get-VMDvdDrive($VM) { if ($script:dvds.ContainsKey([string]$VM.Id)) { $script:dvds[[string]$VM.Id] } }
    function Set-VMFirmware($VM,$FirstBootDevice) {}
    function Get-VMSnapshot($VM) { if ($script:snaps.ContainsKey([string]$VM.Id)) { $script:snaps[[string]$VM.Id] } }
    $script:consoleCalls=@()
    function Open-VmConsole([string]$vmName,[string]$vmId) { $script:consoleCalls += "$vmName|$vmId" }
    function Start-VM($VM) { $VM.State='Running' }
    function Stop-VM($VM,[switch]$TurnOff,[switch]$Force) { $VM.State='Off' }

    # host_info shape
    $info=Run-Guard host_info ([guid]::Empty) @{} ''
    if ($info.switches.Count -ne 1 -or $info.switches[0].name -ne 'Default Switch') { throw 'host_info switches' }

    # Create blank VM with ISO
    $vm1=Run-Guard create_vm ([guid]::Empty) ([pscustomobject]@{
        name='BaseVM'; generation=2; cpu=4; memoryGb=8; dynamicMemory=$false
        switchName='Default Switch'; basePath=$baseDir; diskMode='blank'; diskGb=60
        sourceVhd=''; isoPath=$isoFile
    }) ''
    if ($vm1.name -ne 'BaseVM' -or $vm1.state -ne 'Off') { throw 'create blank failed' }
    if (!$vm1.tpmEnabled) { throw 'gen2 vm should enable tpm by default' }
    $baseVhd=Join-Path (Join-Path (Join-Path $baseDir 'BaseVM') 'Virtual Hard Disks') 'BaseVM.vhdx'
    if (!(Test-Path -LiteralPath $baseVhd)) { throw 'blank vhd missing' }

    # list_vhds discovers created VHDX
    $vhdList=@(Run-Guard list_vhds ([guid]::Empty) @{} '')
    if ($vhdList.Count -ne 1 -or $vhdList[0] -ne $baseVhd) { throw 'list_vhds failed' }

    # Reject duplicate VM name
    $dupFailed=$false
    try {
        $null=Run-Guard create_vm ([guid]::Empty) ([pscustomobject]@{
            name='basevm'; generation=2; cpu=2; memoryGb=4; dynamicMemory=$false
            switchName='Default Switch'; basePath=$baseDir; diskMode='blank'; diskGb=40
            sourceVhd=''; isoPath=''
        }) ''
    } catch { $dupFailed=$true }
    if (!$dupFailed) { throw 'accepted duplicate vm name' }

    # Power controls (start opens console window, shutdown does not)
    $script:consoleCalls=@()
    $started=Run-Guard power_vm $vm1.id ([pscustomobject]@{ action='start' }) ''
    if ($started.state -ne 'Running') { throw 'start failed' }
    if ($script:consoleCalls.Count -ne 1 -or $script:consoleCalls[0] -ne "$($vm1.name)|$($vm1.id)") {
        throw 'start did not open vm console'
    }
    $null=Run-Guard connect_vm $vm1.id @{} ''
    if ($script:consoleCalls.Count -ne 2) { throw 'connect_vm did not open vm console' }

    # Reject copy/diff from running VM disk
    $runFailed=$false
    try {
        $null=Run-Guard create_vm ([guid]::Empty) ([pscustomobject]@{
            name='CopyVM'; generation=2; cpu=2; memoryGb=4; dynamicMemory=$false
            switchName='Default Switch'; basePath=$baseDir; diskMode='diff'; diskGb=40
            sourceVhd=$baseVhd; isoPath=''
        }) ''
    } catch { $runFailed=$true }
    if (!$runFailed) { throw 'allowed diff on running disk' }

    $stopped=Run-Guard power_vm $vm1.id ([pscustomobject]@{ action='shutdown' }) ''
    if ($stopped.state -ne 'Off') { throw 'shutdown failed' }
    if ($script:consoleCalls.Count -ne 2) { throw 'shutdown should not open vm console' }

    # Create copy and diff VMs
    $vmCopy=Run-Guard create_vm ([guid]::Empty) ([pscustomobject]@{
        name='CopyVM'; generation=2; cpu=2; memoryGb=4; dynamicMemory=$true
        switchName='Default Switch'; basePath=$baseDir; diskMode='copy'; diskGb=40
        sourceVhd=$baseVhd; isoPath=''
    }) ''
    # Create diff VM with nested virtualization enabled (should force dynamicMemory=false)
    $vmDiff=Run-Guard create_vm ([guid]::Empty) ([pscustomobject]@{
        name='DiffVM'; generation=2; cpu=2; memoryGb=4; dynamicMemory=$true; nestedVirtualization=$true
        switchName='Default Switch'; basePath=$baseDir; diskMode='diff'; diskGb=40
        sourceVhd=$baseVhd; isoPath=''
    }) ''
    if ($vmCopy.name -ne 'CopyVM' -or $vmDiff.name -ne 'DiffVM') { throw 'copy/diff failed' }
    if (!$vmDiff.nestedVirtualization -or $vmDiff.dynamicMemory) { throw 'nestedVirtualization did not disable dynamicMemory' }

    # Toggle nested virtualization on Off VM
    $nestedOn=Run-Guard set_nested_virt $vm1.id ([pscustomobject]@{ enabled=$true }) ''
    if (!$nestedOn.nestedVirtualization) { throw 'set_nested_virt enable failed' }
    $nestedOff=Run-Guard set_nested_virt $vm1.id ([pscustomobject]@{ enabled=$false }) ''
    if ($nestedOff.nestedVirtualization) { throw 'set_nested_virt disable failed' }

    # Toggle TPM 2.0 on Off Gen 2 VM (preserves existing valid key protector)
    $kpBefore=$script:kpCalls
    $tpmOff=Run-Guard set_tpm $vm1.id ([pscustomobject]@{ enabled=$false }) ''
    if ($tpmOff.tpmEnabled) { throw 'set_tpm disable failed' }
    $tpmOn=Run-Guard set_tpm $vm1.id ([pscustomobject]@{ enabled=$true }) ''
    if (!$tpmOn.tpmEnabled) { throw 'set_tpm enable failed' }
    if ($script:kpCalls -ne $kpBefore) { throw 'existing key protector should be preserved' }

    # Enabling TPM 2.0 on a Gen 2 VM without a valid key protector creates one automatically
    $vmNoKp=Run-Guard create_vm ([guid]::Empty) ([pscustomobject]@{
        name='NoKpVM'; generation=2; cpu=2; memoryGb=4; dynamicMemory=$false; tpmEnabled=$false
        switchName='Default Switch'; basePath=$baseDir; diskMode='blank'; diskGb=40
        sourceVhd=''; isoPath=''
    }) ''
    $kpBeforeNoKp=$script:kpCalls
    $tpmNoKp=Run-Guard set_tpm $vmNoKp.id ([pscustomobject]@{ enabled=$true }) ''
    if (!$tpmNoKp.tpmEnabled -or $script:kpCalls -ne ($kpBeforeNoKp + 1)) {
        throw 'set_tpm did not create key protector when missing'
    }
    $null=Run-Guard delete_vm $vmNoKp.id ([pscustomobject]@{ confirmName='NoKpVM'; force=$false; deleteFiles=$true }) ''

    # inspect_delete marks parent VHDX as shared
    $delBase=Run-Guard inspect_delete $vm1.id @{} ''
    if (!$delBase.disks[0].shared) { throw 'parent disk not marked shared' }

    # Reject delete with wrong confirm name
    $badName=$false
    try {
        $null=Run-Guard delete_vm $vmCopy.id ([pscustomobject]@{ confirmName='Wrong'; force=$false; deleteFiles=$false }) ''
    } catch { $badName=$true }
    if (!$badName) { throw 'accepted wrong confirmName' }

    # Update Off VM: rename, CPU, memory, nested virt (forces dynamicMemory=false), TPM, switch, ISO
    $editedOff=Run-Guard update_vm $vmCopy.id ([pscustomobject]@{
        name='CopyVM-Renamed'; cpu=6; memoryGb=12; dynamicMemory=$true; nestedVirtualization=$true; tpmEnabled=$false
        switchName=''; isoPath=$isoFile
    }) ''
    if ($editedOff.name -ne 'CopyVM-Renamed' -or $editedOff.cpu -ne 6 -or $editedOff.memoryGb -ne 12) {
        throw 'update_vm hardware fields failed'
    }
    if (!$editedOff.nestedVirtualization -or $editedOff.dynamicMemory -or $editedOff.tpmEnabled) {
        throw 'update_vm nested/dynamic/tpm failed'
    }
    if ($editedOff.switches[0] -ne '' -or $editedOff.isoPath -ne $isoFile) {
        throw 'update_vm switch/iso failed'
    }
    # Reject duplicate name on update_vm
    $dupUpdate=$false
    try {
        $null=Run-Guard update_vm $vmCopy.id ([pscustomobject]@{
            name='BaseVM'; cpu=6; memoryGb=12; dynamicMemory=$false; nestedVirtualization=$true; tpmEnabled=$false
            switchName=''; isoPath=$isoFile
        }) ''
    } catch { $dupUpdate=$true }
    if (!$dupUpdate) { throw 'update_vm accepted duplicate name' }
    # Reconnect switch, eject ISO, and restore name before later delete assertions
    $restoredOff=Run-Guard update_vm $vmCopy.id ([pscustomobject]@{
        name='CopyVM'; cpu=6; memoryGb=12; dynamicMemory=$false; nestedVirtualization=$true; tpmEnabled=$true
        switchName='Default Switch'; isoPath=''
    }) ''
    if ($restoredOff.name -ne 'CopyVM' -or $restoredOff.switches[0] -ne 'Default Switch' -or $restoredOff.isoPath -ne '' -or !$restoredOff.tpmEnabled) {
        throw 'update_vm restore failed'
    }

    # Reject delete and nested virt change on running VM
    $null=Run-Guard power_vm $vmCopy.id ([pscustomobject]@{ action='start' }) ''
    # Running VM rejects hardware changes but allows hot ISO mount/eject and switch toggle
    $hotHwFailed=$false
    try {
        $null=Run-Guard update_vm $vmCopy.id ([pscustomobject]@{
            name='CopyVM'; cpu=8; memoryGb=12; dynamicMemory=$false; nestedVirtualization=$true; tpmEnabled=$true
            switchName='Default Switch'; isoPath=''
        }) ''
    } catch { $hotHwFailed=$true }
    if (!$hotHwFailed) { throw 'update_vm changed cpu on running vm' }
    $hotIsoOn=Run-Guard update_vm $vmCopy.id ([pscustomobject]@{
        name='CopyVM'; cpu=6; memoryGb=12; dynamicMemory=$false; nestedVirtualization=$true; tpmEnabled=$true
        switchName=''; isoPath=$isoFile
    }) ''
    if ($hotIsoOn.switches[0] -ne '' -or $hotIsoOn.isoPath -ne $isoFile) {
        throw 'update_vm hot iso/switch failed on running vm'
    }
    $hotIsoOff=Run-Guard update_vm $vmCopy.id ([pscustomobject]@{
        name='CopyVM'; cpu=6; memoryGb=12; dynamicMemory=$false; nestedVirtualization=$true; tpmEnabled=$true
        switchName='Default Switch'; isoPath=''
    }) ''
    if ($hotIsoOff.switches[0] -ne 'Default Switch' -or $hotIsoOff.isoPath -ne '') {
        throw 'update_vm hot eject/reconnect failed on running vm'
    }
    $nestedRunFailed=$false
    try {
        $null=Run-Guard set_nested_virt $vmCopy.id ([pscustomobject]@{ enabled=$true }) ''
    } catch { $nestedRunFailed=$true }
    if (!$nestedRunFailed) { throw 'changed nested virt on running vm' }
    $tpmRunFailed=$false
    try {
        $null=Run-Guard set_tpm $vmCopy.id ([pscustomobject]@{ enabled=$false }) ''
    } catch { $tpmRunFailed=$true }
    if (!$tpmRunFailed) { throw 'changed tpm on running vm' }
    $noForce=$false
    try {
        $null=Run-Guard delete_vm $vmCopy.id ([pscustomobject]@{ confirmName='CopyVM'; force=$false; deleteFiles=$false }) ''
    } catch { $noForce=$true }
    if (!$noForce) { throw 'deleted running vm without force' }

    # Delete CopyVM with force=true, deleteFiles=false -> disk preserved
    $copyVhd=Join-Path (Join-Path (Join-Path $baseDir 'CopyVM') 'Virtual Hard Disks') 'CopyVM.vhdx'
    $resCopy=Run-Guard delete_vm $vmCopy.id ([pscustomobject]@{ confirmName='CopyVM'; force=$true; deleteFiles=$false }) ''
    if (!$resCopy.deleted -or !(Test-Path -LiteralPath $copyVhd)) { throw 'deleteFiles=false removed disk' }

    # Delete BaseVM with deleteFiles=true -> shared parent VHDX preserved
    $resBase=Run-Guard delete_vm $vm1.id ([pscustomobject]@{ confirmName='BaseVM'; force=$false; deleteFiles=$true }) ''
    if (!$resBase.deleted -or !(Test-Path -LiteralPath $baseVhd) -or $resBase.skippedFiles.Count -ne 1) { throw 'shared parent disk deleted' }

    # Delete DiffVM with deleteFiles=true -> dedicated disk and folder removed
    $diffDir=Join-Path $baseDir 'DiffVM'
    $resDiff=Run-Guard delete_vm $vmDiff.id ([pscustomobject]@{ confirmName='DiffVM'; force=$false; deleteFiles=$true }) ''
    if (!$resDiff.deleted -or (Test-Path -LiteralPath $diffDir)) { throw 'diff folder not deleted' }

    'All simulated VM lifecycle checks passed.'
} finally {
    if (Test-Path -LiteralPath $tempRoot) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
