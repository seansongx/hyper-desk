//! 软件更新。安装版用 `xiaofany-update`：官网优先，GitHub 备用。便携版官网放不下（同一平台只能有
//! 一个 exe），仍然直接查 GitHub Releases。两边下载好以后，存放、延后和安装是同一套。

use crate::bridge::{powershell, Reply};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use minisign_verify::{PublicKey, Signature};
use serde_json::{json, Value};
use std::{
    cmp::Ordering,
    fs,
    io::{BufRead, BufReader, Read},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};
use xiaofany_update::{Found, Options};

const GITHUB_REPO: &str = "seansongx/hyper-desk";
const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
const RELEASES_API_URL: &str = "https://api.github.com/repos/seansongx/hyper-desk/releases/latest";
const RELEASES_PAGE_URL: &str = "https://github.com/seansongx/hyper-desk/releases";
const CHECKSUMS_FILE: &str = "SHA256SUMS.txt";
const CHECKSUMS_SIG_FILE: &str = "SHA256SUMS.txt.sig";
const PENDING_MANIFEST_FILE: &str = "pending-update.json";
const APPLY_SCRIPT_FILE: &str = "apply-update.ps1";
const APPLY_LOG_FILE: &str = "apply-update.log";
const MAX_STARTUP_APPLY_ATTEMPTS: u64 = 2;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;

// Minisign public key (Tauri signer format). The private key lives only in
// the TAURI_SIGNING_PRIVATE_KEY GitHub Actions secret.
const UPDATE_PUBLIC_KEY: &str = include_str!("../updater.pub");

const CHECK_RELEASE_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Net.Http
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor 12288
} catch {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}
$url = $env:UPD_API_URL
$ua = $env:UPD_UA
$client = $null
$response = $null
try {
    $handler = [System.Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $true
    $client = [System.Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(15)
    $client.DefaultRequestHeaders.UserAgent.ParseAdd($ua)
    $client.DefaultRequestHeaders.Accept.ParseAdd('application/vnd.github+json')
    $response = $client.GetAsync($url).GetAwaiter().GetResult()
    $code = [int]$response.StatusCode
    if ($code -eq 404) {
        [Console]::Write('{"noReleases":true}')
        exit 0
    }
    if ($code -eq 403 -or $code -eq 429) {
        throw "GitHub API 访问受限（HTTP $code），请稍后再试"
    }
    if (-not $response.IsSuccessStatusCode) {
        throw "检查更新失败：HTTP $code $($response.ReasonPhrase)"
    }
    $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    [Console]::Write($body)
} catch {
    [Console]::Error.Write($_.Exception.Message)
    exit 1
} finally {
    if ($null -ne $response) { $response.Dispose() }
    if ($null -ne $client) { $client.Dispose() }
}
"#;

const DOWNLOAD_UPDATE_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Net.Http
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor 12288
} catch {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}
$url = $env:UPD_URL
$part = $env:UPD_PART
$final = $env:UPD_FINAL
$checksumsUrl = $env:UPD_CHECKSUMS_URL
$sigUrl = $env:UPD_SIG_URL
$ua = $env:UPD_UA
$client = $null
$response = $null
$stream = $null
$fs = $null
try {
    $handler = [System.Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $true
    $client = [System.Net.Http.HttpClient]::new($handler)
    $client.Timeout = [System.Threading.Timeout]::InfiniteTimeSpan
    $client.DefaultRequestHeaders.UserAgent.ParseAdd($ua)
    if ([string]::IsNullOrWhiteSpace($checksumsUrl) -or [string]::IsNullOrWhiteSpace($sigUrl)) {
        throw '该版本缺少签名校验文件，已拒绝自动更新'
    }
    try {
        $checksumsB64 = [Convert]::ToBase64String($client.GetByteArrayAsync($checksumsUrl).GetAwaiter().GetResult())
        $sigB64 = [Convert]::ToBase64String($client.GetByteArrayAsync($sigUrl).GetAwaiter().GetResult())
    } catch {
        throw "下载签名校验文件失败：$($_.Exception.Message)"
    }
    $response = $client.GetAsync($url, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
    if (-not $response.IsSuccessStatusCode) {
        throw "下载更新包失败：HTTP $([int]$response.StatusCode) $($response.ReasonPhrase)"
    }
    $total = [int64]0
    if ($null -ne $response.Content.Headers.ContentLength) {
        $total = [int64]$response.Content.Headers.ContentLength
    }
    $stream = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
    $fs = [IO.File]::Open($part, [IO.FileMode]::Create, [IO.FileAccess]::Write, [IO.FileShare]::None)
    $buffer = New-Object byte[] 131072
    $downloaded = [int64]0
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $lastReport = [int64]-250
    while (($read = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
        $fs.Write($buffer, 0, $read)
        $downloaded += $read
        $elapsed = $sw.ElapsedMilliseconds
        if ($elapsed - $lastReport -ge 200) {
            $speed = if ($elapsed -gt 0) { [int64]($downloaded * 1000 / $elapsed) } else { [int64]0 }
            [Console]::WriteLine((ConvertTo-Json -Compress @{ downloaded = $downloaded; total = $total; speed = $speed }))
            [Console]::Out.Flush()
            $lastReport = $elapsed
        }
    }
    $fs.Flush()
    $fs.Close()
    $fs = $null
    if ($downloaded -le 0) {
        throw '下载的更新包为空，请重试'
    }
    if (Test-Path -LiteralPath $final) {
        Remove-Item -LiteralPath $final -Force
    }
    Move-Item -LiteralPath $part -Destination $final -Force
    $elapsed = [Math]::Max(1, $sw.ElapsedMilliseconds)
    $speed = [int64]($downloaded * 1000 / $elapsed)
    [Console]::WriteLine((ConvertTo-Json -Compress @{ downloaded = $downloaded; total = $downloaded; speed = $speed }))
    [Console]::Out.Flush()

    $hasher = [System.Security.Cryptography.SHA256]::Create()
    $hfs = $null
    try {
        $hfs = [IO.File]::OpenRead($final)
        $sha256 = ([BitConverter]::ToString($hasher.ComputeHash($hfs)) -replace '-', '').ToLowerInvariant()
    } finally {
        if ($null -ne $hfs) { $hfs.Dispose() }
        $hasher.Dispose()
    }
    [Console]::WriteLine((ConvertTo-Json -Compress @{ done = $true; sha256 = $sha256; checksums = $checksumsB64; signature = $sigB64 }))
    [Console]::Out.Flush()
} catch {
    [Console]::Error.Write($_.Exception.Message)
    exit 1
} finally {
    if ($null -ne $fs) { $fs.Dispose() }
    if ($null -ne $stream) { $stream.Dispose() }
    if ($null -ne $response) { $response.Dispose() }
    if ($null -ne $client) { $client.Dispose() }
}
"#;

const APPLY_UPDATE_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$targetPid = [int]$env:UPD_PID
$src = $env:UPD_SRC
$target = $env:UPD_TARGET
$kind = $env:UPD_KIND
$logPath = $env:UPD_LOG

function Write-UpdateLog {
    param([string]$Message)
    if ([string]::IsNullOrWhiteSpace($logPath)) { return }
    try {
        $stamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
        Add-Content -LiteralPath $logPath -Value "[$stamp] $Message" -Encoding UTF8
    } catch {}
}

function Resolve-LaunchPath {
    param([string]$Preferred)
    $candidates = @()
    if (-not [string]::IsNullOrWhiteSpace($Preferred)) {
        $candidates += $Preferred
    }
    if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
        $candidates += (Join-Path $env:ProgramFiles 'HyperDesk\hyper-desk.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace(${env:ProgramFiles(x86)})) {
        $candidates += (Join-Path ${env:ProgramFiles(x86)} 'HyperDesk\hyper-desk.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $candidates += (Join-Path $env:LOCALAPPDATA 'HyperDesk\hyper-desk.exe')
        $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\HyperDesk\hyper-desk.exe')
    }
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate) {
            return $candidate
        }
    }
    return $null
}

function Start-HyperDesk {
    param([string]$ExePath)
    if ([string]::IsNullOrWhiteSpace($ExePath) -or -not (Test-Path -LiteralPath $ExePath)) {
        Write-UpdateLog "Relaunch skipped: executable not found ($ExePath)"
        return
    }
    $workDir = Split-Path -Parent $ExePath
    Write-UpdateLog "Relaunching: $ExePath (cwd: $workDir)"
    $started = Start-Process -FilePath $ExePath -WorkingDirectory $workDir -PassThru
    if ($null -ne $started) {
        Write-UpdateLog "Relaunched PID: $($started.Id)"
    }
}

Write-UpdateLog "Start apply: kind=$kind pid=$targetPid src=$src target=$target"

$deadline = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $deadline) {
    $proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
    if ($null -eq $proc) { break }
    Start-Sleep -Milliseconds 250
}
Start-Sleep -Milliseconds 600

try {
    if ($kind -eq 'portable') {
        $bak = "$target.bak"
        $updated = $false
        for ($i = 0; $i -lt 20; $i++) {
            try {
                if (Test-Path -LiteralPath $bak) {
                    Remove-Item -LiteralPath $bak -Force
                }
                if (Test-Path -LiteralPath $target) {
                    Move-Item -LiteralPath $target -Destination $bak -Force
                }
                try {
                    Copy-Item -LiteralPath $src -Destination $target -Force
                } catch {
                    if (Test-Path -LiteralPath $bak) {
                        Move-Item -LiteralPath $bak -Destination $target -Force
                    }
                    throw
                }
                if (Test-Path -LiteralPath $bak) {
                    Remove-Item -LiteralPath $bak -Force -ErrorAction SilentlyContinue
                }
                Remove-Item -LiteralPath $src -Force -ErrorAction SilentlyContinue
                $updated = $true
                break
            } catch {
                Write-UpdateLog "Portable replace attempt $($i + 1) failed: $($_.Exception.Message)"
                Start-Sleep -Milliseconds 500
            }
        }
        Write-UpdateLog "Portable replace result: updated=$updated"
    } elseif ($kind -eq 'nsis') {
        Write-UpdateLog "Running NSIS installer silently: $src /S"
        $installer = Start-Process -FilePath $src -ArgumentList '/S' -WorkingDirectory $env:TEMP -Wait -PassThru
        Write-UpdateLog "NSIS installer exited with code $($installer.ExitCode)"
        Start-Sleep -Milliseconds 500
    } elseif ($kind -eq 'msi') {
        Write-UpdateLog "Running MSI installer: $src"
        $installer = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', $src, '/passive', '/norestart') -WorkingDirectory $env:TEMP -Wait -PassThru
        Write-UpdateLog "MSI installer exited with code $($installer.ExitCode)"
        Start-Sleep -Milliseconds 500
    } else {
        Write-UpdateLog "Unknown update kind: $kind"
    }
} catch {
    Write-UpdateLog "Apply failed: $($_.Exception.Message)"
} finally {
    try {
        $launchPath = Resolve-LaunchPath $target
        Start-HyperDesk $launchPath
    } catch {
        Write-UpdateLog "Relaunch failed: $($_.Exception.Message)"
    }
}
"#;

#[derive(Clone, Debug, PartialEq, Eq)]
struct SemVer {
    major: u64,
    minor: u64,
    patch: u64,
    pre: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct SelectedAsset {
    name: String,
    kind: String,
    url: String,
    size: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct VerificationUrls {
    checksums: Option<String>,
    signature: Option<String>,
}

#[derive(Clone)]
struct UpdatePlan {
    latest_version: String,
    asset: SelectedAsset,
    source: Source,
}

#[derive(Clone)]
enum Source {
    /// 便携版：GitHub Release 里的文件，用 SHA256SUMS.txt 核对。
    Github(VerificationUrls),
    /// 安装版：安装包自己带签名。
    Package(Box<Found>),
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct PendingUpdate {
    version: String,
    asset_name: String,
    asset_kind: String,
    file_path: PathBuf,
    checksums_b64: String,
    signature_b64: String,
    /// 安装包自己的签名。有它时上面两项是空的。
    package_signature: String,
    install_on_next_launch: bool,
    attempts: u64,
}

struct DownloadResult {
    sha256: String,
    checksums: Vec<u8>,
    signature: Vec<u8>,
}

#[derive(Default)]
struct UpdateState {
    latest_plan: Option<UpdatePlan>,
    staged: Option<PendingUpdate>,
    downloading: bool,
    installing: bool,
}

#[derive(Clone, Default)]
pub struct UpdateManager {
    state: Arc<Mutex<UpdateState>>,
}

struct DownloadGuard {
    manager: UpdateManager,
}

impl Drop for DownloadGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.manager.state.lock() {
            guard.downloading = false;
        }
    }
}

struct InstallGuard {
    manager: UpdateManager,
}

impl Drop for InstallGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.manager.state.lock() {
            guard.installing = false;
        }
    }
}

const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

struct Sha256 {
    state: [u32; 8],
    buffer: [u8; 64],
    buffer_len: usize,
    total_len: u64,
}

impl Sha256 {
    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
                0x5be0cd19,
            ],
            buffer: [0u8; 64],
            buffer_len: 0,
            total_len: 0,
        }
    }

    fn compress(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            let j = i * 4;
            w[i] = u32::from_be_bytes([block[j], block[j + 1], block[j + 2], block[j + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total_len = self.total_len.wrapping_add(data.len() as u64);
        if self.buffer_len > 0 {
            let need = 64 - self.buffer_len;
            if data.len() < need {
                self.buffer[self.buffer_len..self.buffer_len + data.len()].copy_from_slice(data);
                self.buffer_len += data.len();
                return;
            }
            self.buffer[self.buffer_len..64].copy_from_slice(&data[..need]);
            let block = self.buffer;
            Self::compress(&mut self.state, &block);
            self.buffer_len = 0;
            data = &data[need..];
        }
        while data.len() >= 64 {
            let mut block = [0u8; 64];
            block.copy_from_slice(&data[..64]);
            Self::compress(&mut self.state, &block);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buffer[..data.len()].copy_from_slice(data);
            self.buffer_len = data.len();
        }
    }

    fn finalize_hex(mut self) -> String {
        let bit_len = self.total_len.wrapping_mul(8);
        self.update(&[0x80]);
        if self.buffer_len > 56 {
            let zeros = [0u8; 64];
            let pad = 64 - self.buffer_len;
            self.update(&zeros[..pad]);
        }
        let zeros = [0u8; 56];
        let pad = 56 - self.buffer_len;
        if pad > 0 {
            self.update(&zeros[..pad]);
        }
        self.update(&bit_len.to_be_bytes());

        let mut out = String::with_capacity(64);
        for word in self.state {
            out.push_str(&format!("{word:08x}"));
        }
        out
    }
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| format!("读取更新文件失败：{e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("计算更新包哈希失败：{e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize_hex())
}

fn update_storage_dir() -> PathBuf {
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let dir = PathBuf::from(local).join("HyperDesk").join("updates");
        if !dir.as_os_str().is_empty() {
            return dir;
        }
    }
    std::env::temp_dir().join("HyperDesk-update")
}

fn pending_manifest_path(storage_dir: &Path) -> PathBuf {
    storage_dir.join(PENDING_MANIFEST_FILE)
}

fn read_pending_manifest(storage_dir: &Path) -> Option<PendingUpdate> {
    let raw = fs::read_to_string(pending_manifest_path(storage_dir)).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    let version = val["version"].as_str()?.trim().to_owned();
    let asset_name = val["assetName"].as_str()?.trim().to_owned();
    let asset_kind = val["assetKind"].as_str()?.trim().to_owned();
    let file_path = PathBuf::from(val["filePath"].as_str()?.trim());
    let checksums_b64 = val["checksumsB64"].as_str()?.trim().to_owned();
    let signature_b64 = val["signatureB64"].as_str()?.trim().to_owned();
    let package_signature = val["packageSignature"]
        .as_str()
        .unwrap_or("")
        .trim()
        .to_owned();
    let signed = !package_signature.is_empty()
        || (!checksums_b64.is_empty() && !signature_b64.is_empty());
    if version.is_empty()
        || asset_name.is_empty()
        || asset_kind.is_empty()
        || file_path.as_os_str().is_empty()
        || !signed
    {
        return None;
    }
    Some(PendingUpdate {
        version,
        asset_name,
        asset_kind,
        file_path,
        checksums_b64,
        signature_b64,
        package_signature,
        install_on_next_launch: val["installOnNextLaunch"].as_bool().unwrap_or(false),
        attempts: val["attempts"].as_u64().unwrap_or(0),
    })
}

fn write_pending_manifest(storage_dir: &Path, pending: &PendingUpdate) -> Result<(), String> {
    fs::create_dir_all(storage_dir).map_err(|e| format!("创建更新目录失败：{e}"))?;
    let payload = json!({
        "version": pending.version,
        "assetName": pending.asset_name,
        "assetKind": pending.asset_kind,
        "filePath": pending.file_path.to_string_lossy(),
        "checksumsB64": pending.checksums_b64,
        "signatureB64": pending.signature_b64,
        "packageSignature": pending.package_signature,
        "installOnNextLaunch": pending.install_on_next_launch,
        "attempts": pending.attempts,
    });
    let text =
        serde_json::to_string_pretty(&payload).map_err(|e| format!("序列化更新状态失败：{e}"))?;
    fs::write(pending_manifest_path(storage_dir), text)
        .map_err(|e| format!("保存更新状态失败：{e}"))
}

fn clear_pending_update(storage_dir: &Path) {
    if let Some(pending) = read_pending_manifest(storage_dir) {
        let _ = fs::remove_file(&pending.file_path);
        if let Some(parent) = pending.file_path.parent() {
            if parent.starts_with(storage_dir) && parent != storage_dir {
                let _ = fs::remove_dir_all(parent);
            }
        }
    }
    let _ = fs::remove_file(pending_manifest_path(storage_dir));
}

fn verify_staged_update(pending: &PendingUpdate) -> Result<(), String> {
    if !pending.file_path.is_file() {
        return Err("已下载的更新文件不存在，请重新下载".into());
    }
    if !pending.package_signature.is_empty() {
        let bytes =
            fs::read(&pending.file_path).map_err(|e| format!("读取更新文件失败：{e}"))?;
        return xiaofany_update::verify(
            UPDATE_PUBLIC_KEY,
            &pending.version,
            &bytes,
            &pending.package_signature,
        )
        .map_err(|e| e.to_string());
    }
    let checksums = BASE64
        .decode(pending.checksums_b64.trim())
        .map_err(|_| "已缓存的校验文件格式无效".to_owned())?;
    let signature = BASE64
        .decode(pending.signature_b64.trim())
        .map_err(|_| "已缓存的签名格式无效".to_owned())?;
    let actual_sha256 = sha256_file(&pending.file_path)?;
    verify_download(
        &DownloadResult {
            sha256: actual_sha256,
            checksums,
            signature,
        },
        &pending.asset_name,
        &pending.version,
    )
}

fn parse_semver(raw: &str) -> Option<SemVer> {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let without_build = stripped.split('+').next()?.trim();
    let (core, pre_str) = match without_build.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (without_build, None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    let pre = match pre_str {
        Some(p) if !p.is_empty() => p.split('.').map(str::to_owned).collect(),
        _ => Vec::new(),
    };
    Some(SemVer {
        major,
        minor,
        patch,
        pre,
    })
}

fn cmp_prerelease_ident(a: &str, b: &str) -> Ordering {
    match (a.parse::<u64>(), b.parse::<u64>()) {
        (Ok(na), Ok(nb)) => na.cmp(&nb),
        (Ok(_), Err(_)) => Ordering::Less,
        (Err(_), Ok(_)) => Ordering::Greater,
        (Err(_), Err(_)) => a.cmp(b),
    }
}

fn is_newer_version(current: &str, candidate: &str) -> bool {
    let (Some(cur), Some(cand)) = (parse_semver(current), parse_semver(candidate)) else {
        return false;
    };
    match (cand.major, cand.minor, cand.patch).cmp(&(cur.major, cur.minor, cur.patch)) {
        Ordering::Greater => return true,
        Ordering::Less => return false,
        Ordering::Equal => {}
    }
    match (cur.pre.is_empty(), cand.pre.is_empty()) {
        (true, true) => false,
        (true, false) => false,
        (false, true) => true,
        (false, false) => {
            for (a, b) in cand.pre.iter().zip(cur.pre.iter()) {
                match cmp_prerelease_ident(a, b) {
                    Ordering::Equal => continue,
                    Ordering::Greater => return true,
                    Ordering::Less => return false,
                }
            }
            cand.pre.len() > cur.pre.len()
        }
    }
}

fn validate_github_url(raw: &str) -> Result<String, String> {
    let url = raw.trim();
    if url.is_empty() || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("更新链接无效".into());
    }
    let rest = url
        .strip_prefix("https://")
        .ok_or_else(|| "更新链接必须使用 HTTPS".to_owned())?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err("更新链接域名无效".into());
    }
    let host = authority
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let allowed = host == "github.com"
        || host == "api.github.com"
        || host.ends_with(".githubusercontent.com");
    if !allowed {
        return Err(format!("拒绝访问非 GitHub 域名：{host}"));
    }
    Ok(url.to_owned())
}

fn validate_release_page_url(raw: &str) -> Result<String, String> {
    let url = raw.trim();
    if url.is_empty() || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Release 页面链接无效".into());
    }
    let expected_prefix = format!("https://github.com/{GITHUB_REPO}");
    if !url.starts_with(&expected_prefix) {
        return Err("仅允许打开本仓库的 GitHub Releases 页面".into());
    }
    Ok(url.to_owned())
}

fn detect_install_kind_from_path(exe_path: &Path) -> &'static str {
    if let Some(parent) = exe_path.parent() {
        if parent.join("uninstall.exe").is_file() {
            return "nsis";
        }
    }
    let lower = exe_path.to_string_lossy().to_ascii_lowercase();
    for env_key in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(dir) = std::env::var_os(env_key) {
            let dir_lower = dir.to_string_lossy().to_ascii_lowercase();
            if !dir_lower.is_empty() && lower.starts_with(&dir_lower) {
                return "installed";
            }
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let programs = PathBuf::from(local)
            .join("Programs")
            .to_string_lossy()
            .to_ascii_lowercase();
        if !programs.is_empty() && lower.starts_with(&programs) {
            return "installed";
        }
    }
    "portable"
}

fn current_install_kind() -> &'static str {
    std::env::current_exe()
        .map(|p| detect_install_kind_from_path(&p))
        .unwrap_or("portable")
}

fn select_release_asset(
    assets: &[Value],
    install_kind: &str,
) -> (Option<SelectedAsset>, VerificationUrls) {
    let mut portable: Option<SelectedAsset> = None;
    let mut nsis: Option<SelectedAsset> = None;
    let mut msi: Option<SelectedAsset> = None;
    let mut verification = VerificationUrls::default();

    for item in assets {
        let Some(name) = item["name"].as_str() else {
            continue;
        };
        let Some(raw_url) = item["browser_download_url"].as_str() else {
            continue;
        };
        let size = item["size"].as_u64().unwrap_or(0);
        let lower = name.to_ascii_lowercase();

        if lower == CHECKSUMS_FILE.to_ascii_lowercase() {
            verification.checksums = validate_github_url(raw_url).ok();
            continue;
        }
        if lower == CHECKSUMS_SIG_FILE.to_ascii_lowercase() {
            verification.signature = validate_github_url(raw_url).ok();
            continue;
        }

        if lower.ends_with(".msi") {
            if msi.is_none() {
                if let Ok(valid) = validate_github_url(raw_url) {
                    msi = Some(SelectedAsset {
                        name: name.to_owned(),
                        kind: "msi".into(),
                        url: valid,
                        size,
                    });
                }
            }
        } else if lower.ends_with("-portable.exe") || lower == "hyper-desk.exe" {
            if portable.is_none() {
                if let Ok(valid) = validate_github_url(raw_url) {
                    portable = Some(SelectedAsset {
                        name: name.to_owned(),
                        kind: "portable".into(),
                        url: valid,
                        size,
                    });
                }
            }
        } else if lower.ends_with("-setup.exe") || lower.ends_with(".exe") {
            if nsis.is_none() {
                if let Ok(valid) = validate_github_url(raw_url) {
                    nsis = Some(SelectedAsset {
                        name: name.to_owned(),
                        kind: "nsis".into(),
                        url: valid,
                        size,
                    });
                }
            }
        }
    }

    let chosen = match install_kind {
        "nsis" | "installed" => nsis.or(msi).or(portable),
        _ => portable.or(nsis).or(msi),
    };
    (chosen, verification)
}

fn decode_base64_text(raw: &str, what: &str) -> Result<String, String> {
    let bytes = BASE64
        .decode(raw.trim())
        .map_err(|_| format!("{what}格式无效"))?;
    String::from_utf8(bytes).map_err(|_| format!("{what}格式无效"))
}

/// Verify that SHA256SUMS.txt was signed by the release key for exactly this
/// version. Returns the verified checksum text.
fn verify_signed_checksums(
    public_key_b64: &str,
    checksums: &[u8],
    signature_b64: &[u8],
    expected_version: &str,
) -> Result<String, String> {
    let public_key = PublicKey::decode(&decode_base64_text(public_key_b64, "更新公钥")?)
        .map_err(|_| "更新公钥无效".to_owned())?;
    let signature_raw =
        std::str::from_utf8(signature_b64).map_err(|_| "更新签名格式无效".to_owned())?;
    let signature = Signature::decode(&decode_base64_text(signature_raw, "更新签名")?)
        .map_err(|_| "更新签名格式无效".to_owned())?;
    public_key
        .verify(checksums, &signature, false)
        .map_err(|_| "更新签名校验失败，已拒绝安装".to_owned())?;

    let mut file = None;
    let mut version = None;
    for field in signature.trusted_comment().split('\t') {
        if let Some((key, value)) = field.split_once(':') {
            match key.trim() {
                "file" => file = Some(value.trim()),
                "version" => version = Some(value.trim()),
                _ => {}
            }
        }
    }
    if !file.is_some_and(|f| f.eq_ignore_ascii_case(CHECKSUMS_FILE)) {
        return Err("更新签名对应的文件不匹配，已拒绝安装".into());
    }
    if version != Some(expected_version) {
        return Err("更新签名对应的版本不匹配，已拒绝安装".into());
    }
    String::from_utf8(checksums.to_vec()).map_err(|_| "SHA256SUMS.txt 编码无效".to_owned())
}

fn parse_sha256sums(content: &str, file_name: &str) -> Option<String> {
    let target = file_name.trim().to_ascii_lowercase();
    for line in content.trim_start_matches('\u{feff}').lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        let hash = parts.next()?.trim();
        let name_part = parts.next()?.trim().trim_start_matches('*');
        if hash.len() != 64 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        if name_part.to_ascii_lowercase() == target {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

fn fetch_release_json(api_url: &str) -> Result<Value, String> {
    let ua = format!("HyperDesk/{CURRENT_VERSION}");
    let output = powershell()?
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            CHECK_RELEASE_SCRIPT,
        ])
        .env("UPD_API_URL", api_url)
        .env("UPD_UA", &ua)
        .output()
        .map_err(|e| format!("启动更新检查失败：{e}"))?;

    if !output.status.success() {
        let msg = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        return Err(if msg.is_empty() {
            "检查更新失败，请稍后重试".into()
        } else {
            msg
        });
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    let trimmed = raw.trim().trim_start_matches('\u{feff}');
    serde_json::from_str::<Value>(trimmed).map_err(|e| format!("解析 GitHub Release 数据失败：{e}"))
}

fn download_asset_with_progress(
    url: &str,
    verification: &VerificationUrls,
    part_path: &Path,
    final_path: &Path,
    mut on_progress: impl FnMut(u64, u64, u64),
) -> Result<DownloadResult, String> {
    let ua = format!("HyperDesk/{CURRENT_VERSION}");
    let mut child = powershell()?
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            DOWNLOAD_UPDATE_SCRIPT,
        ])
        .env("UPD_URL", url)
        .env("UPD_PART", part_path)
        .env("UPD_FINAL", final_path)
        .env(
            "UPD_CHECKSUMS_URL",
            verification.checksums.as_deref().unwrap_or(""),
        )
        .env(
            "UPD_SIG_URL",
            verification.signature.as_deref().unwrap_or(""),
        )
        .env("UPD_UA", &ua)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("启动更新包下载失败：{e}"))?;

    let mut sha256 = String::new();
    let mut checksums_b64 = String::new();
    let mut signature_b64 = String::new();

    if let Some(stdout) = child.stdout.take() {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            if let Ok(val) = serde_json::from_str::<Value>(&line) {
                if val["done"].as_bool() == Some(true) {
                    sha256 = val["sha256"].as_str().unwrap_or("").to_ascii_lowercase();
                    checksums_b64 = val["checksums"].as_str().unwrap_or("").to_owned();
                    signature_b64 = val["signature"].as_str().unwrap_or("").to_owned();
                } else {
                    let downloaded = val["downloaded"].as_u64().unwrap_or(0);
                    let total = val["total"].as_u64().unwrap_or(0);
                    let speed = val["speed"].as_u64().unwrap_or(0);
                    on_progress(downloaded, total, speed);
                }
            }
        }
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("等待更新包下载完成失败：{e}"))?;

    if !output.status.success() {
        let _ = fs::remove_file(part_path);
        let msg = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        return Err(if msg.is_empty() {
            "下载更新包失败，请检查网络连接".into()
        } else {
            msg
        });
    }

    if sha256.len() != 64 {
        return Err("未能计算更新包的 SHA-256 校验值".into());
    }
    let checksums = BASE64
        .decode(checksums_b64.trim())
        .map_err(|_| "未能读取 SHA256SUMS.txt".to_owned())?;
    let signature = BASE64
        .decode(signature_b64.trim())
        .map_err(|_| "未能读取更新签名".to_owned())?;
    if checksums.is_empty() || signature.is_empty() {
        return Err("更新签名校验文件为空，已拒绝安装".into());
    }

    Ok(DownloadResult {
        sha256,
        checksums,
        signature,
    })
}

fn verify_download(
    download: &DownloadResult,
    asset_name: &str,
    version: &str,
) -> Result<(), String> {
    let checksums_text = verify_signed_checksums(
        UPDATE_PUBLIC_KEY,
        &download.checksums,
        &download.signature,
        version,
    )?;
    let expected = parse_sha256sums(&checksums_text, asset_name)
        .ok_or_else(|| "SHA256SUMS.txt 中没有该更新包的校验值，已拒绝安装".to_owned())?;
    if download.sha256 != expected {
        return Err("更新包 SHA-256 校验失败，已删除文件以保障安全".into());
    }
    Ok(())
}

fn spawn_apply_script(
    storage_dir: &Path,
    src_path: &Path,
    target_exe: &Path,
    kind: &str,
) -> Result<(), String> {
    fs::create_dir_all(storage_dir).map_err(|e| format!("创建更新目录失败：{e}"))?;
    let script_path = storage_dir.join(APPLY_SCRIPT_FILE);
    let log_path = storage_dir.join(APPLY_LOG_FILE);

    // Write with UTF-8 BOM so Windows PowerShell 5.1 parses UTF-8 reliably.
    let mut script_bytes = vec![0xEF, 0xBB, 0xBF];
    script_bytes.extend_from_slice(APPLY_UPDATE_SCRIPT.as_bytes());
    fs::write(&script_path, script_bytes).map_err(|e| format!("写入更新脚本失败：{e}"))?;

    let ps_exe = PathBuf::from(std::env::var_os("SystemRoot").ok_or("缺少 Windows 系统路径")?)
        .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");

    Command::new(ps_exe)
        .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)
        .current_dir(std::env::temp_dir())
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script_path)
        .env("UPD_PID", std::process::id().to_string())
        .env("UPD_SRC", src_path)
        .env("UPD_TARGET", target_exe)
        .env("UPD_KIND", kind)
        .env("UPD_LOG", &log_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("启动更新安装程序失败：{e}"))?;

    Ok(())
}

/// Called once at the very beginning of `main()`. If the user previously chose
/// "Install later" and a verified newer update package is waiting on disk,
/// spawns the installer helper and returns `true` so `main()` exits immediately.
pub fn try_apply_pending_on_startup() -> bool {
    if cfg!(debug_assertions) {
        return false;
    }
    let storage_dir = update_storage_dir();
    let Some(mut pending) = read_pending_manifest(&storage_dir) else {
        return false;
    };

    if !is_newer_version(CURRENT_VERSION, &pending.version) {
        clear_pending_update(&storage_dir);
        return false;
    }

    if !pending.install_on_next_launch {
        return false;
    }

    if pending.attempts >= MAX_STARTUP_APPLY_ATTEMPTS {
        pending.install_on_next_launch = false;
        let _ = write_pending_manifest(&storage_dir, &pending);
        return false;
    }

    if verify_staged_update(&pending).is_err() {
        clear_pending_update(&storage_dir);
        return false;
    }

    let Ok(current_exe) = std::env::current_exe() else {
        return false;
    };

    pending.attempts += 1;
    let _ = write_pending_manifest(&storage_dir, &pending);

    spawn_apply_script(
        &storage_dir,
        &pending.file_path,
        &current_exe,
        &pending.asset_kind,
    )
    .is_ok()
}

pub fn check_update(app: &AppHandle, manager: &UpdateManager) -> Reply {
    match current_install_kind() {
        "portable" => check_portable(manager),
        install_kind => check_installed(app, manager, install_kind),
    }
}

/// 存在电脑上的安装包还能用时返回它。
fn staged_for(storage_dir: &Path, version: &str, asset_name: &str) -> Option<PendingUpdate> {
    read_pending_manifest(storage_dir).filter(|pending| {
        pending.version == version
            && pending.asset_name.eq_ignore_ascii_case(asset_name)
            && verify_staged_update(pending).is_ok()
    })
}

fn check_installed(app: &AppHandle, manager: &UpdateManager, install_kind: &str) -> Reply {
    let storage_dir = update_storage_dir();
    let options = Options::from_config(app).map_err(|e| e.to_string())?;
    let found = tauri::async_runtime::block_on(xiaofany_update::check(app, &options))
        .map_err(|e| e.to_string())?;

    let Some(found) = found else {
        let mut guard = manager
            .state
            .lock()
            .map_err(|_| "更新状态锁定失败".to_owned())?;
        if !guard.downloading && !guard.installing {
            // 下好的版本撤回了也会走到这里，不能再装。
            clear_pending_update(&storage_dir);
            guard.latest_plan = None;
            guard.staged = None;
        }
        return Ok(json!({
            "currentVersion": CURRENT_VERSION,
            "latestVersion": CURRENT_VERSION,
            "hasUpdate": false,
            "noReleases": false,
            "installKind": install_kind,
            "releaseName": "",
            "notes": "",
            "publishedAt": "",
            "releaseUrl": RELEASES_PAGE_URL,
            "assetName": "",
            "assetKind": "",
            "assetSize": 0,
            "ready": false,
            "deferred": false,
            "mandatory": false,
        }));
    };

    let asset = SelectedAsset {
        name: safe_asset_name(found.file_name())?,
        kind: "nsis".into(),
        url: String::new(),
        size: 0,
    };
    let version = found.version().to_owned();
    let staged = staged_for(&storage_dir, &version, &asset.name);
    let reply = json!({
        "currentVersion": CURRENT_VERSION,
        "latestVersion": version,
        "hasUpdate": true,
        "noReleases": false,
        "installKind": install_kind,
        "releaseName": format!("HyperDesk v{version}"),
        "notes": found.notes(),
        "publishedAt": found.published_at(),
        "releaseUrl": format!("{RELEASES_PAGE_URL}/tag/v{version}"),
        "assetName": asset.name,
        "assetKind": asset.kind,
        "assetSize": 0,
        "ready": staged.is_some(),
        "deferred": staged.as_ref().is_some_and(|p| p.install_on_next_launch),
        "mandatory": found.mandatory(),
    });
    let mut guard = manager
        .state
        .lock()
        .map_err(|_| "更新状态锁定失败".to_owned())?;
    guard.staged = staged;
    guard.latest_plan = Some(UpdatePlan {
        latest_version: version,
        asset,
        source: Source::Package(Box::new(found)),
    });
    Ok(reply)
}

/// 文件名来自服务器，要拼进本机路径：只认普通的安装包名字。
fn safe_asset_name(name: &str) -> Result<String, String> {
    let plain = name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if plain && !name.starts_with('.') && name.to_ascii_lowercase().ends_with(".exe") {
        return Ok(name.to_owned());
    }
    Err(format!("更新服务器给出的文件名无效：{name}"))
}

fn check_portable(manager: &UpdateManager) -> Reply {
    let install_kind = "portable";
    let storage_dir = update_storage_dir();
    let body = fetch_release_json(RELEASES_API_URL)?;

    if body["noReleases"].as_bool() == Some(true) {
        if let Ok(mut guard) = manager.state.lock() {
            guard.latest_plan = None;
            guard.staged = None;
        }
        return Ok(json!({
            "currentVersion": CURRENT_VERSION,
            "latestVersion": CURRENT_VERSION,
            "hasUpdate": false,
            "noReleases": true,
            "installKind": install_kind,
            "releaseName": "",
            "notes": "",
            "publishedAt": "",
            "releaseUrl": RELEASES_PAGE_URL,
            "assetName": "",
            "assetKind": "",
            "assetSize": 0,
            "ready": false,
            "deferred": false,
        }));
    }

    let tag_name = body["tag_name"].as_str().unwrap_or("").trim();
    if tag_name.is_empty() {
        return Err("GitHub Release 缺少版本标签信息".into());
    }
    let latest_version = tag_name
        .strip_prefix('v')
        .or_else(|| tag_name.strip_prefix('V'))
        .unwrap_or(tag_name)
        .to_owned();

    let has_update = is_newer_version(CURRENT_VERSION, &latest_version);
    let release_name = body["name"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(tag_name)
        .to_owned();
    let notes = body["body"].as_str().unwrap_or("").to_owned();
    let published_at = body["published_at"].as_str().unwrap_or("").to_owned();
    let release_url = body["html_url"]
        .as_str()
        .and_then(|u| validate_release_page_url(u).ok())
        .unwrap_or_else(|| RELEASES_PAGE_URL.to_owned());

    let empty_assets = Vec::new();
    let assets = body["assets"].as_array().unwrap_or(&empty_assets);
    let (selected, verification) = select_release_asset(assets, install_kind);

    let (asset_name, asset_kind, asset_size) = match &selected {
        Some(a) => (a.name.clone(), a.kind.clone(), a.size),
        None => (String::new(), String::new(), 0),
    };

    let mut ready = false;
    let mut deferred = false;
    let mut valid_staged = None;

    if has_update {
        if let Some(pending) = staged_for(&storage_dir, &latest_version, &asset_name) {
            ready = true;
            deferred = pending.install_on_next_launch;
            valid_staged = Some(pending);
        }
    } else if let Some(pending) = read_pending_manifest(&storage_dir) {
        if !is_newer_version(CURRENT_VERSION, &pending.version) {
            clear_pending_update(&storage_dir);
        }
    }

    if let Ok(mut guard) = manager.state.lock() {
        guard.latest_plan = if has_update {
            selected.map(|asset| UpdatePlan {
                latest_version: latest_version.clone(),
                asset,
                source: Source::Github(verification),
            })
        } else {
            None
        };
        guard.staged = valid_staged;
    }

    Ok(json!({
        "currentVersion": CURRENT_VERSION,
        "latestVersion": latest_version,
        "hasUpdate": has_update,
        "noReleases": false,
        "installKind": install_kind,
        "releaseName": release_name,
        "notes": notes,
        "publishedAt": published_at,
        "releaseUrl": release_url,
        "assetName": asset_name,
        "assetKind": asset_kind,
        "assetSize": asset_size,
        "ready": ready,
        "deferred": deferred,
    }))
}

/// 从官网下载，不行再换 GitHub。进度最多每 200 毫秒报一次。
fn download_package(
    app: &AppHandle,
    found: &Found,
    on_progress: impl Fn(u64, u64, u64),
) -> Result<xiaofany_update::Package, String> {
    let options = Options::from_config(app).map_err(|e| e.to_string())?;
    let mut started = Instant::now();
    let mut reported: Option<Instant> = None;
    let mut fallback = false;
    let download = xiaofany_update::download(app, &options, found, |progress| {
        if progress.fallback != fallback {
            fallback = progress.fallback;
            started = Instant::now();
            reported = None;
        }
        let done = progress.total == Some(progress.downloaded);
        if !done && reported.is_some_and(|at| at.elapsed() < Duration::from_millis(200)) {
            return;
        }
        reported = Some(Instant::now());
        let elapsed = started.elapsed().as_millis().max(1) as u64;
        on_progress(
            progress.downloaded,
            progress.total.unwrap_or(0),
            progress.downloaded * 1000 / elapsed,
        );
    });
    tauri::async_runtime::block_on(download).map_err(|e| e.to_string())
}

pub fn download_update(app: AppHandle, manager: &UpdateManager) -> Reply {
    if cfg!(debug_assertions) {
        return Err(
            "开发模式不支持自动下载安装更新，请点击「在 GitHub 查看」或使用发布版测试".into(),
        );
    }

    let (plan, existing_staged) = {
        let mut guard = manager
            .state
            .lock()
            .map_err(|_| "更新状态锁定失败".to_owned())?;
        if guard.downloading {
            return Err("正在下载更新，请稍候".into());
        }
        if guard.installing {
            return Err("正在安装更新，请稍候".into());
        }
        let plan = guard
            .latest_plan
            .clone()
            .ok_or_else(|| "没有可下载的更新，请先点击「检查更新」".to_owned())?;
        let existing = guard.staged.clone();
        guard.downloading = true;
        (plan, existing)
    };

    let _guard = DownloadGuard {
        manager: manager.clone(),
    };

    let storage_dir = update_storage_dir();

    if let Some(staged) = existing_staged.or_else(|| read_pending_manifest(&storage_dir)) {
        if staged.version == plan.latest_version
            && staged.asset_name.eq_ignore_ascii_case(&plan.asset.name)
            && verify_staged_update(&staged).is_ok()
        {
            if let Ok(mut guard) = manager.state.lock() {
                guard.staged = Some(staged.clone());
            }
            let _ = app.emit(
                "app-update-progress",
                json!({
                    "stage": "ready",
                    "downloaded": plan.asset.size,
                    "total": plan.asset.size,
                    "speed": 0,
                    "percent": 100,
                }),
            );
            return Ok(json!({
                "ready": true,
                "version": staged.version,
                "deferred": staged.install_on_next_launch,
            }));
        }
    }

    let version_dir = storage_dir.join(&plan.latest_version);
    fs::create_dir_all(&version_dir).map_err(|e| format!("创建更新缓存目录失败：{e}"))?;

    let final_path = version_dir.join(&plan.asset.name);
    let part_path = version_dir.join(format!("{}.part", plan.asset.name));

    let app_progress = app.clone();
    let on_progress = move |downloaded: u64, total: u64, speed: u64| {
        let percent = if total > 0 {
            Some(((downloaded as f64 / total as f64) * 100.0).min(100.0))
        } else {
            None
        };
        let _ = app_progress.emit(
            "app-update-progress",
            json!({
                "stage": "downloading",
                "downloaded": downloaded,
                "total": total,
                "speed": speed,
                "percent": percent,
            }),
        );
    };

    let mut pending = PendingUpdate {
        version: plan.latest_version.clone(),
        asset_name: plan.asset.name.clone(),
        asset_kind: plan.asset.kind.clone(),
        file_path: final_path.clone(),
        checksums_b64: String::new(),
        signature_b64: String::new(),
        package_signature: String::new(),
        install_on_next_launch: false,
        attempts: 0,
    };
    match &plan.source {
        Source::Github(verification) => {
            if verification.checksums.is_none() || verification.signature.is_none() {
                return Err(
                    "该版本未提供签名校验文件，无法自动下载，请点击「在 GitHub 查看」手动下载"
                        .into(),
                );
            }
            let download = download_asset_with_progress(
                &plan.asset.url,
                verification,
                &part_path,
                &final_path,
                on_progress,
            )?;
            pending.checksums_b64 = BASE64.encode(&download.checksums);
            pending.signature_b64 = BASE64.encode(&download.signature);
        }
        Source::Package(found) => {
            let package = download_package(&app, found, on_progress)?;
            fs::write(&part_path, &package.bytes)
                .and_then(|()| fs::rename(&part_path, &final_path))
                .map_err(|e| format!("保存更新包失败：{e}"))?;
            pending.package_signature = package.signature;
        }
    }

    let _ = app.emit(
        "app-update-progress",
        json!({
            "stage": "verifying",
            "downloaded": plan.asset.size,
            "total": plan.asset.size,
            "speed": 0,
            "percent": 100,
        }),
    );

    if let Err(error) = verify_staged_update(&pending) {
        let _ = fs::remove_file(&final_path);
        return Err(error);
    }

    write_pending_manifest(&storage_dir, &pending)?;

    if let Ok(mut guard) = manager.state.lock() {
        guard.staged = Some(pending.clone());
    }

    let _ = app.emit(
        "app-update-progress",
        json!({
            "stage": "ready",
            "downloaded": plan.asset.size,
            "total": plan.asset.size,
            "speed": 0,
            "percent": 100,
        }),
    );

    Ok(json!({
        "ready": true,
        "version": pending.version,
        "deferred": false,
    }))
}

pub fn defer_update(manager: &UpdateManager) -> Reply {
    let storage_dir = update_storage_dir();
    let mut pending = {
        let guard = manager
            .state
            .lock()
            .map_err(|_| "更新状态锁定失败".to_owned())?;
        guard.staged.clone()
    }
    .or_else(|| read_pending_manifest(&storage_dir))
    .ok_or_else(|| "没有已准备就绪的更新包".to_owned())?;

    verify_staged_update(&pending)?;
    pending.install_on_next_launch = true;
    pending.attempts = 0;
    write_pending_manifest(&storage_dir, &pending)?;

    if let Ok(mut guard) = manager.state.lock() {
        guard.staged = Some(pending.clone());
    }

    Ok(json!({
        "deferred": true,
        "version": pending.version,
    }))
}

pub fn install_update(app: AppHandle, manager: &UpdateManager) -> Reply {
    if cfg!(debug_assertions) {
        return Err("开发模式不支持自动安装更新，请点击「在 GitHub 查看」或使用发布版测试".into());
    }

    let storage_dir = update_storage_dir();

    let mut staged = {
        let mut guard = manager
            .state
            .lock()
            .map_err(|_| "更新状态锁定失败".to_owned())?;
        if guard.installing {
            return Err("正在安装更新，请稍候".into());
        }
        if guard.downloading {
            return Err("正在下载更新，请等待下载完成".into());
        }
        let pending = guard
            .staged
            .clone()
            .or_else(|| read_pending_manifest(&storage_dir))
            .ok_or_else(|| "更新包尚未准备就绪，请先等待下载完成".to_owned())?;
        guard.installing = true;
        pending
    };

    let _guard = InstallGuard {
        manager: manager.clone(),
    };

    if let Err(error) = verify_staged_update(&staged) {
        clear_pending_update(&storage_dir);
        if let Ok(mut guard) = manager.state.lock() {
            guard.staged = None;
        }
        return Err(error);
    }

    let _ = app.emit(
        "app-update-progress",
        json!({
            "stage": "installing",
            "downloaded": 100,
            "total": 100,
            "speed": 0,
            "percent": 100,
        }),
    );

    let current_exe = std::env::current_exe().map_err(|e| format!("无法获取当前程序路径：{e}"))?;

    staged.install_on_next_launch = false;
    let _ = write_pending_manifest(&storage_dir, &staged);

    spawn_apply_script(
        &storage_dir,
        &staged.file_path,
        &current_exe,
        &staged.asset_kind,
    )?;

    let app_exit = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(250));
        app_exit.exit(0);
    });

    Ok(json!({
        "started": true,
        "restarting": true,
    }))
}

pub fn open_release_page(url: Option<String>) -> Reply {
    let raw = url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(RELEASES_PAGE_URL);
    let safe_url = validate_release_page_url(raw)?;
    Command::new("explorer")
        .arg(&safe_url)
        .spawn()
        .map_err(|e| format!("无法打开浏览器：{e}"))?;
    Ok(json!({ "opened": true }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };

    #[test]
    fn sha256_vectors() {
        let mut empty = Sha256::new();
        empty.update(b"");
        assert_eq!(
            empty.finalize_hex(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );

        let mut abc = Sha256::new();
        abc.update(b"abc");
        assert_eq!(
            abc.finalize_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );

        let mut payload = Sha256::new();
        payload.update(b"hyperdesk-update-test-payload");
        assert_eq!(
            payload.finalize_hex(),
            "ada545ade834d92c6103a8c7b4aff1d109e96596b57dad826c95a2819e8c15d6"
        );
    }

    #[test]
    fn semver_comparison() {
        assert!(is_newer_version("0.1.0", "0.2.0"));
        assert!(is_newer_version("0.1.0", "v0.1.1"));
        assert!(is_newer_version("0.1.0", "1.0.0"));
        assert!(!is_newer_version("0.1.0", "0.1.0"));
        assert!(!is_newer_version("0.2.0", "0.1.9"));
        assert!(is_newer_version("0.2.0-beta.1", "0.2.0"));
        assert!(is_newer_version("0.2.0-beta.1", "0.2.0-beta.2"));
        assert!(is_newer_version("0.2.0-alpha.1", "0.2.0-beta.1"));
        assert!(!is_newer_version("0.2.0", "0.2.0-rc.1"));
        assert!(!is_newer_version("0.1.0", "not-a-version"));
    }

    #[test]
    fn github_url_validation() {
        assert!(validate_github_url(
            "https://github.com/seansongx/hyper-desk/releases/download/v0.2.0/HyperDesk_0.2.0_x64-portable.exe"
        )
        .is_ok());
        assert!(validate_github_url(
            "https://objects.githubusercontent.com/github-production-release-asset/test"
        )
        .is_ok());
        assert!(validate_github_url("http://github.com/seansongx/hyper-desk").is_err());
        assert!(validate_github_url("https://evil.example.com/app.exe").is_err());
        assert!(validate_github_url("https://user:pass@github.com/a").is_err());

        assert!(
            validate_release_page_url("https://github.com/seansongx/hyper-desk/releases").is_ok()
        );
        assert!(validate_release_page_url(
            "https://github.com/seansongx/hyper-desk/releases/tag/v0.2.0"
        )
        .is_ok());
        assert!(validate_release_page_url("https://github.com/other/repo/releases").is_err());
    }

    #[test]
    fn asset_selection_by_install_kind() {
        let assets = vec![
            json!({
                "name": "HyperDesk_0.2.0_x64-portable.exe",
                "browser_download_url": "https://github.com/seansongx/hyper-desk/releases/download/v0.2.0/HyperDesk_0.2.0_x64-portable.exe",
                "size": 100
            }),
            json!({
                "name": "HyperDesk_0.2.0_x64-setup.exe",
                "browser_download_url": "https://github.com/seansongx/hyper-desk/releases/download/v0.2.0/HyperDesk_0.2.0_x64-setup.exe",
                "size": 200
            }),
            json!({
                "name": "HyperDesk_0.2.0_x64_en-US.msi",
                "browser_download_url": "https://github.com/seansongx/hyper-desk/releases/download/v0.2.0/HyperDesk_0.2.0_x64_en-US.msi",
                "size": 300
            }),
            json!({
                "name": "HyperDesk_0.2.0_x64-setup.exe.sig",
                "browser_download_url": "https://github.com/seansongx/hyper-desk/releases/download/v0.2.0/HyperDesk_0.2.0_x64-setup.exe.sig",
                "size": 1
            }),
            json!({
                "name": "latest.json",
                "browser_download_url": "https://github.com/seansongx/hyper-desk/releases/download/v0.2.0/latest.json",
                "size": 1
            }),
            json!({
                "name": "SHA256SUMS.txt",
                "browser_download_url": "https://github.com/seansongx/hyper-desk/releases/download/v0.2.0/SHA256SUMS.txt",
                "size": 400
            }),
            json!({
                "name": "SHA256SUMS.txt.sig",
                "browser_download_url": "https://github.com/seansongx/hyper-desk/releases/download/v0.2.0/SHA256SUMS.txt.sig",
                "size": 500
            }),
        ];

        let (portable_asset, verification) = select_release_asset(&assets, "portable");
        assert_eq!(portable_asset.unwrap().kind, "portable");
        assert!(verification.checksums.unwrap().ends_with("/SHA256SUMS.txt"));
        assert!(verification
            .signature
            .unwrap()
            .ends_with("/SHA256SUMS.txt.sig"));

        let (_, unsigned) = select_release_asset(&assets[..assets.len() - 1], "portable");
        assert!(unsigned.signature.is_none());

        let (nsis_asset, _) = select_release_asset(&assets, "nsis");
        assert_eq!(nsis_asset.unwrap().kind, "nsis");

        let (installed_asset, _) = select_release_asset(&assets, "installed");
        assert_eq!(installed_asset.unwrap().kind, "nsis");
    }

    #[test]
    fn sha256sums_parsing() {
        let sample = "\u{feff}aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  HyperDesk_0.2.0_x64-portable.exe\n\
                      BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB *HyperDesk_0.2.0_x64-setup.exe\n";
        assert_eq!(
            parse_sha256sums(sample, "HyperDesk_0.2.0_x64-portable.exe").as_deref(),
            Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
        );
        assert_eq!(
            parse_sha256sums(sample, "hyperdesk_0.2.0_x64-setup.exe").as_deref(),
            Some("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")
        );
        assert_eq!(parse_sha256sums(sample, "missing.msi"), None);
    }

    // SHA256SUMS.txt for the test payload, signed with the release key via
    // `tauri signer sign --app-version 9.9.9`.
    const FIXTURE_CHECKSUMS: &str =
        "ada545ade834d92c6103a8c7b4aff1d109e96596b57dad826c95a2819e8c15d6  test.exe\n";
    const FIXTURE_SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSV1NtT0hxRnFZT0xnSnlOUVgwVUU5cWhEQWJLR0NrNVBISUhOd0JXRTEyNXp5cTAyQitPMXdlNm04TEVnQzI0MlpGYW94RVozWkY0UnMrVG41WC9LdGhYYUtJZXkveGdVPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4NzU0NzQ4CWZpbGU6U0hBMjU2U1VNUy50eHQJdmVyc2lvbjo5LjkuOQpXWFZlMUw2QlhqclJFcFhkQnJTVUc5YVROOUllK0k5NmRXOUo2c25XM3J0TVZiWWg3T0RsTWM3ZTFmekdLQ2MvQThycnpzcFR1VTh6NmE1emYxUzFCQT09Cg==";

    #[test]
    fn signed_checksums_verification() {
        let ok = verify_signed_checksums(
            UPDATE_PUBLIC_KEY,
            FIXTURE_CHECKSUMS.as_bytes(),
            FIXTURE_SIGNATURE.as_bytes(),
            "9.9.9",
        )
        .unwrap();
        assert_eq!(ok, FIXTURE_CHECKSUMS);

        // Replaying an older signed manifest for another version is rejected.
        assert!(verify_signed_checksums(
            UPDATE_PUBLIC_KEY,
            FIXTURE_CHECKSUMS.as_bytes(),
            FIXTURE_SIGNATURE.as_bytes(),
            "9.9.10",
        )
        .is_err());

        // Any change to the checksum list breaks the signature.
        let tampered = FIXTURE_CHECKSUMS.replace("ada5", "bda5");
        assert!(verify_signed_checksums(
            UPDATE_PUBLIC_KEY,
            tampered.as_bytes(),
            FIXTURE_SIGNATURE.as_bytes(),
            "9.9.9",
        )
        .is_err());

        assert!(verify_signed_checksums(
            UPDATE_PUBLIC_KEY,
            FIXTURE_CHECKSUMS.as_bytes(),
            b"not-a-signature",
            "9.9.9",
        )
        .is_err());
    }

    #[test]
    fn download_without_matching_checksum_is_rejected() {
        let download = DownloadResult {
            sha256: "ada545ade834d92c6103a8c7b4aff1d109e96596b57dad826c95a2819e8c15d6".into(),
            checksums: FIXTURE_CHECKSUMS.as_bytes().to_vec(),
            signature: FIXTURE_SIGNATURE.as_bytes().to_vec(),
        };
        assert!(verify_download(&download, "test.exe", "9.9.9").is_ok());
        assert!(verify_download(&download, "other.exe", "9.9.9").is_err());
        let wrong_hash = DownloadResult {
            sha256: "0".repeat(64),
            ..download
        };
        assert!(verify_download(&wrong_hash, "test.exe", "9.9.9").is_err());
    }

    #[test]
    fn staged_manifest_roundtrip_and_verification() {
        let temp_dir =
            std::env::temp_dir().join(format!("hyperdesk-staged-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&temp_dir);
        let version_dir = temp_dir.join("9.9.9");
        fs::create_dir_all(&version_dir).unwrap();
        let file_path = version_dir.join("test.exe");
        fs::write(&file_path, b"hyperdesk-update-test-payload").unwrap();

        let pending = PendingUpdate {
            version: "9.9.9".into(),
            asset_name: "test.exe".into(),
            asset_kind: "nsis".into(),
            file_path: file_path.clone(),
            checksums_b64: BASE64.encode(FIXTURE_CHECKSUMS.as_bytes()),
            signature_b64: BASE64.encode(FIXTURE_SIGNATURE.as_bytes()),
            package_signature: String::new(),
            install_on_next_launch: true,
            attempts: 0,
        };
        write_pending_manifest(&temp_dir, &pending).unwrap();

        let loaded = read_pending_manifest(&temp_dir).unwrap();
        assert_eq!(loaded, pending);
        verify_staged_update(&loaded).unwrap();

        // Tampering with the staged binary on disk is caught before applying.
        fs::write(&file_path, b"tampered-payload").unwrap();
        assert!(verify_staged_update(&loaded).is_err());

        clear_pending_update(&temp_dir);
        assert!(read_pending_manifest(&temp_dir).is_none());
        assert!(!file_path.exists());
        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn staged_package_is_verified_by_its_own_signature() {
        // 校验清单本身就是用发布密钥签过的文件，拿它当安装包试。
        let temp_dir =
            std::env::temp_dir().join(format!("hyperdesk-package-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&temp_dir);
        let version_dir = temp_dir.join("9.9.9");
        fs::create_dir_all(&version_dir).unwrap();
        let file_path = version_dir.join("setup.exe");
        fs::write(&file_path, FIXTURE_CHECKSUMS).unwrap();
        let pending = PendingUpdate {
            version: "9.9.9".into(),
            asset_name: "setup.exe".into(),
            asset_kind: "nsis".into(),
            file_path: file_path.clone(),
            checksums_b64: String::new(),
            signature_b64: String::new(),
            package_signature: FIXTURE_SIGNATURE.into(),
            install_on_next_launch: true,
            attempts: 0,
        };
        write_pending_manifest(&temp_dir, &pending).unwrap();
        assert_eq!(read_pending_manifest(&temp_dir).unwrap(), pending);
        assert_eq!(
            staged_for(&temp_dir, "9.9.9", "setup.exe"),
            Some(pending.clone())
        );
        assert_eq!(staged_for(&temp_dir, "9.9.8", "setup.exe"), None);

        let renamed = PendingUpdate {
            version: "9.9.10".into(),
            ..pending.clone()
        };
        assert!(verify_staged_update(&renamed).is_err());
        fs::write(&file_path, b"tampered").unwrap();
        assert!(verify_staged_update(&pending).is_err());

        // 什么签名都没有的记录当作不存在。
        let unsigned = PendingUpdate {
            package_signature: String::new(),
            ..pending
        };
        write_pending_manifest(&temp_dir, &unsigned).unwrap();
        assert!(read_pending_manifest(&temp_dir).is_none());
        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn asset_names_cannot_escape_the_update_folder() {
        assert!(safe_asset_name("HyperDesk_0.2.0_x64-setup.exe").is_ok());
        for name in ["", ".exe", "..%2Fa.exe", "a/b.exe", "a\\b.exe", "a.msi"] {
            assert!(safe_asset_name(name).is_err(), "{name}");
        }
    }

    #[test]
    fn config_uses_the_same_public_key() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(
            config["plugins"]["updater"]["pubkey"].as_str(),
            Some(UPDATE_PUBLIC_KEY.trim())
        );
    }

    #[test]
    fn check_and_download_from_local_http() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let payload = b"hyperdesk-update-test-payload";
        let release_json = json!({
            "tag_name": "v9.9.9",
            "name": "HyperDesk v9.9.9",
            "body": "Test release notes",
            "published_at": "2027-01-01T00:00:00Z",
            "html_url": "https://github.com/seansongx/hyper-desk/releases/tag/v9.9.9",
            "assets": []
        })
        .to_string();

        let handle = thread::spawn(move || {
            for _ in 0..4 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0u8; 1024];
                let n = stream.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                let first_line = req.lines().next().unwrap_or("");
                let text_body = if first_line.contains("/latest") {
                    Some(release_json.as_str())
                } else if first_line.contains("/checksums.sig") {
                    Some(FIXTURE_SIGNATURE)
                } else if first_line.contains("/checksums") {
                    Some(FIXTURE_CHECKSUMS)
                } else {
                    None
                };
                if let Some(body) = text_body {
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    stream.write_all(resp.as_bytes()).unwrap();
                } else {
                    let header = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        payload.len()
                    );
                    stream.write_all(header.as_bytes()).unwrap();
                    stream.write_all(payload).unwrap();
                }
            }
        });

        let api_url = format!("http://{addr}/latest");
        let parsed = fetch_release_json(&api_url).unwrap();
        assert_eq!(parsed["tag_name"], "v9.9.9");

        let temp_dir =
            std::env::temp_dir().join(format!("hyperdesk-upd-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).unwrap();
        let part = temp_dir.join("test.exe.part");
        let final_file = temp_dir.join("test.exe");

        let download = download_asset_with_progress(
            &format!("http://{addr}/asset"),
            &VerificationUrls {
                checksums: Some(format!("http://{addr}/checksums")),
                signature: Some(format!("http://{addr}/checksums.sig")),
            },
            &part,
            &final_file,
            |_, _, _| {},
        )
        .unwrap();

        assert_eq!(download.checksums, FIXTURE_CHECKSUMS.as_bytes());
        verify_download(&download, "test.exe", "9.9.9").unwrap();
        assert_eq!(fs::read(&final_file).unwrap(), payload);

        let _ = fs::remove_dir_all(&temp_dir);
        handle.join().unwrap();

        // Without signature URLs the download is refused before fetching anything.
        assert!(download_asset_with_progress(
            "http://127.0.0.1:9/asset",
            &VerificationUrls::default(),
            &part,
            &final_file,
            |_, _, _| {},
        )
        .is_err());
    }
}
