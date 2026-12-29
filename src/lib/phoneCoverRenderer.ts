import type {
  ArtworkCrop,
  CameraCutoutConfig,
  CoverToneSettings,
  CustomCameraShape,
  DisplaySizePreset,
  PhoneCoverConfig,
  PhoneCoverPreset,
} from '../types/phoneCover';

// Exact physical A4 dimensions (mm)
export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;

export const ZERO_ARTWORK_CROP: ArtworkCrop = {
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
};

// Exact HP LaserJet M1005 MFP printable raster dimensions from src-tauri/src/pcl_printer.rs
// A4 4960x7016 @ 600 DPI minus 88px left/right & 84px top/bottom -> 4784x6848 (centered on A4)
// At 300 DPI: 2392x3424 (exact 2x2 downsample)
export function getM1005A4Geometry(dpi: 300 | 600): {
  widthPx: number;
  heightPx: number;
  pxPerMm: number;
  marginXMm: number;
  marginYMm: number;
} {
  const pxPerMm = dpi / 25.4;
  if (dpi <= 300) {
    const widthPx = 2392;
    const heightPx = 3424;
    return {
      widthPx,
      heightPx,
      pxPerMm,
      marginXMm: (A4_WIDTH_MM - widthPx / pxPerMm) / 2,
      marginYMm: (A4_HEIGHT_MM - heightPx / pxPerMm) / 2,
    };
  }
  const widthPx = 4784;
  const heightPx = 6848;
  return {
    widthPx,
    heightPx,
    pxPerMm,
    marginXMm: (A4_WIDTH_MM - widthPx / pxPerMm) / 2,
    marginYMm: (A4_HEIGHT_MM - heightPx / pxPerMm) / 2,
  };
}

export const PHONE_COVER_MAKER_PRESETS: PhoneCoverPreset[] = [
  {
    id: 'redmi-12-5g-case',
    label: 'Clear Insert',
    shortLabel: 'Clear Insert',
    subtitle: '75.0 × 168.6 mm',
    widthMm: 75.0,
    heightMm: 168.6,
    cornerRadiusMm: 9.0,
    hasRedmiCamera: true,
  },
  {
    id: 'redmi-12-5g-skin',
    label: 'Full Skin',
    shortLabel: 'Full Skin',
    subtitle: '76.28 × 168.60 mm',
    widthMm: 76.28,
    heightMm: 168.6,
    cornerRadiusMm: 9.5,
    hasRedmiCamera: true,
  },
  {
    id: 'custom',
    label: 'Custom',
    shortLabel: 'Custom',
    subtitle: 'Custom size',
    widthMm: 76.28,
    heightMm: 168.6,
    cornerRadiusMm: 9.0,
    hasRedmiCamera: false,
  },
];

export const DISPLAY_SIZE_HELPERS: DisplaySizePreset[] = [
  { label: '6.5"', note: '6.5"', widthMm: 75.0, heightMm: 162.0, cornerRadiusMm: 8.5 },
  { label: '6.7"', note: '6.7"', widthMm: 76.0, heightMm: 165.0, cornerRadiusMm: 9.0 },
  { label: '6.79"', note: '6.79"', widthMm: 76.28, heightMm: 168.6, cornerRadiusMm: 9.5 },
  { label: '6.9"', note: '6.9"', widthMm: 78.0, heightMm: 170.0, cornerRadiusMm: 9.5 },
];

// Accurate Redmi 12 5G top-left tri-ring frameless rear camera layout (mm from cover edges)
export const REDMI_12_5G_DEFAULT_CAMERA: CameraCutoutConfig = {
  enabled: true,
  profileMode: 'redmi-12-5g',
  style: 'dashed',
  topOffsetMm: 14,
  leftOffsetMm: 12.8,
  ringDiameterMm: 18,
  lensGapMm: 21,
  flashOffsetXMm: 17,
  flashOffsetYMm: 11,
  flashDiameterMm: 14.8,
  customShapes: [],
};

export function createRedmiCustomCameraShapes(
  cam: Pick<
    CameraCutoutConfig,
    | 'leftOffsetMm'
    | 'topOffsetMm'
    | 'ringDiameterMm'
    | 'lensGapMm'
    | 'flashOffsetXMm'
    | 'flashOffsetYMm'
    | 'flashDiameterMm'
  > = REDMI_12_5G_DEFAULT_CAMERA
): CustomCameraShape[] {
  return [
    {
      id: 'cam-upper',
      kind: 'circle',
      cxMm: cam.leftOffsetMm,
      cyMm: cam.topOffsetMm,
      widthMm: cam.ringDiameterMm,
      heightMm: cam.ringDiameterMm,
      radiusMm: 0,
    },
    {
      id: 'cam-lower',
      kind: 'circle',
      cxMm: cam.leftOffsetMm,
      cyMm: cam.topOffsetMm + cam.lensGapMm,
      widthMm: cam.ringDiameterMm,
      heightMm: cam.ringDiameterMm,
      radiusMm: 0,
    },
    {
      id: 'cam-flash',
      kind: 'circle',
      cxMm: cam.leftOffsetMm + cam.flashOffsetXMm,
      cyMm: cam.topOffsetMm + cam.flashOffsetYMm,
      widthMm: cam.flashDiameterMm,
      heightMm: cam.flashDiameterMm,
      radiusMm: 0,
    },
  ];
}

export const DEFAULT_COVER_TONE: CoverToneSettings = {
  rasterMode: 'lineart',
  sharpen: 1.0,
  contrast: 120,
  gamma: 1.0,
  blackPoint: 18,
  whitePoint: 240,
  threshold: 142,
  dpi: 600,
};

export function createDefaultPhoneCoverConfig(): PhoneCoverConfig {
  return {
    presetId: 'redmi-12-5g-case',
    widthMm: 75.0,
    heightMm: 168.6,
    cornerRadiusMm: 9.0,
    dimensionLocked: false,
    unit: 'mm',
    camera: {
      ...REDMI_12_5G_DEFAULT_CAMERA,
      customShapes: createRedmiCustomCameraShapes(),
    },
    artwork: {
      fitMode: 'cover',
      zoom: 1,
      scaleX: 1,
      scaleY: 1,
      skewXDeg: 0,
      skewYDeg: 0,
      panXMm: 0,
      panYMm: 0,
      rotationDeg: 0,
      crop: { ...ZERO_ARTWORK_CROP },
    },
    tone: { ...DEFAULT_COVER_TONE },
    showCalibrationRuler: false,
    showCropMarks: true,
    printOuterBorder: true,
    outlineMode: 'half',
    outlineOffsetXMm: 0,
    outlineOffsetYMm: 0,
    outlineRotationDeg: 0,
  };
}

export function clampArtworkCrop(crop?: ArtworkCrop): ArtworkCrop {
  if (!crop) return ZERO_ARTWORK_CROP;
  const top = Math.max(0, Math.min(0.48, Number.isFinite(crop.top) ? crop.top : 0));
  const bottom = Math.max(0, Math.min(0.48, Number.isFinite(crop.bottom) ? crop.bottom : 0));
  const left = Math.max(0, Math.min(0.48, Number.isFinite(crop.left) ? crop.left : 0));
  const right = Math.max(0, Math.min(0.48, Number.isFinite(crop.right) ? crop.right : 0));
  const lrSum = left + right;
  const tbSum = top + bottom;
  const lrScale = lrSum > 0.94 ? 0.94 / lrSum : 1;
  const tbScale = tbSum > 0.94 ? 0.94 / tbSum : 1;
  return {
    left: left * lrScale,
    right: right * lrScale,
    top: top * tbScale,
    bottom: bottom * tbScale,
  };
}

export function hasActiveArtworkCrop(crop?: ArtworkCrop): boolean {
  if (!crop) return false;
  return crop.top > 0.002 || crop.bottom > 0.002 || crop.left > 0.002 || crop.right > 0.002;
}

/**
 * Computes the artwork's placed bounding box in A4 sheet millimeters (centered on the cover frame
 * plus pan offset), shared by canvas rendering and the interactive on-canvas drag/stretch handles.
 */
export function getCoverArtworkRectMm(
  artworkImg: HTMLImageElement,
  config: Pick<PhoneCoverConfig, 'widthMm' | 'heightMm' | 'artwork'>
): {
  coverLeftMm: number;
  coverTopMm: number;
  cxMm: number;
  cyMm: number;
  widthMm: number;
  heightMm: number;
  baseWidthMm: number;
  baseHeightMm: number;
} {
  const coverLeftMm = (A4_WIDTH_MM - config.widthMm) / 2;
  const coverTopMm = (A4_HEIGHT_MM - config.heightMm) / 2;
  const crop = clampArtworkCrop(config.artwork.crop);
  const sw = Math.max(2, artworkImg.naturalWidth * (1 - crop.left - crop.right));
  const sh = Math.max(2, artworkImg.naturalHeight * (1 - crop.top - crop.bottom));

  const baseScale =
    config.artwork.fitMode === 'cover'
      ? Math.max(config.widthMm / sw, config.heightMm / sh)
      : Math.min(config.widthMm / sw, config.heightMm / sh);

  const zoom = Math.max(0.25, Math.min(4.0, config.artwork.zoom));
  const scaleX = Math.max(0.25, Math.min(4.0, config.artwork.scaleX ?? 1));
  const scaleY = Math.max(0.25, Math.min(4.0, config.artwork.scaleY ?? 1));

  const baseWidthMm = sw * baseScale;
  const baseHeightMm = sh * baseScale;
  return {
    coverLeftMm,
    coverTopMm,
    cxMm: coverLeftMm + config.widthMm / 2 + config.artwork.panXMm,
    cyMm: coverTopMm + config.heightMm / 2 + config.artwork.panYMm,
    widthMm: baseWidthMm * zoom * scaleX,
    heightMm: baseHeightMm * zoom * scaleY,
    baseWidthMm,
    baseHeightMm,
  };
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

/**
 * Returns the active camera cutout shapes in mm relative to the cover's top-left corner.
 * - For 'custom' camera mode: returns the user-editable circles/rectangles list.
 * - For 'redmi-12-5g' camera mode: returns the fixed 3-ring Redmi 12 5G rear layout.
 */
export function getActiveCameraShapes(
  config: Pick<PhoneCoverConfig, 'camera'>
): CustomCameraShape[] {
  if (config.camera.profileMode === 'custom') {
    return config.camera.customShapes;
  }
  return createRedmiCustomCameraShapes(config.camera);
}

/**
 * Applies high-precision grayscale, Black/White-Point levels, Gamma, Contrast,
 * Unsharp Mask edge sharpening, and Crisp Line-Art vs Smooth Photo rasterization.
 */
function applySharpCoverProcessing(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  tone: CoverToneSettings
): void {
  if (width <= 0 || height <= 0) return;

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const totalPx = width * height;

  // Build tonal lookup table: Black Point / White Point -> Gamma -> Contrast
  const bp = Math.max(0, Math.min(180, tone.blackPoint));
  const wp = Math.max(bp + 10, Math.min(255, tone.whitePoint));
  const span = wp - bp;
  const invGamma = 1 / Math.max(0.25, tone.gamma);
  const contrastFactor = Math.max(0.2, tone.contrast / 100);
  const lut = new Uint8ClampedArray(256);

  for (let i = 0; i < 256; i++) {
    let v = (i - bp) / span;
    v = Math.max(0, Math.min(1, v));
    if (Math.abs(tone.gamma - 1) > 0.01) {
      v = Math.pow(v, invGamma);
    }
    if (tone.contrast !== 100) {
      v = (v - 0.5) * contrastFactor + 0.5;
    }
    lut[i] = Math.round(Math.max(0, Math.min(1, v)) * 255);
  }

  // Step 1: Luminance grayscale + tonal curve
  const gray = new Float32Array(totalPx);
  for (let i = 0, p = 0; i < totalPx; i++, p += 4) {
    const lum = Math.round(
      0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
    );
    gray[i] = lut[lum];
  }

  // Step 2: Fast separable Unsharp Mask (3x3 blur subtraction)
  let processed = gray;
  const sharpen = Math.max(0, Math.min(2.5, tone.sharpen));
  if (sharpen > 0.02 && width >= 3 && height >= 3) {
    const horiz = new Float32Array(totalPx);
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      horiz[rowOff] = (gray[rowOff] * 2 + gray[rowOff + 1]) / 3;
      for (let x = 1; x < width - 1; x++) {
        horiz[rowOff + x] =
          (gray[rowOff + x - 1] + gray[rowOff + x] * 2 + gray[rowOff + x + 1]) * 0.25;
      }
      horiz[rowOff + width - 1] =
        (gray[rowOff + width - 2] + gray[rowOff + width - 1] * 2) / 3;
    }

    processed = new Float32Array(totalPx);
    for (let x = 0; x < width; x++) {
      const bTop = (horiz[x] * 2 + horiz[width + x]) / 3;
      processed[x] = Math.max(0, Math.min(255, gray[x] + sharpen * (gray[x] - bTop)));

      for (let y = 1; y < height - 1; y++) {
        const idx = y * width + x;
        const blur =
          (horiz[idx - width] + horiz[idx] * 2 + horiz[idx + width]) * 0.25;
        const val = gray[idx] + sharpen * (gray[idx] - blur);
        processed[idx] = val < 0 ? 0 : val > 255 ? 255 : val;
      }

      const last = (height - 1) * width + x;
      const bBot = (horiz[last - width] + horiz[last] * 2) / 3;
      processed[last] = Math.max(
        0,
        Math.min(255, gray[last] + sharpen * (gray[last] - bBot))
      );
    }
  }

  // Step 3: Raster mode output
  if (tone.rasterMode === 'lineart') {
    const thresh = Math.max(32, Math.min(240, tone.threshold));
    for (let i = 0, p = 0; i < totalPx; i++, p += 4) {
      const out = processed[i] < thresh ? 0 : 255;
      data[p] = out;
      data[p + 1] = out;
      data[p + 2] = out;
      data[p + 3] = 255;
    }
  } else {
    for (let i = 0, p = 0; i < totalPx; i++, p += 4) {
      const out = Math.round(processed[i]);
      data[p] = out;
      data[p + 1] = out;
      data[p + 2] = out;
      data[p + 3] = 255;
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

/**
 * Draws a precision 10 mm calibration bar + 50 mm metric ruler directly in the A4 page margin.
 */
function drawCalibrationRuler(
  ctx: CanvasRenderingContext2D,
  pxPerMm: number,
  sheetWidthPx: number,
  sheetHeightPx: number,
  coverBottomY: number,
  presetLabel: string,
  coverWidthMm: number,
  coverHeightMm: number,
  isTestOutline: boolean,
  dpi: 300 | 600
): void {
  const rulerLenMm = 50;
  const rulerLenPx = rulerLenMm * pxPerMm;
  const startX = (sheetWidthPx - rulerLenPx) / 2;
  const availableBelowMm = (sheetHeightPx - coverBottomY) / pxPerMm;
  const yMm = availableBelowMm >= 28 ? coverBottomY / pxPerMm + 14 : sheetHeightPx / pxPerMm - 16;
  const baselineY = yMm * pxPerMm;

  ctx.save();
  ctx.strokeStyle = isTestOutline ? '#3f3f46' : '#18181b';
  ctx.fillStyle = isTestOutline ? '#3f3f46' : '#18181b';
  ctx.lineWidth = Math.max(1, 0.22 * pxPerMm);

  ctx.beginPath();
  ctx.moveTo(startX, baselineY);
  ctx.lineTo(startX + rulerLenPx, baselineY);
  ctx.stroke();

  const barH = 1.6 * pxPerMm;
  ctx.fillRect(startX, baselineY - barH - 0.35 * pxPerMm, 10 * pxPerMm, barH);

  const fontSize = Math.max(8, 2.35 * pxPerMm);
  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  for (let mm = 0; mm <= rulerLenMm; mm++) {
    const x = startX + mm * pxPerMm;
    const isMajor = mm % 10 === 0;
    const isMid = mm % 5 === 0 && !isMajor;
    const tickH = isMajor ? 4.2 * pxPerMm : isMid ? 2.8 * pxPerMm : 1.6 * pxPerMm;
    ctx.beginPath();
    ctx.moveTo(x, baselineY);
    ctx.lineTo(x, baselineY + tickH);
    ctx.stroke();

    if (isMajor) {
      ctx.fillText(`${mm}`, x, baselineY + 4.8 * pxPerMm);
    }
  }

  const smallFont = Math.max(7.5, 2.1 * pxPerMm);
  ctx.font = `600 ${smallFont}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText('10 mm', startX, baselineY - barH - 1.1 * pxPerMm);

  ctx.textAlign = 'right';
  ctx.font = `500 ${smallFont}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.fillText('1:1', startX + rulerLenPx, baselineY - barH - 1.1 * pxPerMm);

  const topMetaY = Math.max(6 * pxPerMm, 12 * pxPerMm);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.max(8, 2.3 * pxPerMm)}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.fillStyle = '#52525b';
  const modeTag = isTestOutline ? 'OUTLINE' : presetLabel.toUpperCase();
  ctx.fillText(
    `${modeTag}  ·  ${coverWidthMm.toFixed(1)} × ${coverHeightMm.toFixed(1)} mm  ·  ${dpi} DPI`,
    sheetWidthPx / 2,
    topMetaY
  );

  ctx.restore();
}

function drawCropMarks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  pxPerMm: number
): void {
  const offset = 2.5 * pxPerMm;
  const len = 6.0 * pxPerMm;
  ctx.save();
  ctx.strokeStyle = '#52525b';
  ctx.lineWidth = Math.max(1, 0.18 * pxPerMm);

  const corners = [
    { cx: x, cy: y, sx: -1, sy: -1 },
    { cx: x + w, cy: y, sx: 1, sy: -1 },
    { cx: x, cy: y + h, sx: -1, sy: 1 },
    { cx: x + w, cy: y + h, sx: 1, sy: 1 },
  ];

  for (const c of corners) {
    ctx.beginPath();
    ctx.moveTo(c.cx + c.sx * offset, c.cy);
    ctx.lineTo(c.cx + c.sx * (offset + len), c.cy);
    ctx.moveTo(c.cx, c.cy + c.sy * offset);
    ctx.lineTo(c.cx, c.cy + c.sy * (offset + len));
    ctx.stroke();
  }

  const midX = x + w / 2;
  const midY = y + h / 2;
  const midLen = 3.0 * pxPerMm;
  ctx.beginPath();
  ctx.moveTo(midX, y - offset);
  ctx.lineTo(midX, y - offset - midLen);
  ctx.moveTo(midX, y + h + offset);
  ctx.lineTo(midX, y + h + offset + midLen);
  ctx.moveTo(x - offset, midY);
  ctx.lineTo(x - offset - midLen, midY);
  ctx.moveTo(x + w + offset, midY);
  ctx.lineTo(x + w + offset + midLen, midY);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws a minimal top-edge registration strip strictly above/along the top corners of the phone
 * so camera cutouts can be aligned accurately without printing the lower phone body.
 */
function drawTopCameraRegistration(
  ctx: CanvasRenderingContext2D,
  coverX: number,
  coverY: number,
  coverW: number,
  coverR: number,
  pxPerMm: number,
  coverWidthMm: number
): void {
  const radius = Math.max(0, Math.min(coverR, coverW / 2));
  const stubBottomY = coverY + Math.max(radius + 3 * pxPerMm, 10 * pxPerMm);
  const tickLen = 4.0 * pxPerMm;
  const cornerGap = 1.5 * pxPerMm;

  ctx.save();
  ctx.strokeStyle = '#18181b';
  ctx.fillStyle = '#3f3f46';
  ctx.lineWidth = Math.max(1, 0.28 * pxPerMm);

  // Top edge arc + minimal left/right side stubs (no lower body outline)
  ctx.beginPath();
  ctx.moveTo(coverX, stubBottomY);
  ctx.lineTo(coverX, coverY + radius);
  if (radius > 0) {
    ctx.arcTo(coverX, coverY, coverX + radius, coverY, radius);
  }
  ctx.lineTo(coverX + coverW - radius, coverY);
  if (radius > 0) {
    ctx.arcTo(coverX + coverW, coverY, coverX + coverW, coverY + radius, radius);
  }
  ctx.lineTo(coverX + coverW, stubBottomY);
  ctx.stroke();

  // Hairline top-left & top-right corner reference ticks + top center notch
  ctx.lineWidth = Math.max(1, 0.18 * pxPerMm);
  ctx.strokeStyle = '#52525b';
  ctx.beginPath();
  // Top-left bounding corner
  ctx.moveTo(coverX - cornerGap - tickLen, coverY);
  ctx.lineTo(coverX - cornerGap, coverY);
  ctx.moveTo(coverX, coverY - cornerGap - tickLen);
  ctx.lineTo(coverX, coverY - cornerGap);
  // Top-right bounding corner
  ctx.moveTo(coverX + coverW + cornerGap, coverY);
  ctx.lineTo(coverX + coverW + cornerGap + tickLen, coverY);
  ctx.moveTo(coverX + coverW, coverY - cornerGap - tickLen);
  ctx.lineTo(coverX + coverW, coverY - cornerGap);
  // Center top edge tick
  const midX = coverX + coverW / 2;
  ctx.moveTo(midX, coverY);
  ctx.lineTo(midX, coverY - 2.6 * pxPerMm);
  ctx.stroke();

  // Minimal 10 mm reference line + width label strictly above the top edge
  const refY = coverY - 5.2 * pxPerMm;
  const barLen = 10 * pxPerMm;
  const barStartX = coverX + Math.max(0, radius * 0.2);
  ctx.strokeStyle = '#27272a';
  ctx.lineWidth = Math.max(1, 0.2 * pxPerMm);
  ctx.beginPath();
  ctx.moveTo(barStartX, refY);
  ctx.lineTo(barStartX + barLen, refY);
  ctx.moveTo(barStartX, refY - 1.2 * pxPerMm);
  ctx.lineTo(barStartX, refY + 1.2 * pxPerMm);
  ctx.moveTo(barStartX + barLen, refY - 1.2 * pxPerMm);
  ctx.lineTo(barStartX + barLen, refY + 1.2 * pxPerMm);
  ctx.stroke();

  const fontSize = Math.max(7.5, 2.05 * pxPerMm);
  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('10 mm', barStartX + barLen + 1.6 * pxPerMm, refY);

  ctx.textAlign = 'right';
  ctx.fillText(
    `TOP · ${coverWidthMm.toFixed(1)} mm`,
    coverX + coverW - Math.max(0, radius * 0.2),
    refY
  );

  ctx.restore();
}

/**
 * Computes the Test Outline bounding box in A4 sheet millimeters, accounting for
 * `half` (top registration + camera cluster) vs `full` (entire phone body) mode
 * and user X/Y offset clamped safely within A4 paper margins.
 */
export function getOutlineBoundsMm(
  config: Pick<
    PhoneCoverConfig,
    'widthMm' | 'heightMm' | 'camera' | 'outlineMode' | 'outlineOffsetXMm' | 'outlineOffsetYMm'
  >,
  sheetWidthMm = A4_WIDTH_MM,
  sheetHeightMm = A4_HEIGHT_MM
): {
  coverXMm: number;
  coverYMm: number;
  boxXMm: number;
  boxYMm: number;
  boxWMm: number;
  boxHMm: number;
  clampedOffsetXMm: number;
  clampedOffsetYMm: number;
} {
  const padSideMm = 6;
  const padTopMm = 9;
  const baseCoverX = (sheetWidthMm - config.widthMm) / 2;
  const baseCoverY = (sheetHeightMm - config.heightMm) / 2;

  let outlineContentBottomMm = config.heightMm;
  if (config.outlineMode === 'half') {
    const shapes = getActiveCameraShapes(config);
    let maxCamBottom = 18;
    for (const s of shapes) {
      const bottom = s.cyMm + (s.kind === 'circle' ? s.widthMm / 2 : s.heightMm / 2);
      if (bottom > maxCamBottom) maxCamBottom = bottom;
    }
    outlineContentBottomMm = Math.min(config.heightMm, Math.max(24, maxCamBottom + 6));
  }

  // Relax edge clamping so multiple outlines can be tucked right into any A4 corner/edge
  const edgeAllowanceMm = 10;
  const minX = -edgeAllowanceMm - baseCoverX;
  const maxX = sheetWidthMm - config.widthMm + edgeAllowanceMm - baseCoverX;
  const minY = -edgeAllowanceMm - baseCoverY;
  const maxY = sheetHeightMm - outlineContentBottomMm + edgeAllowanceMm - baseCoverY;

  const clampedOffsetXMm = Math.max(minX, Math.min(maxX, config.outlineOffsetXMm ?? 0));
  const clampedOffsetYMm = Math.max(minY, Math.min(maxY, config.outlineOffsetYMm ?? 0));

  const coverXMm = baseCoverX + clampedOffsetXMm;
  const coverYMm = baseCoverY + clampedOffsetYMm;

  return {
    coverXMm,
    coverYMm,
    boxXMm: coverXMm - padSideMm,
    boxYMm: coverYMm - padTopMm,
    boxWMm: config.widthMm + padSideMm * 2,
    boxHMm: outlineContentBottomMm + padTopMm,
    clampedOffsetXMm,
    clampedOffsetYMm,
  };
}

function traceCameraShapePath(
  ctx: CanvasRenderingContext2D,
  coverX: number,
  coverY: number,
  pxPerMm: number,
  shape: CustomCameraShape
): { cx: number; cy: number; x: number; y: number; w: number; h: number } {
  const cx = coverX + shape.cxMm * pxPerMm;
  const cy = coverY + shape.cyMm * pxPerMm;
  if (shape.kind === 'circle') {
    const r = Math.max(1.0, shape.widthMm / 2) * pxPerMm;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    return { cx, cy, x: cx - r, y: cy - r, w: r * 2, h: r * 2 };
  }
  const w = Math.max(4, shape.widthMm) * pxPerMm;
  const h = Math.max(4, shape.heightMm) * pxPerMm;
  const x = cx - w / 2;
  const y = cy - h / 2;
  const r = Math.max(0, Math.min(shape.radiusMm, Math.min(shape.widthMm, shape.heightMm) / 2)) * pxPerMm;
  roundedRectPath(ctx, x, y, w, h, r);
  return { cx, cy, x, y, w, h };
}

function drawCameraCutouts(
  ctx: CanvasRenderingContext2D,
  coverX: number,
  coverY: number,
  pxPerMm: number,
  config: PhoneCoverConfig,
  isTestOutline: boolean,
  selectedShapeId?: string | null,
  showSelectionChrome = false
): void {
  const { camera } = config;
  if (!camera.enabled || (camera.style === 'none' && !isTestOutline)) {
    return;
  }

  const shapes = getActiveCameraShapes(config);
  ctx.save();

  for (const shape of shapes) {
    const bounds = traceCameraShapePath(ctx, coverX, coverY, pxPerMm, shape);

    if (isTestOutline) {
      ctx.setLineDash([1.6 * pxPerMm, 1.0 * pxPerMm]);
      ctx.strokeStyle = '#27272a';
      ctx.lineWidth = Math.max(1, 0.26 * pxPerMm);
      ctx.stroke();
      ctx.setLineDash([]);

      const ch = 1.4 * pxPerMm;
      ctx.beginPath();
      ctx.moveTo(bounds.cx - ch, bounds.cy);
      ctx.lineTo(bounds.cx + ch, bounds.cy);
      ctx.moveTo(bounds.cx, bounds.cy - ch);
      ctx.lineTo(bounds.cx, bounds.cy + ch);
      ctx.strokeStyle = '#71717a';
      ctx.lineWidth = Math.max(1, 0.16 * pxPerMm);
      ctx.stroke();
    } else if (camera.style === 'knockout') {
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.setLineDash([1.4 * pxPerMm, 1.0 * pxPerMm]);
      ctx.strokeStyle = '#52525b';
      ctx.lineWidth = Math.max(1, 0.2 * pxPerMm);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      // High-visibility dual-contrast thin dashed cut line
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = Math.max(1.5, 0.42 * pxPerMm);
      ctx.stroke();

      traceCameraShapePath(ctx, coverX, coverY, pxPerMm, shape);
      ctx.setLineDash([1.6 * pxPerMm, 1.0 * pxPerMm]);
      ctx.strokeStyle = '#09090b';
      ctx.lineWidth = Math.max(1, 0.22 * pxPerMm);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Preview-only subtle selection highlight & resize handle in Custom camera mode
    if (
      showSelectionChrome &&
      config.camera.profileMode === 'custom' &&
      selectedShapeId === shape.id
    ) {
      ctx.save();
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = Math.max(1.2, 0.32 * pxPerMm);
      ctx.setLineDash([1.2 * pxPerMm, 0.8 * pxPerMm]);
      ctx.strokeRect(bounds.x - 1, bounds.y - 1, bounds.w + 2, bounds.h + 2);
      ctx.setLineDash([]);

      // Bottom-right resize knob (preview-only)
      const hSize = Math.max(6, 2.2 * pxPerMm);
      const hx = bounds.x + bounds.w - hSize / 2 + 1;
      const hy = bounds.y + bounds.h - hSize / 2 + 1;
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(hx, hy, hSize, hSize);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(hx, hy, hSize, hSize);
      ctx.restore();
    }
  }

  ctx.restore();
}

/**
 * Renders the centered, exact-millimeter A4 phone back cover sheet onto a target canvas.
 * Used identically for live preview AND 300/600 DPI exact-mm direct printing.
 */
export function renderCoverSheetToCanvas(
  canvas: HTMLCanvasElement,
  artworkImg: HTMLImageElement | null,
  config: PhoneCoverConfig,
  options: {
    pxPerMm: number;
    sheetWidthPx: number;
    sheetHeightPx: number;
    testOutlineOnly?: boolean;
    includeCalibrationRuler?: boolean;
    showCameraInPreview?: boolean;
    selectedCameraShapeId?: string | null;
    showCameraSelectionChrome?: boolean;
    showOutlineDragChrome?: boolean;
  }
): void {
  const {
    pxPerMm,
    sheetWidthPx,
    sheetHeightPx,
    testOutlineOnly = false,
    includeCalibrationRuler = config.showCalibrationRuler,
    showCameraInPreview = true,
    selectedCameraShapeId = null,
    showCameraSelectionChrome = false,
    showOutlineDragChrome = false,
  } = options;

  canvas.width = Math.max(1, Math.round(sheetWidthPx));
  canvas.height = Math.max(1, Math.round(sheetHeightPx));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const sheetWidthMm = canvas.width / pxPerMm;
  const sheetHeightMm = canvas.height / pxPerMm;
  const coverW = config.widthMm * pxPerMm;
  const coverH = config.heightMm * pxPerMm;
  const coverR = config.cornerRadiusMm * pxPerMm;

  const outlineBounds = testOutlineOnly
    ? getOutlineBoundsMm(config, sheetWidthMm, sheetHeightMm)
    : null;
  const coverX = outlineBounds ? outlineBounds.coverXMm * pxPerMm : (canvas.width - coverW) / 2;
  const coverY = outlineBounds ? outlineBounds.coverYMm * pxPerMm : (canvas.height - coverH) / 2;

  const preset = PHONE_COVER_MAKER_PRESETS.find((p) => p.id === config.presetId);
  const presetLabel = preset ? preset.shortLabel : 'Custom';

  const outlineRotationDeg =
    testOutlineOnly && outlineBounds ? config.outlineRotationDeg ?? 0 : 0;
  const hasOutlineRotation =
    testOutlineOnly && outlineBounds && Math.abs(outlineRotationDeg) > 0.05;
  const outlinePivotX = outlineBounds
    ? (outlineBounds.boxXMm + outlineBounds.boxWMm / 2) * pxPerMm
    : 0;
  const outlinePivotY = outlineBounds
    ? (outlineBounds.boxYMm + outlineBounds.boxHMm / 2) * pxPerMm
    : 0;

  if (testOutlineOnly) {
    ctx.save();
    if (hasOutlineRotation) {
      ctx.translate(outlinePivotX, outlinePivotY);
      ctx.rotate((outlineRotationDeg * Math.PI) / 180);
      ctx.translate(-outlinePivotX, -outlinePivotY);
    }

    if (config.outlineMode === 'full') {
      // Full Body outline template (no artwork fill, saves toner while showing full phone body)
      ctx.save();
      roundedRectPath(ctx, coverX, coverY, coverW, coverH, coverR);
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = Math.max(1, 0.28 * pxPerMm);
      ctx.stroke();
      ctx.restore();
      drawCropMarks(ctx, coverX, coverY, coverW, coverH, pxPerMm);

      // Minimal 10 mm reference strip above top edge
      const refY = coverY - 5.2 * pxPerMm;
      const barLen = 10 * pxPerMm;
      const barStartX = coverX + Math.max(0, coverR * 0.2);
      ctx.save();
      ctx.strokeStyle = '#27272a';
      ctx.fillStyle = '#3f3f46';
      ctx.lineWidth = Math.max(1, 0.2 * pxPerMm);
      ctx.beginPath();
      ctx.moveTo(barStartX, refY);
      ctx.lineTo(barStartX + barLen, refY);
      ctx.moveTo(barStartX, refY - 1.2 * pxPerMm);
      ctx.lineTo(barStartX, refY + 1.2 * pxPerMm);
      ctx.moveTo(barStartX + barLen, refY - 1.2 * pxPerMm);
      ctx.lineTo(barStartX + barLen, refY + 1.2 * pxPerMm);
      ctx.stroke();
      const fontSize = Math.max(7.5, 2.05 * pxPerMm);
      ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText('10 mm', barStartX + barLen + 1.6 * pxPerMm, refY);
      ctx.textAlign = 'right';
      ctx.fillText(
        `FULL · ${config.widthMm.toFixed(1)}×${config.heightMm.toFixed(1)}`,
        coverX + coverW - Math.max(0, coverR * 0.2),
        refY
      );
      ctx.restore();
    } else {
      drawTopCameraRegistration(
        ctx,
        coverX,
        coverY,
        coverW,
        coverR,
        pxPerMm,
        config.widthMm
      );
    }

    if (showOutlineDragChrome && outlineBounds) {
      ctx.save();
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.55)';
      ctx.lineWidth = Math.max(1, 0.24 * pxPerMm);
      ctx.setLineDash([1.6 * pxPerMm, 1.2 * pxPerMm]);
      ctx.strokeRect(
        outlineBounds.boxXMm * pxPerMm,
        outlineBounds.boxYMm * pxPerMm,
        outlineBounds.boxWMm * pxPerMm,
        outlineBounds.boxHMm * pxPerMm
      );
      ctx.setLineDash([]);
      ctx.restore();
    }

    if (showCameraInPreview) {
      drawCameraCutouts(
        ctx,
        coverX,
        coverY,
        pxPerMm,
        config,
        true,
        selectedCameraShapeId,
        showCameraSelectionChrome
      );
    }

    ctx.restore();
    return;
  } else if (config.showCropMarks) {
    drawCropMarks(ctx, coverX, coverY, coverW, coverH, pxPerMm);
  }

  if (artworkImg && artworkImg.naturalWidth > 0 && artworkImg.naturalHeight > 0) {
    const bufW = Math.max(2, Math.round(coverW));
    const bufH = Math.max(2, Math.round(coverH));
    const artCanvas = document.createElement('canvas');
    artCanvas.width = bufW;
    artCanvas.height = bufH;
    const artCtx = artCanvas.getContext('2d');

    if (artCtx) {
      artCtx.fillStyle = '#ffffff';
      artCtx.fillRect(0, 0, bufW, bufH);
      artCtx.imageSmoothingEnabled = true;
      artCtx.imageSmoothingQuality = 'high';

      // Apply non-destructive user crop before fitting inside the locked cover frame
      const crop = clampArtworkCrop(config.artwork.crop);
      const sx = Math.floor(artworkImg.naturalWidth * crop.left);
      const sy = Math.floor(artworkImg.naturalHeight * crop.top);
      const sw = Math.max(2, Math.round(artworkImg.naturalWidth * (1 - crop.left - crop.right)));
      const sh = Math.max(2, Math.round(artworkImg.naturalHeight * (1 - crop.top - crop.bottom)));

      const baseScale =
        config.artwork.fitMode === 'cover'
          ? Math.max(bufW / sw, bufH / sh)
          : Math.min(bufW / sw, bufH / sh);
      const zoom = Math.max(0.25, Math.min(4.0, config.artwork.zoom));
      const scaleX = Math.max(0.25, Math.min(4.0, config.artwork.scaleX ?? 1));
      const scaleY = Math.max(0.25, Math.min(4.0, config.artwork.scaleY ?? 1));
      const drawW = sw * baseScale * zoom * scaleX;
      const drawH = sh * baseScale * zoom * scaleY;
      const skewX = Math.tan((Math.max(-35, Math.min(35, config.artwork.skewXDeg ?? 0)) * Math.PI) / 180);
      const skewY = Math.tan((Math.max(-35, Math.min(35, config.artwork.skewYDeg ?? 0)) * Math.PI) / 180);

      artCtx.save();
      artCtx.translate(
        bufW / 2 + config.artwork.panXMm * pxPerMm,
        bufH / 2 + config.artwork.panYMm * pxPerMm
      );
      if (Math.abs(config.artwork.rotationDeg) > 0.05) {
        artCtx.rotate((config.artwork.rotationDeg * Math.PI) / 180);
      }
      if (Math.abs(skewX) > 0.001 || Math.abs(skewY) > 0.001) {
        artCtx.transform(1, skewY, skewX, 1, 0, 0);
      }
      artCtx.drawImage(artworkImg, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
      artCtx.restore();

      applySharpCoverProcessing(artCtx, bufW, bufH, config.tone);

      ctx.save();
      roundedRectPath(ctx, coverX, coverY, coverW, coverH, coverR);
      ctx.clip();
      ctx.drawImage(artCanvas, coverX, coverY, coverW, coverH);
      ctx.restore();
    }

    if (config.printOuterBorder) {
      ctx.save();
      roundedRectPath(ctx, coverX, coverY, coverW, coverH, coverR);
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = Math.max(1, 0.22 * pxPerMm);
      ctx.stroke();
      ctx.restore();
    }
  } else {
    ctx.save();
    roundedRectPath(ctx, coverX, coverY, coverW, coverH, coverR);
    ctx.fillStyle = '#fafafa';
    ctx.fill();
    ctx.setLineDash([2.0 * pxPerMm, 1.4 * pxPerMm]);
    ctx.strokeStyle = '#a1a1aa';
    ctx.lineWidth = Math.max(1, 0.25 * pxPerMm);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  if (showCameraInPreview) {
    drawCameraCutouts(
      ctx,
      coverX,
      coverY,
      pxPerMm,
      config,
      testOutlineOnly,
      selectedCameraShapeId,
      showCameraSelectionChrome
    );
  }

  if (includeCalibrationRuler && !testOutlineOnly) {
    drawCalibrationRuler(
      ctx,
      pxPerMm,
      canvas.width,
      canvas.height,
      coverY + coverH,
      presetLabel,
      config.widthMm,
      config.heightMm,
      false,
      config.tone.dpi
    );
  }
}

/**
 * Generates an exact-resolution, lossless PNG matching the HP LaserJet M1005's native
 * A4 printable raster (`4784×6848` at 600 DPI, `2392×3424` at 300 DPI) so `src-tauri`
 * prints at true 1:1 physical millimeters with ZERO resizing or Triangle blur.
 */
export async function renderCoverPrintPng(
  artworkImg: HTMLImageElement | null,
  config: PhoneCoverConfig,
  testOutlineOnly = false
): Promise<{ pngBytes: Uint8Array; pngDataUrl: string; widthPx: number; heightPx: number }> {
  const geom = getM1005A4Geometry(config.tone.dpi);
  const canvas = document.createElement('canvas');

  renderCoverSheetToCanvas(canvas, artworkImg, config, {
    pxPerMm: geom.pxPerMm,
    sheetWidthPx: geom.widthPx,
    sheetHeightPx: geom.heightPx,
    testOutlineOnly,
    includeCalibrationRuler: testOutlineOnly ? false : config.showCalibrationRuler,
    showCameraInPreview: true,
    showCameraSelectionChrome: false,
  });

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Failed to encode Phone Back Cover PNG.'));
    }, 'image/png');
  });

  const buf = await blob.arrayBuffer();
  const pngBytes = new Uint8Array(buf);
  const pngDataUrl = canvas.toDataURL('image/png');
  return {
    pngBytes,
    pngDataUrl,
    widthPx: geom.widthPx,
    heightPx: geom.heightPx,
  };
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image file.'));
    img.src = src;
  });
}
