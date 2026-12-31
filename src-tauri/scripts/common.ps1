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

function Machines {
    foreach ($vm in (Get-VM | Sort-Object Name)) {
        $switches=@(Get-VMNetworkAdapter -VM $vm | ForEach-Object { [string]$_.SwitchName })
        @{id=[string]$vm.Id; name=$vm.Name; state=[string]$vm.State; switches=$switches}
    }
}
