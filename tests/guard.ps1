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

# --- VM lifecycle simulation ---
$tempRoot=Join-Path ([IO.Path]::GetTempPath()) ("vmpg-test-" + [guid]::NewGuid().ToString('N'))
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
        $obj=[pscustomobject]@{ Id=$newId; Name=$Name; State='Off'; Path=$vmPath; Generation=$Generation; MemoryStartup=$MemoryStartupBytes; ProcessorCount=1; DynamicMemoryEnabled=$false }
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
    function Set-VMProcessor($VM,[int]$Count) { $VM.ProcessorCount=$Count }
    function Set-VMMemory($VM,[bool]$DynamicMemoryEnabled,[int64]$MinimumBytes=0,[int64]$MaximumBytes=0) { $VM.DynamicMemoryEnabled=$DynamicMemoryEnabled }
    function Add-VMDvdDrive($VM,[string]$Path) { $script:dvds[[string]$VM.Id]=[pscustomobject]@{ Path=$Path } }
    function Get-VMDvdDrive($VM) { if ($script:dvds.ContainsKey([string]$VM.Id)) { $script:dvds[[string]$VM.Id] } }
    function Set-VMFirmware($VM,$FirstBootDevice) {}
    function Get-VMSnapshot($VM) { if ($script:snaps.ContainsKey([string]$VM.Id)) { $script:snaps[[string]$VM.Id] } }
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
    $baseVhd=Join-Path (Join-Path (Join-Path $baseDir 'BaseVM') 'Virtual Hard Disks') 'BaseVM.vhdx'
    if (!(Test-Path -LiteralPath $baseVhd)) { throw 'blank vhd missing' }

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

    # Power controls
    $started=Run-Guard power_vm $vm1.id ([pscustomobject]@{ action='start' }) ''
    if ($started.state -ne 'Running') { throw 'start failed' }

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

    # Create copy and diff VMs
    $vmCopy=Run-Guard create_vm ([guid]::Empty) ([pscustomobject]@{
        name='CopyVM'; generation=2; cpu=2; memoryGb=4; dynamicMemory=$true
        switchName='Default Switch'; basePath=$baseDir; diskMode='copy'; diskGb=40
        sourceVhd=$baseVhd; isoPath=''
    }) ''
    $vmDiff=Run-Guard create_vm ([guid]::Empty) ([pscustomobject]@{
        name='DiffVM'; generation=2; cpu=2; memoryGb=4; dynamicMemory=$false
        switchName='Default Switch'; basePath=$baseDir; diskMode='diff'; diskGb=40
        sourceVhd=$baseVhd; isoPath=''
    }) ''
    if ($vmCopy.name -ne 'CopyVM' -or $vmDiff.name -ne 'DiffVM') { throw 'copy/diff failed' }

    # inspect_delete marks parent VHDX as shared
    $delBase=Run-Guard inspect_delete $vm1.id @{} ''
    if (!$delBase.disks[0].shared) { throw 'parent disk not marked shared' }

    # Reject delete with wrong confirm name
    $badName=$false
    try {
        $null=Run-Guard delete_vm $vmCopy.id ([pscustomobject]@{ confirmName='Wrong'; force=$false; deleteFiles=$false }) ''
    } catch { $badName=$true }
    if (!$badName) { throw 'accepted wrong confirmName' }

    # Reject delete of running VM without force
    $null=Run-Guard power_vm $vmCopy.id ([pscustomobject]@{ action='start' }) ''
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
