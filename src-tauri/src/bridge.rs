use serde_json::Value;
use std::{
    io::Write,
    os::windows::process::CommandExt,
    process::{Command, Stdio},
};
use uuid::Uuid;

pub type Reply = Result<Value, String>;

pub fn guard_script() -> String {
    concat!(
        include_str!("../scripts/common.ps1"),
        "\n",
        include_str!("../scripts/acl.ps1"),
        "\n",
        include_str!("../scripts/vm.ps1"),
        "\n",
        include_str!("../guard.ps1"),
    )
    .replace('\u{feff}', "")
}

pub fn powershell() -> Result<Command, String> {
    let exe =
        std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("缺少 Windows 系统路径")?)
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut cmd = Command::new(exe);
    cmd.creation_flags(0x08000000);
    Ok(cmd)
}

pub fn run_guard(op: &str, id: Uuid, payload: Value, hash: &str) -> Reply {
    let script = guard_script();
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
          $payload=ConvertFrom-Json -InputObject $env:GUARD_PAYLOAD
          $value=Run-Guard $env:GUARD_OP $env:GUARD_ID $payload $env:GUARD_HASH
          ConvertTo-Json -Depth 14 -Compress -InputObject $value
        } catch { [Console]::Error.Write($_.Exception.Message); exit 1 }
        "#,
        ])
        .env("GUARD_OP", op)
        .env("GUARD_ID", id.to_string())
        .env("GUARD_PAYLOAD", payload.to_string())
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

pub fn call(op: &str, id: Uuid, payload: Value, hash: &str) -> Reply {
    #[cfg(all(dev, not(test)))]
    return crate::dev_session::dispatch(op, id, payload, hash);
    #[cfg(any(not(dev), test))]
    run_guard(op, id, payload, hash)
}

pub async fn worker(f: impl FnOnce() -> Reply + Send + 'static) -> Reply {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn bridge_rejects_invalid_operation() {
        assert_eq!(
            call("invalid", Uuid::nil(), json!([]), "").unwrap_err(),
            "无效操作"
        );
    }
}
