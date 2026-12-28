import type {
  CropRegion,
  DuplexFlipEdge,
  DuplexMode,
  NUpLayout,
  PageOrientation,
  PlacedSheetItem,
  PrintJobOptions,
  RenderedPagePreview,
  SnapGuide,
} from '../types/device';

// Physical paper dimensions in millimeters
export const PAPER_DIMENSIONS_MM = {
  a4: { width: 210, height: 297 },
  letter: { width: 215.9, height: 279.4 },
} as const;

// HP LaserJet M1005 hardware unprintable borders (normalized to sheet size)
export const M1005_MARGIN_X = 0.018;
export const M1005_MARGIN_Y = 0.014;

export const ZERO_CROP: CropRegion = { top: 0, bottom: 0, left: 0, right: 0 };

export const PHONE_COVER_PRESETS: Array<{ label: string; widthMm: number; heightMm: number }> = [
  { label: 'iPhone 15 / 16', widthMm: 71.6, heightMm: 147.6 },
  { label: 'iPhone Pro Max', widthMm: 77.6, heightMm: 163.0 },
  { label: 'Galaxy S24 / S25', widthMm: 70.6, heightMm: 147.0 },
  { label: 'Galaxy S24 Ultra', widthMm: 79.0, heightMm: 162.3 },
  { label: 'Universal 6.5"', widthMm: 75.0, heightMm: 162.0 },
  { label: 'Universal 6.7"', widthMm: 77.0, heightMm: 165.0 },
];

export function getSheetDimensionsMm(
  paperSize: 'a4' | 'letter',
  orientation: PageOrientation
): { width: number; height: number } {
  const base = PAPER_DIMENSIONS_MM[paperSize];
  return orientation === 'landscape'
    ? { width: base.height, height: base.width }
    : { width: base.width, height: base.height };
}

export function getPrintableBoundsMm(
  paperSize: 'a4' | 'letter',
  orientation: PageOrientation
): {
  marginXMm: number;
  marginYMm: number;
  printableWidthMm: number;
  printableHeightMm: number;
} {
  const sheet = getSheetDimensionsMm(paperSize, orientation);
  const marginXMm = sheet.width * M1005_MARGIN_X;
  const marginYMm = sheet.height * M1005_MARGIN_Y;
  return {
    marginXMm,
    marginYMm,
    printableWidthMm: sheet.width - marginXMm * 2,
    printableHeightMm: sheet.height - marginYMm * 2,
  };
}

export function getNUpGridSpec(nUp: NUpLayout, orientation: PageOrientation): {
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

export function normalizeDegrees(deg: number): number {
  let r = deg % 360;
  if (r > 180) r -= 360;
  if (r <= -180) r += 360;
  const rounded = Math.round(r * 10) / 10;
  return Math.abs(rounded) === 0 ? 0 : rounded;
}

export function clampCropRegion(crop?: CropRegion): CropRegion {
  if (!crop) return ZERO_CROP;
  const left = Math.max(0, Math.min(0.49, Number.isFinite(crop.left) ? crop.left : 0));
  const right = Math.max(0, Math.min(0.49, Number.isFinite(crop.right) ? crop.right : 0));
  const top = Math.max(0, Math.min(0.49, Number.isFinite(crop.top) ? crop.top : 0));
  const bottom = Math.max(0, Math.min(0.49, Number.isFinite(crop.bottom) ? crop.bottom : 0));
  // Guarantee at least 4% visible width and height
  const maxLR = 0.96;
  const maxTB = 0.96;
  const lrSum = left + right;
  const tbSum = top + bottom;
  const lrScale = lrSum > maxLR ? maxLR / lrSum : 1;
  const tbScale = tbSum > maxTB ? maxTB / tbSum : 1;
  return {
    left: left * lrScale,
    right: right * lrScale,
    top: top * tbScale,
    bottom: bottom * tbScale,
  };
}

export function hasActiveCrop(crop?: CropRegion): boolean {
  if (!crop) return false;
  return crop.top > 0.0005 || crop.bottom > 0.0005 || crop.left > 0.0005 || crop.right > 0.0005;
}

export function hasActiveMasks(item?: PlacedSheetItem | null): boolean {
  return Boolean(item?.masks && item.masks.length > 0);
}

/**
 * Computes normalized aspect ratio (normW / normH) so a placed item renders
 * with exact distortion-free physical proportions on the target sheet.
 */
export function computeNormAspect(
  srcW: number,
  srcH: number,
  sheetWmm: number,
  sheetHmm: number
): number {
  const safeSrcW = Math.max(1, srcW);
  const safeSrcH = Math.max(1, srcH);
  return (safeSrcW / safeSrcH) * (sheetHmm / sheetWmm);
}

export function getVisibleSourceDimensions(
  page: RenderedPagePreview,
  crop?: CropRegion
): { width: number; height: number } {
  const c = clampCropRegion(crop);
  const baseW = page.sourceWidth ?? page.width;
  const baseH = page.sourceHeight ?? page.height;
  return {
    width: Math.max(1, baseW * (1 - c.left - c.right)),
    height: Math.max(1, baseH * (1 - c.top - c.bottom)),
  };
}

/**
 * Applies a non-destructive crop region to an item while keeping its physical
 * aspect ratio proportional (never stretches or distorts the cropped result).
 */
export function applyCropToItem(
  item: PlacedSheetItem,
  page: RenderedPagePreview,
  nextCropRaw: CropRegion,
  sheetMm: { width: number; height: number }
): PlacedSheetItem {
  const nextCrop = clampCropRegion(nextCropRaw);
  const visible = getVisibleSourceDimensions(page, nextCrop);
  const nextNormAspect = computeNormAspect(
    visible.width,
    visible.height,
    sheetMm.width,
    sheetMm.height
  );

  // Keep physical center anchored; update height proportionally from width
  // unless height would grow larger than the previous box, in which case fit inside.
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  let nextW = item.width;
  let nextH = item.height;

  if (item.physicalSizeMode) {
    // In exact physical size mode, keep physical width unless aspect-locked height changes
    nextH = nextW / nextNormAspect;
  } else {
    const prevCrop = clampCropRegion(item.crop);
    const prevVisW = Math.max(0.04, 1 - prevCrop.left - prevCrop.right);
    const prevVisH = Math.max(0.04, 1 - prevCrop.top - prevCrop.bottom);
    const newVisW = Math.max(0.04, 1 - nextCrop.left - nextCrop.right);
    const newVisH = Math.max(0.04, 1 - nextCrop.top - nextCrop.bottom);
    nextW = Math.max(0.04, item.width * (newVisW / prevVisW));
    nextH = Math.max(0.04, item.height * (newVisH / prevVisH));
  }

  return {
    ...item,
    crop: hasActiveCrop(nextCrop) ? nextCrop : undefined,
    normAspect: nextNormAspect,
    x: cx - nextW / 2,
    y: cy - nextH / 2,
    width: nextW,
    height: nextH,
  };
}

/**
 * Generates initial normalized (0..1) placed items from an N-up preset,
 * preserving explicit scalePercent regardless of layout preset.
 */
export function buildNUpPlacedItems(
  pages: RenderedPagePreview[],
  selectedPageNumbers: number[] | null,
  options: Pick<PrintJobOptions, 'paperSize' | 'orientation' | 'nUp' | 'scalePercent'>
): PlacedSheetItem[] {
  const targetPages =
    selectedPageNumbers && selectedPageNumbers.length > 0
      ? pages.filter((p) => selectedPageNumbers.includes(p.pageNumber))
      : selectedPageNumbers && selectedPageNumbers.length === 0
      ? []
      : pages;

  if (targetPages.length === 0) {
    return [];
  }

  const sheetMm = getSheetDimensionsMm(options.paperSize, options.orientation);
  const grid = getNUpGridSpec(options.nUp, options.orientation);
  const perSheet = grid.perSheet;
  const printableW = 1 - M1005_MARGIN_X * 2;
  const printableH = 1 - M1005_MARGIN_Y * 2;
  const shortMm = Math.min(sheetMm.width, sheetMm.height);
  const gapMm = perSheet > 1 ? shortMm * 0.014 : 0;
  const gapX = gapMm / sheetMm.width;
  const gapY = gapMm / sheetMm.height;
  const cellW = (printableW - gapX * (grid.cols - 1)) / grid.cols;
  const cellH = (printableH - gapY * (grid.rows - 1)) / grid.rows;
  const userScale = Math.max(0.25, Math.min(2.0, options.scalePercent / 100));

  const items: PlacedSheetItem[] = [];

  targetPages.forEach((page, idx) => {
    const sheetIndex = Math.floor(idx / perSheet);
    const slotIdx = idx % perSheet;
    const col = slotIdx % grid.cols;
    const row = Math.floor(slotIdx / grid.cols);

    const cellX = M1005_MARGIN_X + col * (cellW + gapX);
    const cellY = M1005_MARGIN_Y + row * (cellH + gapY);

    const srcW = page.width;
    const srcH = page.height;
    const normAspect = computeNormAspect(srcW, srcH, sheetMm.width, sheetMm.height);

    let drawW = cellW;
    let drawH = drawW / normAspect;
    if (drawH > cellH) {
      drawH = cellH;
      drawW = drawH * normAspect;
    }

    drawW *= userScale;
    drawH *= userScale;

    const x = cellX + (cellW - drawW) / 2;
    const y = cellY + (cellH - drawH) / 2;

    items.push({
      id: `item-p${page.pageNumber}-${idx}`,
      sheetIndex,
      pageNumber: page.pageNumber,
      x,
      y,
      width: drawW,
      height: drawH,
      rotation: 0,
      zIndex: slotIdx + 1,
      normAspect,
      lockAspect: true,
    });
  });

  return items;
}

/**
 * Re-projects items onto a new paper size or orientation while preserving their
 * physical center, aspect ratio, crops/masks, and exact mm dimensions when locked.
 */
export function reprojectItemsForPaperChange(
  items: PlacedSheetItem[],
  prevPaperSize: 'a4' | 'letter',
  prevOrientation: PageOrientation,
  nextPaperSize: 'a4' | 'letter',
  nextOrientation: PageOrientation
): PlacedSheetItem[] {
  if (prevPaperSize === nextPaperSize && prevOrientation === nextOrientation) {
    return items;
  }

  const prevMm = getSheetDimensionsMm(prevPaperSize, prevOrientation);
  const nextMm = getSheetDimensionsMm(nextPaperSize, nextOrientation);

  return items.map((item) => {
    const physCx = (item.x + item.width / 2) * prevMm.width;
    const physCy = (item.y + item.height / 2) * prevMm.height;
    const physW = item.width * prevMm.width;
    const physH = item.height * prevMm.height;

    const cxRatio = physCx / prevMm.width;
    const cyRatio = physCy / prevMm.height;

    let targetPhysW = physW;
    let targetPhysH = physH;

    // Preserve exact physical mm size when physicalSizeMode is active!
    if (!item.physicalSizeMode) {
      const fitDown = Math.min(
        1,
        (nextMm.width * (1 - M1005_MARGIN_X * 2)) / Math.max(1, targetPhysW),
        (nextMm.height * (1 - M1005_MARGIN_Y * 2)) / Math.max(1, targetPhysH)
      );
      targetPhysW *= fitDown;
      targetPhysH *= fitDown;
    }

    const nextW = targetPhysW / nextMm.width;
    const nextH = targetPhysH / nextMm.height;
    const nextCx = item.physicalSizeMode
      ? Math.max(0.05, Math.min(0.95, cxRatio))
      : Math.max(nextW / 2, Math.min(1 - nextW / 2, cxRatio));
    const nextCy = item.physicalSizeMode
      ? Math.max(0.05, Math.min(0.95, cyRatio))
      : Math.max(nextH / 2, Math.min(1 - nextH / 2, cyRatio));

    return {
      ...item,
      x: nextCx - nextW / 2,
      y: nextCy - nextH / 2,
      width: nextW,
      height: nextH,
      normAspect: item.normAspect * (prevMm.width / prevMm.height) * (nextMm.height / nextMm.width),
    };
  });
}

/**
 * Reconciles manually arranged items when toggling pages in Custom page mode
 * without resetting existing manual placements, crops, masks, or physical sizes.
 */
export function reconcileItemsWithPageSelection(
  existingItems: PlacedSheetItem[],
  pages: RenderedPagePreview[],
  selectedPageNumbers: number[],
  options: Pick<PrintJobOptions, 'paperSize' | 'orientation'>,
  activeSheetIndex: number
): PlacedSheetItem[] {
  const selectedSet = new Set(selectedPageNumbers);
  const kept = existingItems.filter((item) => selectedSet.has(item.pageNumber));
  const keptPageNums = new Set(kept.map((item) => item.pageNumber));
  const missingPages = selectedPageNumbers.filter((num) => !keptPageNums.has(num));

  if (missingPages.length === 0) {
    return kept;
  }

  const sheetMm = getSheetDimensionsMm(options.paperSize, options.orientation);
  let maxZ = kept.reduce((acc, it) => Math.max(acc, it.zIndex), 0);
  const additions: PlacedSheetItem[] = [];

  missingPages.forEach((pageNum, idx) => {
    const page = pages.find((p) => p.pageNumber === pageNum);
    if (!page) return;
    const normAspect = computeNormAspect(page.width, page.height, sheetMm.width, sheetMm.height);
    const defaultW = Math.min(0.46, 0.46 * normAspect);
    const defaultH = defaultW / normAspect;
    const offset = (idx % 5) * 0.03;
    maxZ += 1;

    additions.push({
      id: `item-p${pageNum}-${Date.now()}-${idx}`,
      sheetIndex: Math.max(0, activeSheetIndex),
      pageNumber: pageNum,
      x: Math.min(1 - defaultW - M1005_MARGIN_X, 0.5 - defaultW / 2 + offset),
      y: Math.min(1 - defaultH - M1005_MARGIN_Y, 0.5 - defaultH / 2 + offset),
      width: defaultW,
      height: defaultH,
      rotation: 0,
      zIndex: maxZ,
      normAspect,
      lockAspect: true,
    });
  });

  return [...kept, ...additions];
}

/**
 * Rotates an item by +90° or -90° around its center without corrupting dimensions
 * or aspect ratio. Keeps the visual bounding box inside the sheet if it fits.
 */
export function rotateItemBy90(
  item: PlacedSheetItem,
  deltaDeg: 90 | -90,
  sheetMm: { width: number; height: number }
): PlacedSheetItem {
  const nextRotation = normalizeDegrees(item.rotation + deltaDeg);
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;

  const box = getRotatedBoundingBoxMm(
    { ...item, rotation: nextRotation },
    sheetMm
  );
  let nextCx = cx;
  let nextCy = cy;

  // Gently nudge center inside sheet if the rotated item still fits on the sheet
  const halfBoxW = box.widthMm / 2 / sheetMm.width;
  const halfBoxH = box.heightMm / 2 / sheetMm.height;
  if (box.widthMm <= sheetMm.width) {
    nextCx = Math.max(halfBoxW, Math.min(1 - halfBoxW, nextCx));
  }
  if (box.heightMm <= sheetMm.height) {
    nextCy = Math.max(halfBoxH, Math.min(1 - halfBoxH, nextCy));
  }

  return {
    ...item,
    rotation: nextRotation,
    x: nextCx - item.width / 2,
    y: nextCy - item.height / 2,
  };
}

/**
 * Computes the axis-aligned physical bounding box of a rotated item in mm.
 */
export function getRotatedBoundingBoxMm(
  item: PlacedSheetItem,
  sheetMm: { width: number; height: number }
): {
  minXMm: number;
  maxXMm: number;
  minYMm: number;
  maxYMm: number;
  widthMm: number;
  heightMm: number;
} {
  const wMm = item.width * sheetMm.width;
  const hMm = item.height * sheetMm.height;
  const cxMm = (item.x + item.width / 2) * sheetMm.width;
  const cyMm = (item.y + item.height / 2) * sheetMm.height;
  const rad = (item.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const boxW = wMm * cos + hMm * sin;
  const boxH = wMm * sin + hMm * cos;
  return {
    minXMm: cxMm - boxW / 2,
    maxXMm: cxMm + boxW / 2,
    minYMm: cyMm - boxH / 2,
    maxYMm: cyMm + boxH / 2,
    widthMm: boxW,
    heightMm: boxH,
  };
}

/**
 * Returns bleed/margin warnings if an item extends outside M1005 printable area
 * or outside the physical paper edges.
 */
export function getItemBleedWarning(
  item: PlacedSheetItem,
  sheetMm: { width: number; height: number }
): { exceedsSheet: boolean; exceedsMargin: boolean; message: string | null } {
  const marginXMm = sheetMm.width * M1005_MARGIN_X;
  const marginYMm = sheetMm.height * M1005_MARGIN_Y;
  const box = getRotatedBoundingBoxMm(item, sheetMm);
  const eps = 0.25;

  const exceedsSheet =
    box.minXMm < -eps ||
    box.minYMm < -eps ||
    box.maxXMm > sheetMm.width + eps ||
    box.maxYMm > sheetMm.height + eps;

  if (exceedsSheet) {
    return {
      exceedsSheet: true,
      exceedsMargin: true,
      message: 'Extends past sheet edge — content outside paper bounds will be clipped.',
    };
  }

  const exceedsMargin =
    box.minXMm < marginXMm - eps ||
    box.minYMm < marginYMm - eps ||
    box.maxXMm > sheetMm.width - marginXMm + eps ||
    box.maxYMm > sheetMm.height - marginYMm + eps;

  if (exceedsMargin) {
    return {
      exceedsSheet: false,
      exceedsMargin: true,
      message: 'Overlaps M1005 unprintable border (~3.8 mm margin). Move inside dashed box.',
    };
  }

  return { exceedsSheet: false, exceedsMargin: false, message: null };
}

/**
 * Fits an item to fill the printable sheet area cleanly while preserving its
 * rotation, crop, masks, and aspect ratio (when lockAspect is enabled).
 */
export function fitItemToSheet(
  item: PlacedSheetItem,
  sheetMm?: { width: number; height: number }
): PlacedSheetItem {
  const printableW = 1 - M1005_MARGIN_X * 2;
  const printableH = 1 - M1005_MARGIN_Y * 2;

  if (sheetMm && Math.abs(item.rotation) > 0.1) {
    const pWMm = sheetMm.width * printableW;
    const pHMm = sheetMm.height * printableH;
    const rad = (item.rotation * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));

    const curWMm = item.width * sheetMm.width;
    const curHMm = item.height * sheetMm.height;
    const rotBoxW = Math.max(1, curWMm * cos + curHMm * sin);
    const rotBoxH = Math.max(1, curWMm * sin + curHMm * cos);
    const factor = Math.min(pWMm / rotBoxW, pHMm / rotBoxH);

    const nextW = (curWMm * factor) / sheetMm.width;
    const nextH = (curHMm * factor) / sheetMm.height;
    return {
      ...item,
      x: 0.5 - nextW / 2,
      y: 0.5 - nextH / 2,
      width: nextW,
      height: nextH,
      physicalSizeMode: false,
    };
  }

  let nextW = printableW;
  let nextH = printableH;

  if (item.lockAspect) {
    nextW = printableW;
    nextH = nextW / item.normAspect;
    if (nextH > printableH) {
      nextH = printableH;
      nextW = nextH * item.normAspect;
    }
  }

  return {
    ...item,
    x: (1 - nextW) / 2,
    y: (1 - nextH) / 2,
    width: nextW,
    height: nextH,
    physicalSizeMode: false,
  };
}

/**
 * Sets exact physical width & height in millimeters on a placed item while
 * strictly enforcing aspect ratio lock when enabled.
 */
export function setItemPhysicalSize(
  item: PlacedSheetItem,
  nextWidthMm: number,
  nextHeightMm: number,
  changedAxis: 'width' | 'height' | 'both',
  sheetMm: { width: number; height: number }
): PlacedSheetItem {
  const safeW = Math.max(5, Math.min(500, Number.isFinite(nextWidthMm) ? nextWidthMm : item.width * sheetMm.width));
  const safeH = Math.max(5, Math.min(500, Number.isFinite(nextHeightMm) ? nextHeightMm : item.height * sheetMm.height));

  const physAspect = (item.width * sheetMm.width) / Math.max(0.1, item.height * sheetMm.height);
  let targetW = safeW;
  let targetH = safeH;

  if (item.lockAspect && changedAxis !== 'both') {
    if (changedAxis === 'width') {
      targetH = targetW / physAspect;
    } else {
      targetW = targetH * physAspect;
    }
  }

  const nextW = targetW / sheetMm.width;
  const nextH = targetH / sheetMm.height;
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;

  return {
    ...item,
    x: cx - nextW / 2,
    y: cy - nextH / 2,
    width: nextW,
    height: nextH,
    normAspect: nextW / Math.max(0.0001, nextH),
    physicalSizeMode: true,
  };
}

/**
 * Uniformly scales items relative to a baseline multiplier without resetting manual positions,
 * crops, masks, or exact physicalSizeMode items (e.g. phone covers stay exact mm!).
 */
export function applyUniformScaleRatio(
  items: PlacedSheetItem[],
  ratio: number
): PlacedSheetItem[] {
  if (!Number.isFinite(ratio) || ratio <= 0 || Math.abs(ratio - 1) < 0.0005) {
    return items;
  }
  return items.map((item) => {
    if (item.physicalSizeMode) {
      return item;
    }
    const cx = item.x + item.width / 2;
    const cy = item.y + item.height / 2;
    const nextW = Math.max(0.03, Math.min(3, item.width * ratio));
    const nextH = Math.max(0.03, Math.min(3, item.height * ratio));
    return {
      ...item,
      x: cx - nextW / 2,
      y: cy - nextH / 2,
      width: nextW,
      height: nextH,
    };
  });
}

/**
 * Computes manual Duplex / Two-Sided print order for HP LaserJet M1005.
 * - 'off': normal order [0, 1, 2, ...]
 * - 'odd': Front sides (1-based odd: sheets 1, 3, 5, ...) ascending
 * - 'even': Back sides (1-based even: sheets 2, 4, 6, ...) reversed so re-inserted stack aligns cleanly
 */
export function buildDuplexSheetOrder(
  sheetIndices: number[],
  duplexMode: DuplexMode,
  duplexFlipEdge: DuplexFlipEdge,
  duplexRotateEven180: boolean
): Array<{
  sheetIndex: number;
  sheetNumber: number; // 1-based original sheet number
  side: 'front' | 'back';
  rotate180: boolean;
}> {
  if (duplexMode === 'off') {
    return sheetIndices.map((sheetIndex, i) => ({
      sheetIndex,
      sheetNumber: i + 1,
      side: 'front',
      rotate180: false,
    }));
  }

  if (duplexMode === 'odd') {
    return sheetIndices
      .map((sheetIndex, i) => ({ sheetIndex, sheetNumber: i + 1 }))
      .filter((entry) => entry.sheetNumber % 2 === 1)
      .map((entry) => ({
        ...entry,
        side: 'front' as const,
        rotate180: false,
      }));
  }

  // Even (Back) pages in reverse order so top-of-stack aligns cleanly on manual re-feed
  const evenEntries = sheetIndices
    .map((sheetIndex, i) => ({ sheetIndex, sheetNumber: i + 1 }))
    .filter((entry) => entry.sheetNumber % 2 === 0)
    .reverse();

  return evenEntries.map((entry) => ({
    ...entry,
    side: 'back' as const,
    rotate180: duplexRotateEven180 || (duplexFlipEdge === 'short' && duplexRotateEven180),
  }));
}

/**
 * Computes snapped position and active visual alignment guides while dragging an item.
 */
export function computeSnapMove(
  candidateX: number,
  candidateY: number,
  width: number,
  height: number,
  siblings: PlacedSheetItem[],
  sheetWmm: number,
  sheetHmm: number,
  thresholdNormX: number,
  thresholdNormY: number,
  snapToGridMm = 10
): { x: number; y: number; guides: SnapGuide[] } {
  const guides: SnapGuide[] = [];
  let x = candidateX;
  let y = candidateY;

  const xTargets: Array<{ value: number; kind: SnapGuide['kind'] }> = [
    { value: 0, kind: 'edge' },
    { value: M1005_MARGIN_X, kind: 'margin' },
    { value: 0.5, kind: 'center' },
    { value: 1 - M1005_MARGIN_X, kind: 'margin' },
    { value: 1, kind: 'edge' },
  ];
  const yTargets: Array<{ value: number; kind: SnapGuide['kind'] }> = [
    { value: 0, kind: 'edge' },
    { value: M1005_MARGIN_Y, kind: 'margin' },
    { value: 0.5, kind: 'center' },
    { value: 1 - M1005_MARGIN_Y, kind: 'margin' },
    { value: 1, kind: 'edge' },
  ];

  for (const sib of siblings) {
    xTargets.push(
      { value: sib.x, kind: 'item' },
      { value: sib.x + sib.width / 2, kind: 'item' },
      { value: sib.x + sib.width, kind: 'item' }
    );
    yTargets.push(
      { value: sib.y, kind: 'item' },
      { value: sib.y + sib.height / 2, kind: 'item' },
      { value: sib.y + sib.height, kind: 'item' }
    );
  }

  let bestDx = thresholdNormX;
  let matchedX: { nextX: number; guide: SnapGuide } | null = null;
  const xAnchors = [0, width / 2, width];

  for (const target of xTargets) {
    for (const anchor of xAnchors) {
      const dist = Math.abs(candidateX + anchor - target.value);
      if (dist < bestDx) {
        bestDx = dist;
        matchedX = {
          nextX: target.value - anchor,
          guide: { axis: 'x', position: target.value, kind: target.kind },
        };
      }
    }
  }

  if (matchedX) {
    x = matchedX.nextX;
    guides.push(matchedX.guide);
  } else if (snapToGridMm > 0) {
    const stepX = snapToGridMm / sheetWmm;
    const snapped = Math.round(candidateX / stepX) * stepX;
    if (Math.abs(snapped - candidateX) < thresholdNormX * 0.65) {
      x = snapped;
    }
  }

  let bestDy = thresholdNormY;
  let matchedY: { nextY: number; guide: SnapGuide } | null = null;
  const yAnchors = [0, height / 2, height];

  for (const target of yTargets) {
    for (const anchor of yAnchors) {
      const dist = Math.abs(candidateY + anchor - target.value);
      if (dist < bestDy) {
        bestDy = dist;
        matchedY = {
          nextY: target.value - anchor,
          guide: { axis: 'y', position: target.value, kind: target.kind },
        };
      }
    }
  }

  if (matchedY) {
    y = matchedY.nextY;
    guides.push(matchedY.guide);
  } else if (snapToGridMm > 0) {
    const stepY = snapToGridMm / sheetHmm;
    const snapped = Math.round(candidateY / stepY) * stepY;
    if (Math.abs(snapped - candidateY) < thresholdNormY * 0.65) {
      y = snapped;
    }
  }

  return { x, y, guides };
}

/**
 * Returns sorted unique sheet indices present in the layout items.
 */
export function getLayoutSheetIndices(items: PlacedSheetItem[]): number[] {
  const set = new Set<number>();
  for (const item of items) {
    set.add(item.sheetIndex);
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Helper to snap rotation angle to clean cardinal/45-degree increments when snapping is on.
 */
export function snapRotationAngle(rawDegrees: number, threshold = 4): number {
  const norm = normalizeDegrees(rawDegrees);
  const targets = [-180, -135, -90, -45, 0, 45, 90, 135, 180];
  for (const t of targets) {
    if (Math.abs(norm - t) <= threshold) {
      return t === -180 ? 180 : t;
    }
  }
  return norm;
}

/**
 * Formats a normalized coordinate/dimension into millimeters for UI readout.
 */
export function formatMm(normVal: number, totalMm: number): string {
  return (normVal * totalMm).toFixed(1);
}
