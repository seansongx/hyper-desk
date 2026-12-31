# VM Proxy Guard

Windows 宿主机上的 Hyper-V 虚拟网卡白名单管理工具，使用 React、TypeScript、shadcn/ui、Tauri 2、Rust 与 Windows PowerShell 5.1。

## 使用

在装有 Hyper-V PowerShell 模块和 WebView2 的宿主机上，双击 `src-tauri/target/release/vm-proxy-guard.exe`。启动和刷新只读取配置。

发布版通过 Windows 应用清单请求管理员权限。每次双击启动时按系统提示确认 UAC，无需注销。程序不会更改用户组。

桌面开发模式先使用普通权限发现虚拟机。若 Windows 拒绝访问，应用通过 UAC 启动一个管理进程。当前桌面进程中的列表、规则读取、预览和应用共享这次授权。关闭应用会结束管理进程。Rust 重新编译导致桌面进程重启时需要重新确认，纯前端热更新无需再次确认。授权取消或连接中断后可点击「重新读取」，写入不会自动重试。请勿提权运行 Vite。

1. 在左侧点击「新建」创建 Hyper-V 虚拟机，支持三种磁盘模式：**新建空白动态 VHDX**（可选挂载安装 ISO）、**复制已有 VHDX** 或 **基于已有 VHDX 创建差分盘**。复制和差分模式要求源虚拟机处于关机状态。新建的虚拟机默认不写入访问控制规则，创建后可单独启用白名单。
2. 在虚拟机标题栏可执行电源控制：**启动**、**关机** 和需二次确认的 **强制关闭**。点击 **删除** 会先检查该虚拟机是否被其他虚拟机引用（包括差分盘的父盘），默认仅删除 Hyper-V 注册并保留磁盘文件；勾选「同时删除关联的虚拟硬盘和虚拟机目录」后仅清理未被其他虚拟机引用的独立磁盘和专属目录，共享盘或父盘始终保留。
3. 选择目标虚拟机，核对名称、VM ID、交换机及每块网卡的规则。列表默认折叠常规的默认拒绝和 DHCP 条目，保留代理和异常规则。点击「显示默认规则」查看全部条目。折叠只影响显示，保护状态仍依据完整规则判断。悬停可查看完整 ID、超时和隔离 ID。
4. 添加或移除需要放行的代理 IPv4（端口留空表示该 IP 全端口，填写端口则仅放行该端口），预览并确认目标列表；或点击「完全开放」预览清除全部扩展 ACL。预览有效期 120 秒，应用前重新比对所有网卡和 ACL。变动后需重新预览。
5. 确认写入回读结果。端口检测会从宿主机对已指定端口的节点发起 TCP 连接，超时 3 秒，不验证 UDP、密码或转发；未指定端口的全端口节点不执行 TCP 探测。
6. 在虚拟机内手动选择 Clash 节点，核对订阅、全局扩展脚本及直连回退。应用不修改 Clash、凭据、DHCP 同步任务或 WinNAT。
7. 点击「验证出口」，在虚拟机内执行 HTTPS 检查，对照预期出口并记录。出口地址可能与服务器地址不同。记录由用户填写，刷新后失效。

## 保护边界

- 「已保护」表示读取时仅有一块已连接网卡，扩展 ACL 包含双向默认拒绝、一个或多个代理节点的有状态出站 TCP 与 UDP 放行（支持全端口或指定端口），且没有无法识别的规则。未连接网卡的规则单独展示。重新连接、恢复检查点或外部修改后需刷新。本工具不持续监控。
- 可识别 Any 通配默认拒绝或分别覆盖两个地址族的远程 /0 拒绝。保留本地 UDP 68 到远端 67 的私网单地址或广播 DHCP 规则；仅有合法 DHCP 规则且无默认拒绝时视为未保护，可直接启用白名单并保留这些 DHCP 规则。普通 ACL、其他放行、缺项、多网卡等保守标为「需检查」。只要仅有一块已连接网卡且存在扩展 ACL，即可通过「完全开放」二次确认清除该网卡上的全部扩展 ACL（含未接管的旧规则）以恢复开放或重新接管。
- 所有进程共享放行端口。仅在完全无规则的网卡上提供首次启用，会同时限制局域网、DNS、DHCP 和远程管理。请事先准备 Hyper-V 控制台和可用的地址配置。未建立默认拒绝前的错误无法保证断网。
- 换节点先撤旧规则，确认默认拒绝，再添加两条放行。失败时尽力清除已写入的放行并回读。确认无代理放行时，可填写原节点或新节点，点击「预览恢复」。若无法确认断网，请从宿主机断开该虚拟网卡并人工核查。多条 PowerShell 操作不是原子事务，强制终止、权限丢失、外部并发修改可能阻止清理。不要在应用期间关闭程序。
- 不假设现有连接立即失效。按[微软扩展 ACL 说明](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/create-security-policies-extended-port-access-control-lists)，有状态流存在空闲超时。验证时关闭旧连接并建立新连接，同时检查既有会话。

## 验收清单

请在有权限且可中断网络的环境进行，先保存原配置。以下是待执行的实机检查。

- 对照 Get-VM，切换 Claude-Seoul 和 REA，核对各自规则和已连接网卡。
- 在来宾中用 `curl.exe -fsS --max-time 10 https://api.ipify.org` 检查 TUN 出口。显式代理模式加 `--proxy http://127.0.0.1:实际端口`。核对预期出口。
- 分别退出 Clash、切 DIRECT、使节点不可达。每次都测试 IPv4、IPv6 和公网 DNS。Windows 来宾示例见下。使用可达的对照环境确认目标可用，排除本来没有 IPv6 路由等情况。DNS 查询要确认没有收到响应，包括 NXDOMAIN。TUN 可能接管直连探测，结合禁用 TUN 后的测试和宿主机观察判断。
- 换节点后在来宾中用 Test-NetConnection 测试新旧端点，再实测代理出口和 UDP。隔离环境验证部分写入失败时默认拒绝仍在，并用预览恢复。
- 分别重启来宾和宿主机，核对 DHCP、ACL 持久性，再重复出口与故障测试。

```powershell
curl.exe -4 --noproxy "*" --connect-timeout 5 https://1.1.1.1/
curl.exe -6 --noproxy "*" --connect-timeout 5 "https://[2606:4700:4700::1111]/"
nslookup.exe -timeout=3 example.org 8.8.8.8
```

## 开发

安装 Node.js、Rust MSVC 工具链、Visual Studio C++ Build Tools 和 WebView2 后运行以下命令。

```powershell
npm ci
npm run dev                      # 浏览器模拟界面，仅开发模式
npm run tauri dev                # 桌面版使用真实 Hyper-V
npm test                         # 内存模拟 ACL，禁止调用真实 Hyper-V
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests/dev-access.ps1  # 普通子进程模拟 UAC
cargo test --manifest-path src-tauri/Cargo.toml --release
npx playwright test              # 本机 Edge，先停止独立 Vite 服务
npm run tauri build -- --no-bundle
```

发布版嵌入前端和固定脚本，输出独立 EXE。请只对可信构建提权，勿用管理员权限启动开发服务器。
