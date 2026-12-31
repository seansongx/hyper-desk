#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use serde_json::{json, Value};
use std::{
    io::Write,
    net::{Ipv4Addr, SocketAddr, TcpStream},
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};
use uuid::Uuid;
type Reply = Result<Value, String>;
enum PlanAction {
    Apply(Vec<(Ipv4Addr, u16)>),
    Clear,
}
struct Plan {
    id: Uuid,
    action: PlanAction,
    hash: String,
    time: Instant,
}
static PLAN: Mutex<Option<Plan>> = Mutex::new(None);

#[cfg(dev)]
mod dev_session;

fn targets_json(targets: &[(Ipv4Addr, u16)]) -> Value {
    Value::Array(
        targets
            .iter()
            .map(|(ip, port)| json!({"ip": ip.to_string(), "port": port}))
            .collect(),
    )
}

fn call(op: &str, id: Uuid, targets: &[(Ipv4Addr, u16)], hash: &str) -> Reply {
    #[cfg(all(dev, not(test)))]
    return dev_session::dispatch(op, id, targets, hash);
    #[cfg(any(not(dev), test))]
    run_guard(op, id, targets, hash)
}

fn powershell() -> Result<Command, String> {
    let exe =
        std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("缺少 Windows 系统路径")?)
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut cmd = Command::new(exe);
    cmd.creation_flags(0x08000000);
    Ok(cmd)
}

fn run_guard(op: &str, id: Uuid, targets: &[(Ipv4Addr, u16)], hash: &str) -> Reply {
    let script = include_str!("../guard.ps1");
    let payload = targets_json(targets).to_string();
    let mut child = powershell()?
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            r#"
        [Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
        try {
          $source=([Console]::In.ReadToEnd()).TrimStart([char]0xFEFF)
          . ([scriptblock]::Create($source))
          $targets=@(ConvertFrom-Json -InputObject $env:GUARD_TARGETS)
          $value=Run-Guard $env:GUARD_OP $env:GUARD_ID $targets $env:GUARD_HASH
          ConvertTo-Json -Depth 14 -Compress -InputObject $value
        } catch { [Console]::Error.Write($_.Exception.Message); exit 1 }
        "#,
        ])
        .env("GUARD_OP", op)
        .env("GUARD_ID", id.to_string())
        .env("GUARD_TARGETS", payload)
        .env("GUARD_HASH", hash)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    child
        .stdin
        .take()
        .unwrap()
        .write_all(script.as_bytes())
        .map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).into_owned());
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("读取 Hyper-V 返回值失败 {e}"))
}
fn machine(id: String) -> Result<Uuid, String> {
    Uuid::parse_str(&id).map_err(|_| "无效 VM ID".into())
}
fn parse_endpoint(raw: &str) -> Result<(Ipv4Addr, u16), String> {
    let text = raw.trim();
    let (ip_str, port) = match text.split_once(':') {
        Some((ip_part, port_part)) => {
            let p = port_part
                .parse::<u16>()
                .map_err(|_| "请输入有效的端口（1-65535）")?;
            if p == 0 {
                return Err("请输入有效的端口（1-65535）".into());
            }
            (ip_part, p)
        }
        None => (text, 0),
    };
    let addr = ip_str
        .parse::<Ipv4Addr>()
        .map_err(|_| "请输入有效的 IPv4")?;
    if addr.octets()[0] == 0
        || addr.octets()[0] >= 224
        || addr.is_loopback()
        || addr.is_link_local()
    {
        return Err("无效节点地址".into());
    }
    Ok((addr, port))
}
fn format_endpoint((ip, port): &(Ipv4Addr, u16)) -> String {
    if *port > 0 {
        format!("{ip}:{port}")
    } else {
        ip.to_string()
    }
}
fn parse_targets(raw: Vec<String>) -> Result<Vec<(Ipv4Addr, u16)>, String> {
    if raw.is_empty() {
        return Err("请至少添加一个代理节点".into());
    }
    if raw.len() > 32 {
        return Err("最多支持 32 个代理节点".into());
    }
    let mut parsed: Vec<(Ipv4Addr, u16)> = raw
        .iter()
        .map(|s| parse_endpoint(s))
        .collect::<Result<_, _>>()?;
    parsed.sort_by_key(format_endpoint);
    if parsed.windows(2).any(|w| w[0] == w[1]) {
        return Err("存在重复的代理节点".into());
    }
    Ok(parsed)
}
async fn worker(f: impl FnOnce() -> Reply + Send + 'static) -> Reply {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn list_vms() -> Reply {
    worker(|| call("list", Uuid::nil(), &[], "")).await
}
#[tauri::command]
async fn read_rules(id: String) -> Reply {
    worker(move || call("read", machine(id)?, &[], "")).await
}
#[tauri::command]
async fn preview(id: String, targets: Vec<String>) -> Reply {
    worker(move || {
        let (id, targets) = (machine(id)?, parse_targets(targets)?);
        let result = call("preview", id, &targets, "")?;
        let hash = result["hash"].as_str().ok_or("缺少规则快照")?.to_owned();
        *PLAN.lock().unwrap() = Some(Plan {
            id,
            action: PlanAction::Apply(targets),
            hash,
            time: Instant::now(),
        });
        Ok(result["view"].clone())
    })
    .await
}
#[tauri::command]
async fn apply(id: String, targets: Vec<String>) -> Reply {
    worker(move || {
        let (id, targets) = (machine(id)?, parse_targets(targets)?);
        let plan = PLAN.lock().unwrap().take().ok_or("请重新预览")?;
        let matched = matches!(&plan.action, PlanAction::Apply(planned) if *planned == targets);
        if id != plan.id || !matched || plan.time.elapsed() > Duration::from_secs(120) {
            return Err("预览已失效，请重新预览".into());
        }
        let view = call("apply", id, &targets, &plan.hash)?;
        let probes = probe_all(&targets);
        Ok(json!({"view": view, "probes": probes}))
    })
    .await
}
#[tauri::command]
async fn preview_clear(id: String) -> Reply {
    worker(move || {
        let id = machine(id)?;
        let result = call("preview_clear", id, &[], "")?;
        let hash = result["hash"].as_str().ok_or("缺少规则快照")?.to_owned();
        *PLAN.lock().unwrap() = Some(Plan {
            id,
            action: PlanAction::Clear,
            hash,
            time: Instant::now(),
        });
        Ok(result["view"].clone())
    })
    .await
}
#[tauri::command]
async fn clear_rules(id: String) -> Reply {
    worker(move || {
        let id = machine(id)?;
        let plan = PLAN.lock().unwrap().take().ok_or("请重新预览")?;
        let matched = matches!(plan.action, PlanAction::Clear);
        if id != plan.id || !matched || plan.time.elapsed() > Duration::from_secs(120) {
            return Err("预览已失效，请重新预览".into());
        }
        let view = call("clear", id, &[], &plan.hash)?;
        Ok(json!({"view": view}))
    })
    .await
}
fn probe(ip: Ipv4Addr, port: u16) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from((ip, port)), Duration::from_secs(3)).is_ok()
}
fn probe_all(targets: &[(Ipv4Addr, u16)]) -> Value {
    let mut map = serde_json::Map::new();
    for (ip, port) in targets {
        if *port > 0 {
            map.insert(format!("{ip}:{port}"), Value::Bool(probe(*ip, *port)));
        }
    }
    Value::Object(map)
}
#[tauri::command]
async fn check_tcp(id: String) -> Reply {
    worker(move || {
        let view = call("read", machine(id)?, &[], "")?;
        if view["status"] != "protected" {
            return Err("请刷新规则".into());
        }
        let list = view["endpoints"]
            .as_array()
            .ok_or("节点格式不正确")?
            .iter()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect::<Vec<_>>();
        let targets = parse_targets(list)?;
        let probes = probe_all(&targets);
        Ok(json!({"view": view, "probes": probes}))
    })
    .await
}
fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            list_vms,
            read_rules,
            preview,
            apply,
            preview_clear,
            clear_rules,
            check_tcp
        ])
        .run(tauri::generate_context!())
        .expect("启动失败");
}
#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(dev)]
    #[test]
    #[ignore = "interactive, read-only Hyper-V integration check"]
    fn live_session() {
        let list = || dev_session::dispatch("list", Uuid::nil(), &[], "");
        let vms = list().unwrap();
        let first = vms.as_array().unwrap().first().expect("requires a VM");
        let id = machine(first["id"].as_str().unwrap().into()).unwrap();
        let rules = dev_session::dispatch("read", id, &[], "").unwrap();
        println!(
            "{} VMs, {} adapter(s) on {}",
            vms.as_array().unwrap().len(),
            rules["adapters"].as_array().unwrap().len(),
            first["name"]
        );
        assert!(list().unwrap().is_array());
    }
    #[test]
    fn validation() {
        assert!(parse_endpoint("1.1.1.1;exit:80").is_err());
        assert!(parse_endpoint("1.1.1.1:0").is_err());
        assert!(parse_endpoint("127.0.0.1").is_err());
        assert!(machine("abc".into()).is_err());
        assert_eq!(
            parse_endpoint("91.193.233.136:8388").unwrap(),
            (Ipv4Addr::new(91, 193, 233, 136), 8388)
        );
        assert_eq!(
            parse_endpoint("91.193.233.136").unwrap(),
            (Ipv4Addr::new(91, 193, 233, 136), 0)
        );
        assert!(parse_targets(vec![]).is_err());
        assert!(parse_targets(vec!["1.1.1.1".into(), "1.1.1.1".into()]).is_err());
        assert_eq!(
            parse_targets(vec!["9.9.9.9:443".into(), "1.1.1.1".into()]).unwrap(),
            vec![
                (Ipv4Addr::new(1, 1, 1, 1), 0),
                (Ipv4Addr::new(9, 9, 9, 9), 443)
            ]
        );
    }
    #[test]
    fn bridge() {
        assert_eq!(
            call("invalid", Uuid::nil(), &[], "").unwrap_err(),
            "无效操作"
        );
    }
}
