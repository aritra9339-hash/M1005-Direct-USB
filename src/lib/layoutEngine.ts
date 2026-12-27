import type {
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

export function getSheetDimensionsMm(
  paperSize: 'a4' | 'letter',
  orientation: PageOrientation
): { width: number; height: number } {
  const base = PAPER_DIMENSIONS_MM[paperSize];
  return orientation === 'landscape'
    ? { width: base.height, height: base.width }
    : { width: base.width, height: base.height };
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
  return Math.round(r * 10) / 10;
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

/**
 * Generates initial normalized (0..1) placed items from an N-up preset.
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
  const userScale = Math.max(0.5, Math.min(1.5, options.scalePercent / 100));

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

    // Fit source proportions into the normalized cell rectangle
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
 * Re-projects manually positioned items onto a new paper size or orientation
 * while preserving their physical center and aspect ratio (no snap-back to N-up!).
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

    // Scale gently down only if item exceeds the new sheet bounds
    let targetPhysW = physW;
    let targetPhysH = physH;
    const fitDown = Math.min(
      1,
      (nextMm.width * (1 - M1005_MARGIN_X * 2)) / Math.max(1, targetPhysW),
      (nextMm.height * (1 - M1005_MARGIN_Y * 2)) / Math.max(1, targetPhysH)
    );
    targetPhysW *= fitDown;
    targetPhysH *= fitDown;

    const nextW = targetPhysW / nextMm.width;
    const nextH = targetPhysH / nextMm.height;
    const nextCx = Math.max(nextW / 2, Math.min(1 - nextW / 2, cxRatio));
    const nextCy = Math.max(nextH / 2, Math.min(1 - nextH / 2, cyRatio));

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
 * Reconciles manually arranged items when the user toggles pages in Custom page mode
 * without resetting existing manual placements.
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
 * Fits a single item to fill the printable sheet area cleanly.
 */
export function fitItemToSheet(item: PlacedSheetItem): PlacedSheetItem {
  const printableW = 1 - M1005_MARGIN_X * 2;
  const printableH = 1 - M1005_MARGIN_Y * 2;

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
    rotation: 0,
  };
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

  // Find closest X anchor (left, center, or right edge of dragged item)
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

  // Find closest Y anchor (top, center, or bottom edge of dragged item)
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
