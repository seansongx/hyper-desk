# 真实升级演练，只在一次性的 CI 机器上跑：会改源码里的版本和公钥，并把软件装进 Program Files。
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw '只能在 CI 里运行' }
$work = Join-Path $env:RUNNER_TEMP 'update-e2e'
New-Item -ItemType Directory -Force $work | Out-Null
$utf8 = [Text.UTF8Encoding]::new($false)
function Edit-File([string]$Path, [scriptblock]$Change) {
  $full = (Resolve-Path $Path).Path
  $old = [IO.File]::ReadAllText($full)
  $new = & $Change $old
  if ($new -ceq $old) { throw "没有改到 $Path" }
  [IO.File]::WriteAllText($full, $new, $utf8)
}

npx --no-install tauri signer generate --ci -p e2e -w "$work/key" | Out-Null
if ($LASTEXITCODE -ne 0) { throw '生成临时密钥失败' }
$pub = (Get-Content -Raw "$work/key.pub").Trim()
[IO.File]::WriteAllText((Resolve-Path 'src-tauri/updater.pub').Path, $pub, $utf8)
Edit-File 'src-tauri/crates/xiaofany-update/src/lib.rs' { param($s) $s.Replace('allow_http: false', 'allow_http: true') }

function Build-Version([string]$Version, [string]$Output) {
  Edit-File 'src-tauri/Cargo.toml' { param($s) [regex]::new('(?m)^version\s*=\s*"[^"]+"').Replace($s, "version = `"$Version`"", 1) }
  $conf = Get-Content -Raw 'src-tauri/tauri.conf.json' | ConvertFrom-Json
  $conf.version = $Version
  $conf.plugins.updater.pubkey = $pub
  $conf.plugins.updater.endpoints = @('http://127.0.0.1:8701/{{target}}/{{arch}}/{{current_version}}', 'http://127.0.0.1:8702/latest.json')
  $conf.plugins.updater | Add-Member -Force dangerousInsecureTransportProtocol $true
  [IO.File]::WriteAllText((Resolve-Path 'src-tauri/tauri.conf.json').Path, ($conf | ConvertTo-Json -Depth 20), $utf8)
  npm run tauri build -- --bundles nsis
  if ($LASTEXITCODE -ne 0) { throw "打包 $Version 失败" }
  Copy-Item "src-tauri/target/release/bundle/nsis/HyperDesk_${Version}_x64-setup.exe" "$work/$Output"
}
Build-Version '9.0.0' 'old-setup.exe'
Build-Version '9.0.1' 'new-setup.exe'
npx --no-install tauri signer sign -f "$work/key" -p e2e --app-version 9.0.1 "$work/new-setup.exe" | Out-Null
if ($LASTEXITCODE -ne 0) { throw '签名失败' }

$exe = Join-Path $env:ProgramFiles 'HyperDesk\hyper-desk.exe'
$updates = Join-Path $env:LOCALAPPDATA 'HyperDesk\updates'
$pending = Join-Path $updates 'pending-update.json'
function Stop-App { Get-Process hyper-desk -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 1 }
function Set-Servers([string]$Site, [string]$Github) {
  Stop-App
  if (Test-Path $updates) { Remove-Item -Recurse -Force $updates }
  [IO.File]::WriteAllText("$work/requests.log", '')
  [IO.File]::WriteAllText("$work/state.json", (@{ site = $Site; github = $Github } | ConvertTo-Json), $utf8)
}
function Wait-For([string]$What, [int]$Seconds, [scriptblock]$Test) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) { if (& $Test) { Write-Host "OK  $What"; return }; Start-Sleep -Milliseconds 500 }
  Get-Content "$work/requests.log"
  if (Test-Path "$updates/apply-update.log") { Get-Content "$updates/apply-update.log" }
  throw "没等到：$What"
}
function Has-Request([string]$Pattern) { [bool](Select-String -Path "$work/requests.log" -Pattern $Pattern -Quiet) }
function Installed-Version { (Get-Item $exe).VersionInfo.ProductVersion }

Set-Servers 'down' 'down'
$server = Start-Process node -ArgumentList 'tests/update-e2e/server.mjs', $work -PassThru -NoNewWindow
try {
  Start-Process "$work/old-setup.exe" -ArgumentList '/S' -Wait
  if ((Installed-Version) -ne '9.0.0') { throw "旧版没装好：$(Installed-Version)" }

  Set-Servers 'down' 'ok'
  Start-Process $exe
  Wait-For '官网连不上时从 GitHub 下载' 60 { Test-Path $pending }

  Set-Servers 'tampered' 'ok'
  Start-Process $exe
  Wait-For '请求了被改过的安装包' 60 { Has-Request 'site tampered .*\.exe' }
  Start-Sleep 8
  if (Test-Path $pending) { throw '签名不对的安装包被接受了' }
  if (Has-Request '^github') { throw '签名不对时不该换地址' }
  Write-Host 'OK  签名不对的安装包被拒绝'

  Set-Servers 'no-package' 'ok'
  Start-Process $exe
  Wait-For '官网下载失败时换到 GitHub' 60 { Test-Path $pending }
  if (-not (Has-Request 'github ok .*\.exe')) { throw '没有从 GitHub 下载' }

  # 和用户点「稍后（下次启动安装）」写下的内容一样。
  Stop-App
  $manifest = Get-Content -Raw $pending | ConvertFrom-Json
  $manifest.installOnNextLaunch = $true
  [IO.File]::WriteAllText($pending, ($manifest | ConvertTo-Json), $utf8)
  Start-Process $exe
  Wait-For '下次启动时装上新版本' 90 { (Test-Path $exe) -and (Installed-Version) -eq '9.0.1' }
  Wait-For '装好后自动重新打开' 30 { Get-Process hyper-desk -ErrorAction SilentlyContinue }
  Wait-For '清掉已经装好的安装包' 30 { -not (Test-Path $pending) }
} finally {
  Stop-App
  Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
}
