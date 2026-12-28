use crate::jbig1::{encode_jbig1_bie, Jbig1EncodedPage};
use crate::usb_monitor::{open_m1005_printer, write_bulk_all, UsbInterfaceGuard};
use image::{imageops::FilterType, DynamicImage, GrayImage};
use serde::{Deserialize, Serialize};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintJobRequest {
    pub file_name: String,
    pub mime_type: String,
    pub copies: u32,
    pub grayscale: bool,
    pub dpi: u32,
    pub paper_size: String,
    pub selected_pages: Option<Vec<usize>>,
    pub file_bytes: Option<Vec<u8>>,
    pub raster_pages: Option<Vec<RasterPageInput>>,
    #[serde(default)]
    pub print_quality_mode: Option<String>,
    #[serde(default)]
    pub dither_threshold: Option<u8>,
    #[serde(default)]
    pub disable_dither: Option<bool>,
    #[serde(default)]
    pub darkness: Option<i32>,
    #[serde(default)]
    pub contrast: Option<u32>,
    #[serde(default)]
    pub brightness: Option<u32>,
    #[serde(default)]
    pub scale_mode: Option<String>,
    #[serde(default)]
    pub scale_percent: Option<u32>,
    #[serde(default)]
    pub duplex_mode: Option<String>,
    #[serde(default)]
    pub duplex_flip_edge: Option<String>,
    #[serde(default)]
    pub duplex_rotate_even_180: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RasterQualityMode {
    Smooth,
    Threshold,
    Ordered,
    Halftone,
}

impl RasterQualityMode {
    fn as_str(self) -> &'static str {
        match self {
            RasterQualityMode::Smooth => "smooth",
            RasterQualityMode::Threshold => "threshold",
            RasterQualityMode::Ordered => "ordered",
            RasterQualityMode::Halftone => "halftone",
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct RasterQualityOptions {
    mode: RasterQualityMode,
    threshold: f32,
}

const BAYER_4X4: [[f32; 4]; 4] = [
    [0.0, 8.0, 2.0, 10.0],
    [12.0, 4.0, 14.0, 6.0],
    [3.0, 11.0, 1.0, 9.0],
    [15.0, 7.0, 13.0, 5.0],
];

fn resolve_raster_quality(request: &PrintJobRequest) -> RasterQualityOptions {
    let threshold = request
        .dither_threshold
        .map(|v| v.clamp(1, 254) as f32)
        .unwrap_or(136.0);

    let mode = match request
        .print_quality_mode
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .as_deref()
    {
        Some("smooth") => RasterQualityMode::Smooth,
        Some("threshold") => RasterQualityMode::Threshold,
        Some("ordered") => RasterQualityMode::Ordered,
        Some("halftone") => RasterQualityMode::Halftone,
        _ if request.disable_dither == Some(true) => RasterQualityMode::Threshold,
        _ if request.grayscale => RasterQualityMode::Halftone,
        _ => RasterQualityMode::Threshold,
    };

    RasterQualityOptions { mode, threshold }
}

/// Fast stride check to detect crisp pre-binarized (0/255) line-art/text buffers
/// so resizing uses `FilterType::Nearest` instead of blurring sharp edges into gray.
fn is_prebinarized_gray(gray: &GrayImage) -> bool {
    let raw = gray.as_raw();
    if raw.is_empty() {
        return false;
    }
    let step = (raw.len() / 32_768).max(1);
    raw.iter().step_by(step).all(|&v| v <= 8 || v >= 247)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RasterPageInput {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintProgressEvent {
    pub percent: u8,
    pub current_page: usize,
    pub total_pages: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintJobResult {
    pub success: bool,
    pub pages_printed: usize,
}

/// Exact HP LaserJet M1005 MFP (`foo2xqx`) page geometry at 600x600 DPI.
/// `video_x` is the clipped printable width; `raster_x` is padded up to a 128-pixel boundary.
#[derive(Debug, Clone, Copy)]
struct M1005PageGeometry {
    paper_code: u32,
    video_x: u32,
    raster_x: u32,
    raster_y: u32,
}

fn page_geometry(paper_size: &str) -> M1005PageGeometry {
    if paper_size.eq_ignore_ascii_case("letter") {
        // foo2xqx-wrapper: Letter 5100x6600 minus 88px left/right and 84px top/bottom
        let video_x = 4924;
        let raster_x = (video_x + 127) & !127; // 4992 (624 bytes/row)
        M1005PageGeometry {
            paper_code: 1, // DMPAPER_LETTER
            video_x,
            raster_x,
            raster_y: 6432,
        }
    } else {
        // foo2xqx-wrapper: A4 4960x7016 minus 88px left/right and 84px top/bottom
        let video_x = 4784;
        let raster_x = (video_x + 127) & !127; // 4864 (608 bytes/row)
        M1005PageGeometry {
            paper_code: 9, // DMPAPER_A4
            video_x,
            raster_x,
            raster_y: 6848,
        }
    }
}

pub(crate) fn resolve_selected_pages(
    selected_pages: Option<&[usize]>,
    total_pages: usize,
) -> Result<Vec<usize>, String> {
    if total_pages == 0 {
        return Err("Document contains no pages.".to_string());
    }

    match selected_pages {
        None => Ok((1..=total_pages).collect()),
        Some(requested) => {
            let mut unique = std::collections::BTreeSet::new();
            for &page in requested {
                if page >= 1 && page <= total_pages {
                    unique.insert(page);
                }
            }
            if unique.is_empty() {
                return Err(format!(
                    "No valid pages selected. Choose pages between 1 and {}.",
                    total_pages
                ));
            }
            Ok(unique.into_iter().collect())
        }
    }
}

fn prepare_grayscale_page(img: DynamicImage, page_w: u32, page_h: u32) -> GrayImage {
    let gray = img.to_luma8();
    let (src_w, src_h) = gray.dimensions();

    if src_w == page_w && src_h == page_h {
        println!(
            "[M1005 Print] Page layout: src={}x{} -> target={}x{} scale=1.000 fit={}x{} offset=(0,0) filter=none(exact-match)",
            src_w, src_h, page_w, page_h, page_w, page_h
        );
        return gray;
    }

    let scale_x = page_w as f32 / src_w.max(1) as f32;
    let scale_y = page_h as f32 / src_h.max(1) as f32;
    let scale = scale_x.min(scale_y);

    let fit_w = ((src_w as f32 * scale).round() as u32).clamp(1, page_w);
    let fit_h = ((src_h as f32 * scale).round() as u32).clamp(1, page_h);

    let prebinarized = is_prebinarized_gray(&gray);
    let filter = if prebinarized {
        FilterType::Nearest
    } else {
        FilterType::Triangle
    };
    let resized = image::imageops::resize(&gray, fit_w, fit_h, filter);

    let mut page = GrayImage::from_pixel(page_w, page_h, image::Luma([255u8]));
    let offset_x = (page_w - fit_w) / 2;
    let offset_y = (page_h - fit_h) / 2;
    image::imageops::overlay(&mut page, &resized, offset_x as i64, offset_y as i64);

    println!(
        "[M1005 Print] Page layout: src={}x{} -> target={}x{} scale={:.3} fit={}x{} offset=({},{}) filter={}",
        src_w,
        src_h,
        page_w,
        page_h,
        scale,
        fit_w,
        fit_h,
        offset_x,
        offset_y,
        if prebinarized { "Nearest(prebinarized)" } else { "Triangle" }
    );

    page
}

/// Converts `img` (`src_w x src_h`) to MSB-first 1-bpp pixels (`1` = black)
/// inside a `(geom.raster_x x geom.raster_y)` XQX plane buffer using `quality`:
/// - `smooth` / `threshold`: direct threshold at `quality.threshold` (no error-diffusion speckling)
/// - `ordered`: uniform 4x4 Bayer screen
/// - `halftone`: Floyd-Steinberg error diffusion
/// When `dpi <= 300`, `page` is half-res (`video_x/2 x raster_y/2`) and expanded 2x2 cleanly
/// onto the native 600x600 M1005 raster grid.
fn encode_xqx_bitmap(
    img: DynamicImage,
    geom: M1005PageGeometry,
    dpi: u32,
    quality: RasterQualityOptions,
) -> Vec<u8> {
    let half_res = dpi <= 300;
    let render_w = if half_res { geom.video_x / 2 } else { geom.video_x };
    let render_h = if half_res { geom.raster_y / 2 } else { geom.raster_y };

    println!(
        "[M1005 Print] Raster encode: requested_dpi={} mode={} quality={} threshold={:.0} render_canvas={}x{} xqx_video={}x{} xqx_raster={}x{}",
        dpi,
        if half_res { "300dpi-2x2-expand" } else { "600dpi-native" },
        quality.mode.as_str(),
        quality.threshold,
        render_w,
        render_h,
        geom.video_x,
        geom.raster_y,
        geom.raster_x,
        geom.raster_y
    );

    let page = prepare_grayscale_page(img, render_w, render_h);
    let w_usize = render_w as usize;
    let h_usize = render_h as usize;
    let out_row_bytes = (geom.raster_x / 8) as usize;
    let mut packed = vec![0u8; out_row_bytes * geom.raster_y as usize];

    let mut work: Vec<f32> = if quality.mode == RasterQualityMode::Halftone {
        page.as_raw().iter().map(|&v| v as f32).collect()
    } else {
        Vec::new()
    };

    let raw = page.as_raw();

    for y in 0..h_usize {
        for x in 0..w_usize {
            let idx = y * w_usize + x;
            let (old_px, is_black) = match quality.mode {
                RasterQualityMode::Smooth | RasterQualityMode::Threshold => {
                    let px = raw[idx] as f32;
                    (px, px < quality.threshold)
                }
                RasterQualityMode::Ordered => {
                    let px = raw[idx] as f32;
                    let bayer_thresh = ((BAYER_4X4[y & 3][x & 3] + 0.5) / 16.0) * 255.0;
                    (px, px < bayer_thresh)
                }
                RasterQualityMode::Halftone => {
                    let px = work[idx].clamp(0.0, 255.0);
                    (px, px < quality.threshold)
                }
            };

            if is_black {
                if half_res {
                    let ox = x * 2;
                    let oy = y * 2;
                    if oy + 1 < geom.raster_y as usize && ox + 1 < geom.video_x as usize {
                        let byte_col = ox >> 3;
                        let bit_pair = 0b11u8 << (6 - (ox & 7));
                        packed[oy * out_row_bytes + byte_col] |= bit_pair;
                        packed[(oy + 1) * out_row_bytes + byte_col] |= bit_pair;
                    }
                } else {
                    let byte_idx = y * out_row_bytes + (x >> 3);
                    packed[byte_idx] |= 1 << (7 - (x & 7));
                }
            }

            if quality.mode == RasterQualityMode::Halftone {
                let new_px = if is_black { 0.0 } else { 255.0 };
                let err = old_px - new_px;
                if x + 1 < w_usize {
                    work[idx + 1] += err * (7.0 / 16.0);
                }
                if y + 1 < h_usize {
                    if x > 0 {
                        work[idx + w_usize - 1] += err * (3.0 / 16.0);
                    }
                    work[idx + w_usize] += err * (5.0 / 16.0);
                    if x + 1 < w_usize {
                        work[idx + w_usize + 1] += err * (1.0 / 16.0);
                    }
                }
            }
        }
    }

    packed
}

fn format_utc_timestamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let days = (secs / 86400) as i64;
    let rem = secs % 86400;
    let hour = rem / 3600;
    let min = (rem % 3600) / 60;
    let sec = rem % 60;

    // Howard Hinnant's civil-from-days conversion (days since 1970-01-01)
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };

    format!(
        "{:04}{:02}{:02}{:02}{:02}{:02}",
        year, m, d, hour, min, sec
    )
}

#[inline]
fn xqx_chunk_write(out: &mut Vec<u8>, chunk_type: u32, items: u32) {
    out.extend_from_slice(&chunk_type.to_be_bytes());
    out.extend_from_slice(&items.to_be_bytes());
}

#[inline]
fn xqx_item_u32(out: &mut Vec<u8>, item_type: u32, value: u32) {
    out.extend_from_slice(&item_type.to_be_bytes());
    out.extend_from_slice(&4u32.to_be_bytes());
    out.extend_from_slice(&value.to_be_bytes());
}

#[inline]
fn xqx_item_bytes(out: &mut Vec<u8>, item_type: u32, data: &[u8]) {
    out.extend_from_slice(&item_type.to_be_bytes());
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(data);
}

/// Builds a genuine HP LaserJet M1005 MFP (`foo2xqx`) XQX / ZjStream binary stream.
fn build_xqx_stream(
    encoded_pages: &[Jbig1EncodedPage],
    geom: M1005PageGeometry,
    copies: u32,
) -> Vec<u8> {
    const XQX_START_DOC: u32 = 1;
    const XQX_END_DOC: u32 = 2;
    const XQX_START_PAGE: u32 = 3;
    const XQX_END_PAGE: u32 = 4;
    const XQX_START_PLANE: u32 = 5;
    const XQX_END_PLANE: u32 = 6;
    const XQX_JBIG: u32 = 7;

    const XQXI_DMDUPLEX: u32 = 0x1000_0002;
    const XQXI_DMMEDIATYPE: u32 = 0x2000_0000;
    const XQXI_DMPAPER: u32 = 0x2000_0001;
    const XQXI_COPIES: u32 = 0x2000_0005;
    const XQXI_DMDEFAULTSOURCE: u32 = 0x2000_0006;
    const XQXI_RESOLUTION_X: u32 = 0x2000_0008;
    const XQXI_RESOLUTION_Y: u32 = 0x2000_0009;
    const XQXI_VIDEO_BPP: u32 = 0x2000_000a;
    const XQXI_RASTER_X: u32 = 0x2000_000d;
    const XQXI_RASTER_Y: u32 = 0x2000_000e;
    const XQXI_VIDEO_X: u32 = 0x2000_000f;
    const XQXI_VIDEO_Y: u32 = 0x2000_0010;
    const XQXI_ECONOMODE: u32 = 0x2000_0011;
    const XQXI_BIH: u32 = 0x4000_0002;
    const XQXI_END: u32 = 0x8000_0001;

    let safe_copies = copies.clamp(1, 99);
    let est_size: usize = encoded_pages
        .iter()
        .map(|p| p.bid_chunks.iter().map(|c| c.len() + 128).sum::<usize>() + 512)
        .sum::<usize>()
        * safe_copies as usize
        + 1024;
    let mut stream = Vec::with_capacity(est_size);

    // PJL wrapper matching foo2xqx `start_doc()`
    let timestamp = format_utc_timestamp();
    stream.extend_from_slice(b"\x1b%-12345X@PJL JOB\n");
    stream.extend_from_slice(b"@PJL SET JAMRECOVERY=OFF\n");
    stream.extend_from_slice(b"@PJL SET DENSITY=3\n");
    stream.extend_from_slice(b"@PJL SET ECONOMODE=OFF\n");
    stream.extend_from_slice(b"@PJL SET RET=MEDIUM\n");
    stream.extend_from_slice(b"@PJL INFO STATUS\n");
    stream.extend_from_slice(b"@PJL USTATUS DEVICE = ON\n");
    stream.extend_from_slice(b"@PJL USTATUS JOB = ON\n");
    stream.extend_from_slice(b"@PJL USTATUS PAGE = ON\n");
    stream.extend_from_slice(b"@PJL USTATUS TIMED = 30\n");
    stream.extend_from_slice(format!("@PJL SET JOBATTR=\"JobAttr4={}\"", timestamp).as_bytes());
    stream.push(0x00);
    stream.extend_from_slice(b"\x1b%-12345X,XQX");

    // XQX_START_DOC
    xqx_chunk_write(&mut stream, XQX_START_DOC, 7);
    xqx_item_u32(&mut stream, 0x8000_0000, 84);
    xqx_item_u32(&mut stream, 0x1000_0005, 1);
    xqx_item_u32(&mut stream, 0x1000_0001, 0);
    xqx_item_u32(&mut stream, XQXI_DMDUPLEX, 0);
    xqx_item_u32(&mut stream, 0x1000_0000, 0);
    xqx_item_u32(&mut stream, 0x1000_0003, 1);
    xqx_item_u32(&mut stream, XQXI_END, 0xdead_beef);

    // HP LaserJet M1005 MFP uses manual copies (*cupsManualCopies: True in foo2xqx PPD)
    for _copy_idx in 0..safe_copies {
        for page in encoded_pages {
            xqx_chunk_write(&mut stream, XQX_START_PAGE, 15);
            xqx_item_u32(&mut stream, 0x8000_0000, 180);
            xqx_item_u32(&mut stream, XQXI_COPIES, 1);
            xqx_item_u32(&mut stream, XQXI_DMDEFAULTSOURCE, 7); // DMBIN_AUTO
            xqx_item_u32(&mut stream, XQXI_DMMEDIATYPE, 1); // DMMEDIA_PLAIN
            xqx_item_u32(&mut stream, 0x2000_0007, 1);
            xqx_item_u32(&mut stream, XQXI_RESOLUTION_X, 600);
            xqx_item_u32(&mut stream, XQXI_RESOLUTION_Y, 600);
            xqx_item_u32(&mut stream, XQXI_RASTER_X, geom.raster_x);
            xqx_item_u32(&mut stream, XQXI_RASTER_Y, geom.raster_y);
            xqx_item_u32(&mut stream, XQXI_VIDEO_BPP, 1);
            xqx_item_u32(&mut stream, XQXI_VIDEO_X, geom.video_x);
            xqx_item_u32(&mut stream, XQXI_VIDEO_Y, geom.raster_y);
            xqx_item_u32(&mut stream, XQXI_ECONOMODE, 0);
            xqx_item_u32(&mut stream, XQXI_DMPAPER, geom.paper_code);
            xqx_item_u32(&mut stream, XQXI_END, 0xdead_beef);

            for (chunk_idx, bid_chunk) in page.bid_chunks.iter().enumerate() {
                let first = chunk_idx == 0;
                xqx_chunk_write(&mut stream, XQX_START_PLANE, 4);
                xqx_item_u32(&mut stream, 0x8000_0000, if first { 64 } else { 48 });
                xqx_item_u32(&mut stream, 0x4000_0000, 0);
                if first {
                    xqx_item_bytes(&mut stream, XQXI_BIH, &page.bih);
                } else {
                    xqx_item_u32(&mut stream, 0x4000_0003, 1);
                }
                xqx_item_u32(&mut stream, XQXI_END, 0xdead_beef);

                xqx_chunk_write(&mut stream, XQX_JBIG, bid_chunk.len() as u32);
                stream.extend_from_slice(bid_chunk);
                xqx_chunk_write(&mut stream, XQX_END_PLANE, 0);
            }

            xqx_chunk_write(&mut stream, XQX_END_PAGE, 0);
        }
    }

    xqx_chunk_write(&mut stream, XQX_END_DOC, 0);
    stream.extend_from_slice(b"\x1b%-12345X@PJL EOJ\n\x1b%-12345X");

    stream
}

#[cfg(target_os = "macos")]
mod macos_pdf {
    use image::{DynamicImage, RgbaImage};
    use std::ffi::c_void;

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct CGSize {
        width: f64,
        height: f64,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct CGRect {
        origin: CGPoint,
        size: CGSize,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct CGAffineTransform {
        a: f64,
        b: f64,
        c: f64,
        d: f64,
        tx: f64,
        ty: f64,
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGDataProviderCreateWithData(
            info: *const c_void,
            data: *const u8,
            size: usize,
            release_data: *const c_void,
        ) -> *const c_void;
        fn CGDataProviderRelease(provider: *const c_void);
        fn CGPDFDocumentCreateWithProvider(provider: *const c_void) -> *const c_void;
        fn CGPDFDocumentRelease(document: *const c_void);
        fn CGPDFDocumentGetNumberOfPages(document: *const c_void) -> usize;
        fn CGPDFDocumentGetPage(document: *const c_void, page_number: usize) -> *const c_void;
        fn CGPDFPageGetBoxRect(page: *const c_void, box_type: i32) -> CGRect;
        fn CGPDFPageGetRotationAngle(page: *const c_void) -> i32;
        fn CGPDFPageGetDrawingTransform(
            page: *const c_void,
            box_type: i32,
            rect: CGRect,
            rotate: i32,
            preserve_aspect_ratio: bool,
        ) -> CGAffineTransform;
        fn CGColorSpaceCreateDeviceRGB() -> *const c_void;
        fn CGColorSpaceRelease(space: *const c_void);
        fn CGBitmapContextCreate(
            data: *mut u8,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: *const c_void,
            bitmap_info: u32,
        ) -> *const c_void;
        fn CGContextSetRGBFillColor(ctx: *const c_void, r: f64, g: f64, b: f64, a: f64);
        fn CGContextFillRect(ctx: *const c_void, rect: CGRect);
        fn CGContextScaleCTM(ctx: *const c_void, sx: f64, sy: f64);
        fn CGContextConcatCTM(ctx: *const c_void, transform: CGAffineTransform);
        fn CGContextSetInterpolationQuality(ctx: *const c_void, quality: i32);
        fn CGContextDrawPDFPage(ctx: *const c_void, page: *const c_void);
        fn CGContextRelease(ctx: *const c_void);
    }

    pub fn rasterize_selected_pages(
        pdf_bytes: &[u8],
        target_w: u32,
        target_h: u32,
        selected_pages: Option<&[usize]>,
    ) -> Result<Vec<DynamicImage>, String> {
        unsafe {
            let provider = CGDataProviderCreateWithData(
                std::ptr::null(),
                pdf_bytes.as_ptr(),
                pdf_bytes.len(),
                std::ptr::null(),
            );
            if provider.is_null() {
                return Err("Could not read PDF data stream.".to_string());
            }

            let doc = CGPDFDocumentCreateWithProvider(provider);
            CGDataProviderRelease(provider);
            if doc.is_null() {
                return Err("Invalid or encrypted PDF document.".to_string());
            }

            let page_count = CGPDFDocumentGetNumberOfPages(doc);
            println!(
                "[M1005 Print] CoreGraphics opened PDF with {} total page(s); rendering into {}x{}",
                page_count, target_w, target_h
            );
            if page_count == 0 {
                CGPDFDocumentRelease(doc);
                return Err("PDF document contains no pages.".to_string());
            }

            let target_pages = match super::resolve_selected_pages(selected_pages, page_count) {
                Ok(list) => list,
                Err(err) => {
                    CGPDFDocumentRelease(doc);
                    return Err(err);
                }
            };

            let color_space = CGColorSpaceCreateDeviceRGB();
            if color_space.is_null() {
                CGPDFDocumentRelease(doc);
                return Err(
                    "Could not allocate macOS RGB color space for PDF rendering.".to_string(),
                );
            }

            let mut pages = Vec::with_capacity(target_pages.len());
            let w = target_w as usize;
            let h = target_h as usize;
            let bytes_per_row = w * 4;
            let target_rect = CGRect {
                origin: CGPoint { x: 0.0, y: 0.0 },
                size: CGSize {
                    width: w as f64,
                    height: h as f64,
                },
            };

            for page_num in target_pages {
                let page = CGPDFDocumentGetPage(doc, page_num);
                if page.is_null() {
                    continue;
                }

                let crop_rect = CGPDFPageGetBoxRect(page, 1); // kCGPDFCropBox
                let media_rect = CGPDFPageGetBoxRect(page, 0); // kCGPDFMediaBox
                let box_rect = if crop_rect.size.width > 0.0
                    && crop_rect.size.height > 0.0
                    && media_rect.size.width > 0.0
                    && media_rect.size.height > 0.0
                {
                    let x0 = crop_rect.origin.x.max(media_rect.origin.x);
                    let y0 = crop_rect.origin.y.max(media_rect.origin.y);
                    let x1 = (crop_rect.origin.x + crop_rect.size.width)
                        .min(media_rect.origin.x + media_rect.size.width);
                    let y1 = (crop_rect.origin.y + crop_rect.size.height)
                        .min(media_rect.origin.y + media_rect.size.height);
                    if x1 > x0 && y1 > y0 {
                        CGRect {
                            origin: CGPoint { x: x0, y: y0 },
                            size: CGSize {
                                width: x1 - x0,
                                height: y1 - y0,
                            },
                        }
                    } else {
                        media_rect
                    }
                } else if crop_rect.size.width > 0.0 && crop_rect.size.height > 0.0 {
                    crop_rect
                } else {
                    media_rect
                };
                let rotation = ((CGPDFPageGetRotationAngle(page) % 360) + 360) % 360;
                let (eff_w, eff_h) = if rotation == 90 || rotation == 270 {
                    (box_rect.size.height, box_rect.size.width)
                } else {
                    (box_rect.size.width, box_rect.size.height)
                };

                let scale_x = (w as f64) / eff_w.max(1.0);
                let scale_y = (h as f64) / eff_h.max(1.0);
                let fit_scale = scale_x.min(scale_y);
                let fitted_w = eff_w * fit_scale;
                let fitted_h = eff_h * fit_scale;
                let offset_x = ((w as f64) - fitted_w) / 2.0;
                let offset_y = ((h as f64) - fitted_h) / 2.0;

                println!(
                    "[M1005 Print] PDF page {} box=({:.1},{:.1} {:.1}x{:.1}) rot={}deg eff={:.1}x{:.1} -> canvas={}x{} fit_scale={:.3} fitted={:.0}x{:.0} offset=({:.0},{:.0})",
                    page_num,
                    box_rect.origin.x,
                    box_rect.origin.y,
                    box_rect.size.width,
                    box_rect.size.height,
                    rotation,
                    eff_w,
                    eff_h,
                    w,
                    h,
                    fit_scale,
                    fitted_w,
                    fitted_h,
                    offset_x,
                    offset_y
                );

                let mut buffer = vec![255u8; bytes_per_row * h];
                let ctx = CGBitmapContextCreate(
                    buffer.as_mut_ptr(),
                    w,
                    h,
                    8,
                    bytes_per_row,
                    color_space,
                    1, // kCGImageAlphaPremultipliedLast
                );

                if ctx.is_null() {
                    continue;
                }

                CGContextSetRGBFillColor(ctx, 1.0, 1.0, 1.0, 1.0);
                CGContextFillRect(ctx, target_rect);
                CGContextSetInterpolationQuality(ctx, 3); // kCGInterpolationHigh

                // CGPDFPageGetDrawingTransform clamps scale <= 1.0 (never upscales).
                // Pre-scale the CTM when fit_scale > 1.0 so the PDF fills the target canvas
                // cleanly while CGPDFPageGetDrawingTransform still handles boxes & rotation.
                if fit_scale > 1.0 && fit_scale.is_finite() {
                    CGContextScaleCTM(ctx, fit_scale, fit_scale);
                    let unscaled_rect = CGRect {
                        origin: CGPoint { x: 0.0, y: 0.0 },
                        size: CGSize {
                            width: (w as f64) / fit_scale,
                            height: (h as f64) / fit_scale,
                        },
                    };
                    let transform = CGPDFPageGetDrawingTransform(page, 1, unscaled_rect, 0, true);
                    CGContextConcatCTM(ctx, transform);
                } else {
                    let transform = CGPDFPageGetDrawingTransform(page, 1, target_rect, 0, true);
                    CGContextConcatCTM(ctx, transform);
                }

                CGContextDrawPDFPage(ctx, page);
                CGContextRelease(ctx);

                if let Some(rgba) = RgbaImage::from_raw(target_w, target_h, buffer) {
                    pages.push(DynamicImage::ImageRgba8(rgba));
                }
            }

            CGColorSpaceRelease(color_space);
            CGPDFDocumentRelease(doc);

            if pages.is_empty() {
                return Err("Could not rasterize pages from PDF.".to_string());
            }

            Ok(pages)
        }
    }
}

fn encode_raster_subset(
    app: &AppHandle,
    raster_pages: Vec<RasterPageInput>,
    selected_pages: Option<&[usize]>,
    geom: M1005PageGeometry,
    dpi: u32,
    quality: RasterQualityOptions,
) -> Result<Vec<Jbig1EncodedPage>, String> {
    let target_indices = resolve_selected_pages(selected_pages, raster_pages.len())?;
    let total = target_indices.len();
    let mut encoded = Vec::with_capacity(total);

    for (idx, page_num) in target_indices.into_iter().enumerate() {
        let page = &raster_pages[page_num - 1];
        let rgba = image::RgbaImage::from_raw(page.width, page.height, page.rgba.clone())
            .ok_or_else(|| "Invalid page bitmap dimensions.".to_string())?;
        let packed = encode_xqx_bitmap(DynamicImage::ImageRgba8(rgba), geom, dpi, quality);
        let jbig = encode_jbig1_bie(&packed, geom.raster_x, geom.raster_y)?;
        let bid_total: usize = jbig.bid_chunks.iter().map(|c| c.len()).sum();
        println!(
            "[M1005 Print] Encoded raster page {} ({}/{}): {}x{} -> JBIG1 {} bytes ({} chunks)",
            page_num,
            idx + 1,
            total,
            geom.raster_x,
            geom.raster_y,
            bid_total,
            jbig.bid_chunks.len()
        );
        encoded.push(jbig);

        let _ = app.emit(
            "print-progress",
            PrintProgressEvent {
                percent: ((idx + 1) * 40 / total.max(1)) as u8,
                current_page: idx + 1,
                total_pages: total,
            },
        );
    }

    Ok(encoded)
}

fn execute_print_sync(app: AppHandle, request: PrintJobRequest) -> Result<PrintJobResult, String> {
    let quality = resolve_raster_quality(&request);

    println!(
        "[M1005 Print] === Starting print_job === file='{}' mime='{}' copies={} grayscale={} quality={} threshold={:.0} disable_dither={:?} darkness={:?} contrast={:?} brightness={:?} scale={:?}({:?}%) duplex={:?}/{:?}/rot180={:?} dpi={} paper='{}' selected_pages={:?} file_bytes={:?} raster_pages={:?}",
        request.file_name,
        request.mime_type,
        request.copies,
        request.grayscale,
        quality.mode.as_str(),
        quality.threshold,
        request.disable_dither,
        request.darkness,
        request.contrast,
        request.brightness,
        request.scale_mode,
        request.scale_percent,
        request.duplex_mode,
        request.duplex_flip_edge,
        request.duplex_rotate_even_180,
        request.dpi,
        request.paper_size,
        request.selected_pages,
        request.file_bytes.as_ref().map(|b| b.len()),
        request.raster_pages.as_ref().map(|r| r.len()),
    );

    let geom = page_geometry(&request.paper_size);
    let selected_slice = request.selected_pages.as_deref();
    let mut encoded_pages: Vec<Jbig1EncodedPage> = Vec::new();

    if let Some(bytes) = request.file_bytes {
        if bytes.is_empty() {
            return Err("Uploaded file is empty (0 bytes).".to_string());
        }

        if request.mime_type == "application/pdf"
            || request.file_name.to_ascii_lowercase().ends_with(".pdf")
        {
            #[cfg(target_os = "macos")]
            {
                let render_w = if request.dpi <= 300 {
                    geom.video_x / 2
                } else {
                    geom.video_x
                };
                let render_h = if request.dpi <= 300 {
                    geom.raster_y / 2
                } else {
                    geom.raster_y
                };
                let imgs = macos_pdf::rasterize_selected_pages(
                    &bytes,
                    render_w,
                    render_h,
                    selected_slice,
                )?;
                let total = imgs.len();
                for (idx, img) in imgs.into_iter().enumerate() {
                    let packed = encode_xqx_bitmap(img, geom, request.dpi, quality);
                    let jbig = encode_jbig1_bie(&packed, geom.raster_x, geom.raster_y)?;
                    let bid_total: usize = jbig.bid_chunks.iter().map(|c| c.len()).sum();
                    println!(
                        "[M1005 Print] PDF page {}/{} compressed via JBIG1: {}x{} -> {} bytes ({} BID chunk(s))",
                        idx + 1,
                        total,
                        geom.raster_x,
                        geom.raster_y,
                        bid_total,
                        jbig.bid_chunks.len()
                    );
                    encoded_pages.push(jbig);
                    let _ = app.emit(
                        "print-progress",
                        PrintProgressEvent {
                            percent: ((idx + 1) * 40 / total.max(1)) as u8,
                            current_page: idx + 1,
                            total_pages: total,
                        },
                    );
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                let _ = bytes;
                if let Some(raster_pages) = request.raster_pages {
                    encoded_pages = encode_raster_subset(
                        &app,
                        raster_pages,
                        selected_slice,
                        geom,
                        request.dpi,
                        quality,
                    )?;
                } else {
                    return Err(
                        "PDF rasterization requires macOS CoreGraphics or rasterized pages."
                            .to_string(),
                    );
                }
            }
        } else {
            let _ = resolve_selected_pages(selected_slice, 1)?;
            let img = image::load_from_memory(&bytes).map_err(|e| {
                format!(
                    "Unable to decode image '{}' ({}).",
                    request.file_name, e
                )
            })?;
            println!(
                "[M1005 Print] Loaded image '{}': {}x{}",
                request.file_name,
                img.width(),
                img.height()
            );
            let packed = encode_xqx_bitmap(img, geom, request.dpi, quality);
            let jbig = encode_jbig1_bie(&packed, geom.raster_x, geom.raster_y)?;
            let bid_total: usize = jbig.bid_chunks.iter().map(|c| c.len()).sum();
            println!(
                "[M1005 Print] Image compressed via JBIG1: {}x{} -> {} bytes ({} BID chunk(s))",
                geom.raster_x,
                geom.raster_y,
                bid_total,
                jbig.bid_chunks.len()
            );
            encoded_pages.push(jbig);
        }
    } else if let Some(raster_pages) = request.raster_pages {
        if raster_pages.is_empty() {
            return Err("No pages available to print.".to_string());
        }
        encoded_pages = encode_raster_subset(
            &app,
            raster_pages,
            selected_slice,
            geom,
            request.dpi,
            quality,
        )?;
    } else {
        return Err("No document data provided.".to_string());
    }

    let total_pages = encoded_pages.len();
    let xqx_stream = build_xqx_stream(&encoded_pages, geom, request.copies);
    let total_bytes = xqx_stream.len();

    println!(
        "[M1005 Print] Built XQX/ZjStream payload: {} bytes for {} page(s) x {} cop(ies) (paper_code={}, video={}x{}, raster={}x{})",
        total_bytes,
        total_pages,
        request.copies.clamp(1, 99),
        geom.paper_code,
        geom.video_x,
        geom.raster_y,
        geom.raster_x,
        geom.raster_y
    );

    let (_device, handle, endpoint) = open_m1005_printer()?;
    let _guard = UsbInterfaceGuard::claim(
        &handle,
        endpoint.interface_num,
        endpoint.alternate_setting,
        "Printer is currently busy in another print queue. Pause or clear macOS print jobs and try again.",
    )?;

    let chunk_size = 16384;
    let mut bytes_sent = 0usize;

    println!(
        "[M1005 Print] Sending {} bytes to USB Bulk OUT endpoint 0x{:02x} (interface {})...",
        total_bytes, endpoint.out_endpoint, endpoint.interface_num
    );

    for (chunk_idx, chunk) in xqx_stream.chunks(chunk_size).enumerate() {
        let written = write_bulk_all(
            &handle,
            endpoint.out_endpoint,
            chunk,
            Duration::from_secs(20),
        )
        .map_err(|e| {
            eprintln!(
                "[M1005 Print] USB write_bulk failed at chunk {} ({}/{} bytes sent): {:?}",
                chunk_idx, bytes_sent, total_bytes, e
            );
            format!(
                "USB transfer interrupted after sending {}/{} bytes: {:?}",
                bytes_sent, total_bytes, e
            )
        })?;
        bytes_sent += written;

        let pct = 40 + ((bytes_sent as f64 / total_bytes.max(1) as f64) * 60.0) as u8;
        let current_page =
            (((bytes_sent as f64 / total_bytes.max(1) as f64) * total_pages as f64).ceil() as usize)
                .clamp(1, total_pages);

        let _ = app.emit(
            "print-progress",
            PrintProgressEvent {
                percent: pct.min(100),
                current_page,
                total_pages,
            },
        );
    }

    println!(
        "[M1005 Print] Successfully transferred {}/{} bytes to HP LaserJet M1005 Bulk OUT 0x{:02x}.",
        bytes_sent, total_bytes, endpoint.out_endpoint
    );

    if let Some(in_ep) = endpoint.in_endpoint {
        let mut status_buf = [0u8; 512];
        match handle.read_bulk(in_ep, &mut status_buf, Duration::from_millis(120)) {
            Ok(n) if n > 0 => {
                let text = String::from_utf8_lossy(&status_buf[..n]);
                println!("[M1005 Print] Printer status response ({} bytes): {}", n, text.trim());
            }
            Ok(_) => {}
            Err(rusb::Error::Timeout) => {}
            Err(e) => {
                println!("[M1005 Print] Optional status read on 0x{:02x}: {:?}", in_ep, e);
            }
        }
    }

    drop(_guard);

    Ok(PrintJobResult {
        success: true,
        pages_printed: total_pages,
    })
}

#[tauri::command]
pub async fn print_job(app: AppHandle, request: PrintJobRequest) -> Result<PrintJobResult, String> {
    println!("[M1005 Print] Tauri command `print_job` invoked");
    let res = tauri::async_runtime::spawn_blocking(move || execute_print_sync(app, request))
        .await
        .map_err(|e| {
            eprintln!("[M1005 Print] spawn_blocking join error: {}", e);
            format!("Print worker failed: {}", e)
        })?;
    match &res {
        Ok(ok) => println!(
            "[M1005 Print] `print_job` completed cleanly: pages_printed={}",
            ok.pages_printed
        ),
        Err(err) => eprintln!("[M1005 Print] `print_job` returning error to UI: {}", err),
    }
    res
}
