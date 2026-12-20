$ErrorActionPreference='Stop'
$WarningPreference='SilentlyContinue'
Set-StrictMode -Version Latest
function Machines {
    foreach ($vm in (Get-VM | Sort-Object Name)) {
        $switches=@(Get-VMNetworkAdapter -VM $vm | ForEach-Object { [string]$_.SwitchName })
        @{id=[string]$vm.Id; name=$vm.Name; state=[string]$vm.State; switches=$switches}
    }
}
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
function Inspect($id) {
    $all=@(Read-Network $id)
    $views=@($all | ForEach-Object { $_.view })
    $v=[ordered]@{adapters=$views; status='check'; endpoint=''; reason='需要恰好一块已连接的网卡'}
    $s=@{view=$v; proxy=@(); nic=$null; base=0}
    $active=@($all | Where-Object { $_.view.connected })
    if ($active.Count -ne 1) { return $s }
    $a=$active[0]
    $s.nic=$a.nic
    $v.reason='网卡信息不完整或存在普通 ACL'
    if (!$a.view.id -or !$a.view.switchId -or $a.view.basic.Count) { return $s }
    if (!$a.rules.Count) { $v.status='open'; $v.reason='当前网卡没有访问控制规则'; return $s }
    $v.reason='存在无法安全接管的规则，请检查方向、权重、协议和地址范围'
    $seen=@{}; $deny=@{}; $modes=@{}; $lowest=65536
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
        if ($r.action -ne 'Allow' -or $r.remote -notmatch '^(\d{1,3}\.){3}\d{1,3}(/32)?$') { return $s }
        $lowest=[Math]::Min($lowest,$r.weight)
        $ip=$r.remote.Split('/')[0]
        if ($r.protocol -in @('UDP','17') -and $r.lp -eq '68' -and $r.port -eq '67' -and
            $ip -match '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|255\.255\.255\.255$)') { continue }
        if ($r.direction -ne 'Outbound' -or !$r.stateful -or !(Any $r.lp) -or
            $r.port -notmatch '^[1-9]\d{0,4}$' -or [int]$r.port -gt 65535) { return $s }
        $mode=switch ($r.protocol) { 'TCP' {'TCP'} '6' {'TCP'} 'UDP' {'UDP'} '17' {'UDP'} default {return $s} }
        $ep=$ip+':'+$r.port
        if ($modes[$mode] -or ($v.endpoint -and $v.endpoint -ne $ep)) { return $s }
        $modes[$mode]=$true
        $v.endpoint=$ep
        $s.proxy += $a.rules[$i]
    }
    $v.reason='默认拒绝未覆盖双向 IPv4 和 IPv6，或权重冲突'
    if ($deny.Count -ne 4 -or $lowest -le $s.base) { return $s }
    if ($s.proxy.Count -eq 2) { $v.status='protected'; $v.reason='已核对默认拒绝和有状态 TCP / UDP 放行' }
    elseif (!$s.proxy.Count) { $v.status='blocked'; $v.reason='默认拒绝已生效，尚无代理放行项' }
    else { $v.reason='代理放行不完整，请人工核对' }
    return $s
}
function Fingerprint($s) {
    $data=ConvertTo-Json -InputObject $s.view.adapters -Depth 12 -Compress
    $sha=[Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($data))) }
    finally { $sha.Dispose() }
}

function Change($id,$ip,$port,$expected) {
    $s=Inspect $id
    if ((Fingerprint $s) -ne $expected -or $s.view.status -eq 'check') { throw '配置已变化，请刷新后重新预览' }
    $nic=$s.nic
    $target=$ip+':'+$port
    if ($target -eq $s.view.endpoint) { throw '该节点已在白名单中' }
    $created=@()
    $old=@($s.proxy)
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
        $weight=[Math]::Max(100,$empty.base)
        foreach ($proto in 'TCP','UDP') {
            do { $weight++ } while ($weight -in $used)
            if ($weight -gt 65535) { throw '没有可用权重' }
            $created+=Add-VMNetworkAdapterExtendedAcl -VMNetworkAdapter $nic -Action Allow -Direction Outbound -Weight $weight -RemoteIPAddress "$ip/32" -RemotePort $port -Protocol $proto -Stateful $true -IdleSessionTimeout 300 -Passthru
        }
        $end=Inspect $id
        if ($end.view.status -ne 'protected' -or $end.view.endpoint -ne $target -or $end.nic.Id -ne $nic.Id -or $end.nic.SwitchId -ne $nic.SwitchId) { throw '回读不匹配' }
        return $end.view
    } catch {
        $why=$_.Exception.Message
        foreach ($rule in $created) { try { Remove-VMNetworkAdapterExtendedAcl -InputObject $rule } catch {} }
        $safe=$false
        try {
            $left=Inspect $id
            if ($left.nic -and $left.nic.Id -eq $nic.Id -and $left.view.endpoint -in @($target,$s.view.endpoint)) {
                foreach ($rule in $left.proxy) {
                    if ($rule.Weight -in @($old | ForEach-Object { $_.Weight }) -or
                        ($left.view.endpoint -eq $target -and $rule.Weight -le $weight -and $rule.Weight -gt $empty.base -and $rule.Weight -notin $used)) {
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
function Run-Guard($op,$id,$ip,$port,$expected) {
    if ($op -eq 'list') { return ,@(Machines) }
    if ($op -eq 'read') { return (Inspect $id).view }
    if ($op -eq 'preview') {
        $s=Inspect $id
        if ($s.view.status -eq 'check') { throw $s.view.reason }
        if ($s.view.endpoint -eq ($ip+':'+$port)) { throw '该节点已在白名单中' }
        return @{view=$s.view; hash=Fingerprint $s}
    }
    if ($op -ne 'apply') { throw '无效操作' }
    $mutex=[Threading.Mutex]::new($false,"Global\VMProxyGuard-$id")
    try {
        if (!$mutex.WaitOne(0)) { throw '此虚拟机正在写入' }
        try { Change $id $ip $port $expected } finally { $mutex.ReleaseMutex() }
    } finally { $mutex.Dispose() }
}
