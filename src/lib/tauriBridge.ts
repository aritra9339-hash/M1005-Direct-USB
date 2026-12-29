import {
  buildPdfBlobFromDataUrl,
  buildPclStreamFromPages,
  hasItemCustomTransforms,
  hasSheetTransformOverrides,
  parsePageRange,
  renderComposedSheets,
  renderPlacedItemsToSheets,
} from './pclProcessor';
import type {
  AppUpdateInfo,
  PlacedSheetItem,
  PreparedPrintDocument,
  PrintJobOptions,
  PrintProgress,
  ScanOptions,
  ScanProgress,
  UsbDeviceStatus,
  WebUsbDevice,
  WorkspaceScanItem,
} from '../types/device';

type TauriInvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
type TauriListenFn = <T>(
  event: string,
  handler: (ev: { payload: T }) => void
) => Promise<() => void>;

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke?: TauriInvokeFn;
    };
    __TAURI__?: {
      core?: {
        invoke?: TauriInvokeFn;
      };
      event?: {
        listen?: TauriListenFn;
      };
    };
  }
}

const LOCAL_WORKSPACE_STORAGE_KEY = 'm1005_direct_workspace_scans_v1';

function getTauriInvoke(): TauriInvokeFn | null {
  if (typeof window === 'undefined') return null;
  const coreInvoke = window.__TAURI__?.core?.invoke;
  if (typeof coreInvoke === 'function') {
    return coreInvoke.bind(window.__TAURI__!.core);
  }
  const internalInvoke = window.__TAURI_INTERNALS__?.invoke;
  if (typeof internalInvoke === 'function') {
    return internalInvoke.bind(window.__TAURI_INTERNALS__);
  }
  return null;
}

function getTauriListen(): TauriListenFn | null {
  if (typeof window === 'undefined') return null;
  const listen = window.__TAURI__?.event?.listen;
  if (typeof listen === 'function') {
    return listen.bind(window.__TAURI__!.event);
  }
  return null;
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    getTauriInvoke() ||
      window.__TAURI__ ||
      window.__TAURI_INTERNALS__ ||
      (typeof navigator !== 'undefined' && navigator.userAgent.includes('Tauri'))
  );
}

function formatInvokeError(err: unknown): Error {
  if (err instanceof Error) return err;
  if (typeof err === 'string' && err.trim().length > 0) return new Error(err);
  if (err && typeof err === 'object' && 'message' in err) {
    return new Error(String((err as { message: unknown }).message));
  }
  return new Error(String(err || 'Unknown Tauri IPC error'));
}

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const invoke = getTauriInvoke();
  if (!invoke) {
    throw new Error(
      `Tauri IPC bridge unavailable while invoking "${cmd}". Ensure withGlobalTauri is enabled in Tauri v2.`
    );
  }
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    const formatted = formatInvokeError(err);
    console.error(`[M1005 Direct] Tauri invoke("${cmd}") failed:`, formatted.message);
    throw formatted;
  }
}

export async function fetchUsbStatus(): Promise<UsbDeviceStatus> {
  if (isTauriRuntime()) {
    return invokeTauri<UsbDeviceStatus>('get_usb_status');
  }
  return { connected: false };
}

export async function subscribeTauriEvents(handlers: {
  onUsbStatus: (status: UsbDeviceStatus) => void;
  onPrintProgress: (progress: PrintProgress) => void;
  onScanProgress: (progress: ScanProgress) => void;
}): Promise<() => void> {
  const listen = getTauriListen();
  if (!listen) {
    return () => {};
  }

  const unsubs = await Promise.all([
    listen<UsbDeviceStatus>('usb-status-changed', (ev) => handlers.onUsbStatus(ev.payload)),
    listen<PrintProgress>('print-progress', (ev) => handlers.onPrintProgress(ev.payload)),
    listen<ScanProgress>('scan-progress', (ev) => handlers.onScanProgress(ev.payload)),
  ]);

  return () => {
    unsubs.forEach((unsub) => unsub());
  };
}

export async function executeDirectPrint(
  doc: PreparedPrintDocument,
  options: PrintJobOptions,
  usbStatus: UsbDeviceStatus,
  webUsbDevice: WebUsbDevice | null,
  onProgress: (p: PrintProgress) => void,
  layoutItems?: PlacedSheetItem[],
  useCustomLayout = false
): Promise<{ pagesPrinted: number }> {
  if (!usbStatus.connected) {
    throw new Error('Printer is disconnected. Connect the USB cable to print.');
  }

  let selectedPageNumbers: number[] | null = null;
  if (!useCustomLayout && options.pageRangeMode === 'custom') {
    const parsed = parsePageRange(options.pageRangeInput, doc.pageCount);
    if (parsed.error) {
      throw new Error(parsed.error);
    }
    if (parsed.pages.length === 0) {
      throw new Error('No pages selected. Select at least one page to print in Custom mode.');
    }
    selectedPageNumbers = parsed.pages;
  }

  if (useCustomLayout && (!layoutItems || layoutItems.length === 0)) {
    throw new Error('No placed items on any sheet. Add or reset items before printing.');
  }

  const useComposedSheets =
    useCustomLayout ||
    hasItemCustomTransforms(layoutItems) ||
    !doc.isNativePrintFile ||
    !doc.rawBytes ||
    doc.rawBytes.length === 0 ||
    hasSheetTransformOverrides(options);

  if (isTauriRuntime()) {
    let fileBytesArg: number[] | null = null;
    let selectedPagesArg: number[] | null = selectedPageNumbers;
    let rasterPagesArg: Array<{ width: number; height: number; rgba: number[] }> | null =
      null;

    // For Smooth Text, Sharp B&W, and Clean Ordered Screen modes our canvas already
    // outputs clean anti-speckle 0/255 pixels; disabling Rust's forced Floyd-Steinberg
    // flag (`grayscale`) eliminates dot-dot speckling immediately even on v1.0.9 builds.
    const enableRustFloydSteinberg =
      options.grayscale && options.printQualityMode === 'halftone';

    if (useComposedSheets) {
      const hasPlaced = Boolean(layoutItems && layoutItems.length > 0);
      const composed =
        (useCustomLayout || hasPlaced) && layoutItems
          ? await renderPlacedItemsToSheets(doc.pages, layoutItems, options, 'print')
          : await renderComposedSheets(doc.pages, selectedPageNumbers, options, 'print');

      if (composed.length === 0) {
        throw new Error('No sheets produced for the selected print / duplex mode.');
      }
      rasterPagesArg = composed.map((s) => ({
        width: s.width,
        height: s.height,
        rgba: s.rgba ?? [],
      }));
      selectedPagesArg = null;
    } else {
      fileBytesArg = Array.from(doc.rawBytes);
    }

    console.log('[M1005 Direct] Invoking print_job:', {
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      copies: options.copies,
      grayscale: enableRustFloydSteinberg,
      printQualityMode: options.printQualityMode,
      ditherThreshold: options.ditherThreshold,
      duplexMode: options.duplexMode,
      duplexFlipEdge: options.duplexFlipEdge,
      duplexRotateEven180: options.duplexRotateEven180,
      dpi: options.dpi,
      paperSize: options.paperSize,
      selectedPages: selectedPagesArg,
      useComposedSheets,
      useCustomLayout,
      placedItemCount: layoutItems ? layoutItems.length : 0,
      fileByteCount: fileBytesArg ? fileBytesArg.length : 0,
      rasterPageCount: rasterPagesArg ? rasterPagesArg.length : 0,
    });

    const result = await invokeTauri<{ success: boolean; pagesPrinted: number }>('print_job', {
      request: {
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        copies: options.copies,
        // Backward-compatible flag consumed by current pcl_printer.rs (controls Floyd-Steinberg)
        grayscale: enableRustFloydSteinberg,
        dpi: options.dpi,
        paperSize: options.paperSize,
        selectedPages: selectedPagesArg,
        fileBytes: fileBytesArg,
        rasterPages: rasterPagesArg,
        // Explicit quality/tone/duplex parameters ready for v1.0.10 src-tauri backend
        printQualityMode: options.printQualityMode,
        ditherThreshold: options.ditherThreshold,
        tonerCap: options.tonerCap,
        blackPoint: options.blackPoint,
        disableDither: options.printQualityMode !== 'halftone',
        darkness: options.darkness,
        contrast: options.contrast,
        brightness: options.brightness,
        scaleMode: options.scaleMode,
        scalePercent: options.scalePercent,
        duplexMode: options.duplexMode,
        duplexFlipEdge: options.duplexFlipEdge,
        duplexRotateEven180: options.duplexRotateEven180,
      },
    });

    console.log('[M1005 Direct] print_job succeeded:', result);
    return { pagesPrinted: result.pagesPrinted };
  }

  let precomposedRasters: Array<{ width: number; height: number; rgba: number[] }> | undefined;
  let totalPagesToPrint: number;

  if (useComposedSheets) {
    const composed =
      useCustomLayout && layoutItems
        ? await renderPlacedItemsToSheets(doc.pages, layoutItems, options, 'print')
        : await renderComposedSheets(doc.pages, selectedPageNumbers, options, 'print');
    precomposedRasters = composed.map((s) => ({
      width: s.width,
      height: s.height,
      rgba: s.rgba ?? [],
    }));
    totalPagesToPrint = composed.length;
  } else {
    const pagesToPrint = selectedPageNumbers
      ? doc.pages.filter((p) => selectedPageNumbers.includes(p.pageNumber))
      : doc.pages;
    totalPagesToPrint = pagesToPrint.length;
  }

  const pclBytes = await buildPclStreamFromPages(
    doc.pages,
    options,
    selectedPageNumbers ?? undefined,
    precomposedRasters
  );

  if (webUsbDevice) {
    await webUsbDevice.open();
    if (!webUsbDevice.configuration) {
      await webUsbDevice.selectConfiguration(1);
    }
    await webUsbDevice.claimInterface(0);
    try {
      const chunkSize = 16384;
      let sent = 0;

      for (let i = 0; i < pclBytes.length; i += chunkSize) {
        const slice = pclBytes.subarray(i, Math.min(i + chunkSize, pclBytes.length));
        const transferBuf = new Uint8Array(new ArrayBuffer(slice.length));
        transferBuf.set(slice);
        await webUsbDevice.transferOut(1, transferBuf);
        sent += slice.length;

        const pct = Math.min(100, Math.round((sent / pclBytes.length) * 100));
        const currentPage = Math.max(
          1,
          Math.min(totalPagesToPrint, Math.ceil((sent / pclBytes.length) * totalPagesToPrint))
        );
        onProgress({ percent: pct, currentPage, totalPages: totalPagesToPrint });
      }
      return { pagesPrinted: totalPagesToPrint };
    } finally {
      await webUsbDevice.releaseInterface(0).catch(() => {});
    }
  }

  // Browser-only preview simulation when not running in Tauri and no WebUSB device paired
  for (let i = 1; i <= totalPagesToPrint; i++) {
    await new Promise((r) =>
      setTimeout(r, Math.max(100, Math.round(650 / Math.max(1, totalPagesToPrint))))
    );
    onProgress({
      percent: Math.round((i / totalPagesToPrint) * 100),
      currentPage: i,
      totalPages: totalPagesToPrint,
    });
  }

  return { pagesPrinted: totalPagesToPrint };
}

/**
 * Prints an exact 1:1 millimeter A4 Phone Back Cover PNG directly to the HP LaserJet M1005.
 * Uses `fileBytes` (`mimeType: "image/png"`) at native M1005 raster geometry (`4784×6848` at
 * 600 DPI or `2392×3424` at 300 DPI) so `src-tauri`'s `prepare_grayscale_page` skips resizing
 * completely — zero Triangle blur, tiny IPC payload, and dead-accurate physical millimeters.
 */
export async function executePhoneCoverPrint(
  pngBytes: Uint8Array,
  options: {
    fileName: string;
    dpi: 300 | 600;
    enablePhotoDither: boolean;
    testOutlineOnly: boolean;
  },
  usbStatus: UsbDeviceStatus,
  onProgress: (p: PrintProgress) => void
): Promise<{ pagesPrinted: number }> {
  if (!usbStatus.connected) {
    throw new Error('Printer is disconnected. Connect the USB cable to print.');
  }

  onProgress({ percent: 18, currentPage: 1, totalPages: 1 });

  if (isTauriRuntime()) {
    console.log('[M1005 Direct] Invoking print_job (Phone Back Cover 1:1):', {
      fileName: options.fileName,
      dpi: options.dpi,
      enablePhotoDither: options.enablePhotoDither,
      testOutlineOnly: options.testOutlineOnly,
      byteCount: pngBytes.length,
    });

    const result = await invokeTauri<{ success: boolean; pagesPrinted: number }>('print_job', {
      request: {
        fileName: options.fileName,
        mimeType: 'image/png',
        copies: 1,
        // Disable Rust Floyd-Steinberg for Crisp Line-Art and Draft Test Outline prints
        grayscale: options.enablePhotoDither && !options.testOutlineOnly,
        dpi: options.dpi,
        paperSize: 'a4',
        selectedPages: null,
        fileBytes: Array.from(pngBytes),
        rasterPages: null,
        printQualityMode:
          options.testOutlineOnly || !options.enablePhotoDither ? 'threshold' : 'halftone',
        ditherThreshold: 128,
        disableDither: options.testOutlineOnly || !options.enablePhotoDither,
        darkness: 0,
        contrast: 100,
        brightness: 100,
        scaleMode: 'auto',
        scalePercent: 100,
        duplexMode: 'off',
        duplexFlipEdge: 'long',
        duplexRotateEven180: false,
      },
    });

    onProgress({ percent: 100, currentPage: 1, totalPages: 1 });
    return { pagesPrinted: result.pagesPrinted };
  }

  // Browser preview simulation when not running inside Tauri desktop app
  await new Promise((r) => setTimeout(r, 320));
  onProgress({ percent: 65, currentPage: 1, totalPages: 1 });
  await new Promise((r) => setTimeout(r, 300));
  onProgress({ percent: 100, currentPage: 1, totalPages: 1 });
  return { pagesPrinted: 1 };
}

export async function checkAppUpdates(): Promise<AppUpdateInfo> {
  if (!isTauriRuntime()) {
    return {
      configured: false,
      available: false,
      currentVersion: '1.0.0',
      message: 'Auto-updates are active in the macOS desktop app.',
    };
  }
  return invokeTauri<AppUpdateInfo>('check_app_update');
}

export async function installAppUpdate(): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error('Updater requires the macOS Tauri desktop build.');
  }
  await invokeTauri<void>('install_app_update');
}

function renderCleanScannedSheet(options: ScanOptions): {
  pngDataUrl: string;
  width: number;
  height: number;
} {
  const width = options.paperSize === 'letter' ? 1700 : 1654;
  const height = options.paperSize === 'letter' ? 2200 : 2338;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = options.colorMode === 'color' ? '#2563eb' : '#18181b';
  ctx.fillRect(120, 148, 120, 8);

  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 54px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('Captured Document Sheet', 120, 232);

  ctx.fillStyle = '#52525b';
  ctx.font = '26px "Plus Jakarta Sans", -apple-system, sans-serif';
  const modeLabel =
    options.colorMode === 'color'
      ? 'Color'
      : options.colorMode === 'lineart'
      ? 'Black & White'
      : 'Grayscale';
  ctx.fillText(
    `Scanned via HP LaserJet M1005  ·  ${options.dpi} DPI  ·  ${modeLabel}  ·  ${options.paperSize.toUpperCase()}`,
    120,
    286
  );

  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 34px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('1. Lecture & Reference Summary', 120, 400);

  ctx.fillStyle = '#3f3f46';
  ctx.font = '26px "Plus Jakarta Sans", -apple-system, sans-serif';
  const paragraphs = [
    'This document was captured directly from the flatbed glass into the local workspace.',
    'All margins, typography, and tonal gradations are preserved at full scan resolution',
    'without driver compression or intermediate spooling.',
  ];
  paragraphs.forEach((line, idx) => {
    ctx.fillText(line, 120, 456 + idx * 42);
  });

  const swatchCount = 8;
  const swatchWidth = (width - 240 - (swatchCount - 1) * 16) / swatchCount;
  for (let i = 0; i < swatchCount; i++) {
    if (options.colorMode === 'color') {
      const palette = [
        '#1d4ed8',
        '#0284c7',
        '#059669',
        '#d97706',
        '#dc2626',
        '#7c3aed',
        '#3f3f46',
        '#18181b',
      ];
      ctx.fillStyle = palette[i];
    } else if (options.colorMode === 'lineart') {
      ctx.fillStyle = i % 2 === 0 ? '#18181b' : '#ffffff';
    } else {
      const lum = Math.round(235 - i * 28);
      ctx.fillStyle = `rgb(${lum}, ${lum}, ${lum})`;
    }
    const x = 120 + i * (swatchWidth + 16);
    ctx.fillRect(x, 650, swatchWidth, 84);
    ctx.strokeStyle = '#d4d4d8';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, 650, swatchWidth, 84);
  }

  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 34px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('2. Capture Details', 120, 840);

  const rows = [
    ['Resolution', `${options.dpi} DPI`],
    ['Color Mode', modeLabel],
    ['Paper Size', options.paperSize.toUpperCase()],
    ['Captured At', new Date().toLocaleString()],
  ];

  rows.forEach(([label, val], idx) => {
    const y = 900 + idx * 88;
    ctx.strokeStyle = '#e4e4e7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(120, y + 66);
    ctx.lineTo(width - 120, y + 66);
    ctx.stroke();

    ctx.fillStyle = '#52525b';
    ctx.font = '500 26px "Plus Jakarta Sans", -apple-system, sans-serif';
    ctx.fillText(label, 120, y + 40);

    ctx.fillStyle = '#18181b';
    ctx.font = '600 26px "Plus Jakarta Sans", -apple-system, sans-serif';
    ctx.fillText(val, 520, y + 40);
  });

  return {
    pngDataUrl: canvas.toDataURL('image/png'),
    width,
    height,
  };
}

function readBrowserWorkspaceScans(): WorkspaceScanItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_WORKSPACE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeBrowserWorkspaceScans(items: WorkspaceScanItem[]): void {
  const subset = items.slice(0, 12);
  while (subset.length > 0) {
    try {
      localStorage.setItem(LOCAL_WORKSPACE_STORAGE_KEY, JSON.stringify(subset));
      return;
    } catch {
      subset.pop();
    }
  }
  try {
    localStorage.removeItem(LOCAL_WORKSPACE_STORAGE_KEY);
  } catch {
    // Storage unavailable
  }
}

export async function loadWorkspaceScans(): Promise<WorkspaceScanItem[]> {
  if (isTauriRuntime()) {
    return invokeTauri<WorkspaceScanItem[]>('list_workspace_scans');
  }
  return readBrowserWorkspaceScans();
}

export async function executeDirectScan(
  options: ScanOptions,
  usbStatus: UsbDeviceStatus,
  onProgress: (p: ScanProgress) => void
): Promise<WorkspaceScanItem> {
  if (!usbStatus.connected) {
    throw new Error('Printer is disconnected. Connect the USB cable to scan.');
  }

  if (isTauriRuntime()) {
    return invokeTauri<WorkspaceScanItem>('start_scan', {
      request: options,
    });
  }

  const steps: ScanProgress[] = [
    { percent: 20, stage: 'Preparing scanner' },
    { percent: 55, stage: 'Scanning page' },
    { percent: 85, stage: 'Capturing image' },
    { percent: 100, stage: 'Saved to workspace' },
  ];

  for (const step of steps) {
    await new Promise((r) => setTimeout(r, 210));
    onProgress(step);
  }

  const { pngDataUrl, width, height } = renderCleanScannedSheet(options);
  const nowSec = Math.floor(Date.now() / 1000);
  const fileName = `Scan_${nowSec}_${options.dpi}dpi.png`;
  const item: WorkspaceScanItem = {
    id: `scan-${Date.now()}`,
    fileName,
    savedPath: `Workspace/${fileName}`,
    width,
    height,
    dpi: options.dpi,
    colorMode: options.colorMode,
    paperSize: options.paperSize,
    pngDataUrl,
    createdAt: nowSec,
  };

  const existing = readBrowserWorkspaceScans();
  writeBrowserWorkspaceScans([item, ...existing]);
  return item;
}

export async function removeWorkspaceScan(item: WorkspaceScanItem): Promise<void> {
  if (isTauriRuntime()) {
    await invokeTauri<void>('delete_workspace_scan', {
      fileName: item.fileName,
    });
    return;
  }

  const existing = readBrowserWorkspaceScans();
  writeBrowserWorkspaceScans(existing.filter((x) => x.id !== item.id));
}

export async function downloadWorkspaceScan(
  item: WorkspaceScanItem,
  format: 'png' | 'pdf'
): Promise<void> {
  const baseName = item.fileName.replace(/\.png$/i, '');

  if (format === 'png') {
    const link = document.createElement('a');
    link.href = item.pngDataUrl;
    link.download = `${baseName}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return;
  }

  if (isTauriRuntime()) {
    const pdfDataUrl = await invokeTauri<string>('export_scan_pdf', {
      savedPath: item.savedPath,
    });
    const link = document.createElement('a');
    link.href = pdfDataUrl;
    link.download = `${baseName}.pdf`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return;
  }

  const paper = item.paperSize === 'letter' ? 'letter' : 'a4';
  const pdfBlob = await buildPdfBlobFromDataUrl(item.pngDataUrl, paper);
  const url = URL.createObjectURL(pdfBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${baseName}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
