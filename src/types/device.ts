export interface UsbDeviceStatus {
  connected: boolean;
}

export type NUpLayout = '1-up' | '2x1' | '2x2' | '3x3' | '3x4';
export type PageOrientation = 'portrait' | 'landscape';
export type ScaleMode = 'auto' | 'uniform' | 'manual';
export type PhysicalUnit = 'mm' | 'cm';
export type CropUnit = 'mm' | 'cm' | '%';
export type DuplexMode = 'off' | 'odd' | 'even';
export type DuplexFlipEdge = 'long' | 'short';
export type PrintQualityMode = 'smooth' | 'threshold' | 'ordered' | 'halftone';

export interface CropRegion {
  top: number; // normalized 0..0.49 trimmed from top edge of source page
  bottom: number; // normalized 0..0.49 trimmed from bottom edge
  left: number; // normalized 0..0.49 trimmed from left edge
  right: number; // normalized 0..0.49 trimmed from right edge
}

export interface MaskRect {
  id: string;
  x: number; // normalized 0..1 relative to full source page width
  y: number; // normalized 0..1 relative to full source page height
  width: number; // normalized 0..1 width
  height: number; // normalized 0..1 height
}

export interface PrintJobOptions {
  copies: number;
  grayscale: boolean;
  dpi: 300 | 600;
  paperSize: 'a4' | 'letter';
  pageRangeMode: 'all' | 'custom';
  pageRangeInput: string;
  darkness: number; // -50 to +50 (0 = neutral)
  contrast: number; // 50 to 150 (100 = neutral)
  brightness: number; // 50 to 150 (100 = neutral)
  scalePercent: number; // 25 to 200 (100 = default fit)
  scaleMode: ScaleMode;
  orientation: PageOrientation;
  nUp: NUpLayout;
  printQualityMode: PrintQualityMode;
  ditherThreshold: number; // 64 to 220 (default 138)
  tonerCap: number; // 50 to 100 (100 = full black density; lower saves toner / reduces banding)
  blackPoint: number; // 0 to 100 (0 = neutral; crushes muddy shadow haze to black)
  duplexMode: DuplexMode;
  duplexFlipEdge: DuplexFlipEdge;
  duplexRotateEven180: boolean;
  showRuler: boolean;
}

export interface PlacedSheetItem {
  id: string;
  sheetIndex: number; // 0-based output sheet index
  pageNumber: number; // 1-based page number from PreparedPrintDocument
  x: number; // normalized 0..1 top-left X relative to sheet width
  y: number; // normalized 0..1 top-left Y relative to sheet height
  width: number; // normalized 0..1 width relative to sheet width
  height: number; // normalized 0..1 height relative to sheet height
  rotation: number; // degrees (-180..180)
  zIndex: number; // stacking order for overlapping items
  normAspect: number; // normalized width / height ratio (preserves true mm aspect ratio)
  lockAspect: boolean; // true = corner drag preserves proportions
  crop?: CropRegion; // non-destructive source trim
  masks?: MaskRect[]; // non-destructive whiteout / erase rectangles
  physicalSizeMode?: boolean; // true = exact physical mm dimensions locked
}

export interface SnapGuide {
  axis: 'x' | 'y';
  position: number; // normalized 0..1 along sheet width (x) or height (y)
  kind: 'center' | 'margin' | 'edge' | 'item';
}

export interface RenderedPagePreview {
  pageNumber: number;
  width: number;
  height: number;
  sourceWidth?: number;
  sourceHeight?: number;
  thumbnailDataUrl: string;
  highResDataUrl: string;
}

export interface PreparedPrintDocument {
  fileName: string;
  fileSize: number;
  mimeType: string;
  pageCount: number;
  pages: RenderedPagePreview[];
  rawBytes: Uint8Array;
  isNativePrintFile?: boolean;
}

export interface PrintProgress {
  percent: number;
  currentPage: number;
  totalPages: number;
}

export interface AppUpdateInfo {
  configured: boolean;
  available: boolean;
  currentVersion: string;
  version?: string;
  body?: string;
  date?: string;
  message?: string;
}

export interface ScanOptions {
  dpi: 150 | 300 | 600;
  colorMode: 'grayscale' | 'color' | 'lineart';
  paperSize: 'a4' | 'letter';
}

export interface ScanProgress {
  percent: number;
  stage: string;
}

export interface WorkspaceScanItem {
  id: string;
  fileName: string;
  savedPath: string;
  width: number;
  height: number;
  dpi: number;
  colorMode: string;
  paperSize: string;
  pngDataUrl: string;
  createdAt: number;
}

export interface WebUsbDevice {
  vendorId: number;
  productId: number;
  productName?: string;
  configuration: unknown | null;
  open(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  transferOut(endpointNumber: number, data: BufferSource): Promise<{ bytesWritten: number }>;
}

export interface WebUsbConnectionEvent extends Event {
  device: WebUsbDevice;
}

export interface WebUsbApi {
  requestDevice(options: {
    filters: Array<{ vendorId?: number; productId?: number }>;
  }): Promise<WebUsbDevice>;
  addEventListener(
    type: 'connect' | 'disconnect',
    listener: (ev: WebUsbConnectionEvent) => void
  ): void;
  removeEventListener(
    type: 'connect' | 'disconnect',
    listener: (ev: WebUsbConnectionEvent) => void
  ): void;
}
