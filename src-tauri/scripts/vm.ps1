function Get-VhdChain($path) {
    $chain=@()
    $current=[string]$path
    $visited=@{}
    while (![string]::IsNullOrWhiteSpace($current)) {
        $norm=Get-NormalizedPath $current
        $key=$norm.ToLowerInvariant()
        if ($visited.ContainsKey($key)) { break }
        $visited[$key]=$true
        $chain+=$norm
        try {
            $vhd=Get-VHD -Path $current -ErrorAction Stop
            $current=[string]$vhd.ParentPath
        } catch {
            break
        }
    }
    return $chain
}

function Get-ProtectedVhdPaths($excludeVmId) {
    $protected=@{}
    foreach ($other in @(Get-VM)) {
        if ([string]$other.Id -eq [string]$excludeVmId) { continue }
        foreach ($hdd in @(Get-VMHardDiskDrive -VM $other)) {
            $p=[string]$hdd.Path
            if ([string]::IsNullOrWhiteSpace($p)) { continue }
            foreach ($item in @(Get-VhdChain $p)) {
                $protected[$item.ToLowerInvariant()]=$true
            }
        }
    }
    return $protected
}

function Assert-VhdNotRunning([string]$vhdPath) {
    $target=(Get-NormalizedPath $vhdPath).ToLowerInvariant()
    foreach ($vm in @(Get-VM)) {
        if ([string]$vm.State -eq 'Off') { continue }
        foreach ($hdd in @(Get-VMHardDiskDrive -VM $vm)) {
            $p=[string]$hdd.Path
            if ([string]::IsNullOrWhiteSpace($p)) { continue }
            foreach ($item in @(Get-VhdChain $p)) {
                if ($item.ToLowerInvariant() -eq $target) {
                    throw '源虚拟硬盘正被运行中的虚拟机使用，请先关闭源虚拟机'
                }
            }
        }
    }
}

function Host-Info {
    $vmHost=Get-VMHost
    $switches=@(Get-VMSwitch | Sort-Object Name | ForEach-Object {
        [ordered]@{ name=[string]$_.Name; type=[string]$_.SwitchType }
    })
    $suggested=@()
    $seenDirs=@{}
    foreach ($vm in @(Get-VM | Sort-Object Name)) {
        if (![string]::IsNullOrWhiteSpace([string]$vm.Path)) {
            $parent=Split-Path -Parent ([string]$vm.Path)
            if (![string]::IsNullOrWhiteSpace($parent)) {
                $norm=Get-NormalizedPath $parent
                $key=$norm.ToLowerInvariant()
                if (!$seenDirs.ContainsKey($key)) {
                    $seenDirs[$key]=$true
                    $suggested+=$norm
                }
            }
        }
    }
    $hostVmPath=[string]$vmHost.VirtualMachinePath
    if (![string]::IsNullOrWhiteSpace($hostVmPath)) {
        $norm=Get-NormalizedPath $hostVmPath
        $key=$norm.ToLowerInvariant()
        if (!$seenDirs.ContainsKey($key)) {
            $seenDirs[$key]=$true
            $suggested+=$norm
        }
    }
    $defaultPath=if ($suggested.Count -gt 0) { $suggested[0] } else { '' }
    return [ordered]@{
        switches=@($switches)
        defaultPath=$defaultPath
        suggestedPaths=@($suggested)
        maxCpu=[int][Math]::Max(1,[Environment]::ProcessorCount)
        existingVhds=@()
    }
}

function List-Vhds {
    $vhds=@()
    $seenVhds=@{}
    foreach ($vm in @(Get-VM | Sort-Object Name)) {
        foreach ($hdd in @(Get-VMHardDiskDrive -VM $vm)) {
            $p=[string]$hdd.Path
            if (![string]::IsNullOrWhiteSpace($p) -and $p -match '\.vhdx$') {
                $norm=Get-NormalizedPath $p
                $key=$norm.ToLowerInvariant()
                if (!$seenVhds.ContainsKey($key)) {
                    $seenVhds[$key]=$true
                    $vhds+=$norm
                }
            }
        }
    }
    return @($vhds | Sort-Object)
}

function Create-VM($spec) {
    $name=([string]$spec.name).Trim()
    if ($name.Length -lt 1 -or $name.Length -gt 64 -or $name -match '[\\/:*?"<>|]' -or $name.EndsWith('.')) {
        throw '虚拟机名称无效（1-64 个字符，不能包含特殊路径字符）'
    }
    $generation=[int]$spec.generation
    if ($generation -notin @(1,2)) { throw '虚拟机代数必须为 1 或 2' }
    $cpu=[int]$spec.cpu
    if ($cpu -lt 1 -or $cpu -gt 64) { throw 'CPU 核心数必须在 1-64 之间' }
    $memoryGb=[int]$spec.memoryGb
    if ($memoryGb -lt 1 -or $memoryGb -gt 256) { throw '内存大小必须在 1-256 GB 之间' }
    $diskMode=[string]$spec.diskMode
    if ($diskMode -notin @('blank','copy','diff')) { throw '无效的磁盘模式' }
    $basePath=([string]$spec.basePath).Trim()
    if ([string]::IsNullOrWhiteSpace($basePath) -or ![IO.Path]::IsPathRooted($basePath)) {
        throw '保存目录必须是绝对路径'
    }
    $switchName=([string]$spec.switchName).Trim()
    $sourceVhd=([string]$spec.sourceVhd).Trim()
    $isoPath=([string]$spec.isoPath).Trim()
    $diskGb=[int]$spec.diskGb
    $nestedVirtualization=if ($null -ne $spec.PSObject.Properties['nestedVirtualization']) { [bool]$spec.nestedVirtualization } else { $false }
    $dynamicMemory=if ($nestedVirtualization) { $false } else { [bool]$spec.dynamicMemory }
    $tpmEnabled=if ($generation -ne 2) { $false } elseif ($null -ne $spec.PSObject.Properties['tpmEnabled']) { [bool]$spec.tpmEnabled } else { $true }

    Invoke-WithLock 'Global\HyperDesk-Create' '另一台虚拟机正在创建中' {
        foreach ($existing in @(Get-VM)) {
            if ([string]$existing.Name -ieq $name) { throw '已存在同名虚拟机' }
        }
        if ($switchName) {
            $sw=@(Get-VMSwitch | Where-Object { [string]$_.Name -ceq $switchName })
            if (!$sw.Count) { throw '指定的虚拟交换机不存在' }
        }
        $vmDir=Join-Path $basePath $name
        $vhdDir=Join-Path $vmDir 'Virtual Hard Disks'
        $vhdPath=Join-Path $vhdDir "$name.vhdx"
        if (Test-Path -LiteralPath $vhdPath) {
            throw '目标虚拟硬盘文件已存在，请更换名称或目录'
        }
        if ($diskMode -eq 'blank') {
            if ($diskGb -lt 10 -or $diskGb -gt 4096) { throw '磁盘大小必须在 10-4096 GB 之间' }
            if ($isoPath) {
                if (!$isoPath.ToLowerInvariant().EndsWith('.iso') -or !(Test-Path -LiteralPath $isoPath -PathType Leaf)) {
                    throw '指定的 ISO 文件不存在或格式不正确'
                }
            }
        } else {
            if (!$sourceVhd -or !$sourceVhd.ToLowerInvariant().EndsWith('.vhdx') -or !(Test-Path -LiteralPath $sourceVhd -PathType Leaf)) {
                throw '指定的源 VHDX 文件不存在或格式不正确'
            }
            Assert-VhdNotRunning $sourceVhd
        }

        $createdVm=$null
        $createdVhd=$null
        try {
            New-Item -ItemType Directory -Path $vhdDir -Force | Out-Null
            if ($diskMode -eq 'blank') {
                New-VHD -Path $vhdPath -SizeBytes ([int64]$diskGb * 1GB) -Dynamic | Out-Null
            } elseif ($diskMode -eq 'copy') {
                Copy-Item -LiteralPath $sourceVhd -Destination $vhdPath
            } else {
                New-VHD -Path $vhdPath -ParentPath $sourceVhd -Differencing | Out-Null
            }
            $createdVhd=$vhdPath

            $params=@{
                Name=$name
                Generation=$generation
                MemoryStartupBytes=([int64]$memoryGb * 1GB)
                Path=$basePath
                VHDPath=$vhdPath
            }
            if ($switchName) { $params.SwitchName=$switchName }
            $createdVm=New-VM @params

            Set-VMProcessor -VM $createdVm -Count $cpu -ExposeVirtualizationExtensions $nestedVirtualization
            if ($dynamicMemory) {
                Set-VMMemory -VM $createdVm -DynamicMemoryEnabled $true -MinimumBytes ([int64][Math]::Min($memoryGb,2) * 1GB) -MaximumBytes ([int64]$memoryGb * 1GB)
            } else {
                Set-VMMemory -VM $createdVm -DynamicMemoryEnabled $false
            }
            if ($generation -eq 2 -and $tpmEnabled) {
                Set-VMKeyProtector -VM $createdVm -NewLocalKeyProtector | Out-Null
                Enable-VMTPM -VM $createdVm | Out-Null
            }
            if ($diskMode -eq 'blank' -and $isoPath) {
                Add-VMDvdDrive -VM $createdVm -Path $isoPath | Out-Null
                if ($generation -eq 2) {
                    $dvd=Get-VMDvdDrive -VM $createdVm | Select-Object -First 1
                    if ($null -ne $dvd) { Set-VMFirmware -VM $createdVm -FirstBootDevice $dvd }
                }
            }
            return (Format-VmSummary $createdVm)
        } catch {
            $why=$_.Exception.Message
            if ($null -ne $createdVm) {
                try { Remove-VM -VM $createdVm -Force } catch {}
            }
            if ($null -ne $createdVhd -and (Test-Path -LiteralPath $createdVhd)) {
                try { Remove-Item -LiteralPath $createdVhd -Force } catch {}
            }
            throw "创建虚拟机失败：$why"
        }
    }
}

function Inspect-Delete($id) {
    $vm=Get-VM -Id ([guid]$id)
    $protected=Get-ProtectedVhdPaths $vm.Id
    $disks=@()
    foreach ($hdd in @(Get-VMHardDiskDrive -VM $vm)) {
        $p=[string]$hdd.Path
        if ([string]::IsNullOrWhiteSpace($p)) { continue }
        $norm=Get-NormalizedPath $p
        $disks+=[ordered]@{
            path=$norm
            shared=[bool]$protected.ContainsKey($norm.ToLowerInvariant())
        }
    }
    $snaps=@(Get-VMSnapshot -VM $vm).Count
    return [ordered]@{
        id=[string]$vm.Id
        name=[string]$vm.Name
        state=[string]$vm.State
        path=[string]$vm.Path
        snapshotsCount=$snaps
        disks=@($disks)
    }
}

function Delete-VM($id,$spec) {
    Invoke-WithLock "Global\HyperDesk-$id" '此虚拟机正在执行其他操作' {
        $vm=Get-VM -Id ([guid]$id)
        if (([string]$spec.confirmName) -cne ([string]$vm.Name)) {
            throw '虚拟机名称不匹配，已取消删除'
        }
        if ([string]$vm.State -ne 'Off') {
            if (![bool]$spec.force) {
                throw '虚拟机当前未关机，请先关机或勾选强制关闭后删除'
            }
            Stop-VM -VM $vm -TurnOff -Force
        }
        $vmId=[string]$vm.Id
        $vmName=[string]$vm.Name
        $vmPath=[string]$vm.Path
        $protected=Get-ProtectedVhdPaths $vmId
        $diskPaths=@(Get-VMHardDiskDrive -VM $vm | ForEach-Object { [string]$_.Path } | Where-Object { ![string]::IsNullOrWhiteSpace($_) })
        Remove-VM -VM $vm -Force

        $deletedFiles=@()
        $skippedFiles=@()
        if ([bool]$spec.deleteFiles) {
            foreach ($dp in $diskPaths) {
                $norm=Get-NormalizedPath $dp
                if ($protected.ContainsKey($norm.ToLowerInvariant())) {
                    $skippedFiles+=$norm
                } elseif (Test-Path -LiteralPath $norm -PathType Leaf) {
                    Remove-Item -LiteralPath $norm -Force
                    $deletedFiles+=$norm
                }
            }
            if (![string]::IsNullOrWhiteSpace($vmPath) -and (Test-Path -LiteralPath $vmPath -PathType Container)) {
                $fullVmDir=Get-NormalizedPath $vmPath
                $root=(Get-NormalizedPath ([IO.Path]::GetPathRoot($fullVmDir)))
                $vmHost=Get-VMHost
                $hostVmDir=Get-NormalizedPath ([string]$vmHost.VirtualMachinePath)
                $hostVhdDir=Get-NormalizedPath ([string]$vmHost.VirtualHardDiskPath)
                $safeDir=($fullVmDir -ine $root) -and
                    ($fullVmDir -ine $hostVmDir) -and
                    ($fullVmDir -ine $hostVhdDir) -and
                    (([IO.Path]::GetFileName($fullVmDir)) -ieq $vmName)
                if ($safeDir) {
                    $prefix=($fullVmDir + '\').ToLowerInvariant()
                    foreach ($other in @(Get-VM)) {
                        $otherPath=(Get-NormalizedPath ([string]$other.Path)).ToLowerInvariant()
                        if ($otherPath -and ($otherPath -eq $fullVmDir.ToLowerInvariant() -or $otherPath.StartsWith($prefix))) {
                            $safeDir=$false
                            break
                        }
                        foreach ($hdd in @(Get-VMHardDiskDrive -VM $other)) {
                            $op=(Get-NormalizedPath ([string]$hdd.Path)).ToLowerInvariant()
                            if ($op -and $op.StartsWith($prefix)) {
                                $safeDir=$false
                                break
                            }
                        }
                        if (!$safeDir) { break }
                    }
                    if ($safeDir) {
                        foreach ($pk in $protected.Keys) {
                            if ($pk.StartsWith($prefix)) {
                                $safeDir=$false
                                break
                            }
                        }
                    }
                }
                if ($safeDir) {
                    Remove-Item -LiteralPath $fullVmDir -Recurse -Force
                    $deletedFiles+=$fullVmDir
                }
            }
        }
        return [ordered]@{
            deleted=$true
            name=$vmName
            deletedFiles=@($deletedFiles)
            skippedFiles=@($skippedFiles)
        }
    }
}

function Open-VmConsole([string]$vmName, [string]$vmId) {
    $exe=Join-Path $env:SystemRoot 'System32\vmconnect.exe'
    if (!(Test-Path -LiteralPath $exe -PathType Leaf)) {
        throw '未找到 Hyper-V 虚拟机连接工具（vmconnect.exe）'
    }
    $safeName=$vmName.Replace('"', '\"')
    $argStr='localhost "' + $safeName + '" -G ' + $vmId

    # Primary: launch via Task Scheduler so vmconnect.exe runs under svchost.exe,
    # completely detached from our app's process tree and Job Objects.
    try {
        $isAdmin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        $svc=New-Object -ComObject Schedule.Service
        $svc.Connect()
        $folder=$svc.GetFolder('\')
        $def=$svc.NewTask(0)
        $def.Principal.LogonType=3
        $def.Principal.RunLevel=if ($isAdmin) { 1 } else { 0 }
        $def.Settings.Enabled=$true
        $def.Settings.AllowDemandStart=$true
        $def.Settings.DisallowStartIfOnBatteries=$false
        $def.Settings.StopIfGoingOnBatteries=$false
        $def.Settings.ExecutionTimeLimit='PT0S'
        $def.Settings.MultipleInstances=0
        $action=$def.Actions.Create(0)
        $action.Path=$exe
        $action.Arguments=$argStr
        $taskName='HyperDesk-Console-' + [guid]::NewGuid().ToString('N')
        $reg=$null
        try {
            $reg=$folder.RegisterTaskDefinition($taskName,$def,6,$null,$null,3,$null)
            $null=$reg.Run($null)
            for ($i=0; $i -lt 15; $i++) {
                Start-Sleep -Milliseconds 50
                if ($reg.State -eq 4) { break }
            }
            return
        } finally {
            try { $folder.DeleteTask($taskName,0) } catch {}
        }
    } catch {}

    # Fallback: spawn detached process attempting CREATE_BREAKAWAY_FROM_JOB.
    try {
        if ($null -eq [type]::GetType('HyperDesk.DetachedLauncher')) {
            Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace HyperDesk {
    public static class DetachedLauncher {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct STARTUPINFO {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
            public short wShowWindow, cbReserved2;
            public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
        }
        [StructLayout(LayoutKind.Sequential)]
        public struct PROCESS_INFORMATION {
            public IntPtr hProcess, hThread;
            public int dwProcessId, dwThreadId;
        }
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CreateProcess(
            string lpApplicationName,
            string lpCommandLine,
            IntPtr lpProcessAttributes,
            IntPtr lpThreadAttributes,
            bool bInheritHandles,
            uint dwCreationFlags,
            IntPtr lpEnvironment,
            string lpCurrentDirectory,
            ref STARTUPINFO lpStartupInfo,
            out PROCESS_INFORMATION lpProcessInformation);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);
        public static bool Start(string exe, string args) {
            var si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            si.dwFlags = 0x00000001; // STARTF_USESHOWWINDOW
            si.wShowWindow = 1;      // SW_SHOWNORMAL
            var cmd = "\"" + exe + "\" " + args;
            PROCESS_INFORMATION pi;
            uint flags = 0x01000208u; // CREATE_BREAKAWAY_FROM_JOB | CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS
            bool ok = CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, false, flags, IntPtr.Zero, null, ref si, out pi);
            if (!ok) {
                flags = 0x00000208u; // CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS
                ok = CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, false, flags, IntPtr.Zero, null, ref si, out pi);
            }
            if (!ok) return false;
            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
            return true;
        }
    }
}
'@
        }
        if ([HyperDesk.DetachedLauncher]::Start($exe,$argStr)) { return }
    } catch {}

    Start-Process -FilePath $exe -ArgumentList $argStr | Out-Null
}

function Connect-VM($id) {
    $vm=Get-VM -Id ([guid]$id)
    Open-VmConsole ([string]$vm.Name) ([string]$vm.Id)
    return (Format-VmSummary $vm)
}

function Power-VM($id,$spec) {
    Invoke-WithLock "Global\HyperDesk-$id" '此虚拟机正在执行其他操作' {
        $vm=Get-VM -Id ([guid]$id)
        $action=[string]$spec.action
        switch ($action) {
            'start' {
                if ([string]$vm.State -ne 'Running' -and (Test-RequireRestricted $spec) -and !(Test-Restricted (Inspect $id).view)) {
                    throw '已阻止启动：这台虚拟机原本限制了出站 IP，但现在的网卡没有完整的限制规则，启动后可能直接联网。请先在「出站 IP」重新启用限制'
                }
                if ([string]$vm.State -ne 'Running') { Start-VM -VM $vm | Out-Null }
                try { Open-VmConsole ([string]$vm.Name) ([string]$vm.Id) } catch {}
            }
            'shutdown' {
                if ([string]$vm.State -eq 'Running') { Stop-VM -VM $vm -Force | Out-Null }
            }
            'turnoff' {
                if ([string]$vm.State -ne 'Off') { Stop-VM -VM $vm -TurnOff -Force | Out-Null }
            }
            default { throw '无效电源操作' }
        }
        $vm=Get-VM -Id ([guid]$id)
        return (Format-VmSummary $vm)
    }
}

function Set-NestedVirt($id,$spec) {
    Invoke-WithLock "Global\HyperDesk-$id" '此虚拟机正在执行其他操作' {
        $vm=Get-VM -Id ([guid]$id)
        if ([string]$vm.State -ne 'Off') {
            throw '修改嵌套虚拟化前请先关闭虚拟机'
        }
        $enabled=[bool]$spec.enabled
        Set-VMProcessor -VM $vm -ExposeVirtualizationExtensions $enabled
        if ($enabled -and [bool]$vm.DynamicMemoryEnabled) {
            Set-VMMemory -VM $vm -DynamicMemoryEnabled $false
        }
        $vm=Get-VM -Id ([guid]$id)
        return (Format-VmSummary $vm)
    }
}

function Set-Tpm($id,$spec) {
    Invoke-WithLock "Global\HyperDesk-$id" '此虚拟机正在执行其他操作' {
        $vm=Get-VM -Id ([guid]$id)
        if ([int]$vm.Generation -ne 2) {
            throw '只有第 2 代虚拟机支持 TPM 2.0'
        }
        if ([string]$vm.State -ne 'Off') {
            throw '修改 TPM 2.0 前请先关闭虚拟机'
        }
        $enabled=[bool]$spec.enabled
        if ($enabled) {
            try {
                Enable-VMTPM -VM $vm | Out-Null
            } catch {
                Set-VMKeyProtector -VM $vm -NewLocalKeyProtector | Out-Null
                Enable-VMTPM -VM $vm | Out-Null
            }
        } else {
            Disable-VMTPM -VM $vm | Out-Null
        }
        $vm=Get-VM -Id ([guid]$id)
        return (Format-VmSummary $vm)
    }
}

function Update-VM($id,$spec) {
    Invoke-WithLock "Global\HyperDesk-$id" '此虚拟机正在执行其他操作' {
        $vm=Get-VM -Id ([guid]$id)
        $name=([string]$spec.name).Trim()
        if ($name.Length -lt 1 -or $name.Length -gt 64 -or $name -match '[\\/:*?"<>|]' -or $name.EndsWith('.')) {
            throw '虚拟机名称无效（1-64 个字符，不能包含特殊路径字符）'
        }
        $cpu=[int]$spec.cpu
        if ($cpu -lt 1 -or $cpu -gt 64) { throw 'CPU 核心数必须在 1-64 之间' }
        $memoryGb=[int]$spec.memoryGb
        if ($memoryGb -lt 1 -or $memoryGb -gt 256) { throw '内存大小必须在 1-256 GB 之间' }
        $nestedVirtualization=if ($null -ne $spec.PSObject.Properties['nestedVirtualization']) { [bool]$spec.nestedVirtualization } else { $false }
        $dynamicMemory=if ($nestedVirtualization) { $false } else { [bool]$spec.dynamicMemory }
        $tpmEnabled=if ([int]$vm.Generation -ne 2) { $false } elseif ($null -ne $spec.PSObject.Properties['tpmEnabled']) { [bool]$spec.tpmEnabled } else { $false }
        $switchName=([string]$spec.switchName).Trim()
        $isoPath=([string]$spec.isoPath).Trim()

        $curCpu=[int]$vm.ProcessorCount
        $curMemGb=[int][Math]::Max(1,[Math]::Round([double]$vm.MemoryStartup / 1GB))
        $curDyn=[bool]$vm.DynamicMemoryEnabled
        $curNested=[bool](Get-VMProcessor -VM $vm).ExposeVirtualizationExtensions
        $curTpm=if ([int]$vm.Generation -eq 2) { [bool](Get-VMSecurity -VM $vm).TpmEnabled } else { $false }

        $hardwareChanged=($name -cne [string]$vm.Name) -or
            ($cpu -ne $curCpu) -or
            ($memoryGb -ne $curMemGb) -or
            ($dynamicMemory -ne $curDyn) -or
            ($nestedVirtualization -ne $curNested) -or
            (([int]$vm.Generation -eq 2) -and ($tpmEnabled -ne $curTpm))

        if ([string]$vm.State -ne 'Off' -and $hardwareChanged) {
            throw '虚拟机运行中，仅支持修改虚拟交换机和 ISO 镜像；修改名称、CPU、内存、嵌套虚拟化或 TPM 2.0 请先关机'
        }

        if ($name -ine [string]$vm.Name) {
            foreach ($other in @(Get-VM)) {
                if ([string]$other.Id -ne [string]$vm.Id -and [string]$other.Name -ieq $name) {
                    throw '已存在同名虚拟机'
                }
            }
        }
        if ($switchName) {
            $sw=@(Get-VMSwitch | Where-Object { [string]$_.Name -ceq $switchName })
            if (!$sw.Count) { throw '指定的虚拟交换机不存在' }
        }
        if ($isoPath) {
            if (!$isoPath.ToLowerInvariant().EndsWith('.iso') -or !(Test-Path -LiteralPath $isoPath -PathType Leaf)) {
                throw '指定的 ISO 文件不存在或格式不正确'
            }
        }
        $nic=Get-EditableAdapter $vm
        $curSwitch=if ($null -ne $nic) { [string]$nic.SwitchName } else { '' }
        if ($switchName -cne $curSwitch) {
            if (@(Get-VMNetworkAdapter -VM $vm | Where-Object { $_.Connected }).Count -gt 1) {
                throw '该虚拟机有多块已连接的网卡，无法确定要修改哪一块，请在 Hyper-V 管理器中切换'
            }
            if ($switchName) { Assert-SafeConnect $vm $nic (Test-RequireRestricted $spec) }
        }

        if ($name -cne [string]$vm.Name) {
            Rename-VM -VM $vm -NewName $name
            $vm=Get-VM -Id ([guid]$id)
        }
        if ($cpu -ne $curCpu -or $nestedVirtualization -ne $curNested) {
            Set-VMProcessor -VM $vm -Count $cpu -ExposeVirtualizationExtensions $nestedVirtualization
        }
        if ($memoryGb -ne $curMemGb -or $dynamicMemory -ne $curDyn) {
            $startupBytes=[int64]$memoryGb * 1GB
            if ($dynamicMemory) {
                Set-VMMemory -VM $vm -DynamicMemoryEnabled $true -StartupBytes $startupBytes -MinimumBytes ([int64][Math]::Min($memoryGb,2) * 1GB) -MaximumBytes $startupBytes
            } else {
                Set-VMMemory -VM $vm -DynamicMemoryEnabled $false -StartupBytes $startupBytes
            }
        }
        if ([int]$vm.Generation -eq 2 -and $tpmEnabled -ne $curTpm) {
            if ($tpmEnabled) {
                try {
                    Enable-VMTPM -VM $vm | Out-Null
                } catch {
                    Set-VMKeyProtector -VM $vm -NewLocalKeyProtector | Out-Null
                    Enable-VMTPM -VM $vm | Out-Null
                }
            } else {
                Disable-VMTPM -VM $vm | Out-Null
            }
        }

        if ($switchName -cne $curSwitch) {
            if ($switchName) {
                if ($null -ne $nic) {
                    Connect-VMNetworkAdapter -VMNetworkAdapter $nic -SwitchName $switchName
                } else {
                    Add-VMNetworkAdapter -VM $vm -SwitchName $switchName | Out-Null
                }
            } elseif ($null -ne $nic) {
                Disconnect-VMNetworkAdapter -VMNetworkAdapter $nic
            }
        }

        $dvd=Get-VMDvdDrive -VM $vm | Select-Object -First 1
        $curIso=if ($null -ne $dvd -and $null -ne $dvd.Path) { [string]$dvd.Path } else { '' }
        if ($isoPath -ine $curIso) {
            if ($isoPath) {
                if ($null -ne $dvd) {
                    Set-VMDvdDrive -VMDvdDrive $dvd -Path $isoPath | Out-Null
                } else {
                    if ([string]$vm.State -ne 'Off' -and [int]$vm.Generation -eq 1) {
                        throw '第 1 代虚拟机首次添加光驱前请先关机'
                    }
                    Add-VMDvdDrive -VM $vm -Path $isoPath | Out-Null
                }
            } elseif ($null -ne $dvd -and ![string]::IsNullOrWhiteSpace($curIso)) {
                Set-VMDvdDrive -VMDvdDrive $dvd -Path $null | Out-Null
            }
        }

        $vm=Get-VM -Id ([guid]$id)
        return (Format-VmSummary $vm)
    }
}
