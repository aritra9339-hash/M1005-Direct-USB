import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Crop,
  ImagePlus,
  Lock,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  RotateCw,
  Ruler,
  Save,
  Scan,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Unlock,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  A4_HEIGHT_MM,
  A4_WIDTH_MM,
  DEFAULT_COVER_TONE,
  DISPLAY_SIZE_HELPERS,
  PHONE_COVER_MAKER_PRESETS,
  REDMI_12_5G_DEFAULT_CAMERA,
  ZERO_ARTWORK_CROP,
  clampArtworkCrop,
  createDefaultPhoneCoverConfig,
  createRedmiCustomCameraShapes,
  getActiveCameraShapes,
  getCoverArtworkRectMm,
  getOutlineBoundsMm,
  loadImageElement,
  renderCoverPrintPng,
  renderCoverSheetToCanvas,
} from '../lib/phoneCoverRenderer';
import { executePhoneCoverPrint } from '../lib/tauriBridge';
import type { PrintProgress, UsbDeviceStatus } from '../types/device';
import type {
  ArtworkCrop,
  CameraCutoutStyle,
  CameraProfileMode,
  CameraShapeKind,
  CoverFitMode,
  CoverRasterMode,
  CustomCameraShape,
  PhoneCoverConfig,
  PhoneCoverPresetId,
  PhoneCoverUnit,
  SavedCustomPhoneSize,
  TestOutlineMode,
} from '../types/phoneCover';

const CUSTOM_SIZES_STORAGE_KEY = 'm1005-custom-phone-sizes-v1';
const MY_REDMI_CAMERA_STORAGE_KEY = 'm1005-my-redmi-12-5g-camera-v2';
const OUTLINE_STATE_STORAGE_KEY = 'm1005-test-outline-pos-v1';

interface SavedOutlineState {
  outlineMode: TestOutlineMode;
  outlineOffsetXMm: number;
  outlineOffsetYMm: number;
  outlineRotationDeg: number;
}

function normalizeOutlineDeg(deg: number): number {
  const n = ((deg % 360) + 360) % 360;
  return Number((Math.abs(n - 360) < 0.05 ? 0 : n).toFixed(1));
}

function loadSavedOutlineState(): Partial<SavedOutlineState> {
  try {
    const raw = window.localStorage.getItem(OUTLINE_STATE_STORAGE_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return {};
    const out: Partial<SavedOutlineState> = {};
    if (p.outlineMode === 'half' || p.outlineMode === 'full') {
      out.outlineMode = p.outlineMode;
    }
    if (typeof p.outlineOffsetXMm === 'number' && Number.isFinite(p.outlineOffsetXMm)) {
      out.outlineOffsetXMm = Number(p.outlineOffsetXMm.toFixed(1));
    }
    if (typeof p.outlineOffsetYMm === 'number' && Number.isFinite(p.outlineOffsetYMm)) {
      out.outlineOffsetYMm = Number(p.outlineOffsetYMm.toFixed(1));
    }
    if (typeof p.outlineRotationDeg === 'number' && Number.isFinite(p.outlineRotationDeg)) {
      out.outlineRotationDeg = normalizeOutlineDeg(p.outlineRotationDeg);
    }
    return out;
  } catch {
    return {};
  }
}

interface RedmiCameraCalibration {
  topOffsetMm: number;
  leftOffsetMm: number;
  ringDiameterMm: number;
  lensGapMm: number;
  flashOffsetXMm: number;
  flashOffsetYMm: number;
  flashDiameterMm: number;
}

function pickRedmiCalibration(cam: RedmiCameraCalibration): RedmiCameraCalibration {
  return {
    topOffsetMm: Number(cam.topOffsetMm.toFixed(2)),
    leftOffsetMm: Number(cam.leftOffsetMm.toFixed(2)),
    ringDiameterMm: Number(cam.ringDiameterMm.toFixed(2)),
    lensGapMm: Number(cam.lensGapMm.toFixed(2)),
    flashOffsetXMm: Number(cam.flashOffsetXMm.toFixed(2)),
    flashOffsetYMm: Number(cam.flashOffsetYMm.toFixed(2)),
    flashDiameterMm: Number(cam.flashDiameterMm.toFixed(2)),
  };
}

function loadMyRedmiCamera(): RedmiCameraCalibration | null {
  try {
    const raw = window.localStorage.getItem(MY_REDMI_CAMERA_STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return null;
    const keys: Array<keyof RedmiCameraCalibration> = [
      'topOffsetMm',
      'leftOffsetMm',
      'ringDiameterMm',
      'lensGapMm',
      'flashOffsetXMm',
      'flashOffsetYMm',
      'flashDiameterMm',
    ];
    for (const k of keys) {
      if (typeof p[k] !== 'number' || !Number.isFinite(p[k])) return null;
    }
    return pickRedmiCalibration(p as RedmiCameraCalibration);
  } catch {
    return null;
  }
}

function areCalibrationsEqual(a: RedmiCameraCalibration, b: RedmiCameraCalibration): boolean {
  return (
    Math.abs(a.topOffsetMm - b.topOffsetMm) < 0.01 &&
    Math.abs(a.leftOffsetMm - b.leftOffsetMm) < 0.01 &&
    Math.abs(a.ringDiameterMm - b.ringDiameterMm) < 0.01 &&
    Math.abs(a.lensGapMm - b.lensGapMm) < 0.01 &&
    Math.abs(a.flashOffsetXMm - b.flashOffsetXMm) < 0.01 &&
    Math.abs(a.flashOffsetYMm - b.flashOffsetYMm) < 0.01 &&
    Math.abs(a.flashDiameterMm - b.flashDiameterMm) < 0.01
  );
}

type ArtworkHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'skew';
type CropHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const ARTWORK_HANDLES: Array<{
  id: ArtworkHandleId;
  hx: -1 | 0 | 1;
  hy: -1 | 0 | 1;
  className: string;
  cursor: string;
  shape: 'corner' | 'edge-h' | 'edge-v' | 'skew';
}> = [
  { id: 'nw', hx: -1, hy: -1, className: '-top-1.5 -left-1.5', cursor: 'nwse-resize', shape: 'corner' },
  { id: 'ne', hx: 1, hy: -1, className: '-top-1.5 -right-1.5', cursor: 'nesw-resize', shape: 'corner' },
  { id: 'se', hx: 1, hy: 1, className: '-bottom-1.5 -right-1.5', cursor: 'nwse-resize', shape: 'corner' },
  { id: 'sw', hx: -1, hy: 1, className: '-bottom-1.5 -left-1.5', cursor: 'nesw-resize', shape: 'corner' },
  { id: 'n', hx: 0, hy: -1, className: '-top-1 left-1/2 -translate-x-1/2', cursor: 'ns-resize', shape: 'edge-h' },
  { id: 's', hx: 0, hy: 1, className: '-bottom-1 left-1/2 -translate-x-1/2', cursor: 'ns-resize', shape: 'edge-h' },
  { id: 'w', hx: -1, hy: 0, className: 'top-1/2 -left-1 -translate-y-1/2', cursor: 'ew-resize', shape: 'edge-v' },
  { id: 'e', hx: 1, hy: 0, className: 'top-1/2 -right-1 -translate-y-1/2', cursor: 'ew-resize', shape: 'edge-v' },
  { id: 'skew', hx: 0, hy: -1, className: '-top-5 left-1/2 -translate-x-1/2', cursor: 'ew-resize', shape: 'skew' },
];

const CROP_HANDLES: Array<{
  id: CropHandleId;
  hx: -1 | 0 | 1;
  hy: -1 | 0 | 1;
  className: string;
  cursor: string;
}> = [
  { id: 'nw', hx: -1, hy: -1, className: '-top-1.5 -left-1.5', cursor: 'nwse-resize' },
  { id: 'n', hx: 0, hy: -1, className: '-top-1.5 left-1/2 -translate-x-1/2', cursor: 'ns-resize' },
  { id: 'ne', hx: 1, hy: -1, className: '-top-1.5 -right-1.5', cursor: 'nesw-resize' },
  { id: 'e', hx: 1, hy: 0, className: 'top-1/2 -right-1.5 -translate-y-1/2', cursor: 'ew-resize' },
  { id: 'se', hx: 1, hy: 1, className: '-bottom-1.5 -right-1.5', cursor: 'nwse-resize' },
  { id: 's', hx: 0, hy: 1, className: '-bottom-1.5 left-1/2 -translate-x-1/2', cursor: 'ns-resize' },
  { id: 'sw', hx: -1, hy: 1, className: '-bottom-1.5 -left-1.5', cursor: 'nesw-resize' },
  { id: 'w', hx: -1, hy: 0, className: 'top-1/2 -left-1.5 -translate-y-1/2', cursor: 'ew-resize' },
];

function loadSavedCustomSizes(): SavedCustomPhoneSize[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_SIZES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedCustomPhoneSize =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.widthMm === 'number' &&
        typeof item.heightMm === 'number'
    );
  } catch {
    return [];
  }
}

export interface PhoneCoverController {
  config: PhoneCoverConfig;
  setConfig: React.Dispatch<React.SetStateAction<PhoneCoverConfig>>;
  artworkFileName: string | null;
  artworkUrl: string | null;
  artworkImg: HTMLImageElement | null;
  previewOutlineOnly: boolean;
  setPreviewOutlineOnly: React.Dispatch<React.SetStateAction<boolean>>;
  selectedCameraShapeId: string | null;
  setSelectedCameraShapeId: React.Dispatch<React.SetStateAction<string | null>>;
  cropModalOpen: boolean;
  setCropModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  savedCustomSizes: SavedCustomPhoneSize[];
  addSavedCustomSize: (name: string, widthMm: number, heightMm: number, cornerRadiusMm: number) => void;
  deleteSavedCustomSize: (id: string) => void;
  applySavedCustomSize: (size: SavedCustomPhoneSize) => void;
  myRedmiCamera: RedmiCameraCalibration | null;
  isEditingRedmiCamera: boolean;
  cameraSavedJustNow: boolean;
  setCameraProfileMode: (mode: CameraProfileMode) => void;
  startEditRedmiCamera: () => void;
  toggleEditSaveRedmiCamera: () => void;
  cancelEditRedmiCamera: () => void;
  saveMyRedmiCamera: () => void;
  resetOutlinePosition: () => void;
  isPrinting: boolean;
  printProgress: PrintProgress | null;
  statusMessage: { type: 'success' | 'error'; text: string } | null;
  loadArtworkFile: (file: File) => Promise<void>;
  clearArtwork: () => void;
  applyPreset: (presetId: PhoneCoverPresetId) => void;
  addCustomCameraShape: (kind: CameraShapeKind) => void;
  deleteSelectedCameraShape: () => void;
  updateCustomCameraShape: (id: string, patch: Partial<CustomCameraShape>) => void;
  handlePrint: (testOutlineOnly: boolean) => Promise<void>;
  resetCamera: () => void;
  resetTone: () => void;
  resetArtworkTransform: () => void;
}

export function usePhoneCoverController(usbStatus: UsbDeviceStatus): PhoneCoverController {
  const [myRedmiCamera, setMyRedmiCamera] = useState<RedmiCameraCalibration | null>(() =>
    loadMyRedmiCamera()
  );
  const [isEditingRedmiCamera, setIsEditingRedmiCamera] = useState(false);
  const [cameraSavedJustNow, setCameraSavedJustNow] = useState(false);
  const [config, setConfig] = useState<PhoneCoverConfig>(() => {
    const base = createDefaultPhoneCoverConfig();
    const saved = loadMyRedmiCamera();
    const savedOutline = loadSavedOutlineState();
    const withOutline = { ...base, ...savedOutline };
    if (!saved) return withOutline;
    return {
      ...withOutline,
      camera: {
        ...withOutline.camera,
        ...saved,
        customShapes: createRedmiCustomCameraShapes(saved),
      },
    };
  });
  const [artworkFileName, setArtworkFileName] = useState<string | null>(null);
  const [artworkUrl, setArtworkUrl] = useState<string | null>(null);
  const [artworkImg, setArtworkImg] = useState<HTMLImageElement | null>(null);
  const [previewOutlineOnly, setPreviewOutlineOnly] = useState(false);
  const [selectedCameraShapeId, setSelectedCameraShapeId] = useState<string | null>(null);
  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [savedCustomSizes, setSavedCustomSizes] = useState<SavedCustomPhoneSize[]>(() =>
    loadSavedCustomSizes()
  );
  const [isPrinting, setIsPrinting] = useState(false);
  const [printProgress, setPrintProgress] = useState<PrintProgress | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(CUSTOM_SIZES_STORAGE_KEY, JSON.stringify(savedCustomSizes));
    } catch {
      // Ignore storage errors
    }
  }, [savedCustomSizes]);

  useEffect(() => {
    try {
      const payload: SavedOutlineState = {
        outlineMode: config.outlineMode,
        outlineOffsetXMm: Number(config.outlineOffsetXMm.toFixed(1)),
        outlineOffsetYMm: Number(config.outlineOffsetYMm.toFixed(1)),
        outlineRotationDeg: normalizeOutlineDeg(config.outlineRotationDeg),
      };
      window.localStorage.setItem(OUTLINE_STATE_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
  }, [config.outlineMode, config.outlineOffsetXMm, config.outlineOffsetYMm, config.outlineRotationDeg]);

  useEffect(() => {
    return () => {
      if (artworkUrl && artworkUrl.startsWith('blob:')) {
        URL.revokeObjectURL(artworkUrl);
      }
    };
  }, [artworkUrl]);

  const loadArtworkFile = useCallback(async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setStatusMessage({
        type: 'error',
        text: 'Select a PNG, JPG, WebP, GIF, or BMP file.',
      });
      return;
    }

    try {
      const nextUrl = URL.createObjectURL(file);
      const img = await loadImageElement(nextUrl);
      setArtworkUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setArtworkImg(img);
      setArtworkFileName(file.name);
      setPreviewOutlineOnly(false);
      setConfig((prev) => ({
        ...prev,
        artwork: {
          ...prev.artwork,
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
      }));
      setStatusMessage(null);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Load failed.',
      });
    }
  }, []);

  const clearArtwork = useCallback(() => {
    setArtworkUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
    setArtworkImg(null);
    setArtworkFileName(null);
    setCropModalOpen(false);
    setStatusMessage(null);
  }, []);

  const applyPreset = useCallback((presetId: PhoneCoverPresetId) => {
    const preset = PHONE_COVER_MAKER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedCameraShapeId(null);
    setConfig((prev) => ({
      ...prev,
      presetId: preset.id,
      widthMm: preset.widthMm,
      heightMm: preset.heightMm,
      cornerRadiusMm: preset.cornerRadiusMm,
      camera: {
        ...prev.camera,
        customShapes:
          prev.camera.customShapes.length > 0
            ? prev.camera.customShapes
            : createRedmiCustomCameraShapes(prev.camera),
      },
    }));
  }, []);

  const setCameraProfileMode = useCallback(
    (mode: CameraProfileMode) => {
      setSelectedCameraShapeId(null);
      setIsEditingRedmiCamera(false);
      const redmiCal = myRedmiCamera ?? pickRedmiCalibration(REDMI_12_5G_DEFAULT_CAMERA);
      setConfig((prev) => ({
        ...prev,
        camera:
          mode === 'redmi-12-5g'
            ? {
                ...prev.camera,
                ...redmiCal,
                profileMode: 'redmi-12-5g',
                enabled: true,
              }
            : {
                ...prev.camera,
                profileMode: 'custom',
                enabled: true,
                customShapes:
                  prev.camera.customShapes.length > 0
                    ? prev.camera.customShapes
                    : createRedmiCustomCameraShapes(prev.camera),
              },
      }));
    },
    [myRedmiCamera]
  );

  const saveMyRedmiCamera = useCallback(() => {
    const next = pickRedmiCalibration(config.camera);
    try {
      window.localStorage.setItem(MY_REDMI_CAMERA_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
    setMyRedmiCamera(next);
    setIsEditingRedmiCamera(false);
    setCameraSavedJustNow(true);
    window.setTimeout(() => setCameraSavedJustNow(false), 1600);
  }, [config.camera]);

  const toggleEditSaveRedmiCamera = useCallback(() => {
    if (isEditingRedmiCamera) {
      saveMyRedmiCamera();
    } else {
      setIsEditingRedmiCamera(true);
    }
  }, [isEditingRedmiCamera, saveMyRedmiCamera]);

  const startEditRedmiCamera = useCallback(() => {
    const redmiCal = myRedmiCamera ?? pickRedmiCalibration(REDMI_12_5G_DEFAULT_CAMERA);
    setSelectedCameraShapeId(null);
    setConfig((prev) => ({
      ...prev,
      camera: {
        ...prev.camera,
        ...redmiCal,
        profileMode: 'redmi-12-5g',
        enabled: true,
      },
    }));
    setIsEditingRedmiCamera(true);
  }, [myRedmiCamera]);

  const cancelEditRedmiCamera = useCallback(() => {
    const cal = myRedmiCamera ?? pickRedmiCalibration(REDMI_12_5G_DEFAULT_CAMERA);
    setIsEditingRedmiCamera(false);
    setConfig((prev) => ({
      ...prev,
      camera: {
        ...prev.camera,
        ...cal,
      },
    }));
  }, [myRedmiCamera]);

  const resetOutlinePosition = useCallback(() => {
    setConfig((prev) => ({
      ...prev,
      outlineOffsetXMm: 0,
      outlineOffsetYMm: 0,
      outlineRotationDeg: 0,
    }));
  }, []);

  const addSavedCustomSize = useCallback(
    (name: string, widthMm: number, heightMm: number, cornerRadiusMm: number) => {
      const cleanName = name.trim() || `${widthMm.toFixed(1)}×${heightMm.toFixed(1)}`;
      const entry: SavedCustomPhoneSize = {
        id: `size-${Date.now().toString(36)}`,
        name: cleanName,
        widthMm: clampNum(Number(widthMm.toFixed(2)), 30, 190),
        heightMm: clampNum(Number(heightMm.toFixed(2)), 50, 275),
        cornerRadiusMm: clampNum(Number(cornerRadiusMm.toFixed(1)), 0, 15),
      };
      setSavedCustomSizes((prev) => [...prev, entry]);
      setConfig((prev) => ({
        ...prev,
        presetId: 'custom',
        widthMm: entry.widthMm,
        heightMm: entry.heightMm,
        cornerRadiusMm: entry.cornerRadiusMm,
      }));
    },
    []
  );

  const deleteSavedCustomSize = useCallback((id: string) => {
    setSavedCustomSizes((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const applySavedCustomSize = useCallback((size: SavedCustomPhoneSize) => {
    setConfig((prev) => ({
      ...prev,
      presetId: 'custom',
      widthMm: size.widthMm,
      heightMm: size.heightMm,
      cornerRadiusMm: size.cornerRadiusMm,
    }));
  }, []);

  const addCustomCameraShape = useCallback((kind: CameraShapeKind) => {
    const id = `cam-${kind}-${Date.now().toString(36)}`;
    const newShape: CustomCameraShape =
      kind === 'circle'
        ? { id, kind: 'circle', cxMm: 22, cyMm: 28, widthMm: 14, heightMm: 14, radiusMm: 0 }
        : { id, kind: 'rect', cxMm: 24, cyMm: 30, widthMm: 26, heightMm: 40, radiusMm: 6 };

    setConfig((prev) => ({
      ...prev,
      camera: {
        ...prev.camera,
        enabled: true,
        customShapes: [...prev.camera.customShapes, newShape],
      },
    }));
    setSelectedCameraShapeId(id);
  }, []);

  const deleteSelectedCameraShape = useCallback(() => {
    if (!selectedCameraShapeId) return;
    setConfig((prev) => ({
      ...prev,
      camera: {
        ...prev.camera,
        customShapes: prev.camera.customShapes.filter((s) => s.id !== selectedCameraShapeId),
      },
    }));
    setSelectedCameraShapeId(null);
  }, [selectedCameraShapeId]);

  const updateCustomCameraShape = useCallback(
    (id: string, patch: Partial<CustomCameraShape>) => {
      setConfig((prev) => ({
        ...prev,
        camera: {
          ...prev.camera,
          customShapes: prev.camera.customShapes.map((s) =>
            s.id === id ? { ...s, ...patch } : s
          ),
        },
      }));
    },
    []
  );

  const resetCamera = useCallback(() => {
    setSelectedCameraShapeId(null);
    setConfig((prev) =>
      prev.camera.profileMode === 'redmi-12-5g'
        ? {
            ...prev,
            camera: {
              ...prev.camera,
              ...pickRedmiCalibration(REDMI_12_5G_DEFAULT_CAMERA),
              enabled: true,
            },
          }
        : {
            ...prev,
            camera: {
              ...prev.camera,
              enabled: true,
              customShapes: createRedmiCustomCameraShapes(),
            },
          }
    );
  }, []);

  const resetTone = useCallback(() => {
    setConfig((prev) => ({
      ...prev,
      tone: {
        ...DEFAULT_COVER_TONE,
        dpi: prev.tone.dpi,
        rasterMode: prev.tone.rasterMode,
      },
    }));
  }, []);

  const resetArtworkTransform = useCallback(() => {
    setConfig((prev) => ({
      ...prev,
      artwork: {
        ...prev.artwork,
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
    }));
  }, []);

  const handlePrint = useCallback(
    async (testOutlineOnly: boolean) => {
      if (!usbStatus.connected) {
        setStatusMessage({
          type: 'error',
          text: 'Printer disconnected.',
        });
        return;
      }
      if (!testOutlineOnly && !artworkImg) {
        setStatusMessage({
          type: 'error',
          text: 'Upload an image first.',
        });
        return;
      }

      setIsPrinting(true);
      setStatusMessage(null);
      setPrintProgress({ percent: 8, currentPage: 1, totalPages: 1 });

      try {
        await new Promise((r) => setTimeout(r, 30));

        const { pngBytes, widthPx, heightPx } = await renderCoverPrintPng(
          artworkImg,
          config,
          testOutlineOnly
        );
        const safeTag = testOutlineOnly ? 'Test_Outline' : 'Cover_Print';
        const fileName = `M1005_${config.presetId}_${safeTag}_${config.tone.dpi}dpi.png`;

        await executePhoneCoverPrint(
          pngBytes,
          {
            fileName,
            dpi: config.tone.dpi,
            enablePhotoDither: config.tone.rasterMode === 'photo',
            testOutlineOnly,
          },
          usbStatus,
          (prog) => setPrintProgress(prog)
        );

        setStatusMessage({
          type: 'success',
          text: testOutlineOnly
            ? `${config.outlineMode === 'full' ? 'Full' : 'Half'} outline sent (${config.widthMm.toFixed(1)} mm @ ${config.tone.dpi} DPI)`
            : `Cover sent (${widthPx}×${heightPx} @ ${config.tone.dpi} DPI)`,
        });
      } catch (err) {
        setStatusMessage({
          type: 'error',
          text: err instanceof Error ? err.message : 'Print failed.',
        });
      } finally {
        setIsPrinting(false);
      }
    },
    [artworkImg, config, usbStatus]
  );

  return {
    config,
    setConfig,
    artworkFileName,
    artworkUrl,
    artworkImg,
    previewOutlineOnly,
    setPreviewOutlineOnly,
    selectedCameraShapeId,
    setSelectedCameraShapeId,
    cropModalOpen,
    setCropModalOpen,
    savedCustomSizes,
    addSavedCustomSize,
    deleteSavedCustomSize,
    applySavedCustomSize,
    myRedmiCamera,
    isEditingRedmiCamera,
    cameraSavedJustNow,
    setCameraProfileMode,
    startEditRedmiCamera,
    toggleEditSaveRedmiCamera,
    cancelEditRedmiCamera,
    saveMyRedmiCamera,
    resetOutlinePosition,
    isPrinting,
    printProgress,
    statusMessage,
    loadArtworkFile,
    clearArtwork,
    applyPreset,
    addCustomCameraShape,
    deleteSelectedCameraShape,
    updateCustomCameraShape,
    handlePrint,
    resetCamera,
    resetTone,
    resetArtworkTransform,
  };
}

function formatUnit(mm: number, unit: PhoneCoverUnit): number {
  return Number((unit === 'cm' ? mm / 10 : mm).toFixed(2));
}

function toMm(val: number, unit: PhoneCoverUnit): number {
  return unit === 'cm' ? val * 10 : val;
}

function clampNum(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function ArtworkCropModal({
  artworkUrl,
  artworkImg,
  initialCrop,
  initialRotationDeg,
  onApply,
  onClose,
}: {
  artworkUrl: string;
  artworkImg: HTMLImageElement;
  initialCrop: ArtworkCrop;
  initialRotationDeg: number;
  onApply: (crop: ArtworkCrop, rotationDeg: number) => void;
  onClose: () => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [crop, setCrop] = useState<ArtworkCrop>(() => clampArtworkCrop(initialCrop));
  const [rotationDeg, setRotationDeg] = useState(initialRotationDeg);
  const dragRef = useRef<{
    hx: -1 | 0 | 1;
    hy: -1 | 0 | 1;
    startX: number;
    startY: number;
    startCrop: ArtworkCrop;
    boxW: number;
    boxH: number;
  } | null>(null);

  const imgAspect = Math.max(0.2, (artworkImg.naturalWidth || 1) / (artworkImg.naturalHeight || 1));

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = (e.clientX - d.startX) / d.boxW;
      const dy = (e.clientY - d.startY) / d.boxH;
      const next: ArtworkCrop = { ...d.startCrop };
      if (d.hx === -1) next.left = d.startCrop.left + dx;
      if (d.hx === 1) next.right = d.startCrop.right - dx;
      if (d.hy === -1) next.top = d.startCrop.top + dy;
      if (d.hy === 1) next.bottom = d.startCrop.bottom - dy;
      setCrop(clampArtworkCrop(next));
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const keepW = Math.round((1 - crop.left - crop.right) * 100);
  const keepH = Math.round((1 - crop.top - crop.bottom) * 100);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Crop Photo"
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#1C1C1E] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-3 border-b border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Crop Photo
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-6 preview-desk-surface flex items-center justify-center min-h-[280px]">
          <div
            ref={stageRef}
            style={{ aspectRatio: `${imgAspect}` }}
            className="relative max-h-[52vh] max-w-full w-auto h-full select-none shadow-md bg-zinc-900 overflow-hidden"
          >
            <img
              src={artworkUrl}
              alt="Crop preview"
              draggable={false}
              style={{ transform: `rotate(${rotationDeg}deg)` }}
              className="w-full h-full object-contain block pointer-events-none"
            />

            <div
              className="absolute inset-0 bg-black/50 pointer-events-none"
              style={{
                clipPath: `polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% ${crop.top * 100}%, ${crop.left * 100}% ${crop.top * 100}%, ${crop.left * 100}% ${(1 - crop.bottom) * 100}%, ${(1 - crop.right) * 100}% ${(1 - crop.bottom) * 100}%, ${(1 - crop.right) * 100}% ${crop.top * 100}%, 0% ${crop.top * 100}%)`,
              }}
            />

            <div
              style={{
                left: `${crop.left * 100}%`,
                top: `${crop.top * 100}%`,
                right: `${crop.right * 100}%`,
                bottom: `${crop.bottom * 100}%`,
              }}
              className="absolute border-2 border-blue-500 shadow-[0_0_0_1px_rgba(255,255,255,0.7)]"
            >
              <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }).map((_, idx) => (
                  <div key={idx} className="border border-white/25" />
                ))}
              </div>

              {CROP_HANDLES.map((h) => (
                <div
                  key={h.id}
                  style={{ cursor: h.cursor }}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = stageRef.current?.getBoundingClientRect();
                    if (!rect) return;
                    dragRef.current = {
                      hx: h.hx,
                      hy: h.hy,
                      startX: e.clientX,
                      startY: e.clientY,
                      startCrop: crop,
                      boxW: Math.max(1, rect.width),
                      boxH: Math.max(1, rect.height),
                    };
                  }}
                  className={`absolute ${h.className} w-3.5 h-3.5 rounded-sm bg-white border-2 border-blue-600 shadow-sm`}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-zinc-200/80 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setCrop({ ...ZERO_ARTWORK_CROP })}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              Full
            </button>
            <button
              type="button"
              onClick={() => setCrop({ top: 0.05, bottom: 0.05, left: 0.05, right: 0.05 })}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              Trim 5%
            </button>
            <button
              type="button"
              onClick={() => setCrop({ top: 0.1, bottom: 0.1, left: 0.1, right: 0.1 })}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              Trim 10%
            </button>
            <button
              type="button"
              onClick={() => setRotationDeg((r) => ((r - 90 + 540) % 360) - 180)}
              aria-label="Rotate left"
              className="p-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setRotationDeg((r) => ((r + 90 + 540) % 360) - 180)}
              aria-label="Rotate right"
              className="p-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] text-zinc-500 tabular-nums ml-1">
              {keepW}% × {keepH}%
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onApply(crop, rotationDeg)}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Apply</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PhoneBackCoverSidebarControls({
  controller,
}: {
  controller: PhoneCoverController;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  // All left-panel accordions collapsed by default
  const [showImagePanel, setShowImagePanel] = useState(false);
  const [showPresetPanel, setShowPresetPanel] = useState(false);
  const [showCameraPanel, setShowCameraPanel] = useState(false);
  const [showTonePanel, setShowTonePanel] = useState(false);
  const [showPrintMarks, setShowPrintMarks] = useState(false);
  const [showCornerRadius, setShowCornerRadius] = useState(false);
  const [newSizeName, setNewSizeName] = useState('');

  const {
    config,
    setConfig,
    artworkFileName,
    artworkImg,
    selectedCameraShapeId,
    setSelectedCameraShapeId,
    savedCustomSizes,
    addSavedCustomSize,
    deleteSavedCustomSize,
    applySavedCustomSize,
    myRedmiCamera,
    isEditingRedmiCamera,
    cameraSavedJustNow,
    setCameraProfileMode,
    startEditRedmiCamera,
    toggleEditSaveRedmiCamera,
    cancelEditRedmiCamera,
    loadArtworkFile,
    clearArtwork,
    applyPreset,
    addCustomCameraShape,
    deleteSelectedCameraShape,
    updateCustomCameraShape,
    resetCamera,
    resetTone,
    resetArtworkTransform,
  } = controller;

  const unit = config.unit;
  const isCustom = config.presetId === 'custom';
  const isCustomCamera = config.camera.profileMode === 'custom';
  const preset = PHONE_COVER_MAKER_PRESETS.find((p) => p.id === config.presetId);
  const selectedCustomShape = isCustomCamera
    ? config.camera.customShapes.find((s) => s.id === selectedCameraShapeId) ?? null
    : null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void loadArtworkFile(file);
    }
    e.target.value = '';
  };

  const handleSaveCustomSize = () => {
    addSavedCustomSize(newSizeName, config.widthMm, config.heightMm, config.cornerRadiusMm);
    setNewSizeName('');
  };

  return (
    <div className="space-y-2.5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* 1. Image Accordion (first, full-row click-to-expand, no stretch/skew inputs) */}
      <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-zinc-900/50 overflow-hidden">
        <div
          role="button"
          tabIndex={0}
          aria-expanded={showImagePanel}
          onClick={() => setShowImagePanel((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setShowImagePanel((v) => !v);
            }
          }}
          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer select-none hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100 min-w-0">
            {showImagePanel ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            )}
            <ImagePlus className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" aria-hidden="true" />
            <span>Image</span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline truncate max-w-[140px]"
          >
            {artworkImg ? (artworkFileName ?? 'Replace') : 'Upload'}
          </button>
        </div>

        {showImagePanel && (
          <div className="px-3 pb-3 pt-2.5 border-t border-zinc-200/60 dark:border-zinc-800/80 space-y-2.5">
            {!artworkImg ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:border-blue-500 transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
                <span className="text-[11px] font-medium text-zinc-800 dark:text-zinc-200">
                  Upload Image
                </span>
              </button>
            ) : (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-950">
                <span className="text-[11px] font-medium text-zinc-800 dark:text-zinc-200 truncate">
                  {artworkFileName ?? 'Image'}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-[10px] font-medium text-blue-600 dark:text-blue-400 hover:underline px-1"
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={clearArtwork}
                    aria-label="Remove image"
                    className="p-0.5 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-950 border border-zinc-200/80 dark:border-zinc-800">
              {(
                [
                  { id: 'cover', label: 'Cover Fit', icon: Maximize2 },
                  { id: 'contain', label: 'Fit Inside', icon: Minimize2 },
                ] as Array<{ id: CoverFitMode; label: string; icon: typeof Maximize2 }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    setConfig((p) => ({
                      ...p,
                      artwork: {
                        ...p.artwork,
                        fitMode: opt.id,
                        scaleX: 1,
                        scaleY: 1,
                        skewXDeg: 0,
                        skewYDeg: 0,
                        panXMm: 0,
                        panYMm: 0,
                      },
                    }))
                  }
                  className={`flex items-center justify-center gap-1 py-1 text-[10px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                    config.artwork.fitMode === opt.id
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  <opt.icon className="w-3 h-3" aria-hidden="true" />
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Zoom</span>
                  <span className="text-zinc-500 tabular-nums">
                    {Math.round(config.artwork.zoom * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={3.0}
                  step={0.05}
                  value={config.artwork.zoom}
                  onChange={(e) =>
                    setConfig((p) => ({
                      ...p,
                      artwork: { ...p.artwork, zoom: Number(e.target.value) },
                    }))
                  }
                  className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Rotate</span>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      aria-label="Rotate left"
                      onClick={() =>
                        setConfig((p) => ({
                          ...p,
                          artwork: {
                            ...p.artwork,
                            rotationDeg: ((p.artwork.rotationDeg - 90 + 540) % 360) - 180,
                          },
                        }))
                      }
                      className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
                    >
                      <RotateCcw className="w-2.5 h-2.5" aria-hidden="true" />
                    </button>
                    <span className="text-zinc-500 tabular-nums w-7 text-center">
                      {Math.round(config.artwork.rotationDeg)}°
                    </span>
                    <button
                      type="button"
                      aria-label="Rotate right"
                      onClick={() =>
                        setConfig((p) => ({
                          ...p,
                          artwork: {
                            ...p.artwork,
                            rotationDeg: ((p.artwork.rotationDeg + 90 + 540) % 360) - 180,
                          },
                        }))
                      }
                      className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
                    >
                      <RotateCw className="w-2.5 h-2.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={1}
                  value={config.artwork.rotationDeg}
                  onChange={(e) =>
                    setConfig((p) => ({
                      ...p,
                      artwork: { ...p.artwork, rotationDeg: Number(e.target.value) },
                    }))
                  }
                  className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={resetArtworkTransform}
                className="text-[10px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Reset
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2. Preset Accordion (second, Unlocked default, full-row click-to-expand, custom size saver) */}
      <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-zinc-900/50 overflow-hidden">
        <div
          role="button"
          tabIndex={0}
          aria-expanded={showPresetPanel}
          onClick={() => setShowPresetPanel((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setShowPresetPanel((v) => !v);
            }
          }}
          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer select-none hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100 min-w-0">
            {showPresetPanel ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            )}
            <Smartphone className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" aria-hidden="true" />
            <span>Preset</span>
          </div>
          <span className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400 tabular-nums truncate">
            {preset?.shortLabel ?? 'Custom'} · {config.widthMm.toFixed(1)}×{config.heightMm.toFixed(1)}
          </span>
        </div>

        {showPresetPanel && (
          <div className="px-3 pb-3 pt-2.5 border-t border-zinc-200/60 dark:border-zinc-800/80 space-y-2.5">
            <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-950 border border-zinc-200/80 dark:border-zinc-800">
              {PHONE_COVER_MAKER_PRESETS.map((p) => {
                const active = config.presetId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p.id)}
                    className={`py-1.5 px-1 text-[10px] font-semibold rounded-md transition-colors whitespace-nowrap truncate ${
                      active
                        ? 'bg-white dark:bg-zinc-800 text-blue-700 dark:text-blue-300 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    {p.shortLabel}
                  </button>
                );
              })}
            </div>

            {isCustom && (
              <div className="space-y-2">
                <div className="grid grid-cols-4 gap-1">
                  {DISPLAY_SIZE_HELPERS.map((d) => (
                    <button
                      key={d.label}
                      type="button"
                      onClick={() =>
                        setConfig((p) => ({
                          ...p,
                          widthMm: d.widthMm,
                          heightMm: d.heightMm,
                          cornerRadiusMm: d.cornerRadiusMm,
                        }))
                      }
                      className="py-1 text-[10px] font-semibold tabular-nums rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-200 hover:border-blue-500 transition-colors"
                    >
                      {d.label}
                    </button>
                  ))}
                </div>

                {savedCustomSizes.length > 0 && (
                  <div className="space-y-1">
                    {savedCustomSizes.map((s) => (
                      <div
                        key={s.id}
                        className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-950"
                      >
                        <button
                          type="button"
                          onClick={() => applySavedCustomSize(s)}
                          className="flex-1 text-left text-[10px] font-medium text-zinc-800 dark:text-zinc-200 hover:text-blue-600 dark:hover:text-blue-400 truncate"
                        >
                          {s.name}{' '}
                          <span className="text-zinc-400 tabular-nums">
                            ({formatUnit(s.widthMm, unit)}×{formatUnit(s.heightMm, unit)} {unit})
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteSavedCustomSize(s.id)}
                          aria-label={`Delete ${s.name}`}
                          className="p-0.5 text-zinc-400 hover:text-red-500 shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    placeholder="Size name"
                    value={newSizeName}
                    onChange={(e) => setNewSizeName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveCustomSize();
                      }
                    }}
                    className="flex-1 min-w-0 px-2 py-1 text-[11px] rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCustomSize}
                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold rounded bg-blue-600 hover:bg-blue-700 text-white shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add</span>
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setConfig((p) => ({ ...p, dimensionLocked: !p.dimensionLocked }))
                }
                className={`flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border transition-colors ${
                  config.dimensionLocked
                    ? 'border-emerald-300 dark:border-emerald-800/80 bg-emerald-50/80 dark:bg-emerald-950/35 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-300 dark:border-amber-800/80 bg-amber-50/80 dark:bg-amber-950/35 text-amber-700 dark:text-amber-300'
                }`}
              >
                {config.dimensionLocked ? (
                  <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                ) : (
                  <Unlock className="w-2.5 h-2.5" aria-hidden="true" />
                )}
                <span>{config.dimensionLocked ? 'Locked' : 'Unlocked'}</span>
              </button>

              <div className="flex items-center gap-0.5 p-0.5 rounded bg-zinc-100 dark:bg-zinc-950 border border-zinc-200/80 dark:border-zinc-800">
                {(['mm', 'cm'] as const).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setConfig((p) => ({ ...p, unit: u }))}
                    className={`px-1.5 py-0.5 text-[10px] font-semibold rounded transition-colors ${
                      unit === u
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    {u}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-0.5">
                <span className="block text-[9px] font-medium text-zinc-500">W ({unit})</span>
                <input
                  type="number"
                  step={unit === 'mm' ? 0.1 : 0.01}
                  min={unit === 'mm' ? 30 : 3}
                  max={unit === 'mm' ? 190 : 19}
                  disabled={config.dimensionLocked}
                  value={formatUnit(config.widthMm, unit)}
                  onChange={(e) => {
                    const raw = parseFloat(e.target.value);
                    if (!Number.isFinite(raw)) return;
                    const mm = clampNum(toMm(raw, unit), 30, 190);
                    setConfig((p) => ({ ...p, presetId: 'custom', widthMm: mm }));
                  }}
                  className="w-full px-2 py-1 text-[11px] font-medium tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
                />
              </label>
              <label className="space-y-0.5">
                <span className="block text-[9px] font-medium text-zinc-500">H ({unit})</span>
                <input
                  type="number"
                  step={unit === 'mm' ? 0.1 : 0.01}
                  min={unit === 'mm' ? 50 : 5}
                  max={unit === 'mm' ? 275 : 27.5}
                  disabled={config.dimensionLocked}
                  value={formatUnit(config.heightMm, unit)}
                  onChange={(e) => {
                    const raw = parseFloat(e.target.value);
                    if (!Number.isFinite(raw)) return;
                    const mm = clampNum(toMm(raw, unit), 50, 275);
                    setConfig((p) => ({ ...p, presetId: 'custom', heightMm: mm }));
                  }}
                  className="w-full px-2 py-1 text-[11px] font-medium tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
                />
              </label>
            </div>

            <div>
              <button
                type="button"
                onClick={() => setShowCornerRadius((v) => !v)}
                className="flex items-center gap-1 text-[10px] font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
              >
                {showCornerRadius ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
                <span>Radius ({config.cornerRadiusMm.toFixed(1)} mm)</span>
              </button>
              {showCornerRadius && (
                <input
                  type="range"
                  min={0}
                  max={15}
                  step={0.5}
                  value={config.cornerRadiusMm}
                  onChange={(e) =>
                    setConfig((p) => ({ ...p, cornerRadiusMm: Number(e.target.value) }))
                  }
                  className="mt-1 w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* 3. Camera Accordion (full-row click-to-expand) */}
      <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-zinc-900/50 overflow-hidden">
        <div
          role="button"
          tabIndex={0}
          aria-expanded={showCameraPanel}
          onClick={() => setShowCameraPanel((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setShowCameraPanel((v) => !v);
            }
          }}
          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer select-none hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            {showCameraPanel ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
            )}
            <Camera className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
            <span>Camera</span>
          </div>
          <label
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-1 text-[10px] font-medium text-zinc-600 dark:text-zinc-400 cursor-pointer"
          >
            <input
              type="checkbox"
              checked={config.camera.enabled}
              onChange={(e) =>
                setConfig((p) => ({
                  ...p,
                  camera: { ...p.camera, enabled: e.target.checked },
                }))
              }
              className="w-3.5 h-3.5 rounded accent-blue-600"
            />
            <span>Show</span>
          </label>
        </div>

        {showCameraPanel && config.camera.enabled && (
          <div className="px-3 pb-3 space-y-2 border-t border-zinc-200/60 dark:border-zinc-800/80 pt-2.5">
            {/* Mutually Exclusive Camera Modes: Custom vs Mi Redmi 12 5G (strictly locked with pencil edit) */}
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-950 border border-zinc-200/80 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setCameraProfileMode('custom')}
                className={`py-1 px-1.5 text-[10px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  isCustomCamera
                    ? 'bg-white dark:bg-zinc-800 text-blue-700 dark:text-blue-300 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                Custom
              </button>
              <div
                className={`flex items-center rounded-md transition-colors min-w-0 ${
                  !isCustomCamera
                    ? 'bg-white dark:bg-zinc-800 shadow-xs'
                    : 'hover:bg-zinc-200/50 dark:hover:bg-zinc-900'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setCameraProfileMode('redmi-12-5g')}
                  className={`flex-1 min-w-0 flex items-center justify-center gap-1 py-1 pl-1.5 pr-0.5 text-[10px] font-semibold whitespace-nowrap ${
                    !isCustomCamera
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  {!isCustomCamera && !isEditingRedmiCamera && (
                    <Lock className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">Mi Redmi 12 5G</span>
                </button>
                <button
                  type="button"
                  title={isEditingRedmiCamera ? 'Editing Mi Redmi 12 5G' : 'Unlock & edit Mi Redmi 12 5G'}
                  aria-label="Edit Mi Redmi 12 5G"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!isCustomCamera && isEditingRedmiCamera) {
                      cancelEditRedmiCamera();
                    } else {
                      startEditRedmiCamera();
                    }
                  }}
                  className={`p-1 mr-0.5 rounded transition-colors shrink-0 ${
                    !isCustomCamera && isEditingRedmiCamera
                      ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-blue-600 dark:hover:text-blue-400'
                  }`}
                >
                  <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Cutout Style Toggles: Dashed / White / Off */}
            <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-950 border border-zinc-200/80 dark:border-zinc-800">
              {(
                [
                  { id: 'dashed', label: 'Dashed' },
                  { id: 'knockout', label: 'White' },
                  { id: 'none', label: 'Off' },
                ] as Array<{ id: CameraCutoutStyle; label: string }>
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() =>
                    setConfig((p) => ({ ...p, camera: { ...p.camera, style: st.id } }))
                  }
                  className={`py-1 text-[10px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                    config.camera.style === st.id
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            {isCustomCamera ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => addCustomCameraShape('circle')}
                    className="flex-1 flex items-center justify-center gap-1 py-1 text-[10px] font-semibold rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-200 hover:border-blue-500"
                  >
                    <Plus className="w-2.5 h-2.5" />
                    <Circle className="w-2.5 h-2.5" />
                    <span>Ring</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => addCustomCameraShape('rect')}
                    className="flex-1 flex items-center justify-center gap-1 py-1 text-[10px] font-semibold rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-200 hover:border-blue-500"
                  >
                    <Plus className="w-2.5 h-2.5" />
                    <Square className="w-2.5 h-2.5" />
                    <span>Box</span>
                  </button>
                  <button
                    type="button"
                    onClick={resetCamera}
                    className="px-2 py-1 text-[10px] font-medium rounded-md text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                  >
                    Reset
                  </button>
                </div>

                {selectedCustomShape && (
                  <div className="p-2 rounded-lg border border-blue-200 dark:border-blue-900/70 bg-blue-50/40 dark:bg-blue-950/25 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold text-blue-800 dark:text-blue-200">
                        {selectedCustomShape.kind === 'circle' ? 'Ring' : 'Box'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateCustomCameraShape(selectedCustomShape.id, {
                              kind: selectedCustomShape.kind === 'circle' ? 'rect' : 'circle',
                              radiusMm:
                                selectedCustomShape.kind === 'circle'
                                  ? Math.min(6, selectedCustomShape.widthMm / 3)
                                  : 0,
                            })
                          }
                          className="text-[10px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          {selectedCustomShape.kind === 'circle' ? 'To Box' : 'To Ring'}
                        </button>
                        <button
                          type="button"
                          onClick={deleteSelectedCameraShape}
                          aria-label="Delete cutout"
                          className="p-0.5 rounded text-red-500 hover:bg-red-100 dark:hover:bg-red-950/50"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {selectedCustomShape.kind === 'circle' ? (
                      <div className="grid grid-cols-3 gap-1.5">
                        <label className="space-y-0.5">
                          <span className="block text-[9px] text-zinc-500">Ø</span>
                          <input
                            type="number"
                            step={0.5}
                            min={3}
                            max={70}
                            value={Number(selectedCustomShape.widthMm.toFixed(1))}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (!Number.isFinite(v)) return;
                              const clamped = clampNum(v, 3, 70);
                              updateCustomCameraShape(selectedCustomShape.id, {
                                widthMm: clamped,
                                heightMm: clamped,
                              });
                            }}
                            className="w-full px-1 py-0.5 text-[10px] tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="block text-[9px] text-zinc-500">X</span>
                          <input
                            type="number"
                            step={0.5}
                            min={2}
                            max={Math.max(2, config.widthMm - 2)}
                            value={Number(selectedCustomShape.cxMm.toFixed(1))}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (!Number.isFinite(v)) return;
                              updateCustomCameraShape(selectedCustomShape.id, {
                                cxMm: clampNum(v, 2, config.widthMm - 2),
                              });
                            }}
                            className="w-full px-1 py-0.5 text-[10px] tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="block text-[9px] text-zinc-500">Y</span>
                          <input
                            type="number"
                            step={0.5}
                            min={2}
                            max={Math.max(2, config.heightMm - 2)}
                            value={Number(selectedCustomShape.cyMm.toFixed(1))}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (!Number.isFinite(v)) return;
                              updateCustomCameraShape(selectedCustomShape.id, {
                                cyMm: clampNum(v, 2, config.heightMm - 2),
                              });
                            }}
                            className="w-full px-1 py-0.5 text-[10px] tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                          />
                        </label>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-3 gap-1.5">
                          <label className="space-y-0.5">
                            <span className="block text-[9px] text-zinc-500">W</span>
                            <input
                              type="number"
                              step={0.5}
                              min={4}
                              max={70}
                              value={Number(selectedCustomShape.widthMm.toFixed(1))}
                              onChange={(e) => {
                                const v = parseFloat(e.target.value);
                                if (!Number.isFinite(v)) return;
                                updateCustomCameraShape(selectedCustomShape.id, {
                                  widthMm: clampNum(v, 4, 70),
                                });
                              }}
                              className="w-full px-1 py-0.5 text-[10px] tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                            />
                          </label>
                          <label className="space-y-0.5">
                            <span className="block text-[9px] text-zinc-500">H</span>
                            <input
                              type="number"
                              step={0.5}
                              min={4}
                              max={90}
                              value={Number(selectedCustomShape.heightMm.toFixed(1))}
                              onChange={(e) => {
                                const v = parseFloat(e.target.value);
                                if (!Number.isFinite(v)) return;
                                updateCustomCameraShape(selectedCustomShape.id, {
                                  heightMm: clampNum(v, 4, 90),
                                });
                              }}
                              className="w-full px-1 py-0.5 text-[10px] tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                            />
                          </label>
                          <label className="space-y-0.5">
                            <span className="block text-[9px] text-zinc-500">R</span>
                            <input
                              type="number"
                              step={0.5}
                              min={0}
                              max={20}
                              value={Number(selectedCustomShape.radiusMm.toFixed(1))}
                              onChange={(e) => {
                                const v = parseFloat(e.target.value);
                                if (!Number.isFinite(v)) return;
                                updateCustomCameraShape(selectedCustomShape.id, {
                                  radiusMm: clampNum(v, 0, 20),
                                });
                              }}
                              className="w-full px-1 py-0.5 text-[10px] tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                            />
                          </label>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <label className="space-y-0.5">
                            <span className="block text-[9px] text-zinc-500">X</span>
                            <input
                              type="number"
                              step={0.5}
                              min={2}
                              max={Math.max(2, config.widthMm - 2)}
                              value={Number(selectedCustomShape.cxMm.toFixed(1))}
                              onChange={(e) => {
                                const v = parseFloat(e.target.value);
                                if (!Number.isFinite(v)) return;
                                updateCustomCameraShape(selectedCustomShape.id, {
                                  cxMm: clampNum(v, 2, config.widthMm - 2),
                                });
                              }}
                              className="w-full px-1 py-0.5 text-[10px] tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                            />
                          </label>
                          <label className="space-y-0.5">
                            <span className="block text-[9px] text-zinc-500">Y</span>
                            <input
                              type="number"
                              step={0.5}
                              min={2}
                              max={Math.max(2, config.heightMm - 2)}
                              value={Number(selectedCustomShape.cyMm.toFixed(1))}
                              onChange={(e) => {
                                const v = parseFloat(e.target.value);
                                if (!Number.isFinite(v)) return;
                                updateCustomCameraShape(selectedCustomShape.id, {
                                  cyMm: clampNum(v, 2, config.heightMm - 2),
                                });
                              }}
                              className="w-full px-1 py-0.5 text-[10px] tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleEditSaveRedmiCamera}
                    className={`flex-1 flex items-center justify-center gap-1 py-1.5 px-2 text-[10px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                      cameraSavedJustNow
                        ? 'bg-emerald-600 text-white'
                        : isEditingRedmiCamera
                        ? 'bg-blue-600 hover:bg-blue-700 text-white'
                        : 'border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-800 dark:text-zinc-200 hover:border-blue-500'
                    }`}
                  >
                    {cameraSavedJustNow ? (
                      <Check className="w-3 h-3" aria-hidden="true" />
                    ) : isEditingRedmiCamera ? (
                      <Save className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <Pencil className="w-3 h-3" aria-hidden="true" />
                    )}
                    <span>
                      {cameraSavedJustNow
                        ? 'Saved'
                        : isEditingRedmiCamera
                        ? 'Save'
                        : 'Edit Mi Redmi 12 5G'}
                    </span>
                  </button>

                  {isEditingRedmiCamera && (
                    <>
                      <button
                        type="button"
                        onClick={resetCamera}
                        className="px-2 py-1.5 text-[10px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap"
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        onClick={cancelEditRedmiCamera}
                        className="px-2 py-1.5 text-[10px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </>
                  )}
                </div>

                <div className="flex items-center justify-between px-0.5 text-[10px] text-zinc-500 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1 font-medium">
                    {isEditingRedmiCamera ? (
                      <Unlock className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                    ) : (
                      <Lock className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    )}
                    {isEditingRedmiCamera ? 'Unlocked' : 'Locked'}
                  </span>
                  <span>
                    {myRedmiCamera && areCalibrationsEqual(config.camera, myRedmiCamera)
                      ? 'Saved'
                      : 'Default'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <label className="space-y-0.5">
                    <span className="block text-[9px] font-medium text-zinc-500">Top</span>
                    <input
                      type="number"
                      step={0.2}
                      min={5}
                      max={60}
                      disabled={!isEditingRedmiCamera}
                      value={config.camera.topOffsetMm}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) {
                          setConfig((p) => ({
                            ...p,
                            camera: { ...p.camera, topOffsetMm: clampNum(v, 5, 60) },
                          }));
                        }
                      }}
                      className="w-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-[9px] font-medium text-zinc-500">Left</span>
                    <input
                      type="number"
                      step={0.2}
                      min={5}
                      max={45}
                      disabled={!isEditingRedmiCamera}
                      value={config.camera.leftOffsetMm}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) {
                          setConfig((p) => ({
                            ...p,
                            camera: { ...p.camera, leftOffsetMm: clampNum(v, 5, 45) },
                          }));
                        }
                      }}
                      className="w-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-[9px] font-medium text-zinc-500">Ring Ø</span>
                    <input
                      type="number"
                      step={0.2}
                      min={6}
                      max={24}
                      disabled={!isEditingRedmiCamera}
                      value={config.camera.ringDiameterMm}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) {
                          setConfig((p) => ({
                            ...p,
                            camera: {
                              ...p.camera,
                              ringDiameterMm: clampNum(v, 6, 24),
                            },
                          }));
                        }
                      }}
                      className="w-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  <label className="space-y-0.5">
                    <span className="block text-[9px] font-medium text-zinc-500">Gap</span>
                    <input
                      type="number"
                      step={0.2}
                      min={10}
                      max={45}
                      disabled={!isEditingRedmiCamera}
                      value={config.camera.lensGapMm}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) {
                          setConfig((p) => ({
                            ...p,
                            camera: { ...p.camera, lensGapMm: clampNum(v, 10, 45) },
                          }));
                        }
                      }}
                      className="w-full px-1 py-0.5 text-[10px] font-medium tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-[9px] font-medium text-zinc-500">Flash X</span>
                    <input
                      type="number"
                      step={0.2}
                      min={4}
                      max={40}
                      disabled={!isEditingRedmiCamera}
                      value={config.camera.flashOffsetXMm}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) {
                          setConfig((p) => ({
                            ...p,
                            camera: { ...p.camera, flashOffsetXMm: clampNum(v, 4, 40) },
                          }));
                        }
                      }}
                      className="w-full px-1 py-0.5 text-[10px] font-medium tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-[9px] font-medium text-zinc-500">Flash Y</span>
                    <input
                      type="number"
                      step={0.2}
                      min={-10}
                      max={35}
                      disabled={!isEditingRedmiCamera}
                      value={config.camera.flashOffsetYMm}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) {
                          setConfig((p) => ({
                            ...p,
                            camera: { ...p.camera, flashOffsetYMm: clampNum(v, -10, 35) },
                          }));
                        }
                      }}
                      className="w-full px-1 py-0.5 text-[10px] font-medium tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-[9px] font-medium text-zinc-500">Flash Ø</span>
                    <input
                      type="number"
                      step={0.2}
                      min={3}
                      max={16}
                      disabled={!isEditingRedmiCamera}
                      value={config.camera.flashDiameterMm}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) {
                          setConfig((p) => ({
                            ...p,
                            camera: { ...p.camera, flashDiameterMm: clampNum(v, 3, 16) },
                          }));
                        }
                      }}
                      className="w-full px-1 py-0.5 text-[10px] font-medium tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 4. B&W Tone Accordion (full-row click-to-expand) */}
      <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-zinc-900/50 overflow-hidden">
        <div
          role="button"
          tabIndex={0}
          aria-expanded={showTonePanel}
          onClick={() => setShowTonePanel((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setShowTonePanel((v) => !v);
            }
          }}
          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer select-none hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            {showTonePanel ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
            )}
            <Sparkles className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
            <span>B&amp;W Tone</span>
          </div>
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-1"
          >
            {(
              [
                { id: 'lineart', label: 'Line', title: 'Crisp edges and borders' },
                { id: 'photo', label: 'Photo', title: 'Shaded detail' },
              ] as Array<{ id: CoverRasterMode; label: string; title: string }>
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                title={mode.title}
                onClick={() =>
                  setConfig((p) => ({ ...p, tone: { ...p.tone, rasterMode: mode.id } }))
                }
                className={`px-1.5 py-0.5 text-[10px] font-semibold rounded transition-colors ${
                  config.tone.rasterMode === mode.id
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs border border-zinc-200/80 dark:border-zinc-700'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        {showTonePanel && (
          <div className="px-3 pb-3 space-y-2 border-t border-zinc-200/60 dark:border-zinc-800/80 pt-2.5">
            <div className="space-y-0.5">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-medium text-zinc-700 dark:text-zinc-300">Sharpen</span>
                <span className="tabular-nums text-zinc-500">{config.tone.sharpen.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={2.5}
                step={0.1}
                value={config.tone.sharpen}
                onChange={(e) =>
                  setConfig((p) => ({
                    ...p,
                    tone: { ...p.tone, sharpen: Number(e.target.value) },
                  }))
                }
                className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Contrast</span>
                  <span className="tabular-nums text-zinc-500">{config.tone.contrast}%</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={200}
                  step={5}
                  value={config.tone.contrast}
                  onChange={(e) =>
                    setConfig((p) => ({
                      ...p,
                      tone: { ...p.tone, contrast: Number(e.target.value) },
                    }))
                  }
                  className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                />
              </div>

              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Gamma</span>
                  <span className="tabular-nums text-zinc-500">{config.tone.gamma.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.4}
                  max={2.2}
                  step={0.05}
                  value={config.tone.gamma}
                  onChange={(e) =>
                    setConfig((p) => ({
                      ...p,
                      tone: { ...p.tone, gamma: Number(e.target.value) },
                    }))
                  }
                  className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Black</span>
                  <span className="tabular-nums text-zinc-500">{config.tone.blackPoint}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={120}
                  step={2}
                  value={config.tone.blackPoint}
                  onChange={(e) =>
                    setConfig((p) => ({
                      ...p,
                      tone: { ...p.tone, blackPoint: Number(e.target.value) },
                    }))
                  }
                  className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                />
              </div>

              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">White</span>
                  <span className="tabular-nums text-zinc-500">{config.tone.whitePoint}</span>
                </div>
                <input
                  type="range"
                  min={135}
                  max={255}
                  step={2}
                  value={config.tone.whitePoint}
                  onChange={(e) =>
                    setConfig((p) => ({
                      ...p,
                      tone: { ...p.tone, whitePoint: Number(e.target.value) },
                    }))
                  }
                  className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                />
              </div>
            </div>

            {config.tone.rasterMode === 'lineart' && (
              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Threshold</span>
                  <span className="tabular-nums text-zinc-500">{config.tone.threshold}</span>
                </div>
                <input
                  type="range"
                  min={64}
                  max={220}
                  step={2}
                  value={config.tone.threshold}
                  onChange={(e) =>
                    setConfig((p) => ({
                      ...p,
                      tone: { ...p.tone, threshold: Number(e.target.value) },
                    }))
                  }
                  className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                />
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={resetTone}
                className="text-[10px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Reset
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 5. Marks & DPI Accordion (full-row click-to-expand) */}
      <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-zinc-900/50 overflow-hidden">
        <div
          role="button"
          tabIndex={0}
          aria-expanded={showPrintMarks}
          onClick={() => setShowPrintMarks((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setShowPrintMarks((v) => !v);
            }
          }}
          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer select-none hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            {showPrintMarks ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
            )}
            <span>Marks &amp; DPI</span>
          </div>
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-0.5 p-0.5 rounded bg-zinc-100 dark:bg-zinc-950 border border-zinc-200/80 dark:border-zinc-800"
          >
            {([300, 600] as const).map((dpi) => (
              <button
                key={dpi}
                type="button"
                onClick={() =>
                  setConfig((p) => ({ ...p, tone: { ...p.tone, dpi } }))
                }
                className={`px-1.5 py-0.5 text-[10px] font-semibold tabular-nums rounded transition-colors ${
                  config.tone.dpi === dpi
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {dpi}
              </button>
            ))}
          </div>
        </div>

        {showPrintMarks && (
          <div className="px-3 pb-3 pt-2.5 border-t border-zinc-200/60 dark:border-zinc-800/80 space-y-2">
            <label className="flex items-center justify-between text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer">
              <span>10 mm Ruler</span>
              <input
                type="checkbox"
                checked={config.showCalibrationRuler}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, showCalibrationRuler: e.target.checked }))
                }
                className="w-3.5 h-3.5 rounded accent-blue-600"
              />
            </label>
            <label className="flex items-center justify-between text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer">
              <span>Crop Marks</span>
              <input
                type="checkbox"
                checked={config.showCropMarks}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, showCropMarks: e.target.checked }))
                }
                className="w-3.5 h-3.5 rounded accent-blue-600"
              />
            </label>
            <label className="flex items-center justify-between text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer">
              <span>Cut Border</span>
              <input
                type="checkbox"
                checked={config.printOuterBorder}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, printOuterBorder: e.target.checked }))
                }
                className="w-3.5 h-3.5 rounded accent-blue-600"
              />
            </label>
          </div>
        )}
      </div>
    </div>
  );
}

export function PhoneBackCoverSidebarFooter({
  controller,
  usbStatus,
}: {
  controller: PhoneCoverController;
  usbStatus: UsbDeviceStatus;
}) {
  const {
    config,
    setConfig,
    artworkImg,
    isPrinting,
    printProgress,
    statusMessage,
    handlePrint,
    setPreviewOutlineOnly,
  } = controller;

  const canTestOutline = usbStatus.connected && !isPrinting;
  const canFullPrint = usbStatus.connected && Boolean(artworkImg) && !isPrinting;

  return (
    <div className="space-y-2.5">
      {printProgress && isPrinting && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-zinc-600 dark:text-zinc-300 tabular-nums">
            <span>Printing...</span>
            <span>{printProgress.percent}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
            <div
              className="h-full bg-blue-600 dark:bg-blue-500 transition-all duration-150"
              style={{ width: `${printProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {statusMessage && !isPrinting && (
        <div
          className={`flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/60'
              : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/60'
          }`}
        >
          {statusMessage.type === 'success' && (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <span className="min-w-0 break-words leading-snug">{statusMessage.text}</span>
        </div>
      )}

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={!canTestOutline}
          onClick={() => void handlePrint(true)}
          className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
        >
          <Scan className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Test Outline</span>
        </button>

        <div
          role="group"
          aria-label="Test outline scope"
          className="flex items-center gap-0.5 p-0.5 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 shrink-0"
        >
          {(
            [
              { id: 'half', label: 'Half', title: 'Top registration and cameras only' },
              { id: 'full', label: 'Full', title: 'Full body outline' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              title={m.title}
              aria-pressed={config.outlineMode === m.id}
              onClick={() => {
                setConfig((p) => ({ ...p, outlineMode: m.id }));
                setPreviewOutlineOnly(true);
              }}
              className={`px-2 py-1.5 text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap ${
                config.outlineMode === m.id
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <button
        type="button"
        disabled={!canFullPrint}
        onClick={() => void handlePrint(false)}
        className={`w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
          canFullPrint
            ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs cursor-pointer'
            : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
        }`}
      >
        <Printer className="w-3.5 h-3.5" aria-hidden="true" />
        <span>{isPrinting ? 'Printing...' : 'Print Cover'}</span>
      </button>
    </div>
  );
}

export function PhoneBackCoverCanvasView({
  controller,
}: {
  controller: PhoneCoverController;
}) {
  const {
    config,
    setConfig,
    artworkUrl,
    artworkImg,
    previewOutlineOnly,
    setPreviewOutlineOnly,
    selectedCameraShapeId,
    setSelectedCameraShapeId,
    isEditingRedmiCamera,
    cropModalOpen,
    setCropModalOpen,
    loadArtworkFile,
    updateCustomCameraShape,
    resetOutlinePosition,
  } = controller;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isOutlineSelected, setIsOutlineSelected] = useState(true);
  const [isArtworkSelected, setIsArtworkSelected] = useState(true);

  useEffect(() => {
    if (previewOutlineOnly) {
      setIsOutlineSelected(true);
    }
  }, [previewOutlineOnly]);

  useEffect(() => {
    if (artworkImg) {
      setIsArtworkSelected(true);
    }
  }, [artworkImg]);

  const interactionRef = useRef<
    | {
        kind: 'pan-art';
        startX: number;
        startY: number;
        startPanXMm: number;
        startPanYMm: number;
        pxPerMmRendered: number;
      }
    | {
        kind: 'transform-art';
        handle: ArtworkHandleId;
        hx: -1 | 0 | 1;
        hy: -1 | 0 | 1;
        startX: number;
        startY: number;
        startZoom: number;
        startScaleX: number;
        startScaleY: number;
        startSkewXDeg: number;
        startSkewYDeg: number;
        startPanXMm: number;
        startPanYMm: number;
        startWidthMm: number;
        startHeightMm: number;
        baseWidthMm: number;
        baseHeightMm: number;
        rotRad: number;
        pxPerMmRendered: number;
      }
    | {
        kind: 'move-cam';
        shapeId: string;
        startX: number;
        startY: number;
        startCxMm: number;
        startCyMm: number;
        pxPerMmRendered: number;
      }
    | {
        kind: 'resize-cam';
        shapeId: string;
        shapeKind: CameraShapeKind;
        startX: number;
        startY: number;
        startWMm: number;
        startHMm: number;
        pxPerMmRendered: number;
      }
    | {
        kind: 'move-redmi-cam';
        shapeId: string;
        startX: number;
        startY: number;
        startCam: RedmiCameraCalibration;
        pxPerMmRendered: number;
      }
    | {
        kind: 'move-outline';
        startX: number;
        startY: number;
        startOffsetXMm: number;
        startOffsetYMm: number;
        pxPerMmRendered: number;
      }
    | {
        kind: 'rotate-outline';
        centerX: number;
        centerY: number;
        startAngleRad: number;
        startRotationDeg: number;
      }
    | null
  >(null);

  const preset = PHONE_COVER_MAKER_PRESETS.find((p) => p.id === config.presetId);
  const isCustomCamera = config.camera.profileMode === 'custom';
  const isRedmiEditable = config.camera.profileMode === 'redmi-12-5g' && isEditingRedmiCamera;
  const coverLeftMm = (A4_WIDTH_MM - config.widthMm) / 2;
  const coverTopMm = (A4_HEIGHT_MM - config.heightMm) / 2;
  const outlineBounds = previewOutlineOnly ? getOutlineBoundsMm(config) : null;

  // Reflect selected DPI visibly in preview sampling sharpness (300 vs 600 DPI)
  const previewPxPerMm = config.tone.dpi === 600 ? 7.0 : 2.5;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderCoverSheetToCanvas(canvas, artworkImg, config, {
      pxPerMm: previewPxPerMm,
      sheetWidthPx: A4_WIDTH_MM * previewPxPerMm,
      sheetHeightPx: A4_HEIGHT_MM * previewPxPerMm,
      testOutlineOnly: previewOutlineOnly,
      includeCalibrationRuler: config.showCalibrationRuler && !previewOutlineOnly,
      showCameraInPreview: true,
      selectedCameraShapeId,
      showCameraSelectionChrome: isCustomCamera && !previewOutlineOnly,
      showOutlineDragChrome: false,
    });
  }, [artworkImg, config, isCustomCamera, previewOutlineOnly, previewPxPerMm, selectedCameraShapeId]);

  const applyTransformMove = useCallback(
    (clientX: number, clientY: number, shiftKey: boolean, altKey: boolean) => {
      const st = interactionRef.current;
      if (!st) return;

      if (st.kind === 'rotate-outline') {
        const angleRad = Math.atan2(clientY - st.centerY, clientX - st.centerX);
        const deltaDeg = ((angleRad - st.startAngleRad) * 180) / Math.PI;
        let nextDeg = normalizeOutlineDeg(st.startRotationDeg + deltaDeg);
        if (shiftKey) {
          nextDeg = normalizeOutlineDeg(Math.round(nextDeg / 15) * 15);
        } else {
          nextDeg = Math.round(nextDeg) % 360;
        }
        setConfig((prev) => ({
          ...prev,
          outlineRotationDeg: nextDeg,
        }));
        return;
      }

      const dxMm = (clientX - st.startX) / st.pxPerMmRendered;
      const dyMm = (clientY - st.startY) / st.pxPerMmRendered;

      if (st.kind === 'pan-art') {
        setConfig((prev) => ({
          ...prev,
          artwork: {
            ...prev.artwork,
            panXMm: Number((st.startPanXMm + dxMm).toFixed(2)),
            panYMm: Number((st.startPanYMm + dyMm).toFixed(2)),
          },
        }));
      } else if (st.kind === 'transform-art') {
        const cos = Math.cos(-st.rotRad);
        const sin = Math.sin(-st.rotRad);
        const localDx = dxMm * cos - dyMm * sin;
        const localDy = dxMm * sin + dyMm * cos;

        if (st.handle === 'skew') {
          const nextSkewX = clampNum(
            Number((st.startSkewXDeg - localDx * 0.8).toFixed(1)),
            -35,
            35
          );
          setConfig((prev) => ({
            ...prev,
            artwork: { ...prev.artwork, skewXDeg: nextSkewX },
          }));
          return;
        }

        if (altKey && st.hx !== 0 && st.hy !== 0) {
          const nextSkewX = clampNum(
            Number((st.startSkewXDeg + localDx * st.hy * 0.7).toFixed(1)),
            -35,
            35
          );
          const nextSkewY = clampNum(
            Number((st.startSkewYDeg + localDy * st.hx * 0.7).toFixed(1)),
            -35,
            35
          );
          setConfig((prev) => ({
            ...prev,
            artwork: { ...prev.artwork, skewXDeg: nextSkewX, skewYDeg: nextSkewY },
          }));
          return;
        }

        if (st.hx !== 0 && st.hy === 0) {
          const nextWMm = Math.max(8, st.startWidthMm + st.hx * localDx);
          const nextScaleX = clampNum(
            Number((nextWMm / Math.max(1, st.baseWidthMm * st.startZoom)).toFixed(3)),
            0.25,
            4.0
          );
          const actualDeltaW =
            st.baseWidthMm * st.startZoom * nextScaleX - st.startWidthMm;
          const shiftLocalX = (st.hx * actualDeltaW) / 2;
          const cosF = Math.cos(st.rotRad);
          const sinF = Math.sin(st.rotRad);
          setConfig((prev) => ({
            ...prev,
            artwork: {
              ...prev.artwork,
              scaleX: nextScaleX,
              panXMm: Number((st.startPanXMm + shiftLocalX * cosF).toFixed(2)),
              panYMm: Number((st.startPanYMm + shiftLocalX * sinF).toFixed(2)),
            },
          }));
          return;
        }

        if (st.hy !== 0 && st.hx === 0) {
          const nextHMm = Math.max(8, st.startHeightMm + st.hy * localDy);
          const nextScaleY = clampNum(
            Number((nextHMm / Math.max(1, st.baseHeightMm * st.startZoom)).toFixed(3)),
            0.25,
            4.0
          );
          const actualDeltaH =
            st.baseHeightMm * st.startZoom * nextScaleY - st.startHeightMm;
          const shiftLocalY = (st.hy * actualDeltaH) / 2;
          const cosF = Math.cos(st.rotRad);
          const sinF = Math.sin(st.rotRad);
          setConfig((prev) => ({
            ...prev,
            artwork: {
              ...prev.artwork,
              scaleY: nextScaleY,
              panXMm: Number((st.startPanXMm - shiftLocalY * sinF).toFixed(2)),
              panYMm: Number((st.startPanYMm + shiftLocalY * cosF).toFixed(2)),
            },
          }));
          return;
        }

        if (shiftKey) {
          const nextWMm = Math.max(8, st.startWidthMm + st.hx * localDx);
          const nextHMm = Math.max(8, st.startHeightMm + st.hy * localDy);
          const nextScaleX = clampNum(
            Number((nextWMm / Math.max(1, st.baseWidthMm * st.startZoom)).toFixed(3)),
            0.25,
            4.0
          );
          const nextScaleY = clampNum(
            Number((nextHMm / Math.max(1, st.baseHeightMm * st.startZoom)).toFixed(3)),
            0.25,
            4.0
          );
          const actualDeltaW =
            st.baseWidthMm * st.startZoom * nextScaleX - st.startWidthMm;
          const actualDeltaH =
            st.baseHeightMm * st.startZoom * nextScaleY - st.startHeightMm;
          const shiftLocalX = (st.hx * actualDeltaW) / 2;
          const shiftLocalY = (st.hy * actualDeltaH) / 2;
          const cosF = Math.cos(st.rotRad);
          const sinF = Math.sin(st.rotRad);
          setConfig((prev) => ({
            ...prev,
            artwork: {
              ...prev.artwork,
              scaleX: nextScaleX,
              scaleY: nextScaleY,
              panXMm: Number(
                (st.startPanXMm + shiftLocalX * cosF - shiftLocalY * sinF).toFixed(2)
              ),
              panYMm: Number(
                (st.startPanYMm + shiftLocalX * sinF + shiftLocalY * cosF).toFixed(2)
              ),
            },
          }));
        } else {
          const ratioX = (st.startWidthMm + st.hx * localDx) / Math.max(1, st.startWidthMm);
          const ratioY = (st.startHeightMm + st.hy * localDy) / Math.max(1, st.startHeightMm);
          const factor = Math.max(ratioX, ratioY);
          const nextZoom = clampNum(Number((st.startZoom * factor).toFixed(3)), 0.25, 4.0);
          const actualFactor = nextZoom / Math.max(0.01, st.startZoom);
          const shiftLocalX = (st.hx * st.startWidthMm * (actualFactor - 1)) / 2;
          const shiftLocalY = (st.hy * st.startHeightMm * (actualFactor - 1)) / 2;
          const cosF = Math.cos(st.rotRad);
          const sinF = Math.sin(st.rotRad);
          setConfig((prev) => ({
            ...prev,
            artwork: {
              ...prev.artwork,
              zoom: nextZoom,
              panXMm: Number(
                (st.startPanXMm + shiftLocalX * cosF - shiftLocalY * sinF).toFixed(2)
              ),
              panYMm: Number(
                (st.startPanYMm + shiftLocalX * sinF + shiftLocalY * cosF).toFixed(2)
              ),
            },
          }));
        }
      } else if (st.kind === 'move-cam') {
        updateCustomCameraShape(st.shapeId, {
          cxMm: clampNum(Number((st.startCxMm + dxMm).toFixed(1)), 2, config.widthMm - 2),
          cyMm: clampNum(Number((st.startCyMm + dyMm).toFixed(1)), 2, config.heightMm - 2),
        });
      } else if (st.kind === 'resize-cam') {
        if (st.shapeKind === 'circle') {
          const delta = Math.max(dxMm, dyMm);
          const nextD = clampNum(Number((st.startWMm + delta).toFixed(1)), 4, 60);
          updateCustomCameraShape(st.shapeId, { widthMm: nextD, heightMm: nextD });
        } else {
          const nextW = clampNum(Number((st.startWMm + dxMm).toFixed(1)), 6, 70);
          const nextH = clampNum(Number((st.startHMm + dyMm).toFixed(1)), 6, 90);
          updateCustomCameraShape(st.shapeId, { widthMm: nextW, heightMm: nextH });
        }
      } else if (st.kind === 'move-redmi-cam') {
        const nextCam = { ...st.startCam };
        if (st.shapeId === 'cam-upper') {
          nextCam.leftOffsetMm = clampNum(Number((st.startCam.leftOffsetMm + dxMm).toFixed(1)), 5, 45);
          nextCam.topOffsetMm = clampNum(Number((st.startCam.topOffsetMm + dyMm).toFixed(1)), 5, 60);
        } else if (st.shapeId === 'cam-lower') {
          nextCam.leftOffsetMm = clampNum(Number((st.startCam.leftOffsetMm + dxMm).toFixed(1)), 5, 45);
          nextCam.lensGapMm = clampNum(Number((st.startCam.lensGapMm + dyMm).toFixed(1)), 10, 45);
        } else if (st.shapeId === 'cam-flash') {
          nextCam.flashOffsetXMm = clampNum(Number((st.startCam.flashOffsetXMm + dxMm).toFixed(1)), 4, 40);
          nextCam.flashOffsetYMm = clampNum(Number((st.startCam.flashOffsetYMm + dyMm).toFixed(1)), -10, 35);
        }
        setConfig((prev) => ({
          ...prev,
          camera: {
            ...prev.camera,
            ...nextCam,
          },
        }));
      } else if (st.kind === 'move-outline') {
        setConfig((prev) => {
          const next = {
            ...prev,
            outlineOffsetXMm: Number((st.startOffsetXMm + dxMm).toFixed(1)),
            outlineOffsetYMm: Number((st.startOffsetYMm + dyMm).toFixed(1)),
          };
          const clamped = getOutlineBoundsMm(next);
          return {
            ...prev,
            outlineOffsetXMm: Number(clamped.clampedOffsetXMm.toFixed(1)),
            outlineOffsetYMm: Number(clamped.clampedOffsetYMm.toFixed(1)),
          };
        });
      }
    },
    [config.heightMm, config.widthMm, setConfig, updateCustomCameraShape]
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!interactionRef.current) return;
      applyTransformMove(e.clientX, e.clientY, e.shiftKey, e.altKey);
    };
    const onUp = () => {
      interactionRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [applyTransformMove]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const pxPerMmRendered = rect.width / A4_WIDTH_MM;
    const sheetXMm = (e.clientX - rect.left) / pxPerMmRendered;
    const sheetYMm = (e.clientY - rect.top) / pxPerMmRendered;
    const localXMm = sheetXMm - coverLeftMm;
    const localYMm = sheetYMm - coverTopMm;

    if (previewOutlineOnly) {
      // Clicking on blank white A4 sheet outside the outline box deselects the blue border
      setIsOutlineSelected(false);
      return;
    }

    if (isCustomCamera && config.camera.enabled) {
      const shapes = getActiveCameraShapes(config);

      if (selectedCameraShapeId) {
        const sel = shapes.find((s) => s.id === selectedCameraShapeId);
        if (sel) {
          const hx = sel.cxMm + sel.widthMm / 2;
          const hy = sel.cyMm + sel.heightMm / 2;
          if (Math.hypot(localXMm - hx, localYMm - hy) <= 3.5) {
            interactionRef.current = {
              kind: 'resize-cam',
              shapeId: sel.id,
              shapeKind: sel.kind,
              startX: e.clientX,
              startY: e.clientY,
              startWMm: sel.widthMm,
              startHMm: sel.heightMm,
              pxPerMmRendered,
            };
            return;
          }
        }
      }

      for (let i = shapes.length - 1; i >= 0; i--) {
        const s = shapes[i];
        const hit =
          s.kind === 'circle'
            ? Math.hypot(localXMm - s.cxMm, localYMm - s.cyMm) <= Math.max(4, s.widthMm / 2)
            : Math.abs(localXMm - s.cxMm) <= s.widthMm / 2 + 1 &&
              Math.abs(localYMm - s.cyMm) <= s.heightMm / 2 + 1;
        if (hit) {
          setSelectedCameraShapeId(s.id);
          interactionRef.current = {
            kind: 'move-cam',
            shapeId: s.id,
            startX: e.clientX,
            startY: e.clientY,
            startCxMm: s.cxMm,
            startCyMm: s.cyMm,
            pxPerMmRendered,
          };
          return;
        }
      }

      setSelectedCameraShapeId(null);
    } else if (isRedmiEditable && config.camera.enabled) {
      const shapes = getActiveCameraShapes(config);
      for (let i = shapes.length - 1; i >= 0; i--) {
        const s = shapes[i];
        if (Math.hypot(localXMm - s.cxMm, localYMm - s.cyMm) <= Math.max(4, s.widthMm / 2)) {
          interactionRef.current = {
            kind: 'move-redmi-cam',
            shapeId: s.id,
            startX: e.clientX,
            startY: e.clientY,
            startCam: pickRedmiCalibration(config.camera),
            pxPerMmRendered,
          };
          return;
        }
      }
    }

    if (!artworkImg || previewOutlineOnly) {
      setIsArtworkSelected(false);
      return;
    }

    // Check if pointer is inside the cover frame or artwork bounding box
    const box = getCoverArtworkRectMm(artworkImg, config);
    const rad = (-config.artwork.rotationDeg * Math.PI) / 180;
    const dxArt = sheetXMm - box.cxMm;
    const dyArt = sheetYMm - box.cyMm;
    const localArtX = dxArt * Math.cos(rad) - dyArt * Math.sin(rad);
    const localArtY = dxArt * Math.sin(rad) + dyArt * Math.cos(rad);
    const insideArtwork =
      Math.abs(localArtX) <= box.widthMm / 2 && Math.abs(localArtY) <= box.heightMm / 2;
    const insideCover =
      localXMm >= 0 && localXMm <= config.widthMm && localYMm >= 0 && localYMm <= config.heightMm;

    if (!insideArtwork && !insideCover) {
      setIsArtworkSelected(false);
      setSelectedCameraShapeId(null);
      return;
    }

    setIsArtworkSelected(true);
    interactionRef.current = {
      kind: 'pan-art',
      startX: e.clientX,
      startY: e.clientY,
      startPanXMm: config.artwork.panXMm,
      startPanYMm: config.artwork.panYMm,
      pxPerMmRendered,
    };
  };

  const handleArtworkHandleDown = (
    e: React.PointerEvent<HTMLDivElement>,
    handle: (typeof ARTWORK_HANDLES)[number]
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const canvas = canvasRef.current;
    if (!canvas || !artworkImg) return;
    const rect = canvas.getBoundingClientRect();
    const pxPerMmRendered = rect.width / A4_WIDTH_MM;
    const box = getCoverArtworkRectMm(artworkImg, config);

    interactionRef.current = {
      kind: 'transform-art',
      handle: handle.id,
      hx: handle.hx,
      hy: handle.hy,
      startX: e.clientX,
      startY: e.clientY,
      startZoom: config.artwork.zoom,
      startScaleX: config.artwork.scaleX ?? 1,
      startScaleY: config.artwork.scaleY ?? 1,
      startSkewXDeg: config.artwork.skewXDeg ?? 0,
      startSkewYDeg: config.artwork.skewYDeg ?? 0,
      startPanXMm: config.artwork.panXMm,
      startPanYMm: config.artwork.panYMm,
      startWidthMm: box.widthMm,
      startHeightMm: box.heightMm,
      baseWidthMm: box.baseWidthMm,
      baseHeightMm: box.baseHeightMm,
      rotRad: (config.artwork.rotationDeg * Math.PI) / 180,
      pxPerMmRendered,
    };
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!artworkImg || previewOutlineOnly) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.06 : 0.94;
    setConfig((prev) => ({
      ...prev,
      artwork: {
        ...prev.artwork,
        zoom: clampNum(Number((prev.artwork.zoom * factor).toFixed(2)), 0.25, 4.0),
      },
    }));
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void loadArtworkFile(file);
  };

  const artworkBox =
    artworkImg && !previewOutlineOnly ? getCoverArtworkRectMm(artworkImg, config) : null;
  const previewBaseWidthPx = 760;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={handleDrop}
      className="flex-1 flex flex-col min-h-0 bg-[#F5F5F7] dark:bg-[#111113]"
    >
      <input
        ref={uploadRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void loadArtworkFile(f);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Top Toolbar */}
      <div className="h-12 px-5 border-b border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#1C1C1E] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            Back Cover
          </h2>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 tabular-nums whitespace-nowrap shrink-0">
            {config.dimensionLocked ? (
              <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            ) : (
              <Unlock className="w-3 h-3 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            )}
            {preset?.shortLabel ?? 'Custom'} · {config.widthMm.toFixed(1)}×{config.heightMm.toFixed(1)} mm · {config.tone.dpi} DPI
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(50, (z === 'fit' ? 100 : z) - 20))}
              aria-label="Zoom out"
              className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-800"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setZoom('fit')}
              className={`px-2 py-1 text-[11px] font-medium tabular-nums rounded-md transition-colors ${
                zoom === 'fit'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400'
              }`}
            >
              {zoom === 'fit' ? 'Fit' : `${zoom}%`}
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(220, (z === 'fit' ? 100 : z) + 20))}
              aria-label="Zoom in"
              className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-800"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {artworkImg && (
            <button
              type="button"
              onClick={() => setCropModalOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Crop className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Crop</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setPreviewOutlineOnly((v) => !v)}
            aria-pressed={previewOutlineOnly}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              previewOutlineOnly
                ? 'border-blue-500/70 bg-blue-50 dark:bg-blue-950/35 text-blue-700 dark:text-blue-300'
                : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Scan className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Outline</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setConfig((p) => ({
                ...p,
                showCalibrationRuler: !p.showCalibrationRuler,
              }))
            }
            aria-pressed={config.showCalibrationRuler}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              config.showCalibrationRuler
                ? 'border-blue-500/70 bg-blue-50 dark:bg-blue-950/35 text-blue-700 dark:text-blue-300'
                : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Ruler className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Ruler</span>
          </button>
        </div>
      </div>

      {/* Centered Large A4 Sheet Preview */}
      <div
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) {
            setIsOutlineSelected(false);
            setIsArtworkSelected(false);
            setSelectedCameraShapeId(null);
          }
        }}
        className="flex-1 overflow-auto p-6 preview-desk-surface flex items-center justify-center min-h-0 relative"
      >
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute top-3 left-3 z-[20] px-2 py-0.5 rounded-md border text-[10px] font-semibold tabular-nums backdrop-blur-xs ${
            config.tone.dpi >= 600
              ? 'border-blue-400/50 bg-blue-50/90 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
              : 'border-amber-400/50 bg-amber-50/90 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
          }`}
        >
          {config.tone.dpi} DPI · {config.tone.dpi >= 600 ? 'Fine' : 'Draft'}
        </div>

        {previewOutlineOnly &&
          outlineBounds &&
          (Math.abs(outlineBounds.clampedOffsetXMm) > 0.2 ||
            Math.abs(outlineBounds.clampedOffsetYMm) > 0.2 ||
            Math.abs(config.outlineRotationDeg) > 0.2) && (
            <button
              type="button"
              onClick={resetOutlinePosition}
              className="absolute top-3 right-3 z-[20] px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white/95 dark:bg-zinc-900/95 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[11px] font-semibold text-blue-600 dark:text-blue-400 shadow-xs backdrop-blur-xs transition-colors whitespace-nowrap"
            >
              Center
            </button>
          )}

        {isDraggingFile && (
          <div className="absolute inset-4 z-20 rounded-2xl border-2 border-dashed border-blue-500 bg-blue-50/80 dark:bg-blue-950/60 backdrop-blur-xs flex items-center justify-center pointer-events-none">
            <p className="text-sm font-semibold text-blue-700 dark:text-blue-200">
              Drop image
            </p>
          </div>
        )}

        <div
          style={
            zoom === 'fit'
              ? undefined
              : { width: `${Math.round((previewBaseWidthPx * zoom) / 100)}px` }
          }
          className={`relative preview-sheet-paper rounded-md border border-zinc-300/80 dark:border-zinc-500/30 overflow-visible ${
            zoom === 'fit' ? 'inline-flex h-full max-h-[calc(100vh-5.5rem)] max-w-full' : 'shrink-0 my-auto'
          }`}
        >
          {/* Preview-only DPI-scaled reference grid on A4 sheet (hidden unless Ruler is on) */}
          {config.showCalibrationRuler && (
            <div
              aria-hidden="true"
              style={
                config.tone.dpi >= 600
                  ? {
                      backgroundImage:
                        'linear-gradient(to right, rgba(37,99,235,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(37,99,235,0.06) 1px, transparent 1px)',
                      backgroundSize: `${(5 / A4_WIDTH_MM) * 100}% ${(5 / A4_HEIGHT_MM) * 100}%`,
                    }
                  : {
                      backgroundImage:
                        'linear-gradient(to right, rgba(113,113,122,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(113,113,122,0.12) 1px, transparent 1px)',
                      backgroundSize: `${(10 / A4_WIDTH_MM) * 100}% ${(10 / A4_HEIGHT_MM) * 100}%`,
                    }
              }
              className="pointer-events-none absolute inset-0 rounded-md z-[2]"
            />
          )}

          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            onWheel={handleWheel}
            style={{
              imageRendering: config.tone.dpi <= 300 ? 'pixelated' : 'auto',
            }}
            className={`relative z-[1] block select-none rounded-md ${
              zoom === 'fit'
                ? 'h-full w-auto max-w-full max-h-full'
                : 'w-full h-auto'
            } ${
              previewOutlineOnly
                ? 'cursor-default touch-none'
                : artworkImg
                ? 'cursor-grab active:cursor-grabbing'
                : isCustomCamera || isRedmiEditable
                ? 'cursor-move'
                : 'cursor-default'
            }`}
          />

          {/* Interactive Test Outline move + rotate box (NO resize handles — dimensions stay locked) */}
          {previewOutlineOnly && outlineBounds && (
            <div
              role="application"
              aria-label="Drag to move or rotate test outline"
              title="Drag to move test outline (use top handle to rotate; camera size is locked)"
              onPointerDown={(e) => {
                const canvas = canvasRef.current;
                if (!canvas) return;
                e.preventDefault();
                e.stopPropagation();
                setIsOutlineSelected(true);
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // Ignore capture errors on synthetic events
                }
                const rect = canvas.getBoundingClientRect();
                const pxPerMmRendered = rect.width / A4_WIDTH_MM;
                const bounds = getOutlineBoundsMm(config);
                interactionRef.current = {
                  kind: 'move-outline',
                  startX: e.clientX,
                  startY: e.clientY,
                  startOffsetXMm: bounds.clampedOffsetXMm,
                  startOffsetYMm: bounds.clampedOffsetYMm,
                  pxPerMmRendered,
                };
              }}
              onPointerMove={(e) => {
                const kind = interactionRef.current?.kind;
                if (kind !== 'move-outline' && kind !== 'rotate-outline') return;
                e.preventDefault();
                applyTransformMove(e.clientX, e.clientY, e.shiftKey, e.altKey);
              }}
              onPointerUp={(e) => {
                const kind = interactionRef.current?.kind;
                if (kind === 'move-outline' || kind === 'rotate-outline') {
                  interactionRef.current = null;
                }
                try {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                } catch {
                  // Ignore release errors
                }
              }}
              onPointerCancel={(e) => {
                const kind = interactionRef.current?.kind;
                if (kind === 'move-outline' || kind === 'rotate-outline') {
                  interactionRef.current = null;
                }
                try {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                } catch {
                  // Ignore release errors
                }
              }}
              style={{
                left: `${(outlineBounds.boxXMm / A4_WIDTH_MM) * 100}%`,
                top: `${(outlineBounds.boxYMm / A4_HEIGHT_MM) * 100}%`,
                width: `${(outlineBounds.boxWMm / A4_WIDTH_MM) * 100}%`,
                height: `${(outlineBounds.boxHMm / A4_HEIGHT_MM) * 100}%`,
                transform: `rotate(${config.outlineRotationDeg}deg)`,
                transformOrigin: 'center center',
              }}
              className={`absolute z-[15] pointer-events-auto touch-none select-none cursor-move rounded-sm border-2 transition-colors ${
                isOutlineSelected
                  ? 'border-dashed border-blue-500/80 hover:border-blue-600 active:border-blue-700 bg-blue-500/[0.03] hover:bg-blue-500/[0.06] active:bg-blue-500/[0.09]'
                  : 'border-transparent bg-transparent'
              }`}
            >
              {/* Single rotation stem + handle (shown only when selected; no resize handles) */}
              {isOutlineSelected && (
                <>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 w-px h-5 bg-blue-500/80"
                  />
                  <button
                    type="button"
                    aria-label="Rotate test outline"
                    title="Drag to rotate test outline"
                    onPointerDown={(e) => {
                      const box = e.currentTarget.parentElement;
                      if (!box) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setIsOutlineSelected(true);
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId);
                      } catch {
                        // Ignore capture errors on synthetic events
                      }
                      const rect = box.getBoundingClientRect();
                      const centerX = rect.left + rect.width / 2;
                      const centerY = rect.top + rect.height / 2;
                      const startAngleRad = Math.atan2(e.clientY - centerY, e.clientX - centerX);
                      interactionRef.current = {
                        kind: 'rotate-outline',
                        centerX,
                        centerY,
                        startAngleRad,
                        startRotationDeg: config.outlineRotationDeg,
                      };
                    }}
                    onPointerMove={(e) => {
                      if (interactionRef.current?.kind !== 'rotate-outline') return;
                      e.preventDefault();
                      e.stopPropagation();
                      applyTransformMove(e.clientX, e.clientY, e.shiftKey, e.altKey);
                    }}
                    onPointerUp={(e) => {
                      if (interactionRef.current?.kind === 'rotate-outline') {
                        interactionRef.current = null;
                      }
                      e.stopPropagation();
                      try {
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        }
                      } catch {
                        // Ignore release errors
                      }
                    }}
                    onPointerCancel={(e) => {
                      if (interactionRef.current?.kind === 'rotate-outline') {
                        interactionRef.current = null;
                      }
                      e.stopPropagation();
                      try {
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        }
                      } catch {
                        // Ignore release errors
                      }
                    }}
                    className="absolute -top-9 left-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-white dark:bg-zinc-900 border-2 border-blue-600 text-blue-600 dark:text-blue-400 shadow-sm flex items-center justify-center cursor-grab active:cursor-grabbing hover:scale-110 transition-transform touch-none"
                  >
                    <RotateCw className="w-3 h-3" aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          )}

          {/* Interactive preview-only free stretch, resize & skew handles */}
          {artworkBox && isArtworkSelected && (
            <div
              aria-hidden="true"
              style={{
                left: `${((artworkBox.cxMm - artworkBox.widthMm / 2) / A4_WIDTH_MM) * 100}%`,
                top: `${((artworkBox.cyMm - artworkBox.heightMm / 2) / A4_HEIGHT_MM) * 100}%`,
                width: `${(artworkBox.widthMm / A4_WIDTH_MM) * 100}%`,
                height: `${(artworkBox.heightMm / A4_HEIGHT_MM) * 100}%`,
                transform: `rotate(${config.artwork.rotationDeg}deg)`,
                transformOrigin: 'center center',
              }}
              className="absolute pointer-events-none border border-blue-500/75"
            >
              <div className="absolute -top-4 left-1/2 -translate-x-1/2 w-px h-4 bg-blue-500/70" />

              {ARTWORK_HANDLES.map((h) => (
                <div
                  key={h.id}
                  onPointerDown={(e) => handleArtworkHandleDown(e, h)}
                  style={{ cursor: h.cursor }}
                  className={`absolute pointer-events-auto ${h.className} ${
                    h.shape === 'corner'
                      ? 'w-2.5 h-2.5 rounded-xs bg-white border-2 border-blue-600 shadow-xs hover:scale-125 transition-transform'
                      : h.shape === 'edge-h'
                      ? 'w-5 h-1.5 rounded-full bg-white border border-blue-600 shadow-xs hover:bg-blue-50'
                      : h.shape === 'edge-v'
                      ? 'w-1.5 h-5 rounded-full bg-white border border-blue-600 shadow-xs hover:bg-blue-50'
                      : 'w-2.5 h-2.5 rotate-45 bg-blue-600 border border-white shadow-xs hover:scale-125 transition-transform'
                  }`}
                />
              ))}
            </div>
          )}

          {!artworkImg && !previewOutlineOnly && (
            <button
              type="button"
              onClick={() => uploadRef.current?.click()}
              className="absolute inset-0 m-auto h-fit w-fit px-4 py-2.5 rounded-xl bg-white/95 dark:bg-zinc-900/95 border border-zinc-200 dark:border-zinc-700 shadow-sm text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:border-blue-500 transition-colors flex items-center gap-2"
            >
              <Upload className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>Upload Image</span>
            </button>
          )}
        </div>
      </div>

      {/* Top Toolbar Crop Modal */}
      {cropModalOpen && artworkUrl && artworkImg && (
        <ArtworkCropModal
          artworkUrl={artworkUrl}
          artworkImg={artworkImg}
          initialCrop={config.artwork.crop}
          initialRotationDeg={config.artwork.rotationDeg}
          onApply={(nextCrop, nextRotationDeg) => {
            setConfig((prev) => ({
              ...prev,
              artwork: {
                ...prev.artwork,
                crop: nextCrop,
                rotationDeg: nextRotationDeg,
              },
            }));
            setCropModalOpen(false);
          }}
          onClose={() => setCropModalOpen(false)}
        />
      )}
    </div>
  );
}
