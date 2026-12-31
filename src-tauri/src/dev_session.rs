use super::{
    json, powershell, run_guard, targets_json, Ipv4Addr, Mutex, Reply, Stdio, Uuid, Value,
};
use std::{
    io::{self, BufRead, BufReader, Write},
    process::{Child, ChildStdout},
};

// Serialize discovery and all later requests, including across frontend reloads.
static SESSION: Mutex<Option<Session>> = Mutex::new(None);

struct Session {
    child: Child,
    replies: BufReader<ChildStdout>,
}

impl Session {
    fn start() -> io::Result<Self> {
        let mut child = powershell().map_err(io::Error::other)?
            .args(["-NoProfile", "-NonInteractive", "-Command", r#"
                $ErrorActionPreference='Stop'
                [Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
                try {
                    $init=ConvertFrom-Json -InputObject ([Console]::In.ReadLine())
                    . ([scriptblock]::Create($init.bridge))
                    Invoke-DevSession $init.guard ([Console]::In) ([Console]::Out)
                } catch {
                    [Console]::WriteLine((ConvertTo-Json -Compress -InputObject @{fatal=$_.Exception.Message}))
                    exit 1
                }
            "#])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
        let replies = BufReader::new(child.stdout.take().unwrap());
        let mut session = Self { child, replies };
        session.send(&json!({
            "guard": include_str!("../guard.ps1"),
            "bridge": include_str!("../dev-access.ps1"),
        }))?;
        Ok(session)
    }

    fn send(&mut self, data: &Value) -> io::Result<()> {
        writeln!(self.child.stdin.as_mut().unwrap(), "{data}")
    }

    fn exchange(&mut self, data: &Value) -> io::Result<Value> {
        self.send(data)?;
        let mut line = String::new();
        if self.replies.read_line(&mut line)? == 0 {
            return Err(io::Error::other("管理员进程已退出"));
        }
        let response: Value = serde_json::from_str(&line)?;
        if let Some(fatal) = response["fatal"].as_str() {
            return Err(io::Error::other(fatal.to_owned()));
        }
        Ok(response)
    }
}

pub(super) fn dispatch(op: &str, id: Uuid, targets: &[(Ipv4Addr, u16)], hash: &str) -> Reply {
    let mut session = SESSION.lock().map_err(|_| "请重启开发版")?;
    if session.is_none() {
        if op != "list" {
            return run_guard(op, id, targets, hash);
        }
        let result = run_guard(op, id, targets, hash);
        let denied = result.as_ref().err().is_some_and(|message| {
            let lower = message.to_lowercase();
            [
                "required permission",
                "access is denied",
                "所需的权限",
                "拒绝访问",
            ]
            .iter()
            .any(|part| lower.contains(part))
        });
        if !denied {
            return result;
        }
        *session = Some(Session::start().map_err(|e| e.to_string())?);
    }

    let request = json!({
        "op": op,
        "id": id.to_string(),
        "targets": targets_json(targets),
        "hash": hash
    });
    match session.as_mut().unwrap().exchange(&request) {
        Ok(mut response) => match response["error"].as_str() {
            Some(error) => Err(error.to_owned()),
            None => Ok(response["value"].take()),
        },
        Err(error) => {
            // Closing stdin ends the relay and its private pipe. Never replay a write.
            *session = None;
            Err(format!("{error}。请重新读取并核对实际规则。"))
        }
    }
}
