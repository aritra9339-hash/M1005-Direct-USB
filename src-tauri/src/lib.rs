mod jbig1;
mod m1005_scanner;
mod pcl_printer;
mod usb_monitor;

use serde::Serialize;
use std::sync::{Arc, Mutex};
use tauri::State;
use tauri_plugin_updater::UpdaterExt;
use usb_monitor::{probe_m1005_connected, start_usb_monitor, UsbDeviceStatus};

pub struct AppState {
    pub usb_status: Arc<Mutex<UsbDeviceStatus>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub configured: bool,
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub body: Option<String>,
    pub date: Option<String>,
    pub message: Option<String>,
}

fn is_updater_configured(app: &tauri::AppHandle) -> bool {
    let Some(updater_cfg) = app.config().plugins.0.get("updater") else {
        return false;
    };

    let valid_pubkey = updater_cfg
        .get("pubkey")
        .and_then(|v| v.as_str())
        .map(|s| {
            let trimmed = s.trim();
            !trimmed.is_empty()
                && !trimmed.contains("REPLACE_WITH")
                && !trimmed.contains("YOUR_")
                && trimmed.starts_with("dW50cnVzdGVk")
        })
        .unwrap_or(false);

    let valid_endpoint = updater_cfg
        .get("endpoints")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter().any(|item| {
                item.as_str()
                    .map(|url| {
                        let trimmed = url.trim();
                        !trimmed.is_empty()
                            && !trimmed.contains("YOUR_GITHUB_USERNAME")
                            && !trimmed.contains("YOUR_REPO_NAME")
                    })
                    .unwrap_or(false)
            })
        })
        .unwrap_or(false);

    valid_pubkey && valid_endpoint
}

#[tauri::command]
fn get_usb_status(state: State<'_, AppState>) -> UsbDeviceStatus {
    let fresh = UsbDeviceStatus {
        connected: probe_m1005_connected(),
    };
    if let Ok(mut guard) = state.usb_status.lock() {
        *guard = fresh.clone();
    }
    fresh
}

#[tauri::command]
async fn check_app_update(app: tauri::AppHandle) -> Result<AppUpdateInfo, String> {
    let current_version = app.package_info().version.to_string();

    if !is_updater_configured(&app) {
        return Ok(AppUpdateInfo {
            configured: false,
            available: false,
            current_version,
            version: None,
            body: None,
            date: None,
            message: Some(
                "Set GitHub Releases endpoint & pubkey in src-tauri/tauri.conf.json to enable auto-updates."
                    .to_string(),
            ),
        });
    }

    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await.map_err(|e| e.to_string())? {
        Some(update) => Ok(AppUpdateInfo {
            configured: true,
            available: true,
            current_version,
            version: Some(update.version.clone()),
            body: update.body.clone(),
            date: update.date.map(|d| d.to_string()),
            message: Some(format!("Update v{} is ready to install.", update.version)),
        }),
        None => Ok(AppUpdateInfo {
            configured: true,
            available: false,
            current_version,
            version: None,
            body: None,
            date: None,
            message: Some("You are running the latest version.".to_string()),
        }),
    }
}

#[tauri::command]
async fn install_app_update(app: tauri::AppHandle) -> Result<(), String> {
    if !is_updater_configured(&app) {
        return Err(
            "Auto-updater is not configured yet in src-tauri/tauri.conf.json.".to_string(),
        );
    }

    let updater = app.updater().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Err("No update is currently available.".to_string());
    };

    update
        .download_and_install(|_chunk_len, _content_len| {}, || {})
        .await
        .map_err(|e| e.to_string())?;

    app.restart();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    println!("[M1005 Direct] Initializing Tauri v2 USB backend...");
    let shared_status = Arc::new(Mutex::new(UsbDeviceStatus::default()));
    let monitor_status = shared_status.clone();

    tauri::Builder::default()
        .manage(AppState {
            usb_status: shared_status,
        })
        .setup(move |app| {
            #[cfg(desktop)]
            if is_updater_configured(app.handle()) {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            } else {
                println!(
                    "[M1005 Direct] Updater plugin skipped (set plugins.updater in tauri.conf.json to enable)."
                );
            }

            start_usb_monitor(app.handle().clone(), monitor_status);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_usb_status,
            check_app_update,
            install_app_update,
            pcl_printer::print_job,
            m1005_scanner::start_scan,
            m1005_scanner::list_workspace_scans,
            m1005_scanner::delete_workspace_scan,
            m1005_scanner::export_scan_pdf
        ])
        .run(tauri::generate_context!())
        .expect("error while running M1005 Direct application");
}
