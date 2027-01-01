function Read-Network($id) {
    $vm=Get-VM -Id ([guid]$id)
    foreach ($nic in (Get-VMNetworkAdapter -VM $vm | Sort-Object Id)) {
        $rules=@(Get-VMNetworkAdapterExtendedAcl -VMNetworkAdapter $nic | Sort-Object Direction,Weight -Descending)
        $rows=@($rules | ForEach-Object {
            [ordered]@{
                direction=[string]$_.Direction; action=[string]$_.Action; weight=[int]$_.Weight
                local=[string]$_.LocalIPAddress; lp=[string]$_.LocalPort
                remote=[string]$_.RemoteIPAddress; port=[string]$_.RemotePort
                protocol=[string]$_.Protocol; stateful=[bool]$_.Stateful
                timeout=[int]$_.IdleSessionTimeout; isolation=[int]$_.IsolationID
            }
        })
        $basic=@(Get-VMNetworkAdapterAcl -VMNetworkAdapter $nic | Select-Object Action,Direction,LocalAddress,RemoteAddress)
        $view=[ordered]@{id=[string]$nic.Id; name=$nic.Name; switch=[string]$nic.SwitchName
            switchId=[string]$nic.SwitchId; connected=[bool]$nic.Connected; rules=$rows; basic=$basic}
        @{nic=$nic; rules=$rules; view=$view}
    }
}

function Any($x) { $x -in @('','*','Any') }

function Get-NormalizedDhcpRemote([string]$remote) {
    if ([string]::IsNullOrWhiteSpace($remote)) { return '' }
    $r=$remote.Trim()
    if ($r -in @('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','255.255.255.255/32')) {
        return $r
    }
    if ($r -notmatch '^(\d{1,3}\.){3}\d{1,3}(/32)?$') { return '' }
    $ip=$r.Split('/')[0]
    $octets=$ip.Split('.')
    foreach ($o in $octets) {
        if ([int]$o -gt 255) { return '' }
    }
    if ($ip -match '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|255\.255\.255\.255$)') {
        return "$ip/32"
    }
    return ''
}

function Get-DesiredDhcpSpecs {
    @(
        @{ direction='Outbound'; remote='255.255.255.255/32' }
        @{ direction='Outbound'; remote='10.0.0.0/8' }
        @{ direction='Outbound'; remote='172.16.0.0/12' }
        @{ direction='Outbound'; remote='192.168.0.0/16' }
        @{ direction='Inbound';  remote='10.0.0.0/8' }
        @{ direction='Inbound';  remote='172.16.0.0/12' }
        @{ direction='Inbound';  remote='192.168.0.0/16' }
    )
}

function Get-MissingDhcpSpecs($s) {
    if ($null -eq $s.nic) { return @() }
    $existing=@{}
    foreach ($d in @($s.dhcp)) {
        $existing["$($d.direction)/$($d.remote)"]=$true
    }
    $missing=@()
    foreach ($item in (Get-DesiredDhcpSpecs)) {
        if (!$existing.ContainsKey("$($item.direction)/$($item.remote)")) {
            $missing+=$item
        }
    }
    return @($missing)
}

# Evaluates the rules of one adapter, connected or not.
function Assess-Adapter($a) {
    $v=[ordered]@{adapters=@(); spares=@(); status='check'; endpoints=@(); dhcp=$false; dhcpComplete=$false; dhcpCount=0; reason='需要恰好一块已连接的网卡'}
    $s=@{view=$v; proxy=@(); dhcp=@(); all=@(); nic=$null; base=0}
    if ($null -eq $a) { return $s }
    $s.nic=$a.nic
    $s.all=@($a.rules)
    $v.reason='网卡信息不完整或存在普通 ACL'
    if (!$a.view.id -or ($a.view.connected -and !$a.view.switchId) -or $a.view.basic.Count) { return $s }
    if (!$a.rules.Count) { $v.status='open'; $v.reason='当前网卡没有访问控制规则'; return $s }
    $v.reason='存在无法安全接管的规则，请检查方向、权重、协议和地址范围'
    $seen=@{}; $deny=@{}; $modes=@{}; $lowest=65536; $dhcp=0
    for ($i=0; $i -lt $a.rules.Count; $i++) {
        $r=$a.view.rules[$i]
        $key="$($r.direction)/$($r.weight)"
        if ($seen[$key] -or $r.isolation -ne 0 -or $r.direction -notin @('Inbound','Outbound') -or !(Any $r.local)) { return $s }
        $seen[$key]=$true
        if ($r.action -eq 'Deny') {
            if ($r.stateful -or !(Any $r.lp) -or !(Any $r.port) -or $r.protocol -notin @('','*','Any','256')) { return $s }
            $families=switch ($r.remote) {
                '0.0.0.0/0' { '4' }
                '::/0' { '6' }
                default { if (Any $r.remote) { '4'; '6' } else { return $s } }
            }
            foreach ($family in $families) {
                $k=$r.direction+$family
                if ($deny[$k]) { return $s }
                $deny[$k]=$true
            }
            $s.base=[Math]::Max($s.base,$r.weight)
            continue
        }
        if ($r.action -ne 'Allow') { return $s }
        $lowest=[Math]::Min($lowest,$r.weight)
        $dhcpRemote=if ($r.protocol -in @('UDP','17') -and $r.lp -eq '68' -and $r.port -eq '67') {
            Get-NormalizedDhcpRemote $r.remote
        } else { '' }
        if ($dhcpRemote) {
            $dhcp++
            $s.dhcp += @{ direction=$r.direction; remote=$dhcpRemote }
            continue
        }
        if ($r.remote -notmatch '^(\d{1,3}\.){3}\d{1,3}(/32)?$') { return $s }
        $ip=$r.remote.Split('/')[0]
        if ($r.direction -ne 'Outbound' -or !$r.stateful -or !(Any $r.lp)) { return $s }
        if (Any $r.port) { $ep=$ip }
        elseif ($r.port -match '^[1-9]\d{0,4}$' -and [int]$r.port -le 65535) { $ep=$ip+':'+$r.port }
        else { return $s }
        $mode=switch ($r.protocol) { 'TCP' {'TCP'} '6' {'TCP'} 'UDP' {'UDP'} '17' {'UDP'} default {return $s} }
        if (!$modes.ContainsKey($ep)) { $modes[$ep]=@{} }
        if ($modes[$ep][$mode]) { return $s }
        $modes[$ep][$mode]=$true
        $s.proxy += $a.rules[$i]
    }
    $v.dhcp=($dhcp -gt 0)
    $v.dhcpComplete=(@(Get-MissingDhcpSpecs $s).Count -eq 0)
    $v.dhcpCount=$dhcp
    if ($deny.Count -eq 0 -and $modes.Count -eq 0 -and $dhcp -gt 0) {
        $v.status='open'
        $v.reason='当前仅有 DHCP 规则，未启用默认拒绝'
        return $s
    }
    $v.reason='默认拒绝未覆盖双向 IPv4 和 IPv6，或权重冲突'
    if ($deny.Count -ne 4 -or $lowest -le $s.base) { return $s }
    $complete=$true
    foreach ($ep in $modes.Keys) {
        if ($modes[$ep].Count -ne 2) { $complete=$false; break }
    }
    $eps=@($modes.Keys | Sort-Object)
    if ($eps.Count -gt 0 -and $complete) {
        $v.endpoints=$eps
        $v.status='protected'
        $v.reason='已核对默认拒绝和有状态 TCP / UDP 放行'
    } elseif (!$eps.Count) {
        $v.status='blocked'
        $v.reason='默认拒绝已生效，尚无代理放行项'
    } else {
        $v.reason='代理放行不完整，请人工核对'
    }
    return $s
}

function Test-Denied($a) { (Assess-Adapter $a).view.status -in @('protected','blocked') }

function Inspect($id) {
    $all=@(Read-Network $id)
    $active=@($all | Where-Object { $_.view.connected })
    $s=Assess-Adapter $(if ($active.Count -eq 1) { $active[0] } else { $null })
    $s.view.adapters=@($all | ForEach-Object { $_.view })
    $s.view.spares=@($all | Where-Object { !$_.view.connected -and !(Test-Denied $_) } | ForEach-Object { [string]$_.view.name })
    return $s
}

# True when the VM has no adapter that could reach the network directly.
function Test-Restricted($view) {
    if ($view.status -in @('protected','blocked')) { return $true }
    return @($view.adapters | Where-Object { $_.connected }).Count -eq 0
}

function Test-RequireRestricted($spec) {
    $null -ne $spec.PSObject.Properties['requireRestricted'] -and [bool]$spec.requireRestricted
}

# Refuses to connect an adapter that would bypass an existing restriction.
function Assert-SafeConnect($vm,$nic,[bool]$required) {
    $nicId=if ($null -ne $nic) { [string]$nic.Id } else { '' }
    $all=@(Read-Network $vm.Id)
    $target=@($all | Where-Object { $nicId -and $_.view.id -eq $nicId })
    if ($target.Count -and (Test-Denied $target[0])) { return }
    $others=@($all | Where-Object { $_.view.id -ne $nicId -and @($_.view.rules | Where-Object { $_.action -eq 'Deny' }).Count })
    if ($others.Count) {
        throw '要连接的网卡没有出站限制规则，会绕过另一块网卡上的限制。请先在 Hyper-V 管理器中处理多余的网卡'
    }
    # A stopped VM may be reconnected: starting it is refused until the restriction is back.
    if ($required -and [string]$vm.State -ne 'Off') {
        throw '这台虚拟机应当限制出站 IP，但要连接的网卡没有限制规则，接上后会直接联网。请先关机再切换，然后在「出站 IP」重新启用限制'
    }
}

function Fingerprint($s) {
    $data=ConvertTo-Json -InputObject $s.view.adapters -Depth 12 -Compress
    $sha=[Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($data))) }
    finally { $sha.Dispose() }
}

function Format-Targets($targets) {
    $list=@()
    foreach ($t in @($targets)) {
        if ($null -eq $t) { continue }
        $p=[int]$t.port
        $ep=if ($p -gt 0) { "$($t.ip):$p" } else { [string]$t.ip }
        $list += @{ip=[string]$t.ip; port=$p; ep=$ep}
    }
    @($list | Sort-Object { $_.ep })
}

function Parse-AclPayload($payload) {
    $allowDhcp=$false
    $rawTargets=$payload
    if ($payload -is [System.Collections.IDictionary] -and $payload.Contains('targets')) {
        $rawTargets=$payload['targets']
        if ($payload.Contains('allowDhcp')) {
            $allowDhcp=[bool]$payload['allowDhcp']
        }
    } elseif ($null -ne $payload -and $payload -isnot [array] -and $null -ne $payload.PSObject.Properties['targets']) {
        $rawTargets=$payload.targets
        if ($null -ne $payload.PSObject.Properties['allowDhcp']) {
            $allowDhcp=[bool]$payload.allowDhcp
        }
    }
    return @{
        items=@(Format-Targets $rawTargets)
        allowDhcp=$allowDhcp
    }
}

function Change($id,$payload,$expected) {
    $s=Inspect $id
    if ((Fingerprint $s) -ne $expected -or $s.view.status -eq 'check') { throw '配置已变化，请刷新后重新预览' }
    $nic=$s.nic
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
    $created=@()
    $old=@($s.proxy)
    $empty=$null
    $used=@()
    $weight=0
    try {
        if ($s.view.status -eq 'open') {
            foreach ($direction in 'Outbound','Inbound') {
                Add-VMNetworkAdapterExtendedAcl -VMNetworkAdapter $nic -Action Deny -Direction $direction -Weight 1
            }
        }
        foreach ($rule in $old) { Remove-VMNetworkAdapterExtendedAcl -InputObject $rule }
        $empty=Inspect $id
        if ($empty.view.status -ne 'blocked' -or $empty.nic.Id -ne $nic.Id -or $empty.nic.SwitchId -ne $nic.SwitchId) {
            throw '未能确认默认拒绝'
        }
        $used=@($empty.view.adapters | Where-Object connected | ForEach-Object { $_.rules } | ForEach-Object { $_.weight })
        if ($missingDhcp.Count -gt 0) {
            $dw=[Math]::Max(50,$empty.base)
            foreach ($d in $missingDhcp) {
                do { $dw++ } while ($dw -in $used)
                if ($dw -gt 65535) { throw '没有可用权重' }
                $created+=Add-VMNetworkAdapterExtendedAcl -VMNetworkAdapter $nic -Action Allow -Direction $d.direction -Weight $dw `
                    -RemoteIPAddress $d.remote -Protocol UDP -LocalPort 68 -RemotePort 67 -Stateful $false -Passthru
                $used+=$dw
            }
        }
        $weight=[Math]::Max(100,$empty.base)
        foreach ($item in $items) {
            foreach ($proto in 'TCP','UDP') {
                do { $weight++ } while ($weight -in $used)
                if ($weight -gt 65535) { throw '没有可用权重' }
                $params=@{
                    VMNetworkAdapter=$nic; Action='Allow'; Direction='Outbound'; Weight=$weight
                    RemoteIPAddress="$($item.ip)/32"; Protocol=$proto; Stateful=$true; IdleSessionTimeout=300; Passthru=$true
                }
                if ($item.port -gt 0) { $params.RemotePort=$item.port }
                $created+=Add-VMNetworkAdapterExtendedAcl @params
                $used+=$weight
            }
        }
        $end=Inspect $id
        if ($end.view.status -ne 'protected' -or ($end.view.endpoints -join ',') -ne ($want -join ',') -or $end.nic.Id -ne $nic.Id -or $end.nic.SwitchId -ne $nic.SwitchId) { throw '回读不匹配' }
        return $end.view
    } catch {
        $why=$_.Exception.Message
        foreach ($rule in $created) { try { Remove-VMNetworkAdapterExtendedAcl -InputObject $rule } catch {} }
        $safe=$false
        try {
            $left=Inspect $id
            if ($left.nic -and $left.nic.Id -eq $nic.Id) {
                $oldWeights=@($old | ForEach-Object { $_.Weight })
                foreach ($rule in $left.proxy) {
                    if ($rule.Weight -in $oldWeights -or
                        ($null -ne $empty -and $rule.Weight -le $weight -and $rule.Weight -gt $empty.base -and $rule.Weight -notin $used)) {
                        Remove-VMNetworkAdapterExtendedAcl -InputObject $rule
                    }
                }
            }
            $final=Inspect $id
            $safe=$final.view.status -eq 'blocked' -and $final.nic.Id -eq $nic.Id
        } catch {}
        if ($safe) { throw "写入失败，已确认默认拒绝且无代理放行。请重新预览恢复。$why" }
        throw "写入失败，无法确认断网，请立即检查虚拟网卡和 ACL。$why"
    }
}

function Clear-Rules($id,$expected) {
    $s=Inspect $id
    if ((Fingerprint $s) -ne $expected -or $null -eq $s.nic -or !$s.all.Count) { throw '配置已变化，请刷新后重新预览' }
    $nic=$s.nic
    try {
        foreach ($rule in @($s.all | Where-Object { [string]$_.Action -ne 'Deny' })) {
            Remove-VMNetworkAdapterExtendedAcl -InputObject $rule
        }
        foreach ($rule in @($s.all | Where-Object { [string]$_.Action -eq 'Deny' })) {
            Remove-VMNetworkAdapterExtendedAcl -InputObject $rule
        }
        $end=Inspect $id
        if ($null -eq $end.nic -or $end.all.Count -ne 0 -or $end.nic.Id -ne $nic.Id -or $end.nic.SwitchId -ne $nic.SwitchId) { throw '回读不匹配' }
        return $end.view
    } catch {
        throw "清除规则失败，请刷新并检查虚拟网卡和 ACL。$($_.Exception.Message)"
    }
}
