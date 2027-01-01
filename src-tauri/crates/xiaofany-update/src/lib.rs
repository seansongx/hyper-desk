//! 软件更新：按顺序查几个更新地址，下载安装包并核对签名。
//!
//! 只管「有没有新版本」和「拿到可信的安装包」。界面、什么时候装、怎么装由软件自己决定。
//!
//! - 地址和公钥写在 `tauri.conf.json` 的 `plugins.updater`，要打开 `requireSignedVersion`：
//!   不然改掉清单里的版本号，就能让用户装上签名有效的旧版本。
//! - [`check`]：第一个给出答复的地址说了算，「没有更新」（204）也算答复。连不上、超时、
//!   返回错误时才问下一个。
//! - [`download`]：下载失败时到后面的地址找**同一个版本**。签名不对就停下，不换地址。
//! - [`verify`]：不用启动 Tauri 也能核对存在电脑上的安装包，适合打开软件时先装上次下好的版本。

use std::{fmt, time::Duration};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use minisign_verify::{PublicKey, Signature};
use tauri::{AppHandle, Runtime, Url};
use tauri_plugin_updater::{Error as PluginError, Update, UpdaterExt};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// 多久收不到数据就算断了。安装包大小不定，不限制下载的总时间。
const READ_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorKind {
    /// 没配好更新地址或公钥，或者没有打开 `requireSignedVersion`。
    NotConfigured,
    /// 连不上、下载中断，或者服务器返回的内容看不懂。
    Network,
    /// 签名对不上，不能安装。
    Signature,
    /// 没有适合这个系统的安装包。
    Unsupported,
    Other,
}

#[derive(Debug, Clone)]
pub struct Error {
    pub kind: ErrorKind,
    /// 可以直接给用户看。
    pub message: String,
}

impl Error {
    fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for Error {}

impl From<PluginError> for Error {
    fn from(error: PluginError) -> Self {
        match error {
            PluginError::Minisign(_)
            | PluginError::Base64(_)
            | PluginError::SignatureUtf8(_)
            | PluginError::SignedVersionMismatch { .. }
            | PluginError::MissingSignedVersion => Self::new(
                ErrorKind::Signature,
                format!("更新签名校验失败，已拒绝安装：{error}"),
            ),
            PluginError::ReleaseNotFound => {
                Self::new(ErrorKind::Network, "更新服务器没有返回有效的版本信息")
            }
            PluginError::Reqwest(_)
            | PluginError::Network(_)
            | PluginError::Serialization(_)
            | PluginError::Semver(_)
            | PluginError::UrlParse(_) => Self::new(
                ErrorKind::Network,
                format!("连接更新服务器失败：{error}"),
            ),
            PluginError::EmptyEndpoints | PluginError::InsecureTransportProtocol => Self::new(
                ErrorKind::NotConfigured,
                format!("更新地址配置有误：{error}"),
            ),
            PluginError::UnsupportedOs
            | PluginError::UnsupportedArch
            | PluginError::TargetNotFound(_)
            | PluginError::TargetsNotFound(_) => Self::new(
                ErrorKind::Unsupported,
                format!("没有适合这个系统的安装包：{error}"),
            ),
            _ => Self::new(ErrorKind::Other, format!("更新失败：{error}")),
        }
    }
}

#[derive(Debug, Clone)]
pub struct Options {
    /// 按顺序尝试。
    pub endpoints: Vec<Url>,
    /// 每个地址各自的检查时限。
    pub check_timeout: Duration,
    /// 允许从 http 下载，只给本机测试用。
    pub allow_http: bool,
}

impl Options {
    /// 读 `tauri.conf.json` 里的更新地址。
    pub fn from_config<R: Runtime>(app: &AppHandle<R>) -> Result<Self, Error> {
        let endpoints = app
            .config()
            .plugins
            .0
            .get("updater")
            .and_then(|config| config["endpoints"].as_array())
            .into_iter()
            .flatten()
            .filter_map(|value| value.as_str())
            .map(|text| {
                Url::parse(text).map_err(|error| {
                    Error::new(
                        ErrorKind::NotConfigured,
                        format!("更新地址无效（{text}）：{error}"),
                    )
                })
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Self {
            endpoints,
            check_timeout: Duration::from_secs(15),
            allow_http: false,
        })
    }
}

/// 查到的新版本，以及排在后面、下载失败时可以再试的地址。
#[derive(Clone)]
pub struct Found {
    update: Update,
    fallbacks: Vec<Url>,
}

impl Found {
    pub fn version(&self) -> &str {
        &self.update.version
    }

    pub fn notes(&self) -> &str {
        self.update.body.as_deref().unwrap_or_default().trim()
    }

    /// 发布时间，服务器给的 RFC 3339 原文；没给时是空的。
    pub fn published_at(&self) -> &str {
        self.update.raw_json["pub_date"]
            .as_str()
            .unwrap_or_default()
    }

    /// 当前版本低于官网后台设的「最低可用版本」。要不要拦着不让用，由软件决定。
    pub fn mandatory(&self) -> bool {
        self.update.raw_json["mandatory"] == true
    }

    /// 安装包的文件名，取自下载地址。
    pub fn file_name(&self) -> &str {
        self.update
            .download_url
            .path_segments()
            .and_then(|mut parts| parts.next_back())
            .unwrap_or_default()
    }
}

/// 下载好、签名核对过的安装包。
#[derive(Debug)]
pub struct Package {
    pub version: String,
    pub bytes: Vec<u8>,
    /// 存安装包时一起存下来，之后用 [`verify`] 再核对。
    pub signature: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Progress {
    pub downloaded: u64,
    /// 服务器没说多大时是空的。
    pub total: Option<u64>,
    /// 已经换到备用地址。换的时候 `downloaded` 从 0 重新算。
    pub fallback: bool,
}

/// 按顺序查更新。`None` 是已经是最新版，或者新版本撤回了。
pub async fn check<R: Runtime>(
    app: &AppHandle<R>,
    options: &Options,
) -> Result<Option<Found>, Error> {
    ensure_configured(app)?;
    let mut last_error = Error::new(ErrorKind::NotConfigured, "没有配置更新地址");
    for (index, endpoint) in options.endpoints.iter().enumerate() {
        match check_one(app, endpoint, options).await {
            Ok(update) => {
                return Ok(update.map(|update| Found {
                    update,
                    fallbacks: options.endpoints[index + 1..].to_vec(),
                }))
            }
            Err(error) => {
                log::warn!("检查更新失败（{}）：{error}", host(endpoint));
                last_error = error;
            }
        }
    }
    Err(last_error)
}

/// 下载 [`check`] 查到的版本并核对签名。
pub async fn download<R: Runtime>(
    app: &AppHandle<R>,
    options: &Options,
    found: &Found,
    mut on_progress: impl FnMut(Progress),
) -> Result<Package, Error> {
    let first_error = match download_one(&found.update, options, false, &mut on_progress).await {
        Err(error) if error.kind == ErrorKind::Network => error,
        result => return result,
    };
    for endpoint in &found.fallbacks {
        log::warn!("下载更新失败，改试 {}：{first_error}", host(endpoint));
        let update = match check_one(app, endpoint, options).await {
            Ok(Some(update)) if update.version == found.update.version => update,
            Ok(_) => continue,
            Err(error) => {
                log::warn!("备用地址也查不到（{}）：{error}", host(endpoint));
                continue;
            }
        };
        on_progress(Progress {
            downloaded: 0,
            total: None,
            fallback: true,
        });
        match download_one(&update, options, true, &mut on_progress).await {
            Err(error) if error.kind == ErrorKind::Network => {
                log::warn!("备用地址下载失败（{}）：{error}", host(endpoint));
            }
            result => return result,
        }
    }
    Err(first_error)
}

/// 核对安装包：签名要对，而且签的就是这个版本。`pubkey` 和 `signature` 都是 Tauri 的格式。
pub fn verify(pubkey: &str, version: &str, bytes: &[u8], signature: &str) -> Result<(), Error> {
    let invalid = |what: &str| Error::new(ErrorKind::Signature, format!("{what}，已拒绝安装"));
    let pubkey = decode(pubkey)
        .and_then(|text| PublicKey::decode(&text).ok())
        .ok_or_else(|| invalid("更新公钥无效"))?;
    let signature = decode(signature)
        .and_then(|text| Signature::decode(&text).ok())
        .ok_or_else(|| invalid("更新签名格式无效"))?;
    pubkey
        .verify(bytes, &signature, false)
        .map_err(|_| invalid("更新签名校验失败"))?;
    // 可信注释也在签名范围内，改不了。
    let signed = signature
        .trusted_comment()
        .split('\t')
        .find_map(|field| field.strip_prefix("version:"));
    if signed.map(str::trim) != Some(version) {
        return Err(invalid("更新签名对应的版本不一致"));
    }
    Ok(())
}

fn decode(text: &str) -> Option<String> {
    String::from_utf8(BASE64.decode(text.trim()).ok()?).ok()
}

fn host(url: &Url) -> &str {
    url.host_str().unwrap_or_default()
}

fn ensure_configured<R: Runtime>(app: &AppHandle<R>) -> Result<(), Error> {
    let config = app.config().plugins.0.get("updater");
    if config.is_some_and(|config| config["requireSignedVersion"] == true) {
        return Ok(());
    }
    Err(Error::new(
        ErrorKind::NotConfigured,
        "tauri.conf.json 的 plugins.updater 要打开 requireSignedVersion",
    ))
}

async fn check_one<R: Runtime>(
    app: &AppHandle<R>,
    endpoint: &Url,
    options: &Options,
) -> Result<Option<Update>, Error> {
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint.clone()])?
        .timeout(options.check_timeout)
        .configure_client(|client| {
            client
                .connect_timeout(CONNECT_TIMEOUT)
                .read_timeout(READ_TIMEOUT)
        })
        .build()?;
    Ok(updater.check().await?)
}

async fn download_one(
    update: &Update,
    options: &Options,
    fallback: bool,
    on_progress: &mut impl FnMut(Progress),
) -> Result<Package, Error> {
    if update.download_url.scheme() != "https" && !options.allow_http {
        return Err(Error::new(
            ErrorKind::Network,
            "下载地址不是 https，已拒绝",
        ));
    }
    let mut downloaded = 0;
    let bytes = update
        .download(
            |size, total| {
                downloaded += size as u64;
                on_progress(Progress {
                    downloaded,
                    total,
                    fallback,
                });
            },
            || {},
        )
        .await?;
    Ok(Package {
        version: update.version.clone(),
        bytes,
        signature: update.signature.clone(),
    })
}
