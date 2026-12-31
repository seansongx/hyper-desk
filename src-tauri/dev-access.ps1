# A single application-owned pipe. The ordinary process relays JSON from Rust.
# Only the embedded guard and fixed dispatcher run in the elevated child.
function Invoke-DevSession([string]$source, [IO.TextReader]$requests, [IO.TextWriter]$results) {
    $name='hyper-desk-'+[guid]::NewGuid().ToString('N')
    $nonce=[guid]::NewGuid().ToString('N')
    $pipe=[IO.Pipes.NamedPipeServerStream]::new($name,[IO.Pipes.PipeDirection]::InOut,1,
        [IO.Pipes.PipeTransmissionMode]::Byte,[IO.Pipes.PipeOptions]::Asynchronous)
    try {
        $pending=$pipe.BeginWaitForConnection($null,$null)
        $body=@'
$client=[IO.Pipes.NamedPipeClientStream]::new('.', '__NAME__', [IO.Pipes.PipeDirection]::InOut,
    [IO.Pipes.PipeOptions]::None, [Security.Principal.TokenImpersonationLevel]::Anonymous)
$client.Connect(5000)
try {
    $utf8=[Text.UTF8Encoding]::new($false)
    $reader=[IO.StreamReader]::new($client,$utf8)
    $writer=[IO.StreamWriter]::new($client,$utf8)
    $writer.AutoFlush=$true
    if ($reader.ReadLine() -cne '__NONCE__') { throw 'Invalid session' }
    $writer.WriteLine('__RESPONSE__')
    . ([scriptblock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($reader.ReadLine()))))
    while ($null -ne ($line=$reader.ReadLine())) {
        try {
            $r=ConvertFrom-Json -InputObject $line
            if ($r.op -notin @('list','read','preview','apply','preview_clear','clear','host_info','list_vhds','create_vm','inspect_delete','delete_vm','power_vm','connect_vm','set_nested_virt','set_tpm','update_vm')) { throw 'Invalid operation' }
            $payload=$null
            if ($r.op -in @('preview','apply')) {
                $rawTargets=$r.payload
                $allowDhcp=$false
                $isObj=($r.payload -is [System.Collections.IDictionary] -and $r.payload.Contains('targets')) -or
                    ($null -ne $r.payload -and $r.payload -isnot [array] -and $null -ne $r.payload.PSObject.Properties['targets'])
                if ($isObj) {
                    $rawTargets=$r.payload.targets
                    if ($null -ne $r.payload.PSObject.Properties['allowDhcp']) {
                        $allowDhcp=[bool]$r.payload.allowDhcp
                    }
                }
                $targets=@()
                foreach ($item in @($rawTargets)) {
                    if ($null -eq $item) { continue }
                    $address=[ipaddress]$item.ip
                    if ($address.AddressFamily -ne 'InterNetwork') { throw 'Invalid IPv4' }
                    $targets += @{ip=$address.ToString(); port=[uint16]$item.port}
                }
                $payload=if ($isObj) { @{targets=$targets; allowDhcp=$allowDhcp} } else { $targets }
            } elseif ($r.op -in @('create_vm','delete_vm','power_vm','set_nested_virt','set_tpm','update_vm')) {
                $payload=$r.payload
            }
            $value=Run-Guard ([string]$r.op) ([guid]$r.id) $payload ([string]$r.hash)
            $reply=@{value=$value}
        } catch { $reply=@{error=$_.Exception.Message} }
        $writer.WriteLine((ConvertTo-Json -InputObject $reply -Compress -Depth 16))
    }
} finally { $client.Dispose() }
'@
        $response=[guid]::NewGuid().ToString('N')
        $code=$body.Replace('__NAME__',$name).Replace('__NONCE__',$nonce).Replace('__RESPONSE__',$response)
        $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($code))
        if ($encoded.Length -gt 31000) { throw '开发脚本过长，请使用发布版' }
        try {
            $child=Start-Process -FilePath "$PSHOME\powershell.exe" -Verb RunAs -WindowStyle Hidden -ArgumentList "-NoProfile -NonInteractive -EncodedCommand $encoded" -PassThru
        } catch { throw '未完成 Windows 管理员确认，可点击重新读取后重试。' }
        if (!$pending.AsyncWaitHandle.WaitOne(15000)) { throw '管理员进程连接超时，请重新读取' }
        $pipe.EndWaitForConnection($pending)
        $utf8=[Text.UTF8Encoding]::new($false)
        $reader=[IO.StreamReader]::new($pipe,$utf8)
        $writer=[IO.StreamWriter]::new($pipe,$utf8)
        $writer.AutoFlush=$true
        $writer.WriteLine($nonce)
        $hello=$reader.ReadLineAsync()
        if (!$hello.Wait(5000) -or $hello.Result -cne $response) { throw '管理员进程校验失败' }
        $writer.WriteLine([Convert]::ToBase64String($utf8.GetBytes($source.TrimStart([char]0xFEFF))))
        while ($null -ne ($line=$requests.ReadLine())) {
            $writer.WriteLine($line)
            $result=$reader.ReadLine()
            if ($null -eq $result) { throw '管理员进程已退出，请重新读取并核对规则' }
            $results.WriteLine($result)
            $results.Flush()
        }
    } finally { $pipe.Dispose() }
}
