use serde_json::{json, Value};
use std::{
    net::Ipv4Addr,
    path::{Component, Path},
};
use uuid::Uuid;

pub fn parse_machine_id(id: &str) -> Result<Uuid, String> {
    Uuid::parse_str(id).map_err(|_| "无效 VM ID".into())
}

pub fn parse_endpoint(raw: &str) -> Result<(Ipv4Addr, u16), String> {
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

pub fn format_endpoint((ip, port): &(Ipv4Addr, u16)) -> String {
    if *port > 0 {
        format!("{ip}:{port}")
    } else {
        ip.to_string()
    }
}

pub fn parse_targets(raw: Vec<String>) -> Result<Vec<(Ipv4Addr, u16)>, String> {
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

pub fn targets_json(targets: &[(Ipv4Addr, u16)]) -> Value {
    Value::Array(
        targets
            .iter()
            .map(|(ip, port)| json!({"ip": ip.to_string(), "port": port}))
            .collect(),
    )
}

pub fn validate_vm_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    if name.is_empty() || name.chars().count() > 64 {
        return Err("虚拟机名称长度必须在 1-64 个字符之间".into());
    }
    if name.ends_with('.')
        || name.chars().any(|c| {
            c.is_control() || matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
    {
        return Err("虚拟机名称不能包含特殊路径字符或以句点结尾".into());
    }
    Ok(name.to_owned())
}

pub fn validate_windows_path(raw: &str, required_ext: Option<&str>) -> Result<String, String> {
    let text = raw.trim();
    let bytes = text.as_bytes();
    if text.is_empty()
        || bytes.len() < 3
        || !bytes[0].is_ascii_alphabetic()
        || bytes[1] != b':'
        || bytes[2] != b'\\'
        || text.chars().any(char::is_control)
    {
        return Err("请输入有效的 Windows 绝对路径（例如 D:\\Dev\\VMs）".into());
    }
    if Path::new(text)
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err("路径不能包含上级目录跳转（..）".into());
    }
    if let Some(ext) = required_ext {
        if !text.to_ascii_lowercase().ends_with(ext) {
            return Err(format!("文件扩展名必须为 {ext}"));
        }
    }
    Ok(text.to_owned())
}

pub fn validate_create_vm_spec(spec: &Value) -> Result<Value, String> {
    let obj = spec.as_object().ok_or("无效的虚拟机参数")?;
    let name = validate_vm_name(obj.get("name").and_then(Value::as_str).unwrap_or(""))?;
    let generation = obj
        .get("generation")
        .and_then(Value::as_u64)
        .ok_or("虚拟机代数必须为 1 或 2")?;
    if !matches!(generation, 1 | 2) {
        return Err("虚拟机代数必须为 1 或 2".into());
    }
    let cpu = obj
        .get("cpu")
        .and_then(Value::as_u64)
        .ok_or("CPU 核心数必须在 1-64 之间")?;
    if !(1..=64).contains(&cpu) {
        return Err("CPU 核心数必须在 1-64 之间".into());
    }
    let memory_gb = obj
        .get("memoryGb")
        .and_then(Value::as_u64)
        .ok_or("内存大小必须在 1-256 GB 之间")?;
    if !(1..=256).contains(&memory_gb) {
        return Err("内存大小必须在 1-256 GB 之间".into());
    }
    let nested_virtualization = obj
        .get("nestedVirtualization")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let dynamic_memory = if nested_virtualization {
        false
    } else {
        obj.get("dynamicMemory")
            .and_then(Value::as_bool)
            .unwrap_or(false)
    };
    let tpm_enabled = if generation == 2 {
        obj.get("tpmEnabled")
            .and_then(Value::as_bool)
            .unwrap_or(true)
    } else {
        false
    };
    let switch_name = obj
        .get("switchName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_owned();
    if switch_name.chars().any(char::is_control) {
        return Err("无效的虚拟交换机名称".into());
    }
    let base_path = validate_windows_path(
        obj.get("basePath").and_then(Value::as_str).unwrap_or(""),
        None,
    )?;
    let disk_mode = obj
        .get("diskMode")
        .and_then(Value::as_str)
        .unwrap_or("blank");
    let disk_gb = obj.get("diskGb").and_then(Value::as_u64).unwrap_or(60);
    let raw_source = obj.get("sourceVhd").and_then(Value::as_str).unwrap_or("");
    let raw_iso = obj.get("isoPath").and_then(Value::as_str).unwrap_or("");

    let (source_vhd, iso_path, disk_gb) = match disk_mode {
        "blank" => {
            if !(10..=4096).contains(&disk_gb) {
                return Err("磁盘大小必须在 10-4096 GB 之间".into());
            }
            let iso = if raw_iso.trim().is_empty() {
                String::new()
            } else {
                validate_windows_path(raw_iso, Some(".iso"))?
            };
            (String::new(), iso, disk_gb)
        }
        "copy" | "diff" => {
            let vhd = validate_windows_path(raw_source, Some(".vhdx"))?;
            (vhd, String::new(), disk_gb)
        }
        _ => return Err("无效的磁盘模式".into()),
    };

    Ok(json!({
        "name": name,
        "generation": generation,
        "cpu": cpu,
        "memoryGb": memory_gb,
        "dynamicMemory": dynamic_memory,
        "nestedVirtualization": nested_virtualization,
        "tpmEnabled": tpm_enabled,
        "switchName": switch_name,
        "basePath": base_path,
        "diskMode": disk_mode,
        "diskGb": disk_gb,
        "sourceVhd": source_vhd,
        "isoPath": iso_path,
    }))
}

pub fn validate_update_vm_spec(spec: &Value) -> Result<Value, String> {
    let obj = spec.as_object().ok_or("无效的虚拟机参数")?;
    let name = validate_vm_name(obj.get("name").and_then(Value::as_str).unwrap_or(""))?;
    let cpu = obj
        .get("cpu")
        .and_then(Value::as_u64)
        .ok_or("CPU 核心数必须在 1-64 之间")?;
    if !(1..=64).contains(&cpu) {
        return Err("CPU 核心数必须在 1-64 之间".into());
    }
    let memory_gb = obj
        .get("memoryGb")
        .and_then(Value::as_u64)
        .ok_or("内存大小必须在 1-256 GB 之间")?;
    if !(1..=256).contains(&memory_gb) {
        return Err("内存大小必须在 1-256 GB 之间".into());
    }
    let nested_virtualization = obj
        .get("nestedVirtualization")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let dynamic_memory = if nested_virtualization {
        false
    } else {
        obj.get("dynamicMemory")
            .and_then(Value::as_bool)
            .unwrap_or(false)
    };
    let tpm_enabled = obj
        .get("tpmEnabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let switch_name = obj
        .get("switchName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_owned();
    if switch_name.chars().any(char::is_control) {
        return Err("无效的虚拟交换机名称".into());
    }
    let raw_iso = obj.get("isoPath").and_then(Value::as_str).unwrap_or("");
    let iso_path = if raw_iso.trim().is_empty() {
        String::new()
    } else {
        validate_windows_path(raw_iso, Some(".iso"))?
    };

    Ok(json!({
        "name": name,
        "cpu": cpu,
        "memoryGb": memory_gb,
        "dynamicMemory": dynamic_memory,
        "nestedVirtualization": nested_virtualization,
        "tpmEnabled": tpm_enabled,
        "switchName": switch_name,
        "isoPath": iso_path,
    }))
}

pub fn validate_power_action(action: &str) -> Result<String, String> {
    match action {
        "start" | "shutdown" | "turnoff" => Ok(action.to_owned()),
        _ => Err("无效电源操作".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validation() {
        assert!(parse_endpoint("1.1.1.1;exit:80").is_err());
        assert!(parse_endpoint("1.1.1.1:0").is_err());
        assert!(parse_endpoint("127.0.0.1").is_err());
        assert!(parse_machine_id("abc").is_err());
        assert_eq!(
            parse_endpoint("198.51.100.10:8388").unwrap(),
            (Ipv4Addr::new(198, 51, 100, 10), 8388)
        );
        assert_eq!(
            parse_endpoint("198.51.100.10").unwrap(),
            (Ipv4Addr::new(198, 51, 100, 10), 0)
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
    fn vm_validation() {
        assert_eq!(validate_vm_name(" Win11-Lab ").unwrap(), "Win11-Lab");
        assert!(validate_vm_name("").is_err());
        assert!(validate_vm_name("bad/name").is_err());
        assert!(validate_vm_name("trailing.").is_err());
        assert!(validate_windows_path(r"D:\Dev\VMs", None).is_ok());
        assert!(validate_windows_path(r"D:\Dev\..\VMs", None).is_err());
        assert!(validate_windows_path(r"relative\path", None).is_err());
        assert!(validate_windows_path(r"D:\img\win.vhdx", Some(".vhdx")).is_ok());
        assert!(validate_windows_path(r"D:\img\win.iso", Some(".vhdx")).is_err());
        assert!(validate_create_vm_spec(&json!({
            "name": "Test-VM",
            "generation": 2,
            "cpu": 4,
            "memoryGb": 8,
            "dynamicMemory": false,
            "switchName": "Default Switch",
            "basePath": r"D:\Dev\VMs",
            "diskMode": "blank",
            "diskGb": 60,
            "sourceVhd": "",
            "isoPath": ""
        }))
        .is_ok());
        assert!(validate_create_vm_spec(&json!({
            "name": "Test-VM",
            "generation": 3,
            "cpu": 4,
            "memoryGb": 8,
            "basePath": r"D:\Dev\VMs",
            "diskMode": "blank",
            "diskGb": 60
        }))
        .is_err());
        assert!(validate_create_vm_spec(&json!({
            "name": "Test-VM",
            "generation": 2,
            "cpu": 4,
            "memoryGb": 8,
            "basePath": r"D:\Dev\VMs",
            "diskMode": "diff",
            "sourceVhd": ""
        }))
        .is_err());
        assert!(validate_power_action("start").is_ok());
        assert!(validate_power_action("shutdown").is_ok());
        assert!(validate_power_action("turnoff").is_ok());
        assert!(validate_power_action("reboot").is_err());
        let nested = validate_create_vm_spec(&json!({
            "name": "Nested-VM",
            "generation": 2,
            "cpu": 4,
            "memoryGb": 8,
            "dynamicMemory": true,
            "nestedVirtualization": true,
            "switchName": "Default Switch",
            "basePath": r"D:\Dev\VMs",
            "diskMode": "blank",
            "diskGb": 60,
            "sourceVhd": "",
            "isoPath": ""
        }))
        .unwrap();
        assert_eq!(nested["nestedVirtualization"], true);
        assert_eq!(nested["dynamicMemory"], false);
        assert_eq!(nested["tpmEnabled"], true);
        let gen1 = validate_create_vm_spec(&json!({
            "name": "Gen1-VM",
            "generation": 1,
            "cpu": 2,
            "memoryGb": 4,
            "tpmEnabled": true,
            "switchName": "Default Switch",
            "basePath": r"D:\Dev\VMs",
            "diskMode": "blank",
            "diskGb": 40,
            "sourceVhd": "",
            "isoPath": ""
        }))
        .unwrap();
        assert_eq!(gen1["tpmEnabled"], false);
    }

    #[test]
    fn update_vm_validation() {
        let valid = validate_update_vm_spec(&json!({
            "name": "Win11-Edited",
            "cpu": 6,
            "memoryGb": 16,
            "dynamicMemory": true,
            "nestedVirtualization": true,
            "tpmEnabled": true,
            "switchName": "Default Switch",
            "isoPath": r"D:\ISOs\win11.iso"
        }))
        .unwrap();
        assert_eq!(valid["name"], "Win11-Edited");
        assert_eq!(valid["dynamicMemory"], false);
        assert_eq!(valid["nestedVirtualization"], true);
        assert_eq!(valid["tpmEnabled"], true);

        let cleared_iso = validate_update_vm_spec(&json!({
            "name": "Ubuntu",
            "cpu": 2,
            "memoryGb": 4,
            "dynamicMemory": true,
            "nestedVirtualization": false,
            "tpmEnabled": false,
            "switchName": "",
            "isoPath": ""
        }))
        .unwrap();
        assert_eq!(cleared_iso["dynamicMemory"], true);
        assert_eq!(cleared_iso["isoPath"], "");

        assert!(validate_update_vm_spec(&json!({
            "name": "Bad",
            "cpu": 0,
            "memoryGb": 4
        }))
        .is_err());
        assert!(validate_update_vm_spec(&json!({
            "name": "Bad",
            "cpu": 2,
            "memoryGb": 512
        }))
        .is_err());
        assert!(validate_update_vm_spec(&json!({
            "name": "Bad",
            "cpu": 2,
            "memoryGb": 4,
            "isoPath": r"D:\ISOs\win11.exe"
        }))
        .is_err());
        assert!(validate_update_vm_spec(&json!({
            "name": "Bad",
            "cpu": 2,
            "memoryGb": 4,
            "switchName": "Default\nSwitch"
        }))
        .is_err());
    }
}
