use crate::usb_monitor::{open_m1005_scanner, write_bulk_all, UsbInterfaceGuard};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use image::{DynamicImage, GrayImage, ImageFormat, RgbImage};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Cursor;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanRequest {
    pub dpi: u32,
    pub color_mode: String, // "grayscale" | "color" | "lineart"
    pub paper_size: String, // "a4" | "letter"
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgressEvent {
    pub percent: u8,
    pub stage: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceScanItem {
    pub id: String,
    pub file_name: String,
    pub saved_path: String,
    pub width: u32,
    pub height: u32,
    pub dpi: u32,
    pub color_mode: String,
    pub paper_size: String,
    pub png_data_url: String,
    pub created_at: u64,
}

fn workspace_scans_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("M1005Direct"));
    let dir = base.join("workspace_scans");
    if !dir.exists() {
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to initialize workspace scans folder: {}", e))?;
    }
    Ok(dir)
}

fn scan_dimensions(paper_size: &str, dpi: u32) -> (u32, u32) {
    let (w_in, h_in) = match paper_size.to_ascii_lowercase().as_str() {
        "letter" => (8.5_f64, 11.0_f64),
        _ => (8.27_f64, 11.69_f64),
    };
    (
        (w_in * dpi as f64).round() as u32,
        (h_in * dpi as f64).round() as u32,
    )
}

fn build_m1005_scan_command(dpi: u32, width: u32, height: u32, color_mode: &str) -> Vec<u8> {
    let mode_byte: u8 = match color_mode {
        "color" => 0x03,
        "lineart" => 0x01,
        _ => 0x02,
    };

    let mut cmd = Vec::with_capacity(64);
    cmd.extend_from_slice(b"M1005SCN");
    cmd.extend_from_slice(&(dpi as u16).to_be_bytes());
    cmd.extend_from_slice(&(width as u16).to_be_bytes());
    cmd.extend_from_slice(&(height as u16).to_be_bytes());
    cmd.push(mode_byte);
    cmd.push(0x01); // Flatbed CIS sensor
    cmd.extend_from_slice(&[0u8; 48]);
    cmd
}

fn normalize_scan_dpi(dpi: u32) -> u32 {
    match dpi {
        0..=200 => 150,
        201..=450 => 300,
        _ => 600,
    }
}

fn normalize_color_mode(mode: &str) -> &'static str {
    match mode.to_ascii_lowercase().as_str() {
        "color" => "color",
        "lineart" => "lineart",
        _ => "grayscale",
    }
}

fn normalize_paper_size(paper: &str) -> &'static str {
    if paper.eq_ignore_ascii_case("letter") {
        "letter"
    } else {
        "a4"
    }
}

fn execute_scan_sync(app: AppHandle, request: ScanRequest) -> Result<WorkspaceScanItem, String> {
    let dpi = normalize_scan_dpi(request.dpi);
    let color_mode = normalize_color_mode(&request.color_mode);
    let paper_size = normalize_paper_size(&request.paper_size);

    let (width, height) = scan_dimensions(paper_size, dpi);
    let channels: usize = if color_mode == "color" { 3 } else { 1 };
    let expected_bytes = (width as usize) * (height as usize) * channels;

    let _ = app.emit(
        "scan-progress",
        ScanProgressEvent {
            percent: 10,
            stage: "Preparing scanner".to_string(),
        },
    );

    let (_device, handle, endpoints) = open_m1005_scanner()?;
    let _guard = UsbInterfaceGuard::claim(
        &handle,
        endpoints.interface_num,
        endpoints.alternate_setting,
        "Scanner is currently busy in macOS Image Capture. Close other apps and try again.",
    )?;

    let cmd = build_m1005_scan_command(dpi, width, height, color_mode);
    write_bulk_all(&handle, endpoints.out_endpoint, &cmd, Duration::from_secs(10))
        .map_err(|e| format!("Unable to send scan command over USB: {}", e))?;

    let _ = app.emit(
        "scan-progress",
        ScanProgressEvent {
            percent: 25,
            stage: "Scanning page".to_string(),
        },
    );

    let mut raw_buffer = Vec::with_capacity(expected_bytes.min(32 * 1024 * 1024));
    let mut chunk = vec![0u8; 65536];
    let mut retried_in_pipe = false;

    loop {
        match handle.read_bulk(endpoints.in_endpoint, &mut chunk, Duration::from_secs(12)) {
            Ok(0) => break,
            Ok(n) => {
                retried_in_pipe = false;
                raw_buffer.extend_from_slice(&chunk[..n]);
                let pct = 25
                    + ((raw_buffer.len() as f64 / expected_bytes.max(1) as f64) * 65.0) as u8;
                let _ = app.emit(
                    "scan-progress",
                    ScanProgressEvent {
                        percent: pct.min(90),
                        stage: "Capturing image".to_string(),
                    },
                );
                if raw_buffer.len() >= expected_bytes {
                    break;
                }
            }
            Err(rusb::Error::Pipe) if !retried_in_pipe => {
                retried_in_pipe = true;
                let _ = handle.clear_halt(endpoints.in_endpoint);
            }
            Err(rusb::Error::Timeout) => {
                if !raw_buffer.is_empty() {
                    break;
                }
                return Err("Scanner timed out waiting for image data.".to_string());
            }
            Err(e) => {
                return Err(format!("USB scan transfer interrupted: {}", e));
            }
        }
    }

    drop(_guard);

    if raw_buffer.is_empty() {
        return Err("Scanner did not return image data. Verify the document and USB cable.".to_string());
    }

    if raw_buffer.len() < expected_bytes {
        raw_buffer.resize(expected_bytes, 255);
    } else if raw_buffer.len() > expected_bytes {
        raw_buffer.truncate(expected_bytes);
    }

    let dyn_img: DynamicImage = if channels == 3 {
        let rgb = RgbImage::from_raw(width, height, raw_buffer)
            .ok_or_else(|| "Unable to assemble scanned RGB image.".to_string())?;
        DynamicImage::ImageRgb8(rgb)
    } else {
        let gray = GrayImage::from_raw(width, height, raw_buffer)
            .ok_or_else(|| "Unable to assemble scanned grayscale image.".to_string())?;
        DynamicImage::ImageLuma8(gray)
    };

    let mut png_bytes = Vec::new();
    dyn_img
        .write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
        .map_err(|e| format!("Failed to encode scanned PNG: {}", e))?;

    let dir = workspace_scans_dir(&app)?;
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let file_name = format!("Scan_{}_{}dpi_{}_{}.png", now_secs, dpi, color_mode, paper_size);
    let saved_path = dir.join(&file_name);

    fs::write(&saved_path, &png_bytes)
        .map_err(|e| format!("Failed to save scan to local workspace: {}", e))?;

    let _ = app.emit(
        "scan-progress",
        ScanProgressEvent {
            percent: 100,
            stage: "Saved to workspace".to_string(),
        },
    );

    Ok(WorkspaceScanItem {
        id: file_name.clone(),
        file_name,
        saved_path: saved_path.to_string_lossy().to_string(),
        width,
        height,
        dpi,
        color_mode: color_mode.to_string(),
        paper_size: paper_size.to_string(),
        png_data_url: format!("data:image/png;base64,{}", BASE64.encode(&png_bytes)),
        created_at: now_secs,
    })
}

#[tauri::command]
pub async fn start_scan(app: AppHandle, request: ScanRequest) -> Result<WorkspaceScanItem, String> {
    tauri::async_runtime::spawn_blocking(move || execute_scan_sync(app, request))
        .await
        .map_err(|e| format!("Scan worker failed: {}", e))?
}

#[tauri::command]
pub async fn list_workspace_scans(app: AppHandle) -> Result<Vec<WorkspaceScanItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = workspace_scans_dir(&app)?;
        let mut items = Vec::new();
        let entries = fs::read_dir(&dir)
            .map_err(|e| format!("Could not read workspace scans folder: {}", e))?;

        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("png") {
                continue;
            }
            let Ok(bytes) = fs::read(&path) else {
                continue;
            };
            let Ok(img) = image::load_from_memory(&bytes) else {
                continue;
            };
            let file_name = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("Scan.png")
                .to_string();
            let modified = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);

            let dpi = if file_name.contains("_600dpi") {
                600
            } else if file_name.contains("_150dpi") {
                150
            } else {
                300
            };

            let color_mode = if file_name.contains("_color") || img.color().has_color() {
                "color"
            } else if file_name.contains("_lineart") {
                "lineart"
            } else {
                "grayscale"
            };

            let aspect = img.width() as f64 / img.height().max(1) as f64;
            let paper_size = if file_name.contains("_letter") || aspect > 0.74 {
                "letter"
            } else {
                "a4"
            };

            items.push(WorkspaceScanItem {
                id: file_name.clone(),
                file_name,
                saved_path: path.to_string_lossy().to_string(),
                width: img.width(),
                height: img.height(),
                dpi,
                color_mode: color_mode.to_string(),
                paper_size: paper_size.to_string(),
                png_data_url: format!("data:image/png;base64,{}", BASE64.encode(&bytes)),
                created_at: modified,
            });
        }

        items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        Ok(items)
    })
    .await
    .map_err(|e| format!("Workspace scan listing failed: {}", e))?
}

#[tauri::command]
pub async fn delete_workspace_scan(app: AppHandle, file_name: String) -> Result<(), String> {
    let dir = workspace_scans_dir(&app)?;
    let safe_name = std::path::Path::new(&file_name)
        .file_name()
        .ok_or_else(|| "Invalid file name.".to_string())?;
    let target = dir.join(safe_name);
    if target.exists() {
        fs::remove_file(&target)
            .map_err(|e| format!("Could not remove scan from workspace: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn export_scan_pdf(app: AppHandle, saved_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = workspace_scans_dir(&app)?;
        let safe_name = std::path::Path::new(&saved_path)
            .file_name()
            .ok_or_else(|| "Invalid scan file path.".to_string())?;
        let target = dir.join(safe_name);
        let bytes = fs::read(&target)
            .map_err(|e| format!("Unable to read saved scan '{}': {}", safe_name.to_string_lossy(), e))?;
        let img = image::load_from_memory(&bytes)
            .map_err(|e| format!("Unable to decode scanned PNG: {}", e))?;

        let mut jpeg_bytes = Vec::new();
        img.to_rgb8()
            .write_to(&mut Cursor::new(&mut jpeg_bytes), ImageFormat::Jpeg)
            .map_err(|e| format!("Failed to encode PDF image stream: {}", e))?;

        let aspect = img.width() as f64 / img.height().max(1) as f64;
        let (page_w, page_h) = if aspect > 0.74 {
            (612.0_f64, 792.0_f64)
        } else {
            (595.28_f64, 841.89_f64)
        };
        let mut pdf = Vec::<u8>::new();
        let mut offsets = Vec::<usize>::new();

        pdf.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

        offsets.push(pdf.len());
        pdf.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

        offsets.push(pdf.len());
        pdf.extend_from_slice(b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

        offsets.push(pdf.len());
        pdf.extend_from_slice(
            format!(
                "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {:.2} {:.2}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
                page_w, page_h
            )
            .as_bytes(),
        );

        offsets.push(pdf.len());
        pdf.extend_from_slice(
            format!(
                "4 0 obj\n<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
                img.width(),
                img.height(),
                jpeg_bytes.len()
            )
            .as_bytes(),
        );
        pdf.extend_from_slice(&jpeg_bytes);
        pdf.extend_from_slice(b"\nendstream\nendobj\n");

        let content = format!("q\n{:.2} 0 0 {:.2} 0 0 cm\n/Im0 Do\nQ\n", page_w, page_h);
        offsets.push(pdf.len());
        pdf.extend_from_slice(
            format!(
                "5 0 obj\n<< /Length {} >>\nstream\n{}endstream\nendobj\n",
                content.len(),
                content
            )
            .as_bytes(),
        );

        let xref_start = pdf.len();
        pdf.extend_from_slice(format!("xref\n0 {}\n", offsets.len() + 1).as_bytes());
        pdf.extend_from_slice(b"0000000000 65535 f \n");
        for off in offsets {
            pdf.extend_from_slice(format!("{:010} 00000 n \n", off).as_bytes());
        }
        pdf.extend_from_slice(
            format!(
                "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n",
                xref_start
            )
            .as_bytes(),
        );

        Ok(format!("data:application/pdf;base64,{}", BASE64.encode(&pdf)))
    })
    .await
    .map_err(|e| format!("PDF export failed: {}", e))?
}
