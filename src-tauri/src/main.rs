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
struct Plan {
    id: Uuid,
    ip: Ipv4Addr,
    port: u16,
    hash: String,
    time: Instant,
}
static PLAN: Mutex<Option<Plan>> = Mutex::new(None);

#[cfg(dev)]
mod dev_session;

fn call(op: &str, id: Uuid, ip: Ipv4Addr, port: u16, hash: &str) -> Reply {
    #[cfg(all(dev, not(test)))]
    return dev_session::dispatch(op, id, ip, port, hash);
    #[cfg(any(not(dev), test))]
    run_guard(op, id, ip, port, hash)
}

fn powershell() -> Result<Command, String> {
    let exe =
        std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("缺少 Windows 系统路径")?)
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut cmd = Command::new(exe);
    cmd.creation_flags(0x08000000);
    Ok(cmd)
}

fn run_guard(op: &str, id: Uuid, ip: Ipv4Addr, port: u16, hash: &str) -> Reply {
    let script = include_str!("../guard.ps1");
    let mut child=powershell()?
        .args(["-NoProfile","-NonInteractive","-Command",r#"
        [Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
        try {
          $source=[Console]::In.ReadToEnd()
          . ([scriptblock]::Create($source))
          $value=Run-Guard $env:GUARD_OP $env:GUARD_ID $env:GUARD_IP ([int]$env:GUARD_PORT) $env:GUARD_HASH
          ConvertTo-Json -Depth 14 -Compress -InputObject $value
        } catch { [Console]::Error.Write($_.Exception.Message); exit 1 }
        "#]).env("GUARD_OP",op).env("GUARD_ID",id.to_string()).env("GUARD_IP",ip.to_string())
        .env("GUARD_PORT",port.to_string()).env("GUARD_HASH",hash)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|e|e.to_string())?;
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
fn endpoint(ip: String, port: u16) -> Result<Ipv4Addr, String> {
    let addr = ip.parse::<Ipv4Addr>().map_err(|_| "请输入有效的 IPv4")?;
    if port == 0
        || addr.octets()[0] == 0
        || addr.octets()[0] >= 224
        || addr.is_loopback()
        || addr.is_link_local()
    {
        return Err("无效节点或端口".into());
    }
    Ok(addr)
}
async fn worker(f: impl FnOnce() -> Reply + Send + 'static) -> Reply {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn list_vms() -> Reply {
    worker(|| call("list", Uuid::nil(), Ipv4Addr::UNSPECIFIED, 0, "")).await
}
#[tauri::command]
async fn read_rules(id: String) -> Reply {
    worker(move || call("read", machine(id)?, Ipv4Addr::UNSPECIFIED, 0, "")).await
}
#[tauri::command]
async fn preview(id: String, ip: String, port: u16) -> Reply {
    worker(move || {
        let (id, ip) = (machine(id)?, endpoint(ip, port)?);
        let result = call("preview", id, ip, port, "")?;
        let hash = result["hash"].as_str().ok_or("缺少规则快照")?.to_owned();
        *PLAN.lock().unwrap() = Some(Plan {
            id,
            ip,
            port,
            hash,
            time: Instant::now(),
        });
        Ok(result["view"].clone())
    })
    .await
}
#[tauri::command]
async fn apply(id: String, ip: String, port: u16) -> Reply {
    worker(move || {
        let (id, ip) = (machine(id)?, endpoint(ip, port)?);
        let plan = PLAN.lock().unwrap().take().ok_or("请重新预览")?;
        if (id, ip, port) != (plan.id, plan.ip, plan.port)
            || plan.time.elapsed() > Duration::from_secs(120)
        {
            return Err("预览已失效，请重新预览".into());
        }
        let view = call("apply", id, ip, port, &plan.hash)?;
        Ok(json!({"view":view,"tcp":probe(ip,port)}))
    })
    .await
}
fn probe(ip: Ipv4Addr, port: u16) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from((ip, port)), Duration::from_secs(3)).is_ok()
}
#[tauri::command]
async fn check_tcp(id: String) -> Reply {
    worker(move || {
        let view = call("read", machine(id)?, Ipv4Addr::UNSPECIFIED, 0, "")?;
        if view["status"] != "protected" {
            return Err("请刷新规则".into());
        }
        let addr = view["endpoint"]
            .as_str()
            .unwrap_or("")
            .parse::<std::net::SocketAddrV4>()
            .map_err(|_| "节点格式不正确")?;
        Ok(json!({"view":view,"tcp":probe(*addr.ip(),addr.port())}))
    })
    .await
}
fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            list_vms, read_rules, preview, apply, check_tcp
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
        let list = || dev_session::dispatch("list", Uuid::nil(), Ipv4Addr::UNSPECIFIED, 0, "");
        let vms = list().unwrap();
        let first = vms.as_array().unwrap().first().expect("requires a VM");
        let id = machine(first["id"].as_str().unwrap().into()).unwrap();
        let rules = dev_session::dispatch("read", id, Ipv4Addr::UNSPECIFIED, 0, "").unwrap();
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
        assert!(endpoint("1.1.1.1;exit".into(), 80).is_err());
        assert!(endpoint("1.1.1.1".into(), 0).is_err());
        assert!(machine("abc".into()).is_err());
        assert!(endpoint("91.193.233.136".into(), 8388).is_ok());
    }
    #[test]
    fn bridge() {
        assert_eq!(
            call("invalid", Uuid::nil(), Ipv4Addr::UNSPECIFIED, 0, "").unwrap_err(),
            "无效操作"
        );
    }
}
