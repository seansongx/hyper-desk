use crate::bridge::{powershell, Reply};
use crate::validation::validate_windows_path;
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{
    webview::{DownloadEvent, NewWindowResponse},
    AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder,
};

pub struct PresetImage {
    pub id: &'static str,
    pub os_group: &'static str,
    pub region: Option<&'static str>,
    pub label: &'static str,
    pub locale: &'static str,
    pub title: &'static str,
    pub subtitle: &'static str,
    pub file_name: &'static str,
    pub download_kind: &'static str,
    pub mirror_url: &'static str,
    pub official_url: &'static str,
    pub iso_pattern: &'static str,
}

const PRESETS: &[PresetImage] = &[
    PresetImage {
        id: "win11-cn",
        os_group: "windows",
        region: Some("cn"),
        label: "中国",
        locale: "zh-CN",
        title: "Windows 11（简体中文）",
        subtitle: "微软官网多版本 ISO（需手动选择语言后自动接管）",
        file_name: "Win11_zh-CN_x64.iso",
        download_kind: "microsoft_page",
        mirror_url: "",
        official_url: "https://www.microsoft.com/zh-cn/software-download/windows11",
        iso_pattern: "",
    },
    PresetImage {
        id: "win11-us",
        os_group: "windows",
        region: Some("us"),
        label: "美国",
        locale: "en-US",
        title: "Windows 11（英语 · 美国）",
        subtitle: "微软官网多版本 ISO（需手动选择语言后自动接管）",
        file_name: "Win11_en-US_x64.iso",
        download_kind: "microsoft_page",
        mirror_url: "",
        official_url: "https://www.microsoft.com/en-us/software-download/windows11",
        iso_pattern: "",
    },
    PresetImage {
        id: "win11-kr",
        os_group: "windows",
        region: Some("kr"),
        label: "韩国",
        locale: "ko-KR",
        title: "Windows 11（韩语）",
        subtitle: "微软官网多版本 ISO（需手动选择语言后自动接管）",
        file_name: "Win11_ko-KR_x64.iso",
        download_kind: "microsoft_page",
        mirror_url: "",
        official_url: "https://www.microsoft.com/ko-kr/software-download/windows11",
        iso_pattern: "",
    },
    PresetImage {
        id: "win11-jp",
        os_group: "windows",
        region: Some("jp"),
        label: "日本",
        locale: "ja-JP",
        title: "Windows 11（日语）",
        subtitle: "微软官网多版本 ISO（需手动选择语言后自动接管）",
        file_name: "Win11_ja-JP_x64.iso",
        download_kind: "microsoft_page",
        mirror_url: "",
        official_url: "https://www.microsoft.com/ja-jp/software-download/windows11",
        iso_pattern: "",
    },
    PresetImage {
        id: "ubuntu-2404-server",
        os_group: "ubuntu",
        region: None,
        label: "Server",
        locale: "amd64",
        title: "Ubuntu 24.04 LTS Server",
        subtitle: "长期支持服务器版（自动解析最新小版本）",
        file_name: "ubuntu-24.04-live-server-amd64.iso",
        download_kind: "direct",
        mirror_url: "https://mirrors.tuna.tsinghua.edu.cn/ubuntu-releases/24.04/",
        official_url: "https://releases.ubuntu.com/24.04/",
        iso_pattern: r"^ubuntu-24\.04(?:\.\d+)*-live-server-amd64\.iso$",
    },
    PresetImage {
        id: "ubuntu-2404-desktop",
        os_group: "ubuntu",
        region: None,
        label: "Desktop",
        locale: "amd64",
        title: "Ubuntu 24.04 LTS Desktop",
        subtitle: "长期支持桌面版（自动解析最新小版本）",
        file_name: "ubuntu-24.04-desktop-amd64.iso",
        download_kind: "direct",
        mirror_url: "https://mirrors.tuna.tsinghua.edu.cn/ubuntu-releases/24.04/",
        official_url: "https://releases.ubuntu.com/24.04/",
        iso_pattern: r"^ubuntu-24\.04(?:\.\d+)*-desktop-amd64\.iso$",
    },
    PresetImage {
        id: "debian-stable-netinst",
        os_group: "debian",
        region: None,
        label: "Netinst",
        locale: "amd64",
        title: "Debian Stable Netinst",
        subtitle: "当前稳定版网络安装镜像（轻量快速）",
        file_name: "debian-stable-amd64-netinst.iso",
        download_kind: "direct",
        mirror_url: "https://mirrors.tuna.tsinghua.edu.cn/debian-cd/current/amd64/iso-cd/",
        official_url: "https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/",
        iso_pattern: r"^debian-\d+(?:\.\d+)*-amd64-netinst\.iso$",
    },
    PresetImage {
        id: "rocky-9-minimal",
        os_group: "rhel",
        region: None,
        label: "Minimal",
        locale: "x86_64",
        title: "Rocky Linux 9 Minimal",
        subtitle: "RHEL 兼容最小化镜像（南大 / 官方源）",
        file_name: "Rocky-9-latest-x86_64-minimal.iso",
        download_kind: "direct",
        mirror_url:
            "https://mirrors.nju.edu.cn/rocky/9/isos/x86_64/Rocky-9-latest-x86_64-minimal.iso",
        official_url:
            "https://download.rockylinux.org/pub/rocky/9/isos/x86_64/Rocky-9-latest-x86_64-minimal.iso",
        iso_pattern: "",
    },
    PresetImage {
        id: "alma-9-minimal",
        os_group: "rhel",
        region: None,
        label: "Minimal",
        locale: "x86_64",
        title: "AlmaLinux 9 Minimal",
        subtitle: "RHEL 兼容最小化镜像（南大 / 官方源）",
        file_name: "AlmaLinux-9-latest-x86_64-minimal.iso",
        download_kind: "direct",
        mirror_url:
            "https://mirrors.nju.edu.cn/almalinux/9/isos/x86_64/AlmaLinux-9-latest-x86_64-minimal.iso",
        official_url:
            "https://repo.almalinux.org/almalinux/9/isos/x86_64/AlmaLinux-9-latest-x86_64-minimal.iso",
        iso_pattern: "",
    },
    PresetImage {
        id: "arch-latest",
        os_group: "linux",
        region: None,
        label: "Rolling",
        locale: "x86_64",
        title: "Arch Linux（最新版）",
        subtitle: "滚动发行版最新安装镜像（清华 / 官方源）",
        file_name: "archlinux-x86_64.iso",
        download_kind: "direct",
        mirror_url: "https://mirrors.tuna.tsinghua.edu.cn/archlinux/iso/latest/archlinux-x86_64.iso",
        official_url: "https://geo.mirror.pkgbuild.com/iso/latest/archlinux-x86_64.iso",
        iso_pattern: "",
    },
    PresetImage {
        id: "alpine-latest",
        os_group: "linux",
        region: None,
        label: "Standard",
        locale: "x86_64",
        title: "Alpine Linux Standard",
        subtitle: "超轻量安全 Linux 稳定版（约 200 MB）",
        file_name: "alpine-standard-x86_64.iso",
        download_kind: "direct",
        mirror_url: "https://mirrors.tuna.tsinghua.edu.cn/alpine/latest-stable/releases/x86_64/",
        official_url: "https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/x86_64/",
        iso_pattern: r"^alpine-standard-\d+\.\d+\.\d+-x86_64\.iso$",
    },
];

const DOWNLOAD_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Net.Http
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor 12288
} catch {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}
$url = $env:DL_URL
$part = $env:DL_PART
$final = $env:DL_FINAL
$pattern = $env:DL_PATTERN
$client = $null
$response = $null
$stream = $null
$fs = $null
try {
    $handler = [System.Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $true
    $client = [System.Net.Http.HttpClient]::new($handler)
    $client.Timeout = [System.Threading.Timeout]::InfiniteTimeSpan
    $client.DefaultRequestHeaders.UserAgent.ParseAdd('HyperDesk/0.1')
    if (-not [string]::IsNullOrWhiteSpace($pattern)) {
        $html = $client.GetStringAsync($url).GetAwaiter().GetResult()
        $matches = [regex]::Matches($html, 'href="([^"]+)"', 'IgnoreCase')
        $candidates = @()
        foreach ($m in $matches) {
            $href = $m.Groups[1].Value
            $clean = $href -replace '\?.*$', '' -replace '#.*$', ''
            $decoded = [Uri]::UnescapeDataString($clean) -replace '^\./', ''
            $leaf = ($decoded -split '/')[-1]
            if ([regex]::IsMatch($leaf, $pattern, 'IgnoreCase')) {
                $verKey = [regex]::Replace($leaf, '\d+', { param($d) $d.Value.PadLeft(8, '0') })
                $candidates += [PSCustomObject]@{ Key = $verKey; Href = $href; Leaf = $leaf }
            }
        }
        if ($candidates.Count -eq 0) {
            throw "未在镜像目录中解析到匹配的 ISO 文件（$url）"
        }
        $best = $candidates | Sort-Object -Property Key | Select-Object -Last 1
        $url = [Uri]::new([Uri]$url, $best.Href).AbsoluteUri
    }
    $response = $client.GetAsync($url, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
    if (-not $response.IsSuccessStatusCode) {
        throw "HTTP $([int]$response.StatusCode) $($response.ReasonPhrase)"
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
    $lastReport = [int64]-300
    while (($read = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
        $fs.Write($buffer, 0, $read)
        $downloaded += $read
        $elapsed = $sw.ElapsedMilliseconds
        if ($elapsed - $lastReport -ge 250) {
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
        throw '下载内容为空，请检查链接是否有效'
    }
    if (Test-Path -LiteralPath $final) {
        Remove-Item -LiteralPath $final -Force
    }
    Move-Item -LiteralPath $part -Destination $final -Force
    $elapsed = [Math]::Max(1, $sw.ElapsedMilliseconds)
    $speed = [int64]($downloaded * 1000 / $elapsed)
    [Console]::WriteLine((ConvertTo-Json -Compress @{ downloaded = $downloaded; total = $downloaded; speed = $speed }))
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

const PICK_ISO_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.Width = 1
$owner.Height = 1
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = '选择本地 ISO 镜像文件'
$dialog.Filter = 'ISO 镜像文件 (*.iso)|*.iso'
$dialog.CheckFileExists = $true
$dialog.Multiselect = ($env:PICK_MULTI -eq '1')
try {
    $result = $dialog.ShowDialog($owner)
    if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
        [Console]::Write((ConvertTo-Json -Compress -InputObject @($dialog.FileNames)))
    } else {
        [Console]::Write('[]')
    }
} finally {
    $dialog.Dispose()
    $owner.Dispose()
}
"#;

struct ActiveDownload {
    pid: u32,
    cancelled: Arc<AtomicBool>,
}

#[derive(Clone, Default)]
pub struct DownloadManager {
    active: Arc<Mutex<Option<ActiveDownload>>>,
}

impl DownloadManager {
    fn clear(&self) {
        *self.active.lock().unwrap() = None;
    }
}

struct DownloadGuard {
    manager: DownloadManager,
}

impl Drop for DownloadGuard {
    fn drop(&mut self) {
        self.manager.clear();
    }
}

pub struct IsoMetadata {
    pub os_group: &'static str,
    pub display_name: String,
    pub version: String,
    pub arch: String,
    pub locale: String,
    pub volume_id: String,
}

fn read_iso_volume_id(path: &Path) -> String {
    let Ok(mut file) = fs::File::open(path) else {
        return String::new();
    };
    let mut buf = [0u8; 128];

    // ISO 9660 Primary Volume Descriptor at offset 0x8000 (sector 16)
    if file.seek(SeekFrom::Start(0x8000)).is_ok()
        && file.read_exact(&mut buf).is_ok()
        && buf[0] == 1
        && &buf[1..6] == b"CD001"
    {
        let raw = String::from_utf8_lossy(&buf[40..72]);
        let trimmed = raw.trim_matches(|c: char| c.is_whitespace() || c == '\0');
        if !trimmed.is_empty() {
            return trimmed.to_owned();
        }
    }

    // Fallback: Joliet Supplementary Volume Descriptor at offset 0x8800 (sector 17)
    if file.seek(SeekFrom::Start(0x8800)).is_ok()
        && file.read_exact(&mut buf).is_ok()
        && buf[0] == 2
        && &buf[1..6] == b"CD001"
    {
        let units: Vec<u16> = buf[40..72]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        let raw = String::from_utf16_lossy(&units);
        let trimmed = raw.trim_matches(|c: char| c.is_whitespace() || c == '\0');
        if !trimmed.is_empty() {
            return trimmed.to_owned();
        }
    }

    String::new()
}

fn extract_arch(combined: &str) -> String {
    let lower = combined.to_ascii_lowercase();
    if lower.contains("arm64") || lower.contains("aarch64") {
        "arm64".into()
    } else if lower.contains("amd64") {
        "amd64".into()
    } else if lower.contains("x86_64") || lower.contains("x86-64") {
        "x86_64".into()
    } else if lower.contains("x64") || lower.contains("fre") && lower.contains("64") {
        "x64".into()
    } else if lower.contains("x86") || lower.contains("i386") || lower.contains("i686") {
        "x86".into()
    } else {
        String::new()
    }
}

fn extract_locale(combined: &str) -> String {
    let upper = combined.to_ascii_uppercase();
    for (needle, norm) in [
        ("ZH-CN", "zh-CN"),
        ("ZH_CN", "zh-CN"),
        ("ZH-TW", "zh-TW"),
        ("ZH_TW", "zh-TW"),
        ("EN-US", "en-US"),
        ("EN_US", "en-US"),
        ("EN-GB", "en-GB"),
        ("EN_GB", "en-GB"),
        ("JA-JP", "ja-JP"),
        ("JA_JP", "ja-JP"),
        ("KO-KR", "ko-KR"),
        ("KO_KR", "ko-KR"),
        ("DE-DE", "de-DE"),
        ("DE_DE", "de-DE"),
        ("FR-FR", "fr-FR"),
        ("FR_FR", "fr-FR"),
    ] {
        if upper.contains(needle) {
            return norm.into();
        }
    }
    String::new()
}

fn extract_dotted_version(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            let start = i;
            let mut dots = 0;
            while i < bytes.len() && (bytes[i].is_ascii_digit() || bytes[i] == b'.') {
                if bytes[i] == b'.' {
                    dots += 1;
                }
                i += 1;
            }
            let cand = text[start..i].trim_end_matches('.');
            if dots >= 1 && !cand.is_empty() && cand.chars().any(|c| c.is_ascii_digit()) {
                let first_seg: String = cand.chars().take_while(|c| c.is_ascii_digit()).collect();
                if !first_seg.is_empty() {
                    return cand.to_owned();
                }
            }
        } else {
            i += 1;
        }
    }
    String::new()
}

fn extract_windows_version(combined: &str) -> String {
    let upper = combined.to_ascii_uppercase();
    for year in ["2025", "2022", "2019", "2016", "2012"] {
        if upper.contains(&format!("SERVER_{year}"))
            || upper.contains(&format!("SERVER-{year}"))
            || upper.contains(&format!("SERVER {year}"))
            || upper.contains(&format!("SERVER{year}"))
        {
            return format!("Server {year}");
        }
    }
    for rel in ["25H2", "24H2", "23H2", "22H2", "21H2", "21H1", "20H2"] {
        if upper.contains(rel) {
            return rel.into();
        }
    }
    String::new()
}

fn stem_without_iso(file_name: &str) -> String {
    if file_name.len() > 4 && file_name[file_name.len() - 4..].eq_ignore_ascii_case(".iso") {
        file_name[..file_name.len() - 4].to_owned()
    } else {
        file_name.to_owned()
    }
}

pub fn detect_os_group(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.contains("windows")
        || lower.contains("win11")
        || lower.contains("win10")
        || lower.contains("win")
        || lower.contains("cccoma_")
        || lower.contains("ccsa_")
        || lower.contains("sss_x64")
        || lower.contains("esd-iso")
    {
        "windows"
    } else if lower.contains("ubuntu")
        || lower.contains("kubuntu")
        || lower.contains("xubuntu")
        || lower.contains("lubuntu")
    {
        "ubuntu"
    } else if lower.contains("debian") {
        "debian"
    } else if lower.contains("rocky")
        || lower.contains("alma")
        || lower.contains("centos")
        || lower.contains("rhel")
        || lower.contains("fedora")
    {
        "rhel"
    } else if lower.contains("arch")
        || lower.contains("manjaro")
        || lower.contains("alpine")
        || lower.contains("opensuse")
        || lower.contains("suse")
        || lower.contains("kali")
        || lower.contains("mint")
        || lower.contains("nixos")
        || lower.contains("linux")
        || lower.contains("deepin")
        || lower.contains("openeuler")
    {
        "linux"
    } else {
        "other"
    }
}

pub fn parse_iso_metadata(file_name: &str, volume_id: &str) -> IsoMetadata {
    let combined = if volume_id.is_empty() {
        file_name.to_owned()
    } else {
        format!("{volume_id} {file_name}")
    };
    let lower = combined.to_ascii_lowercase();
    let os_group = if !volume_id.is_empty() && detect_os_group(volume_id) != "other" {
        detect_os_group(volume_id)
    } else {
        detect_os_group(file_name)
    };
    let arch = extract_arch(&combined);
    let locale = extract_locale(&combined);

    let (display_name, version) = match os_group {
        "windows" => {
            let win_ver = extract_windows_version(&combined);
            let name = if lower.contains("server") {
                if win_ver.starts_with("Server") {
                    format!("Windows {win_ver}")
                } else {
                    "Windows Server".into()
                }
            } else if lower.contains("win10")
                || lower.contains("windows 10")
                || lower.contains("windows_10")
            {
                if win_ver.is_empty() {
                    "Windows 10".into()
                } else {
                    format!("Windows 10 {win_ver}")
                }
            } else if win_ver.is_empty() {
                "Windows 11".into()
            } else {
                format!("Windows 11 {win_ver}")
            };
            (name, win_ver)
        }
        "ubuntu" => {
            let raw_ver = extract_dotted_version(volume_id);
            let ver_num = if raw_ver.is_empty() {
                extract_dotted_version(file_name)
            } else {
                raw_ver
            };
            let is_lts = lower.contains("lts")
                || ver_num.starts_with("24.04")
                || ver_num.starts_with("22.04")
                || ver_num.starts_with("20.04");
            let version = if ver_num.is_empty() {
                String::new()
            } else if is_lts {
                format!("{ver_num} LTS")
            } else {
                ver_num
            };
            let edition = if lower.contains("server") {
                " Server"
            } else if lower.contains("desktop") {
                " Desktop"
            } else {
                ""
            };
            let display = if version.is_empty() {
                format!("Ubuntu{edition}")
            } else {
                format!("Ubuntu {version}{edition}")
            };
            (display, version)
        }
        "debian" => {
            let raw_ver = extract_dotted_version(volume_id);
            let version = if raw_ver.is_empty() {
                extract_dotted_version(file_name)
            } else {
                raw_ver
            };
            let edition = if lower.contains("netinst") {
                " Netinst"
            } else if lower.contains("live") {
                " Live"
            } else {
                ""
            };
            let display = if version.is_empty() {
                format!("Debian{edition}")
            } else {
                format!("Debian {version}{edition}")
            };
            (display, version)
        }
        "rhel" => {
            let brand = if lower.contains("rocky") {
                "Rocky Linux"
            } else if lower.contains("alma") {
                "AlmaLinux"
            } else if lower.contains("fedora") {
                "Fedora"
            } else if lower.contains("centos") {
                "CentOS"
            } else {
                "RHEL"
            };
            let raw_ver = extract_dotted_version(volume_id);
            let version = if raw_ver.is_empty() {
                extract_dotted_version(file_name)
            } else {
                raw_ver
            };
            let edition = if lower.contains("minimal") {
                " Minimal"
            } else if lower.contains("dvd") {
                " DVD"
            } else if lower.contains("boot") {
                " Boot"
            } else {
                ""
            };
            let display = if version.is_empty() {
                format!("{brand}{edition}")
            } else {
                format!("{brand} {version}{edition}")
            };
            (display, version)
        }
        "linux" => {
            let brand = if lower.contains("arch") {
                "Arch Linux"
            } else if lower.contains("alpine") {
                "Alpine Linux"
            } else if lower.contains("kali") {
                "Kali Linux"
            } else if lower.contains("manjaro") {
                "Manjaro"
            } else if lower.contains("suse") {
                "openSUSE"
            } else if lower.contains("mint") {
                "Linux Mint"
            } else if lower.contains("nixos") {
                "NixOS"
            } else if lower.contains("openeuler") {
                "openEuler"
            } else if lower.contains("deepin") {
                "deepin"
            } else {
                "Linux"
            };
            let raw_ver = extract_dotted_version(volume_id);
            let version = if raw_ver.is_empty() {
                extract_dotted_version(file_name)
            } else {
                raw_ver
            };
            let display = if version.is_empty() {
                brand.to_owned()
            } else {
                format!("{brand} {version}")
            };
            (display, version)
        }
        _ => {
            let display = if !volume_id.is_empty() {
                volume_id.to_owned()
            } else {
                stem_without_iso(file_name)
            };
            (display, String::new())
        }
    };

    IsoMetadata {
        os_group,
        display_name,
        version,
        arch,
        locale,
        volume_id: volume_id.to_owned(),
    }
}

pub fn probe_iso_metadata(path: &Path, fallback_name: &str) -> IsoMetadata {
    let volume_id = read_iso_volume_id(path);
    parse_iso_metadata(fallback_name, &volume_id)
}

pub fn find_preset(target: &str) -> Result<&'static PresetImage, String> {
    PRESETS
        .iter()
        .find(|p| p.id == target || p.region == Some(target))
        .ok_or_else(|| "不支持的预设镜像".into())
}

pub fn validate_download_url(raw: &str) -> Result<String, String> {
    let url = raw.trim();
    if url.is_empty() || url.len() > 2048 {
        return Err("请输入有效的 ISO 下载链接".into());
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("下载链接不能包含空格或控制字符".into());
    }
    let lower = url.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        return Err("下载链接必须以 http:// 或 https:// 开头".into());
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() {
        return Err("下载链接缺少域名或地址".into());
    }
    Ok(url.to_owned())
}

fn resolve_images_dir(raw_dir: &str) -> Result<PathBuf, String> {
    let valid_dir = validate_windows_path(raw_dir, None)?;
    Ok(PathBuf::from(valid_dir))
}

fn inspect_iso_path(raw_path: &str) -> Result<Value, String> {
    let valid = validate_windows_path(raw_path, Some(".iso"))?;
    let path = PathBuf::from(&valid);
    let file_name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| valid.clone());
    let (exists, size_bytes) = match fs::metadata(&path) {
        Ok(meta) if meta.is_file() => (true, meta.len()),
        _ => (false, 0),
    };
    let meta = if exists {
        probe_iso_metadata(&path, &file_name)
    } else {
        parse_iso_metadata(&file_name, "")
    };
    Ok(json!({
        "path": valid,
        "fileName": file_name,
        "sizeBytes": size_bytes,
        "exists": exists,
        "osGroup": meta.os_group,
        "displayName": meta.display_name,
        "version": meta.version,
        "arch": meta.arch,
        "locale": meta.locale,
        "volumeId": meta.volume_id,
    }))
}

pub fn pick_local_iso(multiple: bool) -> Reply {
    let output = powershell()?
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-Command",
            PICK_ISO_SCRIPT,
        ])
        .env("PICK_MULTI", if multiple { "1" } else { "0" })
        .output()
        .map_err(|e| format!("打开系统文件选择器失败：{e}"))?;

    if !output.status.success() {
        let msg = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        return Err(if msg.is_empty() {
            "选择本地镜像失败".into()
        } else {
            format!("选择本地镜像失败：{msg}")
        });
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    let trimmed = raw.trim().trim_start_matches('\u{feff}');
    let parsed: Vec<String> = if trimmed.is_empty() {
        Vec::new()
    } else {
        serde_json::from_str(trimmed).map_err(|e| format!("解析选择结果失败：{e}"))?
    };

    let mut files = Vec::new();
    for path in parsed {
        if let Ok(item) = inspect_iso_path(&path) {
            files.push(item);
        }
    }
    Ok(json!({ "files": files }))
}

pub fn inspect_local_isos(paths: Vec<String>) -> Reply {
    let mut results = Vec::new();
    for path in paths {
        if let Ok(item) = inspect_iso_path(&path) {
            results.push(item);
        }
    }
    Ok(json!(results))
}

pub fn list_cached_images(images_dir: &str) -> Reply {
    let cache_dir = resolve_images_dir(images_dir)?;
    let known_names: Vec<String> = PRESETS
        .iter()
        .map(|p| p.file_name.to_ascii_lowercase())
        .collect();

    let presets: Vec<Value> = PRESETS
        .iter()
        .map(|p| {
            let file_path = cache_dir.join(p.file_name);
            let (cached_path, size_bytes) = match fs::metadata(&file_path) {
                Ok(meta) if meta.is_file() => {
                    (file_path.to_string_lossy().into_owned(), meta.len())
                }
                _ => (String::new(), 0),
            };
            json!({
                "id": p.id,
                "osGroup": p.os_group,
                "region": p.region,
                "label": p.label,
                "locale": p.locale,
                "title": p.title,
                "subtitle": p.subtitle,
                "fileName": p.file_name,
                "downloadKind": p.download_kind,
                "mirrorUrl": p.mirror_url,
                "officialUrl": p.official_url,
                "cachedPath": cached_path,
                "sizeBytes": size_bytes,
            })
        })
        .collect();

    let regions: Vec<Value> = PRESETS
        .iter()
        .filter_map(|p| {
            let region = p.region?;
            let file_path = cache_dir.join(p.file_name);
            let (cached_path, size_bytes) = match fs::metadata(&file_path) {
                Ok(meta) if meta.is_file() => {
                    (file_path.to_string_lossy().into_owned(), meta.len())
                }
                _ => (String::new(), 0),
            };
            Some(json!({
                "region": region,
                "label": p.label,
                "locale": p.locale,
                "title": p.title,
                "fileName": p.file_name,
                "officialUrl": p.official_url,
                "cachedPath": cached_path,
                "sizeBytes": size_bytes,
            }))
        })
        .collect();

    let mut extra_isos: Vec<Value> = Vec::new();
    let mut cached_isos: Vec<Value> = Vec::new();
    if let Ok(entries) = fs::read_dir(&cache_dir) {
        let mut items = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let lower = file_name.to_ascii_lowercase();
            if !lower.ends_with(".iso") {
                continue;
            }
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            items.push((file_name, path, size_bytes));
        }
        items.sort_by(|a, b| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()));
        for (file_name, path, size_bytes) in items {
            let meta = probe_iso_metadata(&path, &file_name);
            let path_str = path.to_string_lossy().into_owned();
            let lower = file_name.to_ascii_lowercase();
            let record = json!({
                "fileName": file_name,
                "path": path_str,
                "sizeBytes": size_bytes,
                "osGroup": meta.os_group,
                "displayName": meta.display_name,
                "version": meta.version,
                "arch": meta.arch,
                "locale": meta.locale,
                "volumeId": meta.volume_id,
            });
            cached_isos.push(record.clone());
            if !known_names.contains(&lower) {
                extra_isos.push(record);
            }
        }
    }

    Ok(json!({
        "cacheDir": cache_dir.to_string_lossy(),
        "presets": presets,
        "regions": regions,
        "extraIsos": extra_isos,
        "cachedIsos": cached_isos,
    }))
}

pub fn download_image(
    app: AppHandle,
    manager: &DownloadManager,
    target: &str,
    images_dir: &str,
    raw_url: &str,
    source: &str,
) -> Reply {
    let preset = find_preset(target)?;
    let (url, pattern) = if raw_url.trim().is_empty() {
        if preset.download_kind != "direct" {
            return Err("请先粘贴该地区 Windows ISO 的直链地址或通过微软官网获取".into());
        }
        let chosen = if source != "official" && !preset.mirror_url.is_empty() {
            preset.mirror_url
        } else {
            preset.official_url
        };
        (chosen.to_owned(), preset.iso_pattern)
    } else {
        (validate_download_url(raw_url)?, "")
    };

    let cache_dir = resolve_images_dir(images_dir)?;
    fs::create_dir_all(&cache_dir).map_err(|e| format!("创建镜像缓存目录失败：{e}"))?;

    let final_path = cache_dir.join(preset.file_name);
    let part_path = cache_dir.join(format!("{}.part", preset.file_name));

    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut guard = manager.active.lock().unwrap();
        if guard.is_some() {
            return Err("已有镜像正在下载，请先等待完成或取消".into());
        }
        let child_res = powershell()?
            .args(["-NoProfile", "-NonInteractive", "-Command", DOWNLOAD_SCRIPT])
            .env("DL_URL", &url)
            .env("DL_PART", &part_path)
            .env("DL_FINAL", &final_path)
            .env("DL_PATTERN", pattern)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn();
        let mut child = child_res.map_err(|e| format!("启动下载任务失败：{e}"))?;
        let pid = child.id();
        *guard = Some(ActiveDownload {
            pid,
            cancelled: cancelled.clone(),
        });
        drop(guard);

        let _slot_guard = DownloadGuard {
            manager: manager.clone(),
        };

        if let Some(stdout) = child.stdout.take() {
            let reader = BufReader::new(stdout);
            for line in reader.lines().map_while(Result::ok) {
                if let Ok(val) = serde_json::from_str::<Value>(&line) {
                    let downloaded = val["downloaded"].as_u64().unwrap_or(0);
                    let total = val["total"].as_u64().unwrap_or(0);
                    let speed = val["speed"].as_u64().unwrap_or(0);
                    let percent = if total > 0 {
                        Some(((downloaded as f64 / total as f64) * 100.0).min(100.0))
                    } else {
                        None
                    };
                    let _ = app.emit(
                        "iso-download-progress",
                        json!({
                            "id": preset.id,
                            "region": preset.region.unwrap_or(""),
                            "downloaded": downloaded,
                            "total": total,
                            "speed": speed,
                            "percent": percent,
                        }),
                    );
                }
            }
        }

        let output = child
            .wait_with_output()
            .map_err(|e| format!("等待下载进程失败：{e}"))?;
        if cancelled.load(Ordering::SeqCst) {
            let _ = fs::remove_file(&part_path);
            return Err("已取消下载".into());
        }
        if !output.status.success() {
            let _ = fs::remove_file(&part_path);
            let msg = String::from_utf8_lossy(&output.stderr).trim().to_owned();
            return Err(if msg.is_empty() {
                "镜像下载失败，请检查链接和网络".into()
            } else {
                format!("镜像下载失败：{msg}")
            });
        }
    }

    let size_bytes = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
    Ok(json!({
        "id": preset.id,
        "region": preset.region.unwrap_or(""),
        "path": final_path.to_string_lossy(),
        "sizeBytes": size_bytes,
    }))
}

pub fn cancel_download(manager: &DownloadManager) -> Reply {
    let target = {
        let guard = manager.active.lock().unwrap();
        guard
            .as_ref()
            .map(|active| (active.pid, active.cancelled.clone()))
    };
    if let Some((pid, cancelled)) = target {
        cancelled.store(true, Ordering::SeqCst);
        let _ = Command::new("taskkill")
            .creation_flags(0x08000000)
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .status();
        return Ok(json!({ "cancelled": true }));
    }
    Ok(json!({ "cancelled": false }))
}

pub fn is_iso_download(url: &str, destination: &Path) -> bool {
    let url_path = url
        .split(['?', '#'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let dest = destination.to_string_lossy().to_ascii_lowercase();
    let is_installer = url_path.ends_with(".exe")
        || url_path.ends_with(".msi")
        || dest.ends_with(".exe")
        || dest.ends_with(".msi");
    if is_installer {
        return false;
    }
    url_path.ends_with(".iso") || url_path.contains(".iso") || dest.ends_with(".iso")
}

fn capture_iso(app: &AppHandle, captured: &AtomicBool, region_code: &str, url: &str) {
    if captured.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = app.emit(
        "iso-download-captured",
        json!({
            "region": region_code,
            "url": url,
        }),
    );
    let app_close = app.clone();
    std::thread::spawn(move || {
        if let Some(win) = app_close.get_webview_window("ms-iso-download") {
            let _ = win.close();
        }
        if let Some(main) = app_close.get_webview_window("main") {
            let _ = main.set_focus();
        }
    });
}

fn build_guide_script(preset: &PresetImage) -> String {
    let label = preset.label;
    let locale = preset.locale;
    format!(
        r#"
(function() {{
  function setup() {{
    if (document.getElementById('hyperdesk-guide-banner')) return;
    var bar = document.createElement('div');
    bar.id = 'hyperdesk-guide-banner';
    bar.textContent = '目标地区：{label}（{locale}）— 请在下方选择 Windows 11 (multi-edition ISO) → 对应语言 → 64-bit Download，点击后软件将自动接管下载到镜像目录';
    bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#116858;color:#fff;font-size:13px;font-family:"Microsoft YaHei UI",sans-serif;padding:9px 16px;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,0.2);';
    if (document.body) {{
      document.body.appendChild(bar);
      document.body.style.paddingTop = '40px';
    }}
    var target = document.getElementById('product-edition');
    if (target) {{
      target.scrollIntoView({{ behavior: 'smooth', block: 'center' }});
    }}
  }}
  if (document.readyState === 'loading') {{
    document.addEventListener('DOMContentLoaded', setup);
  }} else {{
    setup();
  }}
}})();
"#
    )
}

pub fn open_download_window(app: &AppHandle, target: &str, images_dir: &str) -> Reply {
    let preset = find_preset(target)?;
    let _ = resolve_images_dir(images_dir)?;
    let region_code = preset.region.unwrap_or(preset.id);

    if let Some(existing) = app.get_webview_window("ms-iso-download") {
        let _ = existing.close();
    }

    let url = Url::parse(preset.official_url).map_err(|e| format!("无效的官方地址：{e}"))?;
    let captured = Arc::new(AtomicBool::new(false));

    let app_new = app.clone();
    let cap_new = captured.clone();
    let code_new = region_code.to_owned();

    let app_nav = app.clone();
    let cap_nav = captured.clone();
    let code_nav = region_code.to_owned();

    let app_dl = app.clone();
    let cap_dl = captured.clone();
    let code_dl = region_code.to_owned();

    WebviewWindowBuilder::new(app, "ms-iso-download", WebviewUrl::External(url))
        .title(format!(
            "微软官网下载 · {}（{}）",
            preset.label, preset.locale
        ))
        .inner_size(1060.0, 780.0)
        .initialization_script(build_guide_script(preset))
        .on_new_window(move |url, _features| {
            if is_iso_download(url.as_str(), Path::new("")) {
                capture_iso(&app_new, &cap_new, &code_new, url.as_str());
                return NewWindowResponse::Deny;
            }
            NewWindowResponse::Allow
        })
        .on_navigation(move |url| {
            if is_iso_download(url.as_str(), Path::new("")) {
                capture_iso(&app_nav, &cap_nav, &code_nav, url.as_str());
                return false;
            }
            true
        })
        .on_download(move |_webview, event| {
            if let DownloadEvent::Requested { url, destination } = event {
                if is_iso_download(url.as_str(), destination) {
                    capture_iso(&app_dl, &cap_dl, &code_dl, url.as_str());
                    return false;
                }
            }
            true
        })
        .build()
        .map_err(|e| format!("无法打开内置下载窗口：{e}"))?;

    Ok(json!({ "opened": true }))
}

pub fn delete_cached_image(images_dir: &str, raw_file_name: &str) -> Reply {
    let file_name = raw_file_name.trim();
    if file_name.is_empty()
        || file_name.contains(['\\', '/', ':'])
        || file_name.contains("..")
        || file_name.chars().any(char::is_control)
        || !file_name.to_ascii_lowercase().ends_with(".iso")
    {
        return Err("无效的 ISO 文件名".into());
    }
    let target = resolve_images_dir(images_dir)?.join(file_name);
    if !target.is_file() {
        return Err("未找到对应的缓存镜像文件".into());
    }
    fs::remove_file(&target).map_err(|e| format!("删除镜像失败：{e}"))?;
    Ok(json!({ "deleted": true, "fileName": file_name }))
}

pub fn open_images_dir(images_dir: &str) -> Reply {
    let dir = resolve_images_dir(images_dir)?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建镜像缓存目录失败：{e}"))?;
    Command::new("explorer.exe")
        .arg(&dir)
        .spawn()
        .map_err(|e| format!("无法打开资源管理器：{e}"))?;
    Ok(json!({ "opened": true, "path": dir.to_string_lossy() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_validation() {
        assert!(validate_download_url("https://example.com/win11.iso").is_ok());
        assert!(validate_download_url("http://127.0.0.1:8080/a.iso").is_ok());
        assert!(validate_download_url("").is_err());
        assert!(validate_download_url("file:///C:/a.iso").is_err());
        assert!(validate_download_url("https://example.com/a b.iso").is_err());
        assert!(validate_download_url("https://").is_err());
    }

    #[test]
    fn iso_detection() {
        assert!(is_iso_download(
            "https://software.download.prss.microsoft.com/dbazure/Win11_ja-JP_x64.iso?t=abc",
            Path::new("C:\\Downloads\\temp")
        ));
        assert!(is_iso_download(
            "https://example.com/download?id=123",
            Path::new("C:\\Downloads\\Win11_en-US_x64.iso")
        ));
        assert!(!is_iso_download(
            "https://example.com/setup.exe?t=1",
            Path::new("C:\\Downloads\\setup.exe")
        ));
    }

    #[test]
    fn detect_os_group_classifies_common_isos() {
        assert_eq!(detect_os_group("Win11_24H2_zh-CN.iso"), "windows");
        assert_eq!(
            detect_os_group("ubuntu-24.04.5-live-server-amd64.iso"),
            "ubuntu"
        );
        assert_eq!(detect_os_group("debian-13.8.0-amd64-netinst.iso"), "debian");
        assert_eq!(detect_os_group("Rocky-9.9-x86_64-minimal.iso"), "rhel");
        assert_eq!(
            detect_os_group("AlmaLinux-9-latest-x86_64-minimal.iso"),
            "rhel"
        );
        assert_eq!(detect_os_group("archlinux-2026.12.01-x86_64.iso"), "linux");
        assert_eq!(
            detect_os_group("alpine-standard-3.25.1-x86_64.iso"),
            "linux"
        );
        assert_eq!(detect_os_group("custom-rescue.iso"), "other");
    }

    #[test]
    fn cache_listing_detects_region_and_extra_isos() {
        let temp_base = std::env::temp_dir().join(format!(
            "hyperdesk-img-test-{}",
            uuid::Uuid::parse_str("22222222-2222-2222-2222-222222222222").unwrap()
        ));
        let img_dir = temp_base.join("_images");
        let _ = fs::remove_dir_all(&temp_base);
        fs::create_dir_all(&img_dir).unwrap();
        fs::write(img_dir.join("Win11_zh-CN_x64.iso"), b"cn-iso").unwrap();
        fs::write(img_dir.join("Win11_ja-JP_x64.iso.part"), b"partial").unwrap();
        let custom_path = img_dir.join("ubuntu-custom.iso");
        fs::write(&custom_path, b"custom").unwrap();

        let result = list_cached_images(img_dir.to_str().unwrap()).unwrap();
        let presets = result["presets"].as_array().unwrap();
        assert_eq!(presets.len(), 11);

        let regions = result["regions"].as_array().unwrap();
        assert_eq!(regions.len(), 4);
        assert_eq!(regions[0]["region"], "cn");
        assert_eq!(regions[0]["sizeBytes"], 6);
        assert_eq!(regions[3]["region"], "jp");
        assert_eq!(regions[3]["sizeBytes"], 0);

        let extras = result["extraIsos"].as_array().unwrap();
        assert_eq!(extras.len(), 1);
        assert_eq!(extras[0]["fileName"], "ubuntu-custom.iso");
        assert_eq!(extras[0]["osGroup"], "ubuntu");

        let cached_isos = result["cachedIsos"].as_array().unwrap();
        assert_eq!(cached_isos.len(), 2);

        let inspected = inspect_local_isos(vec![
            custom_path.to_string_lossy().into_owned(),
            img_dir.join("missing.iso").to_string_lossy().into_owned(),
        ])
        .unwrap();
        let inspected_arr = inspected.as_array().unwrap();
        assert_eq!(inspected_arr.len(), 2);
        assert_eq!(inspected_arr[0]["exists"], true);
        assert_eq!(inspected_arr[0]["sizeBytes"], 6);
        assert_eq!(inspected_arr[0]["osGroup"], "ubuntu");
        assert_eq!(inspected_arr[1]["exists"], false);

        assert!(delete_cached_image(img_dir.to_str().unwrap(), "..\\evil.iso").is_err());
        assert!(delete_cached_image(img_dir.to_str().unwrap(), "file.exe").is_err());
        assert!(delete_cached_image(img_dir.to_str().unwrap(), "ubuntu-custom.iso").is_ok());
        assert!(!custom_path.exists());

        let _ = fs::remove_dir_all(&temp_base);
    }

    #[test]
    fn iso_metadata_reads_iso9660_volume_id_even_when_renamed() {
        let temp_dir = std::env::temp_dir().join(format!(
            "hyperdesk-iso9660-test-{}",
            uuid::Uuid::parse_str("55555555-5555-5555-5555-555555555555").unwrap()
        ));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).unwrap();

        let write_fake_iso = |name: &str, volume_id: &str| {
            let p = temp_dir.join(name);
            let mut data = vec![0u8; 0x8080];
            data[0x8000] = 1;
            data[0x8001..0x8006].copy_from_slice(b"CD001");
            let vol = volume_id.as_bytes();
            data[0x8000 + 40..0x8000 + 40 + vol.len()].copy_from_slice(vol);
            fs::write(&p, &data).unwrap();
            p
        };

        let linux_path = write_fake_iso("renamed_linux.iso", "Ubuntu-Server 24.04.5 LTS amd64");
        let linux_meta = probe_iso_metadata(&linux_path, "renamed_linux.iso");
        assert_eq!(linux_meta.os_group, "ubuntu");
        assert_eq!(linux_meta.arch, "amd64");
        assert_eq!(linux_meta.version, "24.04.5 LTS");
        assert_eq!(linux_meta.display_name, "Ubuntu 24.04.5 LTS Server");
        assert_eq!(linux_meta.volume_id, "Ubuntu-Server 24.04.5 LTS amd64");

        let win_path = write_fake_iso("renamed_win.iso", "CCCOMA_X64FRE_ZH-CN_DV9");
        let win_meta = probe_iso_metadata(&win_path, "renamed_win.iso");
        assert_eq!(win_meta.os_group, "windows");
        assert_eq!(win_meta.arch, "x64");
        assert_eq!(win_meta.locale, "zh-CN");
        assert_eq!(win_meta.display_name, "Windows 11");
        assert_eq!(win_meta.volume_id, "CCCOMA_X64FRE_ZH-CN_DV9");

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn iso_metadata_parses_filenames() {
        let win = parse_iso_metadata("Win11_24H2_zh-CN_x64.iso", "");
        assert_eq!(win.os_group, "windows");
        assert_eq!(win.version, "24H2");
        assert_eq!(win.locale, "zh-CN");
        assert_eq!(win.arch, "x64");
        assert_eq!(win.display_name, "Windows 11 24H2");

        let deb = parse_iso_metadata("debian-13.8.0-amd64-netinst.iso", "");
        assert_eq!(deb.os_group, "debian");
        assert_eq!(deb.version, "13.8.0");
        assert_eq!(deb.arch, "amd64");
        assert_eq!(deb.display_name, "Debian 13.8.0 Netinst");

        let rocky = parse_iso_metadata("Rocky-9.9-x86_64-minimal.iso", "");
        assert_eq!(rocky.os_group, "rhel");
        assert_eq!(rocky.version, "9.9");
        assert_eq!(rocky.arch, "x86_64");
        assert_eq!(rocky.display_name, "Rocky Linux 9.9 Minimal");

        let arch = parse_iso_metadata("archlinux-2026.12.01-x86_64.iso", "");
        assert_eq!(arch.os_group, "linux");
        assert_eq!(arch.version, "2026.12.01");
        assert_eq!(arch.arch, "x86_64");
        assert_eq!(arch.display_name, "Arch Linux 2026.12.01");

        let alpine = parse_iso_metadata("alpine-standard-3.25.1-x86_64.iso", "");
        assert_eq!(alpine.os_group, "linux");
        assert_eq!(alpine.version, "3.25.1");
        assert_eq!(alpine.arch, "x86_64");
        assert_eq!(alpine.display_name, "Alpine Linux 3.25.1");
    }

    #[test]
    fn download_script_streams_from_local_http() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let payload = b"mock-iso-payload";
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let server = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let header = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    payload.len()
                );
                let _ = stream.write_all(header.as_bytes());
                let _ = stream.write_all(payload);
                let _ = stream.flush();
            }
        });

        let temp_dir = std::env::temp_dir().join(format!(
            "hyperdesk-dl-test-{}",
            uuid::Uuid::parse_str("33333333-3333-3333-3333-333333333333").unwrap()
        ));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).unwrap();
        let part_path = temp_dir.join("test.iso.part");
        let final_path = temp_dir.join("test.iso");
        let url = format!("http://{}/test.iso", addr);

        let output = powershell()
            .unwrap()
            .args(["-NoProfile", "-NonInteractive", "-Command", DOWNLOAD_SCRIPT])
            .env("DL_URL", &url)
            .env("DL_PART", &part_path)
            .env("DL_FINAL", &final_path)
            .env("DL_PATTERN", "")
            .output()
            .unwrap();

        let _ = server.join();
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(output.status.success(), "download script failed: {stderr}");
        assert!(final_path.is_file());
        assert_eq!(fs::read(&final_path).unwrap(), payload);
        assert!(!part_path.exists());

        let stdout = String::from_utf8_lossy(&output.stdout);
        let saw_complete = stdout.lines().any(|line| {
            serde_json::from_str::<Value>(line)
                .map(|v| v["downloaded"] == 16 && v["total"] == 16)
                .unwrap_or(false)
        });
        assert!(saw_complete, "unexpected stdout: {stdout}");

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn download_script_resolves_directory_pattern_from_local_http() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listing = concat!(
            "<html><body>",
            "<a href=\"ubuntu-24.04.4-live-server-amd64.iso\">old</a>",
            "<a href=\"ubuntu-24.04.10-live-server-amd64.iso\">new</a>",
            "</body></html>"
        );
        let payload = b"latest-ubuntu-iso";
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let server = std::thread::spawn(move || {
            for _ in 0..2 {
                if let Ok((mut stream, _)) = listener.accept() {
                    let mut buf = [0u8; 2048];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    if req.starts_with("GET /dir/ubuntu-24.04.10-live-server-amd64.iso ") {
                        let header = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            payload.len()
                        );
                        let _ = stream.write_all(header.as_bytes());
                        let _ = stream.write_all(payload);
                    } else if req.starts_with("GET /dir/ ") {
                        let header = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            listing.len()
                        );
                        let _ = stream.write_all(header.as_bytes());
                        let _ = stream.write_all(listing.as_bytes());
                    } else {
                        let _ = stream.write_all(
                            b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                        );
                    }
                    let _ = stream.flush();
                }
            }
        });

        let temp_dir = std::env::temp_dir().join(format!(
            "hyperdesk-dl-pat-test-{}",
            uuid::Uuid::parse_str("44444444-4444-4444-4444-444444444444").unwrap()
        ));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).unwrap();
        let part_path = temp_dir.join("ubuntu.iso.part");
        let final_path = temp_dir.join("ubuntu.iso");
        let url = format!("http://{}/dir/", addr);

        let output = powershell()
            .unwrap()
            .args(["-NoProfile", "-NonInteractive", "-Command", DOWNLOAD_SCRIPT])
            .env("DL_URL", &url)
            .env("DL_PART", &part_path)
            .env("DL_FINAL", &final_path)
            .env(
                "DL_PATTERN",
                r"^ubuntu-24\.04(?:\.\d+)*-live-server-amd64\.iso$",
            )
            .output()
            .unwrap();

        let _ = server.join();
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(output.status.success(), "pattern download failed: {stderr}");
        assert_eq!(fs::read(&final_path).unwrap(), payload);
        assert!(!part_path.exists());

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
