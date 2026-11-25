export interface UsbDeviceStatus {
  connected: boolean;
}

export type NUpLayout = '1-up' | '2x1' | '2x2' | '3x3' | '3x4';
export type PageOrientation = 'portrait' | 'landscape';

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
  scalePercent: number; // 50 to 150 (100 = default fit)
  orientation: PageOrientation;
  nUp: NUpLayout;
}

export interface RenderedPagePreview {
  pageNumber: number;
  width: number;
  height: number;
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
