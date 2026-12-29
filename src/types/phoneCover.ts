export type PhoneCoverPresetId = 'redmi-12-5g-case' | 'redmi-12-5g-skin' | 'custom';
export type PhoneCoverUnit = 'mm' | 'cm';
export type CameraCutoutStyle = 'dashed' | 'knockout' | 'none';
export type CoverRasterMode = 'lineart' | 'photo';
export type CoverFitMode = 'cover' | 'contain';
export type CameraShapeKind = 'circle' | 'rect';
export type CameraProfileMode = 'custom' | 'redmi-12-5g';
export type TestOutlineMode = 'half' | 'full';

export interface PhoneCoverPreset {
  id: PhoneCoverPresetId;
  label: string;
  shortLabel: string;
  subtitle: string;
  widthMm: number;
  heightMm: number;
  cornerRadiusMm: number;
  hasRedmiCamera: boolean;
}

export interface DisplaySizePreset {
  label: string;
  note: string;
  widthMm: number;
  heightMm: number;
  cornerRadiusMm: number;
}

export interface SavedCustomPhoneSize {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  cornerRadiusMm: number;
}

export interface CustomCameraShape {
  id: string;
  kind: CameraShapeKind;
  cxMm: number; // Center X measured from left edge of cover (mm)
  cyMm: number; // Center Y measured from top edge of cover (mm)
  widthMm: number; // Diameter for 'circle', width for 'rect'
  heightMm: number; // Diameter for 'circle', height for 'rect'
  radiusMm: number; // Corner radius for 'rect' (ignored for 'circle')
}

export interface CameraCutoutConfig {
  enabled: boolean;
  profileMode: CameraProfileMode;
  style: CameraCutoutStyle;
  topOffsetMm: number; // Top edge of cover to center of upper main lens ring
  leftOffsetMm: number; // Left edge of cover to center of main lens rings
  ringDiameterMm: number; // Outer diameter of the two main vertical lenses
  lensGapMm: number; // Center-to-center vertical distance between upper & lower lenses
  flashOffsetXMm: number; // Horizontal distance from main lens center to flash center
  flashOffsetYMm: number; // Vertical offset from upper lens center to flash center
  flashDiameterMm: number; // Diameter of smaller flash/sensor ring
  customShapes: CustomCameraShape[]; // Editable shapes used in 'custom' camera mode
}

export interface ArtworkCrop {
  top: number; // Normalized 0..0.48 trimmed from top edge
  bottom: number; // Normalized 0..0.48 trimmed from bottom edge
  left: number; // Normalized 0..0.48 trimmed from left edge
  right: number; // Normalized 0..0.48 trimmed from right edge
}

export interface CoverArtworkTransform {
  fitMode: CoverFitMode;
  zoom: number; // 0.25 .. 4.0 (1.0 = base fit)
  scaleX: number; // 0.25 .. 4.0 (independent horizontal stretch multiplier)
  scaleY: number; // 0.25 .. 4.0 (independent vertical stretch multiplier)
  skewXDeg: number; // -35 .. 35 (horizontal skew/shear)
  skewYDeg: number; // -35 .. 35 (vertical skew/shear)
  panXMm: number; // Horizontal pan offset inside locked cover frame (mm)
  panYMm: number; // Vertical pan offset inside locked cover frame (mm)
  rotationDeg: number; // -180 .. 180
  crop: ArtworkCrop; // Non-destructive source trim
}

export interface CoverToneSettings {
  rasterMode: CoverRasterMode;
  sharpen: number; // 0 .. 2.5 (Unsharp Mask amount)
  contrast: number; // 50 .. 200 (100 = neutral)
  gamma: number; // 0.4 .. 2.2 (1.0 = neutral)
  blackPoint: number; // 0 .. 120 (0 = neutral)
  whitePoint: number; // 135 .. 255 (255 = neutral)
  threshold: number; // 64 .. 220 (used in Crisp Line-Art mode)
  dpi: 300 | 600;
}

export interface PhoneCoverConfig {
  presetId: PhoneCoverPresetId;
  widthMm: number;
  heightMm: number;
  cornerRadiusMm: number;
  dimensionLocked: boolean;
  unit: PhoneCoverUnit;
  camera: CameraCutoutConfig;
  artwork: CoverArtworkTransform;
  tone: CoverToneSettings;
  showCalibrationRuler: boolean;
  showCropMarks: boolean;
  printOuterBorder: boolean;
  outlineMode: TestOutlineMode;
  outlineOffsetXMm: number;
  outlineOffsetYMm: number;
  outlineRotationDeg: number;
}
