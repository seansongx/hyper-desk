#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod acl;
mod bridge;
#[cfg(dev)]
mod dev_session;
mod images;
mod updater;
mod validation;

use acl::{probe_all, PlanAction, PlanStore};
use bridge::{call, worker, Reply};
use images::DownloadManager;
use serde_json::{json, Value};
use tauri::State;
use updater::UpdateManager;
use uuid::Uuid;
use validation::{
    parse_machine_id, parse_targets, targets_json, validate_create_vm_spec, validate_power_action,
    validate_update_vm_spec, validate_vm_name,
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
async fn list_vhds() -> Reply {
    worker(|| call("list_vhds", Uuid::nil(), json!({}), "")).await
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
async fn update_vm(id: String, spec: Value, require_restricted: Option<bool>) -> Reply {
    worker(move || {
        let id = parse_machine_id(&id)?;
        let mut payload = validate_update_vm_spec(&spec)?;
        payload["requireRestricted"] = json!(require_restricted.unwrap_or(false));
        call("update_vm", id, payload, "")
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
async fn power_vm(id: String, action: String, require_restricted: Option<bool>) -> Reply {
    worker(move || {
        let id = parse_machine_id(&id)?;
        let action = validate_power_action(&action)?;
        let payload = json!({
            "action": action,
            "requireRestricted": require_restricted.unwrap_or(false),
        });
        call("power_vm", id, payload, "")
    })
    .await
}

#[tauri::command]
async fn connect_vm(id: String) -> Reply {
    worker(move || call("connect_vm", parse_machine_id(&id)?, json!({}), "")).await
}

#[tauri::command]
async fn set_nested_virt(id: String, enabled: bool) -> Reply {
    worker(move || {
        let id = parse_machine_id(&id)?;
        call("set_nested_virt", id, json!({ "enabled": enabled }), "")
    })
    .await
}

#[tauri::command]
async fn set_tpm(id: String, enabled: bool) -> Reply {
    worker(move || {
        let id = parse_machine_id(&id)?;
        call("set_tpm", id, json!({ "enabled": enabled }), "")
    })
    .await
}

#[tauri::command]
async fn read_rules(id: String) -> Reply {
    worker(move || call("read", parse_machine_id(&id)?, json!([]), "")).await
}

#[tauri::command]
async fn preview(
    id: String,
    targets: Vec<String>,
    allow_dhcp: Option<bool>,
    plans: State<'_, PlanStore>,
) -> Reply {
    let allow_dhcp = allow_dhcp.unwrap_or(true);
    let (id, targets) = (parse_machine_id(&id)?, parse_targets(targets)?);
    let payload = json!({
        "targets": targets_json(&targets),
        "allowDhcp": allow_dhcp,
    });
    let result = worker(move || call("preview", id, payload, "")).await?;
    let hash = result["hash"].as_str().ok_or("缺少规则快照")?.to_owned();
    plans.store(id, PlanAction::Apply(targets, allow_dhcp), hash);
    Ok(result["view"].clone())
}

#[tauri::command]
async fn apply(
    id: String,
    targets: Vec<String>,
    allow_dhcp: Option<bool>,
    plans: State<'_, PlanStore>,
) -> Reply {
    let allow_dhcp = allow_dhcp.unwrap_or(true);
    let (id, targets) = (parse_machine_id(&id)?, parse_targets(targets)?);
    let hash = plans.take_matching(id, PlanAction::Apply(targets.clone(), allow_dhcp))?;
    let payload = json!({
        "targets": targets_json(&targets),
        "allowDhcp": allow_dhcp,
    });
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

#[tauri::command]
async fn list_cached_images(images_dir: String) -> Reply {
    worker(move || images::list_cached_images(&images_dir)).await
}

#[tauri::command]
async fn start_image_download(
    app: tauri::AppHandle,
    downloads: State<'_, DownloadManager>,
    region: String,
    images_dir: String,
    url: String,
    source: Option<String>,
) -> Reply {
    let dl = downloads.inner().clone();
    let mirror_source = source.unwrap_or_else(|| "mirror".into());
    worker(move || images::download_image(app, &dl, &region, &images_dir, &url, &mirror_source))
        .await
}

#[tauri::command]
async fn pick_local_iso(multiple: bool) -> Reply {
    worker(move || images::pick_local_iso(multiple)).await
}

#[tauri::command]
async fn inspect_local_isos(paths: Vec<String>) -> Reply {
    worker(move || images::inspect_local_isos(paths)).await
}

#[tauri::command]
async fn cancel_image_download(downloads: State<'_, DownloadManager>) -> Reply {
    let dl = downloads.inner().clone();
    worker(move || images::cancel_download(&dl)).await
}

#[tauri::command]
async fn open_download_page(app: tauri::AppHandle, region: String, images_dir: String) -> Reply {
    images::open_download_window(&app, &region, &images_dir)
}

#[tauri::command]
async fn delete_cached_image(images_dir: String, file_name: String) -> Reply {
    worker(move || images::delete_cached_image(&images_dir, &file_name)).await
}

#[tauri::command]
async fn open_images_dir(images_dir: String) -> Reply {
    worker(move || images::open_images_dir(&images_dir)).await
}

#[tauri::command]
async fn check_app_update(app: tauri::AppHandle, updates: State<'_, UpdateManager>) -> Reply {
    let manager = updates.inner().clone();
    worker(move || updater::check_update(&app, &manager)).await
}

#[tauri::command]
async fn download_app_update(app: tauri::AppHandle, updates: State<'_, UpdateManager>) -> Reply {
    let manager = updates.inner().clone();
    worker(move || updater::download_update(app, &manager)).await
}

#[tauri::command]
async fn defer_app_update(updates: State<'_, UpdateManager>) -> Reply {
    let manager = updates.inner().clone();
    worker(move || updater::defer_update(&manager)).await
}

#[tauri::command]
async fn install_app_update(app: tauri::AppHandle, updates: State<'_, UpdateManager>) -> Reply {
    let manager = updates.inner().clone();
    worker(move || updater::install_update(app, &manager)).await
}

#[tauri::command]
async fn open_release_page(url: Option<String>) -> Reply {
    worker(move || updater::open_release_page(url)).await
}

fn main() {
    if updater::try_apply_pending_on_startup() {
        return;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(PlanStore::default())
        .manage(DownloadManager::default())
        .manage(UpdateManager::default())
        .invoke_handler(tauri::generate_handler![
            list_vms,
            host_info,
            list_vhds,
            create_vm,
            update_vm,
            inspect_delete_vm,
            delete_vm,
            power_vm,
            connect_vm,
            set_nested_virt,
            set_tpm,
            list_cached_images,
            start_image_download,
            cancel_image_download,
            open_download_page,
            delete_cached_image,
            open_images_dir,
            pick_local_iso,
            inspect_local_isos,
            check_app_update,
            download_app_update,
            defer_app_update,
            install_app_update,
            open_release_page,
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
