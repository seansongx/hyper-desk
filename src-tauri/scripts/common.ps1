$ErrorActionPreference='Stop'
$WarningPreference='SilentlyContinue'
Set-StrictMode -Version Latest

function Get-NormalizedPath([string]$path) {
    if ([string]::IsNullOrWhiteSpace($path)) { return '' }
    return [IO.Path]::GetFullPath($path).TrimEnd('\')
}

function Invoke-WithLock([string]$lockName, [string]$busyMessage, [scriptblock]$body) {
    $mutex=[Threading.Mutex]::new($false,$lockName)
    $locked=$false
    try {
        if (!$mutex.WaitOne(0)) { throw $busyMessage }
        $locked=$true
        & $body
    } finally {
        if ($locked) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}

# The adapter that switch changes apply to: the connected one, else the one that carries rules.
function Get-EditableAdapter($vm) {
    $adapters=@(Get-VMNetworkAdapter -VM $vm)
    $connected=@($adapters | Where-Object { $_.Connected })
    if ($connected.Count) { return $connected[0] }
    if ($adapters.Count -gt 1) {
        foreach ($nic in $adapters) {
            if (@(Get-VMNetworkAdapterExtendedAcl -VMNetworkAdapter $nic).Count) { return $nic }
        }
    }
    if ($adapters.Count) { return $adapters[0] }
}

function Format-VmSummary($vm) {
    $switches=@(Get-VMNetworkAdapter -VM $vm | ForEach-Object { [string]$_.SwitchName })
    $item=[ordered]@{id=[string]$vm.Id; name=[string]$vm.Name; state=[string]$vm.State; switches=$switches}
    $nic=Get-EditableAdapter $vm
    $item.currentSwitch=if ($null -ne $nic) { [string]$nic.SwitchName } else { '' }
    if ($null -ne $vm.PSObject.Properties['ProcessorCount'] -and $null -ne $vm.ProcessorCount) {
        $item.cpu=[int]$vm.ProcessorCount
    }
    if ($null -ne $vm.PSObject.Properties['MemoryStartup'] -and $null -ne $vm.MemoryStartup) {
        $item.memoryGb=[math]::Round([double]$vm.MemoryStartup / 1GB, 1)
    }
    if ($null -ne $vm.PSObject.Properties['Generation'] -and $null -ne $vm.Generation) {
        $item.generation=[int]$vm.Generation
    }
    if ($null -ne $vm.PSObject.Properties['DynamicMemoryEnabled'] -and $null -ne $vm.DynamicMemoryEnabled) {
        $item.dynamicMemory=[bool]$vm.DynamicMemoryEnabled
    }
    if ($null -ne (Get-Command Get-VMProcessor -ErrorAction SilentlyContinue)) {
        try {
            $proc=Get-VMProcessor -VM $vm
            if ($null -ne $proc -and $null -ne $proc.PSObject.Properties['ExposeVirtualizationExtensions']) {
                $item.nestedVirtualization=[bool]$proc.ExposeVirtualizationExtensions
            }
        } catch {}
    }
    if ($null -ne (Get-Command Get-VMSecurity -ErrorAction SilentlyContinue)) {
        try {
            $sec=Get-VMSecurity -VM $vm
            if ($null -ne $sec -and $null -ne $sec.PSObject.Properties['TpmEnabled']) {
                $item.tpmEnabled=[bool]$sec.TpmEnabled
            }
        } catch {}
    }
    if ($null -ne (Get-Command Get-VMDvdDrive -ErrorAction SilentlyContinue)) {
        try {
            $dvd=Get-VMDvdDrive -VM $vm | Select-Object -First 1
            $item.isoPath=if ($null -ne $dvd -and $null -ne $dvd.Path) { [string]$dvd.Path } else { '' }
        } catch {
            $item.isoPath=''
        }
    }
    return $item
}

function Machines {
    $hasInspect=$null -ne (Get-Command Inspect -ErrorAction SilentlyContinue)
    foreach ($vm in (Get-VM | Sort-Object Name)) {
        $item=Format-VmSummary $vm
        if ($hasInspect) {
            try {
                $inspected=Inspect $vm.Id
                $item.status=[string]$inspected.view.status
                $item.endpoints=@($inspected.view.endpoints)
                $item.restricted=[bool](Test-Restricted $inspected.view)
                $item.spares=@($inspected.view.spares)
            } catch {}
        }
        $item
    }
}
