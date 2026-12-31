function Run-Guard($op,$id,$payload,$expected) {
    switch ($op) {
        'list' { return ,@(Machines) }
        'host_info' { return (Host-Info) }
        'list_vhds' { return ,@(List-Vhds) }
        'create_vm' { return (Create-VM $payload) }
        'inspect_delete' { return (Inspect-Delete $id) }
        'delete_vm' { return (Delete-VM $id $payload) }
        'power_vm' { return (Power-VM $id $payload) }
        'connect_vm' { return (Connect-VM $id) }
        'set_nested_virt' { return (Set-NestedVirt $id $payload) }
        'set_tpm' { return (Set-Tpm $id $payload) }
        'update_vm' { return (Update-VM $id $payload) }
        'read' { return (Inspect $id).view }
        'preview' {
            $s=Inspect $id
            if ($s.view.status -eq 'check') { throw $s.view.reason }
            $parsed=Parse-AclPayload $payload
            $items=@($parsed.items)
            $allowDhcp=[bool]$parsed.allowDhcp
            if (!$items.Count) { throw '请至少添加一个代理节点' }
            $want=@($items | ForEach-Object { $_.ep })
            if ((@($want | Select-Object -Unique)).Count -ne $want.Count) { throw '存在重复的代理节点' }
            $missingDhcp=@(if ($allowDhcp) { Get-MissingDhcpSpecs $s })
            if ($s.view.status -eq 'protected' -and ($want -join ',') -eq ($s.view.endpoints -join ',') -and !$missingDhcp.Count) {
                throw '目标节点列表与当前白名单一致'
            }
            return @{view=$s.view; hash=Fingerprint $s}
        }
        'preview_clear' {
            $s=Inspect $id
            if ($null -eq $s.nic) { throw $s.view.reason }
            if (!$s.all.Count) { throw '当前已处于完全开放状态' }
            return @{view=$s.view; hash=Fingerprint $s}
        }
        'apply' {
            return (Invoke-WithLock "Global\HyperDesk-$id" '此虚拟机正在写入' { Change $id $payload $expected })
        }
        'clear' {
            return (Invoke-WithLock "Global\HyperDesk-$id" '此虚拟机正在写入' { Clear-Rules $id $expected })
        }
        default { throw '无效操作' }
    }
}
