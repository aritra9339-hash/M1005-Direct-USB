import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  buildDuplexSheetOrder,
  clampCropRegion,
  getLayoutSheetIndices,
  getSheetDimensionsMm,
  hasActiveCrop,
  hasActiveMasks,
} from './layoutEngine';
import type {
  CropRegion,
  MaskRect,
  NUpLayout,
  PageOrientation,
  PlacedSheetItem,
  PreparedPrintDocument,
  PrintJobOptions,
  PrintQualityMode,
  RenderedPagePreview,
} from '../types/device';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const NATIVE_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];
const EXTRA_IMAGE_EXTS = ['.gif', '.bmp'];
const TEXT_DOC_EXTS = [
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.xml',
  '.yaml',
  '.yml',
  '.log',
  '.ini',
  '.conf',
  '.html',
  '.htm',
  '.rtf',
];

function getLowerExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx >= 0 ? fileName.slice(idx).toLowerCase() : '';
}

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || getLowerExtension(file.name) === '.pdf';
}

export function isNativeImageFile(file: File): boolean {
  const ext = getLowerExtension(file.name);
  return (
    file.type === 'image/png' ||
    file.type === 'image/jpeg' ||
    file.type === 'image/webp' ||
    NATIVE_IMAGE_EXTS.includes(ext)
  );
}

export function isAnyImageFile(file: File): boolean {
  const ext = getLowerExtension(file.name);
  return (
    isNativeImageFile(file) ||
    file.type === 'image/gif' ||
    file.type === 'image/bmp' ||
    EXTRA_IMAGE_EXTS.includes(ext)
  );
}

export function isTextOrDocFile(file: File): boolean {
  const ext = getLowerExtension(file.name);
  return (
    TEXT_DOC_EXTS.includes(ext) ||
    file.type.startsWith('text/') ||
    file.type === 'application/json' ||
    file.type === 'application/xml' ||
    file.type === 'application/rtf'
  );
}

export function isSupportedUploadFile(file: File): boolean {
  return isPdfFile(file) || isAnyImageFile(file) || isTextOrDocFile(file);
}

export function hasSheetTransformOverrides(options: PrintJobOptions): boolean {
  return (
    options.darkness !== 0 ||
    options.contrast !== 100 ||
    options.brightness !== 100 ||
    options.scalePercent !== 100 ||
    options.orientation !== 'portrait' ||
    options.nUp !== '1-up' ||
    options.duplexMode !== 'off' ||
    options.printQualityMode !== 'smooth' ||
    options.ditherThreshold !== 138 ||
    options.tonerCap !== 100 ||
    options.blackPoint !== 12
  );
}

export function hasItemCustomTransforms(items?: PlacedSheetItem[]): boolean {
  if (!items || items.length === 0) return false;
  return items.some(
    (it) =>
      hasActiveCrop(it.crop) ||
      hasActiveMasks(it) ||
      it.physicalSizeMode === true ||
      Math.abs(it.rotation) > 0.1
  );
}

export function getHighResSheetSize(paperSize: 'a4' | 'letter') {
  // ~200 DPI crisp sheet dimensions for clean Retina preview and sharp print rasterization
  return paperSize === 'letter'
    ? { width: 1700, height: 2200 }
    : { width: 1654, height: 2338 };
}

function getThumbnailSheetSize(paperSize: 'a4' | 'letter') {
  return paperSize === 'letter'
    ? { width: 595, height: 770 }
    : { width: 580, height: 820 };
}

function getPreviewSheetSize(paperSize: 'a4' | 'letter') {
  return paperSize === 'letter'
    ? { width: 1105, height: 1430 }
    : { width: 1075, height: 1520 };
}

export function getNUpGrid(nUp: NUpLayout, orientation: PageOrientation): {
  cols: number;
  rows: number;
  perSheet: number;
} {
  switch (nUp) {
    case '2x1':
      return { cols: 2, rows: 1, perSheet: 2 };
    case '2x2':
      return { cols: 2, rows: 2, perSheet: 4 };
    case '3x3':
      return { cols: 3, rows: 3, perSheet: 9 };
    case '3x4':
      return orientation === 'landscape'
        ? { cols: 4, rows: 3, perSheet: 12 }
        : { cols: 3, rows: 4, perSheet: 12 };
    case '1-up':
    default:
      return { cols: 1, rows: 1, perSheet: 1 };
  }
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Could not decode image "${file.name}".`));
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode rendered page image.'));
    img.src = dataUrl;
  });
}

function drawFittedSheet(
  source: HTMLCanvasElement | HTMLImageElement,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize preview canvas.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);

  const margin = Math.round(targetW * 0.025);
  const availW = targetW - margin * 2;
  const availH = targetH - margin * 2;
  const scale = Math.min(availW / Math.max(1, srcW), availH / Math.max(1, srcH));
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));
  const offsetX = Math.floor((targetW - drawW) / 2);
  const offsetY = Math.floor((targetH - drawH) / 2);

  ctx.drawImage(source, offsetX, offsetY, drawW, drawH);
  return canvas;
}

function extractReadableTextFromRtf(raw: string): string {
  // Strip metadata groups first
  let text = raw
    .replace(/\{\\\*\\[^}]*\}/g, ' ')
    .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object)[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, ' ');
  text = text
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\line/g, '\n')
    .replace(/\\tab/g, '    ')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/\\u(-?\d+)\??/g, (_, code) => {
      const n = parseInt(code, 10);
      return String.fromCharCode(n < 0 ? 65536 + n : n);
    })
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

function extractReadableTextFromHtml(raw: string): string {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(raw, 'text/html');
    doc.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
    const bodyText = doc.body?.textContent ?? '';
    return bodyText.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  } catch {
    return raw.replace(/<[^>]+>/g, ' ').trim();
  }
}

function normalizeTextDocumentContent(file: File, rawBytes: Uint8Array): {
  text: string;
  monospace: boolean;
} {
  const ext = getLowerExtension(file.name);
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(rawBytes);

  if (ext === '.rtf' || decoded.trimStart().startsWith('{\\rtf')) {
    return { text: extractReadableTextFromRtf(decoded), monospace: false };
  }
  if (ext === '.html' || ext === '.htm') {
    return { text: extractReadableTextFromHtml(decoded), monospace: false };
  }
  if (ext === '.json') {
    try {
      const parsed = JSON.parse(decoded);
      return { text: JSON.stringify(parsed, null, 2), monospace: true };
    } catch {
      return { text: decoded, monospace: true };
    }
  }
  if (ext === '.csv' || ext === '.tsv') {
    const sep = ext === '.tsv' ? '\t' : ',';
    const lines = decoded.replace(/\r\n/g, '\n').split('\n');
    const formatted = lines
      .map((line) =>
        line
          .split(sep)
          .map((cell) => cell.trim())
          .join('  |  ')
      )
      .join('\n');
    return { text: formatted, monospace: true };
  }

  const monospace = ['.xml', '.yaml', '.yml', '.log', '.ini', '.conf'].includes(ext);
  return { text: decoded.replace(/\r\n/g, '\n'), monospace };
}

function renderTextDocumentPages(
  fileName: string,
  text: string,
  monospace: boolean,
  highSize: { width: number; height: number },
  thumbSize: { width: number; height: number }
): RenderedPagePreview[] {
  const marginX = 112;
  const headerTop = 104;
  const bodyTop = 186;
  const footerBottom = 86;
  const maxTextWidth = highSize.width - marginX * 2;
  const lineHeight = monospace ? 34 : 38;
  const bodyFont = monospace
    ? '23px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    : '26px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = highSize.width;
  measureCanvas.height = highSize.height;
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) {
    throw new Error('Could not initialize document text layout.');
  }
  mCtx.font = bodyFont;

  // Word-wrap all paragraphs into lines
  const wrappedLines: string[] = [];
  const paragraphs = (text || '(Empty document)').split('\n');
  for (const para of paragraphs) {
    if (para.trim().length === 0) {
      wrappedLines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let current = '';
    for (const token of words) {
      const candidate = current + token;
      if (mCtx.measureText(candidate).width <= maxTextWidth) {
        current = candidate;
      } else {
        if (current.trimEnd().length > 0) {
          wrappedLines.push(current.trimEnd());
          current = token.trimStart();
        } else {
          // Break single extra-long token by characters
          let chunk = '';
          for (const ch of token) {
            if (mCtx.measureText(chunk + ch).width <= maxTextWidth) {
              chunk += ch;
            } else {
              wrappedLines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current.length > 0) {
      wrappedLines.push(current.trimEnd());
    }
  }

  const maxLinesPerPage = Math.max(
    10,
    Math.floor((highSize.height - bodyTop - footerBottom) / lineHeight)
  );
  const pageChunks: string[][] = [];
  for (let i = 0; i < wrappedLines.length; i += maxLinesPerPage) {
    pageChunks.push(wrappedLines.slice(i, i + maxLinesPerPage));
  }
  if (pageChunks.length === 0) {
    pageChunks.push(['']);
  }

  const totalPages = pageChunks.length;
  return pageChunks.map((lines, idx) => {
    const pageNumber = idx + 1;
    const canvas = document.createElement('canvas');
    canvas.width = highSize.width;
    canvas.height = highSize.height;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, highSize.width, highSize.height);

    // Header
    ctx.fillStyle = '#18181b';
    ctx.font = '600 26px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(fileName, marginX, headerTop);

    ctx.strokeStyle = '#e4e4e7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(marginX, headerTop + 26);
    ctx.lineTo(highSize.width - marginX, headerTop + 26);
    ctx.stroke();

    // Body lines
    ctx.fillStyle = '#18181b';
    ctx.font = bodyFont;
    lines.forEach((line, lineIdx) => {
      if (line.length > 0) {
        ctx.fillText(line, marginX, bodyTop + lineIdx * lineHeight);
      }
    });

    // Footer
    ctx.fillStyle = '#71717a';
    ctx.font = '500 20px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(`Page ${pageNumber} of ${totalPages}`, marginX, highSize.height - 46);

    const thumbCanvas = drawFittedSheet(
      canvas,
      canvas.width,
      canvas.height,
      thumbSize.width,
      thumbSize.height
    );

    return {
      pageNumber,
      width: highSize.width,
      height: highSize.height,
      thumbnailDataUrl: thumbCanvas.toDataURL('image/png'),
      highResDataUrl: canvas.toDataURL('image/png'),
    };
  });
}

function drawImageTight(
  img: HTMLImageElement,
  maxLongEdge = 2200
): { canvas: HTMLCanvasElement; width: number; height: number } {
  const srcW = Math.max(1, img.naturalWidth || img.width);
  const srcH = Math.max(1, img.naturalHeight || img.height);
  const longEdge = Math.max(srcW, srcH);
  const scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize image canvas.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return { canvas, width, height };
}

export async function preparePrintDocument(
  file: File,
  options: Pick<PrintJobOptions, 'paperSize'>,
  onParseProgress?: (current: number, total: number) => void
): Promise<PreparedPrintDocument> {
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const highSize = getHighResSheetSize(options.paperSize);
  const thumbSize = getThumbnailSheetSize(options.paperSize);

  if (isPdfFile(file)) {
    const loadingTask = pdfjsLib.getDocument({ data: rawBytes.slice() });
    const pdf = await loadingTask.promise;
    try {
      const totalPages = pdf.numPages;
      const pages: RenderedPagePreview[] = [];

      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        onParseProgress?.(pageNum, totalPages);
        const page = await pdf.getPage(pageNum);
        const baseViewport = page.getViewport({ scale: 1 });
        const renderScale = Math.min(
          highSize.width / baseViewport.width,
          highSize.height / baseViewport.height
        );
        const viewport = page.getViewport({ scale: Math.max(2.0, renderScale) });

        const renderCanvas = document.createElement('canvas');
        renderCanvas.width = Math.round(viewport.width);
        renderCanvas.height = Math.round(viewport.height);
        const ctx = renderCanvas.getContext('2d');
        if (!ctx) {
          throw new Error('Could not initialize PDF page renderer.');
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, renderCanvas.width, renderCanvas.height);

        await page.render({
          canvasContext: ctx,
          viewport,
          canvas: renderCanvas,
        }).promise;

        const thumbCanvas = drawFittedSheet(
          renderCanvas,
          renderCanvas.width,
          renderCanvas.height,
          thumbSize.width,
          thumbSize.height
        );

        pages.push({
          pageNumber: pageNum,
          width: renderCanvas.width,
          height: renderCanvas.height,
          sourceWidth: baseViewport.width,
          sourceHeight: baseViewport.height,
          thumbnailDataUrl: thumbCanvas.toDataURL('image/png'),
          highResDataUrl: renderCanvas.toDataURL('image/png'),
        });
      }

      return {
        fileName: file.name,
        fileSize: file.size,
        mimeType: 'application/pdf',
        pageCount: totalPages,
        pages,
        rawBytes,
        isNativePrintFile: true,
      };
    } finally {
      await loadingTask.destroy();
    }
  }

  if (isAnyImageFile(file)) {
    const img = await loadImageFromFile(file);
    const { canvas: tightCanvas, width, height } = drawImageTight(img);
    const thumbCanvas = drawFittedSheet(
      tightCanvas,
      width,
      height,
      thumbSize.width,
      thumbSize.height
    );

    return {
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || 'image/png',
      pageCount: 1,
      pages: [
        {
          pageNumber: 1,
          width,
          height,
          sourceWidth: img.naturalWidth || width,
          sourceHeight: img.naturalHeight || height,
          thumbnailDataUrl: thumbCanvas.toDataURL('image/png'),
          highResDataUrl: tightCanvas.toDataURL('image/png'),
        },
      ],
      rawBytes,
      isNativePrintFile: isNativeImageFile(file),
    };
  }

  if (isTextOrDocFile(file)) {
    const { text, monospace } = normalizeTextDocumentContent(file, rawBytes);
    const pages = renderTextDocumentPages(file.name, text, monospace, highSize, thumbSize);
    return {
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || 'text/plain',
      pageCount: pages.length,
      pages,
      rawBytes,
      isNativePrintFile: false,
    };
  }

  throw new Error(
    `Unsupported file "${file.name}". Please choose a PDF, image, or text document.`
  );
}

/**
 * Prepares multiple image files together into a single multi-page document so users can
 * freely arrange, overlap, resize, and rotate all images on the same A4/Letter canvas.
 */
export async function prepareMultipleImagesDocument(
  files: File[],
  paperSize: 'a4' | 'letter',
  onParseProgress?: (current: number, total: number) => void
): Promise<PreparedPrintDocument> {
  const thumbSize = getThumbnailSheetSize(paperSize);
  const pages: RenderedPagePreview[] = [];
  let totalSize = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    onParseProgress?.(i + 1, files.length);
    totalSize += file.size;
    const img = await loadImageFromFile(file);
    const { canvas: tightCanvas, width, height } = drawImageTight(img);
    const thumbCanvas = drawFittedSheet(
      tightCanvas,
      width,
      height,
      thumbSize.width,
      thumbSize.height
    );

    pages.push({
      pageNumber: i + 1,
      width,
      height,
      sourceWidth: img.naturalWidth || width,
      sourceHeight: img.naturalHeight || height,
      thumbnailDataUrl: thumbCanvas.toDataURL('image/png'),
      highResDataUrl: tightCanvas.toDataURL('image/png'),
    });
  }

  return {
    fileName:
      files.length === 1 ? files[0].name : `${files.length} Images Layout`,
    fileSize: totalSize,
    mimeType: files.length === 1 ? files[0].type || 'image/png' : 'image/png',
    pageCount: pages.length,
    pages,
    rawBytes: files.length === 1 ? new Uint8Array(await files[0].arrayBuffer()) : new Uint8Array(0),
    isNativePrintFile: files.length === 1 && isNativeImageFile(files[0]),
  };
}

/**
 * Appends additional image files as new pages to an existing document so users can
 * drop/add extra images directly onto their current free-form sheet.
 */
export async function appendImagesToDocument(
  doc: PreparedPrintDocument,
  files: File[],
  paperSize: 'a4' | 'letter'
): Promise<{ doc: PreparedPrintDocument; addedPageNumbers: number[] }> {
  const thumbSize = getThumbnailSheetSize(paperSize);
  const addedPages: RenderedPagePreview[] = [];
  const addedPageNumbers: number[] = [];
  let nextPageNum = doc.pages.reduce((m, p) => Math.max(m, p.pageNumber), 0) + 1;
  let addedBytes = 0;

  for (const file of files) {
    addedBytes += file.size;
    const img = await loadImageFromFile(file);
    const { canvas: tightCanvas, width, height } = drawImageTight(img);
    const thumbCanvas = drawFittedSheet(
      tightCanvas,
      width,
      height,
      thumbSize.width,
      thumbSize.height
    );
    addedPages.push({
      pageNumber: nextPageNum,
      width,
      height,
      sourceWidth: img.naturalWidth || width,
      sourceHeight: img.naturalHeight || height,
      thumbnailDataUrl: thumbCanvas.toDataURL('image/png'),
      highResDataUrl: tightCanvas.toDataURL('image/png'),
    });
    addedPageNumbers.push(nextPageNum);
    nextPageNum += 1;
  }

  return {
    doc: {
      ...doc,
      fileName:
        doc.pageCount + addedPages.length > 1
          ? `${doc.fileName.replace(/\s+\(\+\d+\)$/, '')}`
          : doc.fileName,
      fileSize: doc.fileSize + addedBytes,
      pageCount: doc.pages.length + addedPages.length,
      pages: [...doc.pages, ...addedPages],
      isNativePrintFile: false,
    },
    addedPageNumbers,
  };
}

/**
 * Re-renders a specific PDF page at ultra-high vector scale when inspecting zoomed-in details.
 */
export async function renderPdfPageForZoom(
  rawBytes: Uint8Array,
  pageNumber: number,
  zoomPercent: number,
  paperSize: 'a4' | 'letter'
): Promise<string> {
  const loadingTask = pdfjsLib.getDocument({ data: rawBytes.slice() });
  const pdf = await loadingTask.promise;
  try {
    const page = await pdf.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const baseTarget = getHighResSheetSize(paperSize);
    const multiplier = Math.min(2.2, Math.max(1.0, zoomPercent / 100));
    const targetW = Math.round(baseTarget.width * multiplier);
    const targetH = Math.round(baseTarget.height * multiplier);

    const scale = Math.min(targetW / baseViewport.width, targetH / baseViewport.height);
    const viewport = page.getViewport({ scale: Math.max(2.4, scale) });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize zoom renderer.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      viewport,
      canvas,
    }).promise;

    const sheet = drawFittedSheet(canvas, canvas.width, canvas.height, targetW, targetH);
    return sheet.toDataURL('image/png');
  } finally {
    await loadingTask.destroy();
  }
}

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

/**
 * Applies Toner Darkness, Contrast, Brightness, Grayscale, and anti-dither print
 * quality mode (`smooth`, `threshold`, `ordered`, or `halftone`) to a canvas.
 * Gamma-based darkness keeps clean white paper (#FFFFFF) pure white with zero haze.
 */
export function applyXeroxToneAdjustments(
  canvas: HTMLCanvasElement,
  options: Pick<
    PrintJobOptions,
    'darkness' | 'contrast' | 'brightness' | 'grayscale'
  > & {
    printQualityMode?: PrintQualityMode;
    ditherThreshold?: number;
    tonerCap?: number;
    blackPoint?: number;
    applyBinarization?: boolean;
  }
): void {
  const qualityMode = options.printQualityMode;
  const shouldBinarize = Boolean(options.applyBinarization && qualityMode);
  const blackPoint = Math.max(0, Math.min(100, options.blackPoint ?? 0));
  const tonerCap = Math.max(50, Math.min(100, options.tonerCap ?? 100));
  const needsTone =
    options.darkness !== 0 ||
    options.contrast !== 100 ||
    options.brightness !== 100 ||
    blackPoint > 0 ||
    tonerCap < 100;
  if (!needsTone && !options.grayscale && !shouldBinarize) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const lut = new Uint8ClampedArray(256);
  const gamma =
    options.darkness >= 0
      ? 1 + options.darkness / 45
      : 1 / (1 + Math.abs(options.darkness) / 45);
  const contrastFactor = options.contrast / 100;
  const brightnessOffset = (options.brightness - 100) / 100;
  const bpNorm = blackPoint / 255;
  const bpSpan = Math.max(0.25, 1 - bpNorm);
  // Toner cap scales dark density floor smoothly for halftone / preview toning
  const capFloor = tonerCap < 100 ? ((100 - tonerCap) / 100) * 0.42 : 0;

  for (let i = 0; i < 256; i++) {
    let v = i / 255;
    if (blackPoint > 0) {
      v = Math.max(0, Math.min(1, (v - bpNorm) / bpSpan));
    }
    if (options.darkness !== 0) {
      v = Math.pow(v, gamma);
    }
    if (options.contrast !== 100) {
      v = (v - 0.5) * contrastFactor + 0.5;
    }
    if (options.brightness !== 100) {
      v = v + brightnessOffset;
    }
    if (capFloor > 0) {
      v = capFloor + Math.max(0, Math.min(1, v)) * (1 - capFloor);
    }
    lut[i] = Math.round(Math.max(0, Math.min(1, v)) * 255);
  }

  const w = canvas.width;
  const h = canvas.height;
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;

  // Step 1: Apply tonal LUT + optional grayscale conversion
  if (options.grayscale || shouldBinarize) {
    for (let i = 0; i < data.length; i += 4) {
      const luma = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      const adj = lut[luma];
      data[i] = adj;
      data[i + 1] = adj;
      data[i + 2] = adj;
    }
  } else {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = lut[data[i]];
      data[i + 1] = lut[data[i + 1]];
      data[i + 2] = lut[data[i + 2]];
    }
  }

  // Step 2: Print quality / anti-banding & toner-cap stage
  if (shouldBinarize && qualityMode) {
    const threshold = Math.max(64, Math.min(220, options.ditherThreshold ?? 138));
    // Ordered Bayer gate enforces real 1-bit laser toner limiting when tonerCap < 100%
    const applyTonerCapGate = tonerCap < 100;
    const capLevel = (tonerCap / 100) * 16;

    if (qualityMode === 'smooth') {
      // Clean Binary: anti-speckle haze removal (clamps light paper haze to pure white)
      const blackFloor = Math.max(0, threshold - 20);
      for (let y = 0; y < h; y++) {
        const bayerRow = BAYER_4X4[y & 3];
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const px = data[i];
          let isBlack: boolean;
          if (px >= 238) {
            isBlack = false;
          } else if (px <= blackFloor) {
            isBlack = true;
          } else {
            isBlack = px < threshold;
          }
          if (isBlack && applyTonerCapGate && bayerRow[x & 3] + 0.5 > capLevel) {
            isBlack = false;
          }
          const out = isBlack ? 0 : 255;
          data[i] = out;
          data[i + 1] = out;
          data[i + 2] = out;
        }
      }
    } else if (qualityMode === 'threshold') {
      // Pure binary threshold
      for (let y = 0; y < h; y++) {
        const bayerRow = BAYER_4X4[y & 3];
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          let isBlack = data[i] < threshold;
          if (isBlack && applyTonerCapGate && bayerRow[x & 3] + 0.5 > capLevel) {
            isBlack = false;
          }
          const out = isBlack ? 0 : 255;
          data[i] = out;
          data[i + 1] = out;
          data[i + 2] = out;
        }
      }
    } else if (qualityMode === 'ordered') {
      // Ordered Bayer 4x4 halftone screen (uniform dots, zero random banding/worms)
      for (let y = 0; y < h; y++) {
        const row = BAYER_4X4[y & 3];
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const v = data[i];
          let out: number;
          if (v >= 242) {
            out = 255;
          } else if (v <= 18 && !applyTonerCapGate) {
            out = 0;
          } else {
            const bayerThreshold = ((row[x & 3] + 0.5) / 16) * 255;
            out = v > bayerThreshold ? 255 : 0;
          }
          if (out === 0 && applyTonerCapGate && row[x & 3] + 0.5 > capLevel) {
            out = 255;
          }
          data[i] = out;
          data[i + 1] = out;
          data[i + 2] = out;
        }
      }
    } else if (qualityMode === 'halftone') {
      // Soft: Floyd-Steinberg error diffusion for smooth photo shading
      const work = new Float32Array(w * h);
      for (let p = 0; p < w * h; p++) {
        work[p] = data[p * 4];
      }
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          const oldPx = Math.max(0, Math.min(255, work[idx]));
          const isBlack = oldPx < threshold;
          const newPx = isBlack ? 0 : 255;
          const err = oldPx - newPx;
          if (x + 1 < w) work[idx + 1] += err * (7 / 16);
          if (y + 1 < h) {
            if (x > 0) work[idx + w - 1] += err * (3 / 16);
            work[idx + w] += err * (5 / 16);
            if (x + 1 < w) work[idx + w + 1] += err * (1 / 16);
          }
          const out = isBlack ? 0 : 255;
          const i = idx * 4;
          data[i] = out;
          data[i + 1] = out;
          data[i + 2] = out;
        }
      }
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

/**
 * Draws an image with non-destructive whiteout masks and crop region applied cleanly.
 */
function renderCroppedMaskedCanvas(
  img: HTMLImageElement,
  crop?: CropRegion,
  masks?: MaskRect[],
  maxEdge?: number
): HTMLCanvasElement {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const c = clampCropRegion(crop);

  const sx = Math.round(c.left * srcW);
  const sy = Math.round(c.top * srcH);
  const sw = Math.max(1, Math.round(srcW * (1 - c.left - c.right)));
  const sh = Math.max(1, Math.round(srcH * (1 - c.top - c.bottom)));

  let outW = sw;
  let outH = sh;
  if (maxEdge && Math.max(sw, sh) > maxEdge) {
    const scale = maxEdge / Math.max(sw, sh);
    outW = Math.max(1, Math.round(sw * scale));
    outH = Math.max(1, Math.round(sh * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

  // Paint non-destructive whiteout/erase masks (stored in full source page coords)
  if (masks && masks.length > 0) {
    ctx.fillStyle = '#ffffff';
    const scaleX = outW / sw;
    const scaleY = outH / sh;
    for (const m of masks) {
      const mx = (m.x * srcW - sx) * scaleX;
      const my = (m.y * srcH - sy) * scaleY;
      const mw = m.width * srcW * scaleX;
      const mh = m.height * srcH * scaleY;
      ctx.fillRect(mx, my, mw, mh);
    }
  }

  return canvas;
}

export interface ComposedSheetResult {
  sheetNumber: number;
  width: number;
  height: number;
  dataUrl: string;
  pageNumbers: number[];
  grid: { cols: number; rows: number };
  rgba?: number[];
}

/**
 * Composes selected document pages onto physical A4/Letter sheets with N-Up grid,
 * Orientation (Portrait/Landscape), Scale (%), and Toner Darkness/Contrast/Brightness.
 */
export async function renderComposedSheets(
  pages: RenderedPagePreview[],
  selectedPageNumbers: number[] | null,
  options: PrintJobOptions,
  mode: 'preview' | 'print'
): Promise<ComposedSheetResult[]> {
  const targetPages =
    selectedPageNumbers && selectedPageNumbers.length > 0
      ? pages.filter((p) => selectedPageNumbers.includes(p.pageNumber))
      : pages;

  if (targetPages.length === 0) {
    return [];
  }

  const baseSize =
    mode === 'print'
      ? getHighResSheetSize(options.paperSize)
      : getPreviewSheetSize(options.paperSize);

  const logicalW =
    options.orientation === 'landscape' ? baseSize.height : baseSize.width;
  const logicalH =
    options.orientation === 'landscape' ? baseSize.width : baseSize.height;

  const grid = getNUpGrid(options.nUp, options.orientation);
  const perSheet = grid.perSheet;

  // HP LaserJet M1005 physical unprintable hardware borders (~4.2mm on all edges)
  const marginX = Math.round(logicalW * 0.018);
  const marginY = Math.round(logicalH * 0.014);
  const printableW = logicalW - marginX * 2;
  const printableH = logicalH - marginY * 2;
  const cellGap =
    perSheet > 1 ? Math.round(Math.min(logicalW, logicalH) * 0.012) : 0;
  const cellW = (printableW - cellGap * (grid.cols - 1)) / grid.cols;
  const cellH = (printableH - cellGap * (grid.rows - 1)) / grid.rows;
  const userScale = Math.max(0.5, Math.min(1.5, options.scalePercent / 100));

  // Decode all needed page images once
  const decodedImages = await Promise.all(
    targetPages.map(async (p) => ({
      pageNumber: p.pageNumber,
      img: await loadImageFromDataUrl(p.highResDataUrl),
    }))
  );

  const results: ComposedSheetResult[] = [];
  const totalSheets = Math.ceil(decodedImages.length / perSheet);

  for (let sheetIdx = 0; sheetIdx < totalSheets; sheetIdx++) {
    const chunk = decodedImages.slice(sheetIdx * perSheet, (sheetIdx + 1) * perSheet);

    const canvas = document.createElement('canvas');
    canvas.width = logicalW;
    canvas.height = logicalH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize sheet composition canvas.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, logicalW, logicalH);

    chunk.forEach(({ img }, slotIdx) => {
      const col = slotIdx % grid.cols;
      const row = Math.floor(slotIdx / grid.cols);
      const cellX = marginX + col * (cellW + cellGap);
      const cellY = marginY + row * (cellH + cellGap);

      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      const fitScale = Math.min(cellW / Math.max(1, srcW), cellH / Math.max(1, srcH));
      const finalScale = fitScale * userScale;
      const drawW = srcW * finalScale;
      const drawH = srcH * finalScale;
      const drawX = cellX + (cellW - drawW) / 2;
      const drawY = cellY + (cellH - drawH) / 2;

      ctx.save();
      ctx.beginPath();
      ctx.rect(cellX, cellY, cellW, cellH);
      ctx.clip();
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
      ctx.restore();
    });

    applyXeroxToneAdjustments(canvas, {
      ...options,
      applyBinarization: mode === 'print',
    });

    // For physical M1005 Portrait short-edge feed, rotate Landscape composed sheets 90deg clockwise
    let outputCanvas = canvas;
    if (mode === 'print' && options.orientation === 'landscape') {
      const rotated = document.createElement('canvas');
      rotated.width = baseSize.width;
      rotated.height = baseSize.height;
      const rCtx = rotated.getContext('2d');
      if (!rCtx) {
        throw new Error('Could not rotate landscape sheet for printing.');
      }
      rCtx.fillStyle = '#ffffff';
      rCtx.fillRect(0, 0, rotated.width, rotated.height);
      rCtx.translate(rotated.width, 0);
      rCtx.rotate(Math.PI / 2);
      rCtx.drawImage(canvas, 0, 0);
      outputCanvas = rotated;
    }

    let rgba: number[] | undefined;
    if (mode === 'print') {
      const outCtx = outputCanvas.getContext('2d');
      if (!outCtx) {
        throw new Error('Failed to read composed raster pixels.');
      }
      rgba = Array.from(
        outCtx.getImageData(0, 0, outputCanvas.width, outputCanvas.height).data
      );
    }

    results.push({
      sheetNumber: sheetIdx + 1,
      width: outputCanvas.width,
      height: outputCanvas.height,
      dataUrl: mode === 'preview' ? outputCanvas.toDataURL('image/png') : '',
      pageNumbers: chunk.map((c) => c.pageNumber),
      grid: { cols: grid.cols, rows: grid.rows },
      rgba,
    });
  }

  return results;
}

/**
 * Generates a pixel-accurate toned + cropped + masked data URL for an item so interactive
 * free-form dragging/resizing stays 60fps while matching print output tone & crop exactly.
 */
export async function renderTonedPageUrl(
  sourceDataUrl: string,
  options: Pick<
    PrintJobOptions,
    | 'darkness'
    | 'contrast'
    | 'brightness'
    | 'grayscale'
    | 'printQualityMode'
    | 'ditherThreshold'
    | 'tonerCap'
    | 'blackPoint'
    | 'dpi'
  >,
  crop?: CropRegion,
  masks?: MaskRect[]
): Promise<string> {
  const needsCropOrMask = hasActiveCrop(crop) || Boolean(masks && masks.length > 0);
  const needsTone =
    options.darkness !== 0 ||
    options.contrast !== 100 ||
    options.brightness !== 100 ||
    options.grayscale ||
    options.blackPoint > 0 ||
    options.tonerCap < 100;
  const needsPreviewBinarize = Boolean(options.printQualityMode);

  if (!needsTone && !needsCropOrMask && !needsPreviewBinarize) {
    return sourceDataUrl;
  }

  const img = await loadImageFromDataUrl(sourceDataUrl);
  // Visibly reflect 300 vs 600 DPI sampling resolution & halftone dot fineness in preview
  const is600 = options.dpi >= 600;
  const maxLongEdge = is600
    ? options.printQualityMode === 'halftone'
      ? 1120
      : 1440
    : options.printQualityMode === 'halftone'
    ? 540
    : 620;
  const canvas = renderCroppedMaskedCanvas(img, crop, masks, maxLongEdge);
  applyXeroxToneAdjustments(canvas, {
    ...options,
    applyBinarization: needsPreviewBinarize,
  });
  return canvas.toDataURL('image/png');
}

/**
 * Renders free-form placed items onto output sheets using exact normalized (0..1)
 * coordinates, dimensions, stacking order (zIndex), crop, whiteout masks, rotation,
 * manual duplex odd/even ordering, and anti-dither print quality mode.
 * For physical HP LaserJet M1005 feed in Landscape mode, rotates output 90° clockwise.
 */
export async function renderPlacedItemsToSheets(
  pages: RenderedPagePreview[],
  items: PlacedSheetItem[],
  options: PrintJobOptions,
  mode: 'preview' | 'print',
  ignoreDuplexOrder = false
): Promise<ComposedSheetResult[]> {
  const allSheetIndices = getLayoutSheetIndices(items);
  if (allSheetIndices.length === 0) {
    return [];
  }

  const sheetPlan = ignoreDuplexOrder
    ? allSheetIndices.map((sheetIndex, i) => ({
        sheetIndex,
        sheetNumber: i + 1,
        side: 'front' as const,
        rotate180: false,
      }))
    : buildDuplexSheetOrder(
        allSheetIndices,
        options.duplexMode,
        options.duplexFlipEdge,
        options.duplexRotateEven180
      );

  if (sheetPlan.length === 0) {
    return [];
  }

  const baseSize =
    mode === 'print'
      ? getHighResSheetSize(options.paperSize)
      : getPreviewSheetSize(options.paperSize);

  const logicalW =
    options.orientation === 'landscape' ? baseSize.height : baseSize.width;
  const logicalH =
    options.orientation === 'landscape' ? baseSize.width : baseSize.height;

  // Cache decoded HTMLImageElement instances per pageNumber
  const uniquePageNumbers = Array.from(new Set(items.map((it) => it.pageNumber)));
  const imageMap = new Map<number, HTMLImageElement>();
  await Promise.all(
    uniquePageNumbers.map(async (pageNum) => {
      const page = pages.find((p) => p.pageNumber === pageNum);
      if (!page) return;
      const img = await loadImageFromDataUrl(page.highResDataUrl);
      imageMap.set(pageNum, img);
    })
  );

  const results: ComposedSheetResult[] = [];

  for (const plan of sheetPlan) {
    const sheetItems = items
      .filter((it) => it.sheetIndex === plan.sheetIndex)
      .sort((a, b) => a.zIndex - b.zIndex);

    const canvas = document.createElement('canvas');
    canvas.width = logicalW;
    canvas.height = logicalH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize sheet rendering canvas.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, logicalW, logicalH);

    if (plan.rotate180) {
      ctx.save();
      ctx.translate(logicalW, logicalH);
      ctx.rotate(Math.PI);
    }

    for (const item of sheetItems) {
      const img = imageMap.get(item.pageNumber);
      if (!img) continue;

      const sourceSurface =
        hasActiveCrop(item.crop) || hasActiveMasks(item)
          ? renderCroppedMaskedCanvas(img, item.crop, item.masks)
          : img;

      const px = item.x * logicalW;
      const py = item.y * logicalH;
      const pw = item.width * logicalW;
      const ph = item.height * logicalH;
      const cx = px + pw / 2;
      const cy = py + ph / 2;

      ctx.save();
      ctx.translate(cx, cy);
      if (item.rotation !== 0) {
        ctx.rotate((item.rotation * Math.PI) / 180);
      }
      ctx.drawImage(sourceSurface, -pw / 2, -ph / 2, pw, ph);
      ctx.restore();
    }

    if (plan.rotate180) {
      ctx.restore();
    }

    // In 'print' mode apply exact binarization/anti-dither so printer outputs crisp blacks with zero speckles
    applyXeroxToneAdjustments(canvas, {
      ...options,
      applyBinarization: mode === 'print',
    });

    let outputCanvas = canvas;
    if (mode === 'print' && options.orientation === 'landscape') {
      const rotated = document.createElement('canvas');
      rotated.width = baseSize.width;
      rotated.height = baseSize.height;
      const rCtx = rotated.getContext('2d');
      if (!rCtx) {
        throw new Error('Could not rotate landscape sheet for printing.');
      }
      rCtx.fillStyle = '#ffffff';
      rCtx.fillRect(0, 0, rotated.width, rotated.height);
      rCtx.translate(rotated.width, 0);
      rCtx.rotate(Math.PI / 2);
      rCtx.drawImage(canvas, 0, 0);
      outputCanvas = rotated;
    }

    let rgba: number[] | undefined;
    if (mode === 'print') {
      const outCtx = outputCanvas.getContext('2d');
      if (!outCtx) {
        throw new Error('Failed to read rendered raster buffer.');
      }
      rgba = Array.from(
        outCtx.getImageData(0, 0, outputCanvas.width, outputCanvas.height).data
      );
    }

    results.push({
      sheetNumber: plan.sheetNumber,
      width: outputCanvas.width,
      height: outputCanvas.height,
      dataUrl: mode === 'preview' ? outputCanvas.toDataURL('image/png') : '',
      pageNumbers: sheetItems.map((it) => it.pageNumber),
      grid: { cols: 1, rows: 1 },
      rgba,
    });
  }

  return results;
}

/**
 * Exports all composed free-form sheets as a multi-page PDF matching exact mm paper size.
 */
export async function exportPlacedItemsToPdfBlob(
  pages: RenderedPagePreview[],
  items: PlacedSheetItem[],
  options: PrintJobOptions
): Promise<Blob> {
  const sheetIndices = getLayoutSheetIndices(items);
  if (sheetIndices.length === 0) {
    throw new Error('No placed items to export.');
  }

  const sheetMm = getSheetDimensionsMm(options.paperSize, options.orientation);
  // 1 mm = 72 / 25.4 PDF points
  const mmToPt = 72 / 25.4;
  const pageWpt = sheetMm.width * mmToPt;
  const pageHpt = sheetMm.height * mmToPt;

  const renderedSheets = await renderPlacedItemsToSheets(
    pages,
    items,
    options,
    'preview'
  );

  // Build valid multi-page PDF containing JPEG sheet images
  const sheetJpegs = await Promise.all(
    renderedSheets.map(async (sheet) => {
      const img = await loadImageFromDataUrl(sheet.dataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.94);
      const base64 = jpegDataUrl.split(',')[1];
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return { bytes, width: canvas.width, height: canvas.height };
    })
  );

  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    parts.push(b);
    len += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    parts.push(b);
    len += b.length;
  };

  pushBytes(
    new Uint8Array([
      0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3,
      0x0a,
    ])
  );

  offsets.push(len);
  pushStr(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);

  const pageRefs = sheetJpegs.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  offsets.push(len);
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs}] /Count ${sheetJpegs.length} >>\nendobj\n`);

  sheetJpegs.forEach((jpeg, i) => {
    const pageObj = 3 + i * 3;
    const imgObj = pageObj + 1;
    const contentObj = pageObj + 2;

    offsets.push(len);
    pushStr(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWpt.toFixed(2)} ${pageHpt.toFixed(2)}] /Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`
    );

    offsets.push(len);
    pushStr(
      `${imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.bytes.length} >>\nstream\n`
    );
    pushBytes(jpeg.bytes);
    pushStr(`\nendstream\nendobj\n`);

    const contentStream = `q\n${pageWpt.toFixed(2)} 0 0 ${pageHpt.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
    offsets.push(len);
    pushStr(
      `${contentObj} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
    );
  });

  const xrefOffset = len;
  pushStr(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const off of offsets) {
    pushStr(`${String(off).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const merged = new Uint8Array(new ArrayBuffer(len));
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }

  return new Blob([merged], { type: 'application/pdf' });
}

export async function extractPageRgba(
  page: RenderedPagePreview
): Promise<{ width: number; height: number; rgba: number[] }> {
  const img = await loadImageFromDataUrl(page.highResDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = page.width;
  canvas.height = page.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to allocate rasterization buffer.');
  }
  ctx.drawImage(img, 0, 0, page.width, page.height);
  const data = ctx.getImageData(0, 0, page.width, page.height).data;
  return {
    width: page.width,
    height: page.height,
    rgba: Array.from(data),
  };
}

/**
 * Parses a custom page specification such as "1, 3, 5-8" into sorted 1-based page numbers.
 * An empty string represents 0 selected pages ({ pages: [], error: null }).
 */
export function parsePageRange(
  input: string,
  totalPages: number
): { pages: number[]; error: string | null } {
  const max = Math.max(1, totalPages);
  const trimmed = input.trim();
  if (!trimmed) {
    return { pages: [], error: null };
  }

  const tokens = trimmed.split(',').map((t) => t.trim());
  const selected = new Set<number>();

  for (const token of tokens) {
    if (!token) continue;

    const singleMatch = /^(\d+)$/.exec(token);
    if (singleMatch) {
      const page = Number(singleMatch[1]);
      if (page < 1 || page > max) {
        return { pages: [], error: `Page ${page} is out of range (1–${max})` };
      }
      selected.add(page);
      continue;
    }

    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end > max) {
        return { pages: [], error: `Range "${token}" is out of range (1–${max})` };
      }
      if (start > end) {
        return { pages: [], error: `Invalid range "${token}" (start must be ≤ end)` };
      }
      for (let p = start; p <= end; p++) {
        selected.add(p);
      }
      continue;
    }

    if (/^\d+\s*-$/.test(token)) {
      return { pages: [], error: `Finish range "${token}" (e.g. 5-8)` };
    }

    return { pages: [], error: `Invalid page syntax "${token}"` };
  }

  const sorted = Array.from(selected).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return { pages: [], error: 'Enter valid page numbers (e.g. 1, 3, 5-8)' };
  }

  return { pages: sorted, error: null };
}

/**
 * Formats an array of 1-based page numbers into compact range notation (e.g. "1, 3, 5-8").
 */
export function formatPageSelection(pages: number[]): string {
  const sorted = Array.from(new Set(pages.filter((p) => Number.isInteger(p) && p >= 1))).sort(
    (a, b) => a - b
  );
  if (sorted.length === 0) return '';

  const parts: string[] = [];
  let start = sorted[0];
  let end = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur === end + 1) {
      end = cur;
    } else {
      parts.push(start === end ? `${start}` : `${start}-${end}`);
      start = cur;
      end = cur;
    }
  }
  parts.push(start === end ? `${start}` : `${start}-${end}`);
  return parts.join(', ');
}

/**
 * Encodes raster sheets into a monochrome PJL + PCL raster stream for WebUSB fallback printing.
 */
export async function buildPclStreamFromPages(
  pages: RenderedPagePreview[],
  options: PrintJobOptions,
  selectedPageNumbers?: number[],
  precomposedRasters?: Array<{ width: number; height: number; rgba: number[] }>
): Promise<Uint8Array> {
  let rasters: Array<{ width: number; height: number; rgba: number[] }>;
  if (precomposedRasters && precomposedRasters.length > 0) {
    rasters = precomposedRasters;
  } else {
    const targetPages =
      selectedPageNumbers && selectedPageNumbers.length > 0
        ? pages.filter((p) => selectedPageNumbers.includes(p.pageNumber))
        : pages;
    if (targetPages.length === 0) {
      throw new Error('No pages selected to encode.');
    }
    rasters = await Promise.all(targetPages.map((p) => extractPageRgba(p)));
  }

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let totalLen = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    totalLen += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    totalLen += b.length;
  };

  const first = rasters[0];
  const width = first.width;
  const height = first.height;
  const rowBytes = Math.ceil(width / 8);

  pushStr(`\x1b%-12345X@PJL JOB NAME="M1005 Direct"\r\n`);
  pushStr(`@PJL SET COPIES=${Math.max(1, Math.min(99, options.copies))}\r\n`);
  pushStr(`@PJL SET RESOLUTION=${options.dpi}\r\n`);
  pushStr(`@PJL SET ECONOMODE=OFF\r\n`);
  pushStr(`@PJL ENTER LANGUAGE=PCL\r\n`);
  pushStr(`\x1bE`);
  pushStr(`\x1b&l${options.paperSize === 'letter' ? 2 : 26}A`);
  pushStr(`\x1b&l${Math.max(1, Math.min(99, options.copies))}X`);
  pushStr(`\x1b&l0O\x1b&l0E`);
  pushStr(`\x1b*t${options.dpi}R`);

  for (let p = 0; p < rasters.length; p++) {
    if (p > 0) pushBytes(new Uint8Array([0x0c]));

    const { rgba } = rasters[p];
    const luma = new Float32Array(width * height);
    for (let i = 0, idx = 0; i < rgba.length; i += 4, idx++) {
      luma[idx] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    }

    const packed = new Uint8Array(rowBytes * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const oldPx = Math.max(0, Math.min(255, luma[idx]));
        const isBlack = oldPx < 128;
        const newPx = isBlack ? 0 : 255;

        if (isBlack) {
          packed[y * rowBytes + (x >> 3)] |= 1 << (7 - (x & 7));
        }

        if (options.grayscale) {
          const err = oldPx - newPx;
          if (x + 1 < width) luma[idx + 1] += err * (7 / 16);
          if (y + 1 < height) {
            if (x > 0) luma[idx + width - 1] += err * (3 / 16);
            luma[idx + width] += err * (5 / 16);
            if (x + 1 < width) luma[idx + width + 1] += err * (1 / 16);
          }
        }
      }
    }

    pushStr(`\x1b*p0x0Y\x1b*r${width}S\x1b*r${height}T\x1b*r1A\x1b*b0M`);
    for (let y = 0; y < height; y++) {
      const start = y * rowBytes;
      const row = packed.subarray(start, start + rowBytes);
      let trimmedLen = row.length;
      while (trimmedLen > 0 && row[trimmedLen - 1] === 0) trimmedLen--;
      pushStr(`\x1b*b${trimmedLen}W`);
      if (trimmedLen > 0) pushBytes(row.subarray(0, trimmedLen));
    }
    pushStr(`\x1b*rC`);
  }

  pushStr(`\x1bE\x1b%-12345X@PJL EOJ\r\n\x1b%-12345X`);

  const merged = new Uint8Array(new ArrayBuffer(totalLen));
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

/**
 * Generates a clean 1-page general document PDF with typography, margins, table rows,
 * and a grayscale test strip for previewing print darkness, contrast, scale, and layout.
 */
export function createSampleDocumentPdf(): File {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    len += b.length;
  };

  pushStr(`%PDF-1.4\n`);

  offsets.push(len);
  pushStr(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);

  offsets.push(len);
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`);

  const fontObjNum = 5;
  const boldFontObjNum = 6;

  offsets.push(len);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontObjNum} 0 R /F2 ${boldFontObjNum} 0 R >> >> /Contents 4 0 R >>\nendobj\n`
  );

  // Grayscale calibration swatches (light -> dark)
  const swatchCommands: string[] = [];
  const levels = [0.92, 0.80, 0.68, 0.54, 0.40, 0.28, 0.16, 0.06];
  levels.forEach((g, idx) => {
    const x = 56 + idx * 61;
    swatchCommands.push(
      `${g.toFixed(2)} ${g.toFixed(2)} ${g.toFixed(2)} rg ${x} 252 53 28 re f`,
      `0.78 0.80 0.84 RG 0.6 w ${x} 252 53 28 re S`
    );
  });

  const stream = [
    `q`,
    `0.15 0.39 0.92 rg 56 774 52 4 re f`,
    `0.09 0.11 0.14 rg`,
    `BT /F2 21 Tf 56 742 Td (Standard Document Print Sample) Tj ET`,
    `0.38 0.41 0.47 rg`,
    `BT /F1 11 Tf 56 720 Td (M1005 Direct  -  Single-Page Reference & Layout Sheet) Tj ET`,
    `0.86 0.88 0.90 RG 0.8 w 56 702 m 539 702 l S`,
    `0.10 0.12 0.16 rg`,
    `BT /F2 13 Tf 56 670 Td (1. Overview & Print Quality Check) Tj ET`,
    `0.24 0.26 0.30 rg`,
    `BT /F1 11 Tf 56 648 Td (This single-page PDF provides crisp body text, fine horizontal rules,) Tj ET`,
    `BT /F1 11 Tf 56 632 Td (and tonal patches for previewing darkness, contrast, scale, and N-Up layout.) Tj ET`,
    `BT /F1 11 Tf 56 604 Td (- Margins: Balanced 19 mm side insets aligned to A4 / Letter boundaries.) Tj ET`,
    `BT /F1 11 Tf 56 586 Td (- Resolution: Sharp typography verified at both 300 DPI and 600 DPI.) Tj ET`,
    `BT /F1 11 Tf 56 568 Td (- Layout: Ready for Portrait, Landscape, Scale %, and Multi-Up sheet modes.) Tj ET`,
    `0.10 0.12 0.16 rg`,
    `BT /F2 13 Tf 56 520 Td (2. Document Specifications) Tj ET`,
    `0.95 0.96 0.97 rg 56 474 483 28 re f`,
    `0.86 0.88 0.90 RG 0.6 w 56 474 483 28 re S`,
    `0.15 0.17 0.20 rg`,
    `BT /F2 10.5 Tf 68 484 Td (Property) Tj ET`,
    `BT /F2 10.5 Tf 240 484 Td (Standard Value) Tj ET`,
    `BT /F2 10.5 Tf 415 484 Td (Notes) Tj ET`,
    `0.86 0.88 0.90 RG 0.6 w 56 446 483 28 re S`,
    `0.24 0.26 0.30 rg`,
    `BT /F1 10.5 Tf 68 456 Td (Page Size) Tj ET`,
    `BT /F1 10.5 Tf 240 456 Td (A4 (210 x 297 mm)) Tj ET`,
    `BT /F1 10.5 Tf 415 456 Td (Auto-scales to Letter) Tj ET`,
    `0.86 0.88 0.90 RG 0.6 w 56 418 483 28 re S`,
    `0.24 0.26 0.30 rg`,
    `BT /F1 10.5 Tf 68 428 Td (Output Pipeline) Tj ET`,
    `BT /F1 10.5 Tf 240 428 Td (Direct USB ZjStream) Tj ET`,
    `BT /F1 10.5 Tf 415 428 Td (Bypasses CUPS spooler) Tj ET`,
    `0.86 0.88 0.90 RG 0.6 w 56 390 483 28 re S`,
    `0.24 0.26 0.30 rg`,
    `BT /F1 10.5 Tf 68 400 Td (Toner Calibration) Tj ET`,
    `BT /F1 10.5 Tf 240 400 Td (Darkness / Contrast) Tj ET`,
    `BT /F1 10.5 Tf 415 400 Td (Live sheet feedback) Tj ET`,
    `0.10 0.12 0.16 rg`,
    `BT /F2 13 Tf 56 320 Td (3. Toner Density & Grayscale Ramp) Tj ET`,
    `0.38 0.41 0.47 rg`,
    `BT /F1 10 Tf 56 298 Td (Adjust Darkness, Contrast, or Brightness to inspect tonal separation before printing:) Tj ET`,
    ...swatchCommands,
    `0.45 0.47 0.52 rg`,
    `BT /F1 9.5 Tf 56 64 Td (Sample_Document.pdf  -  Page 1 of 1) Tj ET`,
    `Q`,
  ].join('\n');

  offsets.push(len);
  pushStr(`4 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);

  offsets.push(len);
  pushStr(`${fontObjNum} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
  offsets.push(len);
  pushStr(`${boldFontObjNum} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`);

  const xrefOffset = len;
  pushStr(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const off of offsets) {
    pushStr(`${String(off).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const merged = new Uint8Array(new ArrayBuffer(len));
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  return new File([merged], 'Sample_Document.pdf', {
    type: 'application/pdf',
  });
}

export const createSampleMultiPagePdf = createSampleDocumentPdf;

export async function buildPdfBlobFromDataUrl(
  pngDataUrl: string,
  paperSize: 'a4' | 'letter' = 'a4'
): Promise<Blob> {
  const img = await loadImageFromDataUrl(pngDataUrl);

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize export canvas.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);

  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.94);
  const base64 = jpegDataUrl.split(',')[1];
  const binStr = atob(base64);
  const jpegBytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    jpegBytes[i] = binStr.charCodeAt(i);
  }

  const pageW = paperSize === 'letter' ? 612.0 : 595.28;
  const pageH = paperSize === 'letter' ? 792.0 : 841.89;

  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    parts.push(b);
    len += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    parts.push(b);
    len += b.length;
  };

  pushBytes(
    new Uint8Array([
      0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3,
      0x0a,
    ])
  );

  offsets.push(len);
  pushStr(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);

  offsets.push(len);
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`);

  offsets.push(len);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  offsets.push(len);
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr(`\nendstream\nendobj\n`);

  const contentStream = `q\n${pageW.toFixed(2)} 0 0 ${pageH.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
  offsets.push(len);
  pushStr(
    `5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
  );

  const xrefOffset = len;
  pushStr(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const off of offsets) {
    pushStr(`${String(off).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const merged = new Uint8Array(new ArrayBuffer(len));
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }

  return new Blob([merged], { type: 'application/pdf' });
}

export async function dataUrlToPngFile(
  dataUrl: string,
  fileName: string
): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], fileName, { type: 'image/png' });
}
