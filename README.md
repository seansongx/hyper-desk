# HyperDesk

面向 Windows 宿主机的现代 Hyper-V 桌面管理工具，集成虚拟机管理、ISO 镜像管理与虚拟网卡出站 IP 白名单（基于 Hyper-V 扩展端口 ACL）。

使用 React、TypeScript、shadcn/ui、Tauri 2、Rust 与 Windows PowerShell 5.1 构建。

## 主要功能

- **虚拟机管理**：列表查看、搜索、新建（空白盘 / 复制 VHDX / 差分盘）、编辑配置（重命名、CPU、内存 / 动态内存、虚拟交换机、挂载 / 弹出 ISO、嵌套虚拟化、TPM 2.0）、启动 / 关机 / 强制关闭、独立弹出控制台（`vmconnect.exe`）、快捷切换嵌套虚拟化与 TPM 2.0，以及带共享盘 / 父盘引用检查的安全删除。
- **镜像管理**：管理缓存目录与本地导入的 ISO 镜像，自动读取 ISO 9660 卷标与文件名识别系统分组、版本、架构与语言；支持从清华 / 南大 / 官方源下载 Linux ISO 或通过内置微软官网窗口获取 Windows 11 地区镜像，一键带入新建 VM 弹窗。
- **出站 IP 白名单**：通过 Hyper-V Extended Port ACL 在宿主机侧限制指定虚拟机的出站流量（双向默认拒绝 + 有状态出站 TCP/UDP 放行 + 可选最小范围 DHCP 规则），支持变更前预览、过期校验、回读确认与一键恢复完全开放。
- **默认值与设置**：自定义新建虚拟机默认参数（交换机、代数、CPU、内存、动态内存、嵌套虚拟化、TPM 2.0、空白盘上限）、虚拟机默认保存位置与独立的镜像保存目录。
- **自动更新**：启动时自动检查最新版本（安装版优先从 xiaofany.com 更新，连不上时用 GitHub Releases；便携版用 GitHub Releases。也可在「设置 → 版本与更新」手动检查），支持签名校验与一键升级重启（便携版自动替换 EXE，安装版静默/引导运行 NSIS 或 MSI 安装包）。

## 使用

在装有 Hyper-V PowerShell 模块和 WebView2 的宿主机上，双击 `src-tauri/target/release/hyper-desk.exe`。启动和刷新只读取配置。

发布版通过 Windows 应用清单请求管理员权限。每次双击启动时按系统提示确认 UAC，无需注销。程序不会更改用户组。

桌面开发模式先使用普通权限发现虚拟机。若 Windows 拒绝访问，应用通过 UAC 启动一个管理进程。当前桌面进程中的列表、规则读取、预览和应用共享这次授权。关闭应用会结束管理进程。Rust 重新编译导致桌面进程重启时需要重新确认，纯前端热更新无需再次确认。授权取消或连接中断后可点击「重新读取」，写入不会自动重试。请勿提权运行 Vite。

1. 通过左侧导航栏在 **虚拟机管理**、**镜像管理** 与 **设置** 之间切换。在 **设置** 中可配置新建虚拟机默认值（交换机、代数、CPU、内存、动态内存、嵌套虚拟化、TPM 2.0、空白盘上限）、虚拟机默认保存位置和独立的镜像保存目录（留空时默认使用 `<虚拟机默认保存位置>\_images`）。在 **镜像管理** 中仅展示已缓存或已导入的本地镜像，自动读取 ISO 9660 卷标与文件名识别系统分组、版本、架构与语言；点击 **添加镜像** 可在弹窗中选择 **本地导入**（浏览或手动输入路径，自动识别）或 **在线下载**（通过清华 / 南大 / 官方源下载 Linux ISO，或通过内置微软官网窗口获取 Windows 11 地区镜像）；点击 **用此镜像新建 VM** 可一键带入创建弹窗。
2. 在虚拟机列表中仅保留主要操作：**打开**（弹出 Hyper-V 虚拟机连接窗口 `vmconnect.exe`）与 **启动 / 关机**（启动后也会自动弹出控制台窗口）；其余操作（**强制关闭**、**编辑配置**、**出站 IP**、**开启/关闭嵌套虚拟化**、**开启/关闭 TPM 2.0**、**删除**）收纳在 **更多** 下拉菜单中。在 **编辑配置** 中可修改虚拟机名称、CPU 核心数、内存与动态内存、虚拟交换机、挂载/弹出 ISO 镜像、嵌套虚拟化与 TPM 2.0（运行中仅支持切换交换机与挂载/弹出 ISO）。新建第 2 代虚拟机默认开启 TPM 2.0（可在创建弹窗与「设置」页调整）。点击 **删除** 会先检查该虚拟机是否被其他虚拟机引用（包括差分盘的父盘），默认仅删除 Hyper-V 注册并保留磁盘文件；勾选「同时删除关联的虚拟硬盘和虚拟机目录」后仅清理未被其他虚拟机引用的独立磁盘和专属目录，共享盘或父盘始终保留。
3. 选择目标虚拟机，核对名称、VM ID、交换机及每块网卡的规则。列表默认折叠常规的默认拒绝和 DHCP 条目，保留代理和异常规则。点击「显示默认规则」查看全部条目。折叠只影响显示，保护状态仍依据完整规则判断。悬停可查看完整 ID、超时和隔离 ID。
4. 添加或移除需要放行的代理 IPv4（端口留空表示该 IP 全端口，填写端口则仅放行该端口），预览并确认目标列表；或点击「完全开放」预览清除全部扩展 ACL。预览有效期 120 秒，应用前重新比对所有网卡和 ACL。变动后需重新预览。
5. 确认写入回读结果。端口检测会从宿主机对已指定端口的节点发起 TCP 连接，超时 3 秒，不验证 UDP、密码或转发；未指定端口的全端口节点不执行 TCP 探测。
6. 在虚拟机内手动选择代理客户端节点，核对订阅、全局规则及直连回退。应用不修改代理客户端配置、凭据、DHCP 同步任务或 WinNAT。
7. 点击「验证出口」，在虚拟机内执行 HTTPS 检查，对照预期出口并记录。出口地址可能与服务器地址不同。记录由用户填写，刷新后失效。

## 保护边界

- 「已保护」表示读取时仅有一块已连接网卡，扩展 ACL 包含双向默认拒绝、一个或多个代理节点的有状态出站 TCP 与 UDP 放行（支持全端口或指定端口），且没有无法识别的规则。未连接网卡的规则单独展示。重新连接、恢复检查点或外部修改后需刷新。本工具不持续监控。
- HyperDesk 会记住曾经限制过的虚拟机（保存在本机的应用数据中）。刷新时发现限制规则不完整，会在列表上方提醒；从 HyperDesk 启动前也会重新核对，不完整就拒绝启动。点击「完全开放」或「不再要求限制」后不再核对。从 Hyper-V 管理器启动、随宿主机自动启动或在运行中丢失规则时，只能在刷新后提醒，不会自动断网。
- 编辑配置只修改已连接的那块网卡。要接上的网卡没有限制规则、会绕过另一块网卡的限制时拒绝修改；应当限制的虚拟机在运行中也不能接上没有规则的网卡。
- 可识别 Any 通配默认拒绝或分别覆盖两个地址族的远程 /0 拒绝。保留本地 UDP 68 到远端 67 的私网单地址或广播 DHCP 规则；仅有合法 DHCP 规则且无默认拒绝时视为未保护，可直接启用白名单并保留这些 DHCP 规则。普通 ACL、其他放行、缺项、多网卡等保守标为「需检查」。只要仅有一块已连接网卡且存在扩展 ACL，即可通过「完全开放」二次确认清除该网卡上的全部扩展 ACL（含未接管的旧规则）以恢复开放或重新接管。
- 所有进程共享放行端口。启用限制时默认勾选「同时放行私网 DHCP」，仅追加最小范围的 `UDP 68 ↔ 67` 规则（目标限定为 `255.255.255.255/32` 和 RFC1918 私网段 `10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`，兼容 `Default Switch` 重启换网段与外部交换机路由器 DHCP），不会放行 DNS、TCP 或任何公网直连流量。若取消勾选并在完全无规则的网卡上首次启用，会同时限制局域网、DNS、DHCP 和远程管理，请事先准备 Hyper-V 控制台和静态地址配置。
- 换节点先撤旧规则，确认默认拒绝，再添加两条放行。失败时尽力清除已写入的放行并回读。确认无代理放行时，可填写原节点或新节点，点击「预览恢复」。若无法确认断网，请从宿主机断开该虚拟网卡并人工核查。多条 PowerShell 操作不是原子事务，强制终止、权限丢失、外部并发修改可能阻止清理。不要在应用期间关闭程序。
- 不假设现有连接立即失效。按[微软扩展 ACL 说明](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/create-security-policies-extended-port-access-control-lists)，有状态流存在空闲超时。验证时关闭旧连接并建立新连接，同时检查既有会话。

## 验收清单

请在有权限且可中断网络的环境进行，先保存原配置。以下是待执行的实机检查。

- 对照 `Get-VM`，切换 `VM-A` 和 `VM-B`，核对各自规则和已连接网卡。
- 在来宾中用 `curl.exe -fsS --max-time 10 https://api.ipify.org` 检查 TUN 出口。显式代理模式加 `--proxy http://127.0.0.1:实际端口`。核对预期出口。
- 分别退出代理客户端、切 DIRECT、使节点不可达。每次都测试 IPv4、IPv6 和公网 DNS。Windows 来宾示例见下。使用可达的对照环境确认目标可用，排除本来没有 IPv6 路由等情况。DNS 查询要确认没有收到响应，包括 NXDOMAIN。TUN 可能接管直连探测，结合禁用 TUN 后的测试和宿主机观察判断。
- 换节点后在来宾中用 `Test-NetConnection` 测试新旧端点，再实测代理出口和 UDP。隔离环境验证部分写入失败时默认拒绝仍在，并用预览恢复。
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
npm run tauri build              # 打包便携 EXE + NSIS/MSI 安装包
npm run tauri build -- --no-bundle  # 仅打包独立便携 EXE
```

发布版嵌入前端和固定脚本，输出独立 EXE 与 Windows 安装包（NSIS / MSI）。请只对可信构建提权，勿用管理员权限启动开发服务器。

### 自动发布

推送 `v*` 标签（如 `v0.2.0`）会触发 [.github/workflows/release.yml](.github/workflows/release.yml)，在 `windows-latest` 上校验版本号、运行测试并构建，然后直接公开发布以下产物到 GitHub Releases（含自动生成的更新说明与校验文件）：

- `HyperDesk_<version>_x64-portable.exe`（单文件便携版）
- `HyperDesk_<version>_x64-setup.exe`（NSIS 安装包）
- `HyperDesk_<version>_x64_en-US.msi`（MSI 安装包）
- `SHA256SUMS.txt`
- `SHA256SUMS.txt.sig`（minisign 签名，绑定文件名与版本号）
- `HyperDesk_<version>_x64-setup.exe.sig`（安装包签名，安装版更新时核对）
- `latest.json`（安装版的备用更新清单）

安装版更新核对安装包自己的签名和其中的版本号，更新地址与公钥在 [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json)，实现见 [xiaofany-update](src-tauri/crates/xiaofany-update/README.md)。发布到 GitHub 之后，流程会自动把安装包 `setup.exe` 也发布到 xiaofany.com，更新说明取自 [CHANGELOG.md](CHANGELOG.md) 中对应的版本，所以打标签前要先写好。这一步失败时安装版收不到更新，需要在 Actions 里重新运行 `publish-site`。

便携版（以及 0.1.2 和更早的版本）只在 `SHA256SUMS.txt.sig` 能用内置公钥 [src-tauri/updater.pub](src-tauri/updater.pub) 验证、签名中的版本与 Release 标签一致、且安装包哈希出现在校验文件中时才会安装，否则拒绝并提示手动下载。签名私钥只保存在仓库 Secrets `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 中；更换密钥时需同时更新 `updater.pub` 和 `tauri.conf.json`，旧版本客户端将无法自动升级到新密钥签名的版本。
发版前请同步更新以下三处版本号并保持与标签一致（不含 `v` 前缀）：

- `package.json`
- `src-tauri/tauri.conf.json`
- `src-tauri/Cargo.toml`

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
