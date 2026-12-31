#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod acl;
mod bridge;
#[cfg(dev)]
mod dev_session;
mod validation;

use acl::{probe_all, PlanAction, PlanStore};
use bridge::{call, worker, Reply};
use serde_json::{json, Value};
use tauri::State;
use uuid::Uuid;
use validation::{
    parse_machine_id, parse_targets, targets_json, validate_create_vm_spec, validate_power_action,
    validate_vm_name,
};

#[tauri::command]
async fn list_vms() -> Reply {
    worker(|| call("list", Uuid::nil(), json!([]), "")).await
}

#[tauri::command]
async fn host_info() -> Reply {
    worker(|| call("host_info", Uuid::nil(), json!({}), "")).await
}

#[tauri::command]
async fn create_vm(spec: Value) -> Reply {
    worker(move || {
        let payload = validate_create_vm_spec(&spec)?;
        call("create_vm", Uuid::nil(), payload, "")
    })
    .await
}

#[tauri::command]
async fn inspect_delete_vm(id: String) -> Reply {
    worker(move || call("inspect_delete", parse_machine_id(&id)?, json!({}), "")).await
}

#[tauri::command]
async fn delete_vm(id: String, confirm_name: String, force: bool, delete_files: bool) -> Reply {
    worker(move || {
        let id = parse_machine_id(&id)?;
        let confirm = validate_vm_name(&confirm_name)?;
        call(
            "delete_vm",
            id,
            json!({
                "confirmName": confirm,
                "force": force,
                "deleteFiles": delete_files,
            }),
            "",
        )
    })
    .await
}

#[tauri::command]
async fn power_vm(id: String, action: String) -> Reply {
    worker(move || {
        let id = parse_machine_id(&id)?;
        let action = validate_power_action(&action)?;
        call("power_vm", id, json!({ "action": action }), "")
    })
    .await
}

#[tauri::command]
async fn read_rules(id: String) -> Reply {
    worker(move || call("read", parse_machine_id(&id)?, json!([]), "")).await
}

#[tauri::command]
async fn preview(id: String, targets: Vec<String>, plans: State<'_, PlanStore>) -> Reply {
    let (id, targets) = (parse_machine_id(&id)?, parse_targets(targets)?);
    let payload = targets_json(&targets);
    let result = worker(move || call("preview", id, payload, "")).await?;
    let hash = result["hash"].as_str().ok_or("缺少规则快照")?.to_owned();
    plans.store(id, PlanAction::Apply(targets), hash);
    Ok(result["view"].clone())
}

#[tauri::command]
async fn apply(id: String, targets: Vec<String>, plans: State<'_, PlanStore>) -> Reply {
    let (id, targets) = (parse_machine_id(&id)?, parse_targets(targets)?);
    let hash = plans.take_matching(id, PlanAction::Apply(targets.clone()))?;
    let payload = targets_json(&targets);
    worker(move || {
        let view = call("apply", id, payload, &hash)?;
        let probes = probe_all(&targets);
        Ok(json!({ "view": view, "probes": probes }))
    })
    .await
}

#[tauri::command]
async fn preview_clear(id: String, plans: State<'_, PlanStore>) -> Reply {
    let id = parse_machine_id(&id)?;
    let result = worker(move || call("preview_clear", id, json!([]), "")).await?;
    let hash = result["hash"].as_str().ok_or("缺少规则快照")?.to_owned();
    plans.store(id, PlanAction::Clear, hash);
    Ok(result["view"].clone())
}

#[tauri::command]
async fn clear_rules(id: String, plans: State<'_, PlanStore>) -> Reply {
    let id = parse_machine_id(&id)?;
    let hash = plans.take_matching(id, PlanAction::Clear)?;
    worker(move || {
        let view = call("clear", id, json!([]), &hash)?;
        Ok(json!({ "view": view }))
    })
    .await
}

#[tauri::command]
async fn check_tcp(id: String) -> Reply {
    worker(move || {
        let view = call("read", parse_machine_id(&id)?, json!([]), "")?;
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
        Ok(json!({ "view": view, "probes": probes }))
    })
    .await
}

fn main() {
    tauri::Builder::default()
        .manage(PlanStore::default())
        .invoke_handler(tauri::generate_handler![
            list_vms,
            host_info,
            create_vm,
            inspect_delete_vm,
            delete_vm,
            power_vm,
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

#[cfg(all(test, dev))]
mod tests {
    use super::*;

    #[test]
    #[ignore = "interactive, read-only Hyper-V integration check"]
    fn live_session() {
        let list = || dev_session::dispatch("list", Uuid::nil(), json!([]), "");
        let vms = list().unwrap();
        let first = vms.as_array().unwrap().first().expect("requires a VM");
        let id = parse_machine_id(first["id"].as_str().unwrap()).unwrap();
        let rules = dev_session::dispatch("read", id, json!([]), "").unwrap();
        println!(
            "{} VMs, {} adapter(s) on {}",
            vms.as_array().unwrap().len(),
            rules["adapters"].as_array().unwrap().len(),
            first["name"]
        );
        assert!(list().unwrap().is_array());
    }
}
