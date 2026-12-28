import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crop,
  Download,
  FileDown,
  FileText,
  Grid3x3,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  LayoutGrid,
  Lock,
  Maximize2,
  Minus,
  Moon,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Ruler,
  ScanLine,
  SlidersHorizontal,
  Smartphone,
  Square,
  Sun,
  Trash2,
  Unlock,
  Upload,
  Usb,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  PHONE_COVER_PRESETS,
  applyCropToItem,
  buildDuplexSheetOrder,
  getItemBleedWarning,
  getLayoutSheetIndices,
  getSheetDimensionsMm,
  setItemPhysicalSize,
} from '../lib/layoutEngine';
import {
  formatPageSelection,
  getNUpGrid,
  hasSheetTransformOverrides,
  parsePageRange,
  renderPdfPageForZoom,
  renderPlacedItemsToSheets,
  type ComposedSheetResult,
} from '../lib/pclProcessor';
import { CropMaskModal } from './CropMaskModal';
import { FreeformSheetCanvas } from './FreeformSheetCanvas';
import { PageInspectorModal } from './PageInspectorModal';
import {
  PhoneBackCoverCanvasView,
  PhoneBackCoverSidebarControls,
  PhoneBackCoverSidebarFooter,
  usePhoneCoverController,
} from './PhoneBackCoverMaker';
import type {
  AppUpdateInfo,
  DuplexFlipEdge,
  DuplexMode,
  NUpLayout,
  PhysicalUnit,
  PlacedSheetItem,
  PreparedPrintDocument,
  PrintJobOptions,
  PrintProgress,
  PrintQualityMode,
  ScaleMode,
  ScanOptions,
  ScanProgress,
  UsbDeviceStatus,
  WorkspaceScanItem,
} from '../types/device';

import appIconUrl from '../assets/images/m1005_direct_icon_1794933987058.jpg';

const APP_ICON_SRC = appIconUrl;

interface PrintWorkspaceProps {
  activeTab: 'print' | 'scan' | 'cover';
  onTabChange: (tab: 'print' | 'scan' | 'cover') => void;
  usbStatus: UsbDeviceStatus;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  isTauri: boolean;
  onWebUsbPair: () => void;
  onToggleSimulatedCable: () => void;
  // Print props
  options: PrintJobOptions;
  onOptionsChange: (next: PrintJobOptions) => void;
  onApplyNUpPreset: (nUp: NUpLayout) => void;
  preparedDoc: PreparedPrintDocument | null;
  layoutItems: PlacedSheetItem[];
  hasManualLayout: boolean;
  onUpdateLayoutItem: (id: string, next: PlacedSheetItem, markManual?: boolean) => void;
  onDeleteLayoutItem: (id: string) => void;
  onReorderLayoutItem: (id: string, direction: 'forward' | 'backward') => void;
  onResetToNUp: () => void;
  onFitSheetToPage: (targetId: string | null, sheetIndex: number) => void;
  parseProgress: { current: number; total: number } | null;
  isPrinting: boolean;
  isExportingPdf: boolean;
  printProgress: PrintProgress | null;
  statusMessage: { type: 'success' | 'error'; text: string } | null;
  onFilesSelected: (files: File[]) => void;
  onAddImages: (files: File[], targetSheetIndex?: number) => void;
  onLoadSamplePdf: () => void;
  onClearDocument: () => void;
  onPrintNow: () => void;
  onExportPdf: () => void;
  // Scan props
  scanOptions: ScanOptions;
  onScanOptionsChange: (next: ScanOptions) => void;
  isScanning: boolean;
  scanProgress: ScanProgress | null;
  scanMessage: { type: 'success' | 'error'; text: string } | null;
  workspaceScans: WorkspaceScanItem[];
  activeScanId: string | null;
  onSelectScan: (id: string) => void;
  onStartScan: () => void;
  onDownloadScan: (item: WorkspaceScanItem, format: 'png' | 'pdf') => void;
  onDeleteScan: (item: WorkspaceScanItem) => void;
  onPrintScan: (item: WorkspaceScanItem) => void;
  // Auto-updater props
  updateInfo: AppUpdateInfo | null;
  isCheckingUpdate: boolean;
  isInstallingUpdate: boolean;
  onCheckUpdates: () => void;
  onInstallUpdate: () => void;
}

const N_UP_OPTIONS: Array<{ id: NUpLayout; label: string; title: string }> = [
  { id: '1-up', label: '1-up', title: '1 page per sheet' },
  { id: '2x1', label: '2×1', title: '2 pages per sheet' },
  { id: '2x2', label: '2×2', title: '4 pages per sheet' },
  { id: '3x3', label: '3×3', title: '9 pages per sheet' },
  { id: '3x4', label: '3×4', title: '12 pages per sheet' },
];

const PRINT_QUALITY_OPTIONS: Array<{
  id: PrintQualityMode;
  label: string;
  title: string;
}> = [
  {
    id: 'smooth',
    label: 'Smooth Text',
    title: 'Anti-speckle soft threshold — eliminates heavy dot-dot noise on text and clean graphics',
  },
  {
    id: 'threshold',
    label: 'Sharp B&W',
    title: 'Crisp pure black & white threshold — best for scans, forms, and line art',
  },
  {
    id: 'ordered',
    label: 'Clean Screen',
    title: 'Even Bayer 4×4 halftone screen — uniform shading without random speckling',
  },
  {
    id: 'halftone',
    label: 'Photo Halftone',
    title: 'Floyd-Steinberg error diffusion — best for continuous-tone photographs',
  },
];

export function PrintWorkspace({
  activeTab,
  onTabChange,
  usbStatus,
  theme,
  onToggleTheme,
  isTauri,
  onWebUsbPair,
  onToggleSimulatedCable,
  options,
  onOptionsChange,
  onApplyNUpPreset,
  preparedDoc,
  layoutItems,
  hasManualLayout,
  onUpdateLayoutItem,
  onDeleteLayoutItem,
  onReorderLayoutItem,
  onResetToNUp,
  onFitSheetToPage,
  parseProgress,
  isPrinting,
  isExportingPdf,
  printProgress,
  statusMessage,
  onFilesSelected,
  onAddImages,
  onLoadSamplePdf,
  onClearDocument,
  onPrintNow,
  onExportPdf,
  scanOptions,
  onScanOptionsChange,
  isScanning,
  scanProgress,
  scanMessage,
  workspaceScans,
  activeScanId,
  onSelectScan,
  onStartScan,
  onDownloadScan,
  onDeleteScan,
  onPrintScan,
  updateInfo,
  isCheckingUpdate,
  isInstallingUpdate,
  onCheckUpdates,
  onInstallUpdate,
}: PrintWorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addImagesInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const phoneCoverController = usePhoneCoverController(usbStatus);
  const [isDragging, setIsDragging] = useState(false);
  const [viewMode, setViewMode] = useState<'sheet' | 'grid' | 'single'>('sheet');
  const [gridDensity, setGridDensity] = useState<'compact' | 'large'>('compact');
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [activeSheetIndex, setActiveSheetIndex] = useState(0);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [cropModalItemId, setCropModalItemId] = useState<string | null>(null);
  const [physicalUnit, setPhysicalUnit] = useState<PhysicalUnit>('mm');
  const [showMarginGuides, setShowMarginGuides] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [composedSheets, setComposedSheets] = useState<ComposedSheetResult[]>([]);
  const [inlineZoom, setInlineZoom] = useState<number | 'fit'>('fit');
  const [inlineZoomedUrl, setInlineZoomedUrl] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [scanZoom, setScanZoom] = useState<number | 'fit'>('fit');
  const [scanInspectorOpen, setScanInspectorOpen] = useState(false);
  const [iconFailed, setIconFailed] = useState(false);

  const totalDocPages = preparedDoc?.pageCount ?? 1;
  const parsedSelection = useMemo(
    () =>
      options.pageRangeMode === 'custom'
        ? parsePageRange(options.pageRangeInput, totalDocPages)
        : {
            pages: Array.from({ length: totalDocPages }, (_, i) => i + 1),
            error: null,
          },
    [options.pageRangeMode, options.pageRangeInput, totalDocPages]
  );

  const sheetIndices = useMemo(() => getLayoutSheetIndices(layoutItems), [layoutItems]);

  useEffect(() => {
    if (!preparedDoc) {
      setActivePageIndex(0);
      setActiveSheetIndex(0);
      setSelectedItemId(null);
      setComposedSheets([]);
      setInspectorOpen(false);
      setInlineZoom('fit');
      setInlineZoomedUrl(null);
      return;
    }
    setActivePageIndex(0);
    setActiveSheetIndex(0);
    setSelectedItemId(null);
    setInlineZoom('fit');
    setInlineZoomedUrl(null);
    setViewMode('sheet');
  }, [preparedDoc?.fileName]);

  useEffect(() => {
    setActiveSheetIndex((idx) =>
      sheetIndices.length === 0 ? 0 : Math.min(idx, sheetIndices.length - 1)
    );
  }, [sheetIndices.length]);

  useEffect(() => {
    setSelectedItemId((prev) =>
      prev && layoutItems.some((it) => it.id === prev) ? prev : null
    );
  }, [layoutItems]);

  // Compose exact rasterized sheet snapshots only for the Inspector modal or multi-sheet thumbnail strip
  // (keeps FreeformSheetCanvas dragging/resizing at 60fps with zero re-encode overhead on every pixel move)
  useEffect(() => {
    if (!preparedDoc || layoutItems.length === 0) {
      setComposedSheets([]);
      return;
    }
    if (!inspectorOpen && sheetIndices.length <= 1) {
      return;
    }

    let cancelled = false;
    const delay = inspectorOpen ? 0 : 180;
    const timer = window.setTimeout(() => {
      renderPlacedItemsToSheets(preparedDoc.pages, layoutItems, options, 'preview', true)
        .then((sheets) => {
          if (!cancelled) {
            setComposedSheets(sheets);
          }
        })
        .catch(() => {
          if (!cancelled) setComposedSheets([]);
        });
    }, delay);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    preparedDoc,
    layoutItems,
    inspectorOpen,
    sheetIndices.length,
    options.paperSize,
    options.grayscale,
    options.darkness,
    options.contrast,
    options.brightness,
    options.orientation,
    options.printQualityMode,
    options.ditherThreshold,
  ]);

  useEffect(() => {
    setInlineZoomedUrl(null);
    if (
      !preparedDoc ||
      preparedDoc.mimeType !== 'application/pdf' ||
      viewMode !== 'single' ||
      inlineZoom === 'fit' ||
      inlineZoom <= 100
    ) {
      return;
    }

    const page = preparedDoc.pages[Math.min(activePageIndex, preparedDoc.pages.length - 1)];
    if (!page) return;

    let cancelled = false;
    renderPdfPageForZoom(
      preparedDoc.rawBytes,
      page.pageNumber,
      inlineZoom,
      options.paperSize
    )
      .then((url) => {
        if (!cancelled) setInlineZoomedUrl(url);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [preparedDoc, viewMode, inlineZoom, activePageIndex, options.paperSize]);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (activeTab === 'cover') {
      // Let PhoneBackCoverCanvasView handle artwork drag-and-drop cleanly
      dragCounterRef.current = 0;
      setIsDragging(false);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);
    if (activeTab !== 'print') {
      onTabChange('print');
    }
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) {
      onFilesSelected(files);
    }
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (dragCounterRef.current === 1) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length > 0) {
      onFilesSelected(files);
    }
    e.target.value = '';
  };

  const handleAddImagesInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length > 0) {
      onAddImages(files, activeSheetIdx);
    }
    e.target.value = '';
  };

  const isParsing = parseProgress !== null;
  const selectedPageSet = new Set(parsedSelection.pages);
  const isPageRangeValid =
    options.pageRangeMode === 'all' ||
    (parsedSelection.error === null && parsedSelection.pages.length > 0);

  const canPrint =
    Boolean(preparedDoc) &&
    usbStatus.connected &&
    !isParsing &&
    !isPrinting &&
    (!hasManualLayout || layoutItems.length > 0);
  const canScan = usbStatus.connected && !isScanning;

  const pages = preparedDoc?.pages ?? [];
  const safeIndex = Math.min(activePageIndex, Math.max(0, pages.length - 1));
  const safeSheetIndex = Math.min(activeSheetIndex, Math.max(0, sheetIndices.length - 1));
  const activeSheetIdx = sheetIndices[safeSheetIndex] ?? 0;
  const focusedPage = pages[safeIndex] ?? null;
  const nUpGrid = getNUpGrid(options.nUp, options.orientation);
  const hasToneOrLayoutOverrides = hasSheetTransformOverrides(options);
  const filterClass = options.grayscale ? 'grayscale contrast-[1.06]' : '';
  const sheetMm = getSheetDimensionsMm(options.paperSize, options.orientation);
  const duplexPlan = useMemo(
    () =>
      buildDuplexSheetOrder(
        sheetIndices,
        options.duplexMode,
        options.duplexFlipEdge,
        options.duplexRotateEven180
      ),
    [sheetIndices, options.duplexMode, options.duplexFlipEdge, options.duplexRotateEven180]
  );
  const estimatedSheetCount =
    options.duplexMode === 'off' ? Math.max(1, sheetIndices.length) : duplexPlan.length;
  const hasEmptyDuplexRun =
    Boolean(preparedDoc) && options.duplexMode !== 'off' && duplexPlan.length === 0;
  const canPrintEffective = canPrint && !hasEmptyDuplexRun;

  const activeSheetItems = useMemo(
    () =>
      layoutItems
        .filter((it) => it.sheetIndex === activeSheetIdx)
        .sort((a, b) => b.zIndex - a.zIndex),
    [layoutItems, activeSheetIdx]
  );
  const targetLayoutItem =
    (selectedItemId ? layoutItems.find((it) => it.id === selectedItemId) : null) ??
    activeSheetItems[0] ??
    null;
  const targetItemBleedWarning = targetLayoutItem
    ? getItemBleedWarning(targetLayoutItem, sheetMm)
    : null;
  const activeCropItem = cropModalItemId
    ? layoutItems.find((it) => it.id === cropModalItemId) ?? null
    : null;
  const activeCropPage = activeCropItem
    ? pages.find((p) => p.pageNumber === activeCropItem.pageNumber) ?? null
    : null;

  const handleSwitchToAllPages = () => {
    onOptionsChange({
      ...options,
      pageRangeMode: 'all',
      pageRangeInput: '',
    });
  };

  const handleSwitchToCustomPages = () => {
    if (options.pageRangeMode === 'custom') return;
    onOptionsChange({
      ...options,
      pageRangeMode: 'custom',
      pageRangeInput: '',
    });
  };

  const handleSelectAllCustomPages = () => {
    if (!preparedDoc) return;
    const allRange = preparedDoc.pageCount > 1 ? `1-${preparedDoc.pageCount}` : '1';
    onOptionsChange({
      ...options,
      pageRangeMode: 'custom',
      pageRangeInput: allRange,
    });
  };

  const handleClearCustomPages = () => {
    onOptionsChange({
      ...options,
      pageRangeMode: 'custom',
      pageRangeInput: '',
    });
  };

  const handleTogglePageSelection = (pageNumber: number) => {
    if (!preparedDoc) return;
    const next = new Set(selectedPageSet);
    if (next.has(pageNumber)) {
      next.delete(pageNumber);
    } else {
      next.add(pageNumber);
    }
    const sorted = Array.from(next).sort((a, b) => a - b);
    onOptionsChange({
      ...options,
      pageRangeMode: 'custom',
      pageRangeInput: formatPageSelection(sorted),
    });
  };

  const activeScan =
    workspaceScans.find((s) => s.id === activeScanId) ?? workspaceScans[0] ?? null;

  const scanAsInspectorDoc: PreparedPrintDocument | null = activeScan
    ? {
        fileName: activeScan.fileName,
        fileSize: 0,
        mimeType: 'image/png',
        pageCount: 1,
        pages: [
          {
            pageNumber: 1,
            width: activeScan.width,
            height: activeScan.height,
            thumbnailDataUrl: activeScan.pngDataUrl,
            highResDataUrl: activeScan.pngDataUrl,
          },
        ],
        rawBytes: new Uint8Array(0),
      }
    : null;

  const sheetInspectorDoc: PreparedPrintDocument | null =
    preparedDoc && composedSheets.length > 0
      ? {
          fileName: `${preparedDoc.fileName} (${
            hasManualLayout ? 'Custom layout' : options.nUp
          }, ${options.orientation === 'landscape' ? 'Landscape' : 'Portrait'})`,
          fileSize: preparedDoc.fileSize,
          mimeType: 'image/png',
          pageCount: composedSheets.length,
          pages: composedSheets.map((s) => ({
            pageNumber: s.sheetNumber,
            width: s.width,
            height: s.height,
            thumbnailDataUrl: s.dataUrl,
            highResDataUrl: s.dataUrl,
          })),
          rawBytes: new Uint8Array(0),
        }
      : null;

  const openInspector = (idx: number) => {
    setActivePageIndex(idx);
    setInspectorOpen(true);
  };

  const handleResetToneAndLayout = () => {
    onOptionsChange({
      ...options,
      darkness: 0,
      contrast: 100,
      brightness: 100,
      printQualityMode: 'smooth',
      ditherThreshold: 136,
      scalePercent: 100,
      scaleMode: 'auto',
      orientation: 'portrait',
      nUp: '1-up',
      duplexMode: 'off',
      duplexRotateEven180: false,
    });
  };

  const sheetBaseWidth =
    options.orientation === 'landscape'
      ? options.paperSize === 'letter'
        ? 860
        : 880
      : options.paperSize === 'letter'
      ? 680
      : 660;
  const scanBaseWidth = activeScan?.paperSize === 'letter' ? 680 : 660;

  return (
    <div
      onDrop={handleDrop}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      className="flex flex-col lg:flex-row h-screen w-screen overflow-hidden bg-[#F5F5F7] dark:bg-[#111113] text-zinc-900 dark:text-zinc-100"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,image/png,image/jpeg,image/webp,image/gif,image/bmp,.txt,.md,.markdown,.csv,.tsv,.json,.xml,.yaml,.yml,.log,.ini,.conf,.html,.htm,.rtf"
        onChange={handleFileInput}
        className="hidden"
      />
      <input
        ref={addImagesInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        onChange={handleAddImagesInput}
        className="hidden"
      />

      {/* Left Sidebar: Branding, Connection Status, Tab Switcher & Controls */}
      <aside className="w-full lg:w-[348px] xl:w-[372px] shrink-0 bg-white dark:bg-[#1C1C1E] border-b lg:border-b-0 lg:border-r border-zinc-200/80 dark:border-zinc-800 flex flex-col min-h-0">
        {/* App Brand Header */}
        <div className="px-5 pt-5 pb-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-[22%] overflow-hidden bg-zinc-900 shadow-xs ring-1 ring-black/10 dark:ring-white/15 flex items-center justify-center shrink-0">
              {!iconFailed ? (
                <img
                  src={APP_ICON_SRC}
                  alt="M1005 Direct icon"
                  referrerPolicy="no-referrer"
                  onError={() => setIconFailed(true)}
                  className="w-full h-full object-cover scale-[1.28]"
                />
              ) : (
                <Printer className="w-5 h-5 text-zinc-200" aria-hidden="true" />
              )}
            </div>
            <h1 className="text-[16px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 truncate">
              M1005 Direct
            </h1>
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2 rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Scrollable Sidebar Body */}
        <div
          className={`flex-1 flex flex-col overflow-y-auto min-h-0 ${
            activeTab === 'cover' ? 'px-4 pb-4 gap-3' : 'px-5 pb-5 gap-5'
          }`}
        >
          {/* Printer Connection Status Card */}
          <div
            role="status"
            aria-live="polite"
            className="p-3.5 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/60 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  HP LaserJet M1005
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Direct USB Connection
                </p>
              </div>

              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium whitespace-nowrap shrink-0 ${
                  usbStatus.connected
                    ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400'
                    : 'border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-400'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    usbStatus.connected ? 'bg-emerald-500' : 'bg-red-500'
                  }`}
                />
                <span>{usbStatus.connected ? 'Printer Ready' : 'Disconnected'}</span>
              </div>
            </div>

            {!isTauri && (
              <div className="flex items-center gap-2 pt-2 border-t border-zinc-200/70 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={onWebUsbPair}
                  className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <Usb className="w-3 h-3" aria-hidden="true" />
                  <span>Pair USB</span>
                </button>
                <button
                  type="button"
                  onClick={onToggleSimulatedCable}
                  className="flex-1 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  {usbStatus.connected ? 'Unplug Cable' : 'Plug Cable'}
                </button>
              </div>
            )}
          </div>

          {/* Print / Scan / Cover Segmented Tab Switcher */}
          <div
            role="tablist"
            aria-label="Printer mode"
            className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'print'}
              onClick={() => onTabChange('print')}
              className={`flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                activeTab === 'print'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Print</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'scan'}
              onClick={() => onTabChange('scan')}
              className={`flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                activeTab === 'scan'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <ScanLine className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Scan</span>
            </button>

            <button
              type="button"
              role="tab"
              title="Phone Back Cover Maker"
              aria-selected={activeTab === 'cover'}
              onClick={() => onTabChange('cover')}
              className={`flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                activeTab === 'cover'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Cover</span>
            </button>
          </div>

          {activeTab === 'cover' ? (
            <PhoneBackCoverSidebarControls controller={phoneCoverController} />
          ) : activeTab === 'print' ? (
            <>
              {/* Drag-and-Drop Zone */}
              <div>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`flex flex-col items-center justify-center text-center px-4 py-5 rounded-xl border border-dashed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    isDragging
                      ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                      : 'border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900/40 hover:border-zinc-400 dark:hover:border-zinc-600'
                  }`}
                >
                  <Upload
                    className={`w-5 h-5 mb-2 ${
                      isDragging
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-zinc-400 dark:text-zinc-500'
                    }`}
                    aria-hidden="true"
                  />
                  <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    Drop PDF, images, or document
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    PDF, multiple PNG/JPEG, TXT, MD, CSV, RTF
                  </p>
                </div>

                {!preparedDoc && !isParsing && (
                  <div className="mt-2 flex justify-center">
                    <button
                      type="button"
                      onClick={onLoadSamplePdf}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                    >
                      Try sample 1-page PDF
                    </button>
                  </div>
                )}

                {isParsing && (
                  <div className="mt-2.5 px-3.5 py-2.5 rounded-xl bg-zinc-100 dark:bg-zinc-900 text-xs text-zinc-600 dark:text-zinc-300 tabular-nums">
                    Loading page {parseProgress.current} of {parseProgress.total}...
                  </div>
                )}

                {preparedDoc && !isParsing && (
                  <div className="mt-2.5 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-zinc-100/80 dark:bg-zinc-900/80 border border-zinc-200/70 dark:border-zinc-800">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {preparedDoc.mimeType === 'application/pdf' ? (
                        <FileText
                          className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <ImageIcon
                          className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {preparedDoc.fileName}
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                          {preparedDoc.pageCount}{' '}
                          {preparedDoc.pageCount === 1 ? 'page' : 'pages'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => addImagesInputRef.current?.click()}
                        title="Add images onto current sheet"
                        className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Add</span>
                      </button>
                      <button
                        type="button"
                        onClick={onClearDocument}
                        aria-label="Remove document"
                        className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Print Controls */}
              <div className="border-t border-zinc-200/80 dark:border-zinc-800 pt-4 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <label
                    htmlFor="copies-input"
                    className="text-sm font-medium text-zinc-900 dark:text-zinc-100"
                  >
                    Copies
                  </label>
                  <div className="flex items-center border border-zinc-200 dark:border-zinc-700 rounded-lg overflow-hidden bg-zinc-50 dark:bg-zinc-900">
                    <button
                      type="button"
                      aria-label="Decrease copies"
                      onClick={() =>
                        onOptionsChange({ ...options, copies: Math.max(1, options.copies - 1) })
                      }
                      className="px-2.5 py-1.5 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <input
                      id="copies-input"
                      type="number"
                      min={1}
                      max={99}
                      value={options.copies}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        if (!Number.isNaN(val)) {
                          onOptionsChange({
                            ...options,
                            copies: Math.max(1, Math.min(99, val)),
                          });
                        }
                      }}
                      className="w-11 text-center text-sm font-medium tabular-nums bg-transparent text-zinc-900 dark:text-zinc-100 focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label="Increase copies"
                      onClick={() =>
                        onOptionsChange({ ...options, copies: Math.min(99, options.copies + 1) })
                      }
                      className="px-2.5 py-1.5 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    Grayscale
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={options.grayscale}
                    aria-label="Grayscale"
                    onClick={() =>
                      onOptionsChange({ ...options, grayscale: !options.grayscale })
                    }
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                      options.grayscale
                        ? 'bg-blue-600 dark:bg-blue-500'
                        : 'bg-zinc-300 dark:bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                        options.grayscale ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    Resolution
                  </span>
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                    {([300, 600] as const).map((dpi) => (
                      <button
                        key={dpi}
                        type="button"
                        onClick={() => onOptionsChange({ ...options, dpi })}
                        className={`px-3 py-1 text-xs font-medium tabular-nums rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                          options.dpi === dpi
                            ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                        }`}
                      >
                        {dpi} DPI
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    Paper Size
                  </span>
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                    {(
                      [
                        { id: 'a4', label: 'A4' },
                        { id: 'letter', label: 'Letter' },
                      ] as const
                    ).map((fmt) => (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => onOptionsChange({ ...options, paperSize: fmt.id })}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                          options.paperSize === fmt.id
                            ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                        }`}
                      >
                        {fmt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Page Range / Specific Pages */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      Pages
                    </span>
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                      <button
                        type="button"
                        onClick={handleSwitchToAllPages}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                          options.pageRangeMode === 'all'
                            ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                        }`}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={handleSwitchToCustomPages}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                          options.pageRangeMode === 'custom'
                            ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                        }`}
                      >
                        Custom
                      </button>
                    </div>
                  </div>

                  {options.pageRangeMode === 'custom' && (
                    <div className="space-y-2.5">
                      <input
                        id="page-range-input"
                        type="text"
                        value={options.pageRangeInput}
                        placeholder="e.g. 1, 3, 5-8"
                        aria-label="Custom page range"
                        onChange={(e) =>
                          onOptionsChange({ ...options, pageRangeInput: e.target.value })
                        }
                        className={`w-full px-3 py-2 text-xs font-medium tabular-nums rounded-lg border bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 ${
                          preparedDoc && parsedSelection.error
                            ? 'border-red-400 dark:border-red-700 focus:ring-red-500/40'
                            : 'border-zinc-200 dark:border-zinc-700 focus:ring-blue-500'
                        }`}
                      />

                      {preparedDoc ? (
                        <>
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            {parsedSelection.error ? (
                              <span className="text-red-600 dark:text-red-400 font-medium min-w-0 break-words">
                                {parsedSelection.error}
                              </span>
                            ) : parsedSelection.pages.length === 0 ? (
                              <span className="text-amber-600 dark:text-amber-400 font-medium tabular-nums">
                                0 of {preparedDoc.pageCount} selected
                              </span>
                            ) : (
                              <span className="text-zinc-500 dark:text-zinc-400 tabular-nums">
                                {parsedSelection.pages.length} of {preparedDoc.pageCount}{' '}
                                {parsedSelection.pages.length === 1 ? 'page' : 'pages'} selected
                              </span>
                            )}

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={
                                  parsedSelection.error === null &&
                                  parsedSelection.pages.length === preparedDoc.pageCount
                                }
                                onClick={handleSelectAllCustomPages}
                                className="text-blue-600 dark:text-blue-400 hover:underline font-medium disabled:opacity-40 disabled:no-underline disabled:cursor-not-allowed"
                              >
                                Select All
                              </button>
                              <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
                                ·
                              </span>
                              <button
                                type="button"
                                disabled={
                                  parsedSelection.pages.length === 0 &&
                                  options.pageRangeInput.trim().length === 0
                                }
                                onClick={handleClearCustomPages}
                                className="text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 hover:underline font-medium disabled:opacity-40 disabled:no-underline disabled:cursor-not-allowed"
                              >
                                Clear
                              </button>
                            </div>
                          </div>

                          <div
                            role="group"
                            aria-label="Select pages to print"
                            className="max-h-36 overflow-y-auto grid grid-cols-4 gap-1.5 p-2 rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50"
                          >
                            {pages.map((page) => {
                              const isChecked = selectedPageSet.has(page.pageNumber);
                              return (
                                <label
                                  key={page.pageNumber}
                                  title={`Page ${page.pageNumber}`}
                                  className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-xs font-medium tabular-nums cursor-pointer select-none transition-colors ${
                                    isChecked
                                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                                      : 'border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-600'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => handleTogglePageSelection(page.pageNumber)}
                                    aria-label={`Page ${page.pageNumber}`}
                                    className="sr-only"
                                  />
                                  <span
                                    aria-hidden="true"
                                    className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 transition-colors ${
                                      isChecked
                                        ? 'bg-blue-600 border-blue-600 text-white'
                                        : 'border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-transparent'
                                    }`}
                                  >
                                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                                  </span>
                                  <span className="truncate">{page.pageNumber}</span>
                                </label>
                              );
                            })}
                          </div>
                        </>
                      ) : (
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Load a PDF, image, or document to select pages.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Xerox-Style Tone & Sheet Layout Controls */}
                <div className="border-t border-zinc-200/80 dark:border-zinc-800 pt-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
                      <span>Xerox Tone &amp; Layout</span>
                    </div>
                    {hasToneOrLayoutOverrides && (
                      <button
                        type="button"
                        onClick={handleResetToneAndLayout}
                        className="flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>

                  {/* Orientation */}
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Orientation
                    </span>
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                      {(
                        [
                          { id: 'portrait', label: 'Portrait' },
                          { id: 'landscape', label: 'Landscape' },
                        ] as const
                      ).map((orient) => (
                        <button
                          key={orient.id}
                          type="button"
                          onClick={() =>
                            onOptionsChange({ ...options, orientation: orient.id })
                          }
                          className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                            options.orientation === orient.id
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                          }`}
                        >
                          {orient.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* N-Up / Macro Layout Preset */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Pages per Sheet (N-Up)
                      </span>
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap">
                        {hasManualLayout ? 'Custom layout' : `${nUpGrid.perSheet} / sheet`}
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                      {N_UP_OPTIONS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          title={`Arrange pages in ${preset.title} grid`}
                          onClick={() => onApplyNUpPreset(preset.id)}
                          className={`py-1 text-[11px] font-medium tabular-nums rounded-md transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                            options.nUp === preset.id && !hasManualLayout
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                              : options.nUp === preset.id && hasManualLayout
                              ? 'bg-white/70 dark:bg-zinc-800/70 text-zinc-700 dark:text-zinc-300'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    {hasManualLayout && preparedDoc && (
                      <button
                        type="button"
                        onClick={onResetToNUp}
                        className="w-full flex items-center justify-center gap-1.5 py-1.5 text-[11px] font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        <span>Reset to N-up Grid</span>
                      </button>
                    )}
                  </div>

                  {/* Page Scale Mode & Slider (Always active — never disabled on manual/N-up) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <label htmlFor="scale-slider" className="font-medium text-zinc-700 dark:text-zinc-300">
                        Page Scale
                      </label>
                      <div className="flex items-center gap-2 shrink-0">
                        {options.scalePercent !== 100 && (
                          <button
                            type="button"
                            onClick={() =>
                              onOptionsChange({
                                ...options,
                                scalePercent: 100,
                              })
                            }
                            className="text-[10px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            100%
                          </button>
                        )}
                        <span className="font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
                          {options.scalePercent}%
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                      {(
                        [
                          { id: 'auto', label: 'Auto', title: 'Keep explicit scale percentage when changing N-up layouts' },
                          { id: 'uniform', label: 'Uniform', title: 'Apply scale percentage uniformly across all placed items' },
                          { id: 'manual', label: 'Manual', title: 'Independent per-item drag/resize with live percentage adjustment' },
                        ] as Array<{ id: ScaleMode; label: string; title: string }>
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          title={mode.title}
                          onClick={() =>
                            onOptionsChange({
                              ...options,
                              scaleMode: mode.id,
                            })
                          }
                          className={`py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                            options.scaleMode === mode.id
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                    <input
                      id="scale-slider"
                      type="range"
                      min={25}
                      max={200}
                      step={5}
                      value={options.scalePercent}
                      title="Scale items proportionally across sheets (exact physical-size items remain locked in mm)"
                      onChange={(e) =>
                        onOptionsChange({
                          ...options,
                          scalePercent: Number(e.target.value),
                        })
                      }
                      className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                    />
                  </div>

                  {/* Exact Physical Size / Phone Cover Mode */}
                  {preparedDoc && targetLayoutItem && (
                    <div className="p-3 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-zinc-900/50 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-900 dark:text-zinc-100 min-w-0">
                          <Ruler className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" aria-hidden="true" />
                          <span className="truncate">Physical Size</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {(['mm', 'cm'] as const).map((unit) => (
                            <button
                              key={unit}
                              type="button"
                              onClick={() => setPhysicalUnit(unit)}
                              className={`px-1.5 py-0.5 text-[10px] font-semibold rounded transition-colors ${
                                physicalUnit === unit
                                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                                  : 'text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                              }`}
                            >
                              {unit}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-0.5">
                          <span className="block text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                            Width ({physicalUnit})
                          </span>
                          <input
                            type="number"
                            step={physicalUnit === 'mm' ? 0.5 : 0.05}
                            min={physicalUnit === 'mm' ? 5 : 0.5}
                            max={physicalUnit === 'mm' ? 500 : 50}
                            value={Number(
                              (
                                (targetLayoutItem.width * sheetMm.width) /
                                (physicalUnit === 'cm' ? 10 : 1)
                              ).toFixed(physicalUnit === 'cm' ? 2 : 1)
                            )}
                            onChange={(e) => {
                              const raw = parseFloat(e.target.value);
                              if (!Number.isFinite(raw) || raw <= 0) return;
                              const nextWMm = physicalUnit === 'cm' ? raw * 10 : raw;
                              const curHMm = targetLayoutItem.height * sheetMm.height;
                              onUpdateLayoutItem(
                                targetLayoutItem.id,
                                setItemPhysicalSize(targetLayoutItem, nextWMm, curHMm, 'width', sheetMm),
                                true
                              );
                            }}
                            className="w-full px-2 py-1 text-xs font-medium tabular-nums rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="block text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                            Height ({physicalUnit})
                          </span>
                          <input
                            type="number"
                            step={physicalUnit === 'mm' ? 0.5 : 0.05}
                            min={physicalUnit === 'mm' ? 5 : 0.5}
                            max={physicalUnit === 'mm' ? 500 : 50}
                            value={Number(
                              (
                                (targetLayoutItem.height * sheetMm.height) /
                                (physicalUnit === 'cm' ? 10 : 1)
                              ).toFixed(physicalUnit === 'cm' ? 2 : 1)
                            )}
                            onChange={(e) => {
                              const raw = parseFloat(e.target.value);
                              if (!Number.isFinite(raw) || raw <= 0) return;
                              const nextHMm = physicalUnit === 'cm' ? raw * 10 : raw;
                              const curWMm = targetLayoutItem.width * sheetMm.width;
                              onUpdateLayoutItem(
                                targetLayoutItem.id,
                                setItemPhysicalSize(targetLayoutItem, curWMm, nextHMm, 'height', sheetMm),
                                true
                              );
                            }}
                            className="w-full px-2 py-1 text-xs font-medium tabular-nums rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </label>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateLayoutItem(
                              targetLayoutItem.id,
                              { ...targetLayoutItem, lockAspect: !targetLayoutItem.lockAspect },
                              true
                            )
                          }
                          title={
                            targetLayoutItem.lockAspect
                              ? 'Aspect ratio locked — width & height scale proportionally. Click to unlock for free resizing.'
                              : 'Free resize enabled — width & height change independently. Click to lock proportions.'
                          }
                          className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                            targetLayoutItem.lockAspect
                              ? 'border-blue-500/70 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                              : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                          }`}
                        >
                          {targetLayoutItem.lockAspect ? (
                            <Lock className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <Unlock className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{targetLayoutItem.lockAspect ? 'Ratio Locked' : 'Free Resize'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateLayoutItem(
                              targetLayoutItem.id,
                              {
                                ...targetLayoutItem,
                                x: 0.5 - targetLayoutItem.width / 2,
                                y: 0.5 - targetLayoutItem.height / 2,
                              },
                              true
                            )
                          }
                          title="Center item horizontally and vertically on sheet"
                          className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
                        >
                          Center
                        </button>
                      </div>

                      <div className="space-y-1">
                        <span className="block text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                          Phone Back Cover Presets
                        </span>
                        <select
                          aria-label="Apply phone back cover exact size preset"
                          defaultValue=""
                          onChange={(e) => {
                            const preset = PHONE_COVER_PRESETS.find(
                              (p) => p.label === e.target.value
                            );
                            if (preset) {
                              onUpdateLayoutItem(
                                targetLayoutItem.id,
                                setItemPhysicalSize(
                                  targetLayoutItem,
                                  preset.widthMm,
                                  preset.heightMm,
                                  'both',
                                  sheetMm
                                ),
                                true
                              );
                            }
                            e.target.value = '';
                          }}
                          className="w-full px-2 py-1 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-800 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          <option value="" disabled>
                            Choose exact cover dimensions...
                          </option>
                          {PHONE_COVER_PRESETS.map((preset) => (
                            <option key={preset.label} value={preset.label}>
                              {preset.label} ({preset.widthMm} × {preset.heightMm} mm)
                            </option>
                          ))}
                        </select>
                      </div>

                      {targetItemBleedWarning?.message && (
                        <div
                          className={`flex items-start gap-1.5 px-2 py-1.5 rounded-md text-[10px] font-medium leading-snug ${
                            targetItemBleedWarning.exceedsSheet
                              ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60'
                              : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60'
                          }`}
                        >
                          <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{targetItemBleedWarning.message}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Duplex / Two-Sided Xerox Helper */}
                  <div className="p-3 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-zinc-900/50 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                        <BookOpen className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
                        <span>Duplex (Two-Sided)</span>
                      </div>
                      {options.duplexMode !== 'off' && (
                        <span className="text-[10px] font-medium text-blue-600 dark:text-blue-400 tabular-nums whitespace-nowrap">
                          {duplexPlan.length} {duplexPlan.length === 1 ? 'sheet' : 'sheets'}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-950 border border-zinc-200/80 dark:border-zinc-800">
                      {(
                        [
                          { id: 'off', label: 'Off' },
                          { id: 'odd', label: 'Odd (Front)' },
                          { id: 'even', label: 'Even (Back)' },
                        ] as Array<{ id: DuplexMode; label: string }>
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() =>
                            onOptionsChange({ ...options, duplexMode: mode.id })
                          }
                          className={`py-1 text-[10px] font-medium rounded-md transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                            options.duplexMode === mode.id
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>

                    {options.duplexMode !== 'off' && (
                      <div className="space-y-2 pt-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-medium text-zinc-600 dark:text-zinc-400">
                            Flip Edge
                          </span>
                          <div className="flex items-center gap-1 p-0.5 rounded-md bg-zinc-100 dark:bg-zinc-950 border border-zinc-200/80 dark:border-zinc-800">
                            {(
                              [
                                { id: 'long', label: 'Long Edge' },
                                { id: 'short', label: 'Short Edge' },
                              ] as Array<{ id: DuplexFlipEdge; label: string }>
                            ).map((edge) => (
                              <button
                                key={edge.id}
                                type="button"
                                onClick={() =>
                                  onOptionsChange({
                                    ...options,
                                    duplexFlipEdge: edge.id,
                                  })
                                }
                                className={`px-2 py-0.5 text-[10px] font-medium rounded transition-colors whitespace-nowrap ${
                                  options.duplexFlipEdge === edge.id
                                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                                    : 'text-zinc-500 dark:text-zinc-400'
                                }`}
                              >
                                {edge.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {options.duplexMode === 'even' && (
                          <label className="flex items-center justify-between gap-2 text-[10px] font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer">
                            <span>Rotate Even Pages 180°</span>
                            <input
                              type="checkbox"
                              checked={options.duplexRotateEven180}
                              onChange={(e) =>
                                onOptionsChange({
                                  ...options,
                                  duplexRotateEven180: e.target.checked,
                                })
                              }
                              className="w-3.5 h-3.5 rounded accent-blue-600"
                            />
                          </label>
                        )}

                        <p className="text-[10px] leading-snug text-zinc-500 dark:text-zinc-400">
                          {duplexPlan.length === 0
                            ? 'No matching sheets for this pass (add at least 2 sheets for Even backs).'
                            : options.duplexMode === 'odd'
                            ? `Order: sheets ${duplexPlan.map((s) => s.sheetNumber).join(', ')}. After printing, keep stack order, flip printed side down${
                                options.duplexFlipEdge === 'short' ? ' (top edge in first)' : ''
                              }, and re-insert into tray for Even (Back).`
                            : `Reversed order: sheets ${duplexPlan.map((s) => s.sheetNumber).join(', ')}. Load Odd-printed stack face-down (${
                                options.duplexFlipEdge === 'short' ? 'top edge toward feed rollers' : 'same leading edge'
                              }) before printing.`}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Toner Darkness */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="darkness-slider" className="font-medium text-zinc-700 dark:text-zinc-300">
                        Toner Darkness
                      </label>
                      <span className="font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
                        {options.darkness > 0 ? `+${options.darkness}` : options.darkness}
                      </span>
                    </div>
                    <input
                      id="darkness-slider"
                      type="range"
                      min={-50}
                      max={50}
                      step={5}
                      value={options.darkness}
                      onChange={(e) =>
                        onOptionsChange({
                          ...options,
                          darkness: Number(e.target.value),
                        })
                      }
                      className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                    />
                  </div>

                  {/* Contrast & Brightness */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <label htmlFor="contrast-slider" className="font-medium text-zinc-700 dark:text-zinc-300">
                          Contrast
                        </label>
                        <span className="text-zinc-600 dark:text-zinc-400 tabular-nums">
                          {options.contrast}%
                        </span>
                      </div>
                      <input
                        id="contrast-slider"
                        type="range"
                        min={50}
                        max={150}
                        step={5}
                        value={options.contrast}
                        onChange={(e) =>
                          onOptionsChange({
                            ...options,
                            contrast: Number(e.target.value),
                          })
                        }
                        className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <label htmlFor="brightness-slider" className="font-medium text-zinc-700 dark:text-zinc-300">
                          Brightness
                        </label>
                        <span className="text-zinc-600 dark:text-zinc-400 tabular-nums">
                          {options.brightness}%
                        </span>
                      </div>
                      <input
                        id="brightness-slider"
                        type="range"
                        min={50}
                        max={150}
                        step={5}
                        value={options.brightness}
                        onChange={(e) =>
                          onOptionsChange({
                            ...options,
                            brightness: Number(e.target.value),
                          })
                        }
                        className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Output Quality (Anti-Dither / Dot-Pattern Elimination) */}
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Output Quality
                      </span>
                      <span className="text-[10px] text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                        {options.printQualityMode === 'halftone'
                          ? 'Error diffusion'
                          : 'Anti-speckle'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                      {PRINT_QUALITY_OPTIONS.map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          title={mode.title}
                          onClick={() =>
                            onOptionsChange({
                              ...options,
                              printQualityMode: mode.id,
                            })
                          }
                          className={`py-1 px-2 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                            options.printQualityMode === mode.id
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>

                    {options.printQualityMode !== 'ordered' && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <label htmlFor="threshold-slider" className="font-medium text-zinc-700 dark:text-zinc-300">
                            Black / White Threshold
                          </label>
                          <span className="text-zinc-600 dark:text-zinc-400 tabular-nums">
                            {options.ditherThreshold}
                          </span>
                        </div>
                        <input
                          id="threshold-slider"
                          type="range"
                          min={64}
                          max={220}
                          step={4}
                          value={options.ditherThreshold}
                          onChange={(e) =>
                            onOptionsChange({
                              ...options,
                              ditherThreshold: Number(e.target.value),
                            })
                          }
                          className="w-full h-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 accent-blue-600 cursor-pointer"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : (
            /* Scan Tab Controls */
            <div className="space-y-5">
              <div className="space-y-2">
                <span className="block text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Resolution
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                  {([150, 300, 600] as const).map((dpi) => (
                    <button
                      key={dpi}
                      type="button"
                      onClick={() => onScanOptionsChange({ ...scanOptions, dpi })}
                      className={`py-1.5 text-xs font-medium tabular-nums rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        scanOptions.dpi === dpi
                          ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      {dpi} DPI
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Color Mode
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                  {(
                    [
                      { id: 'grayscale', label: 'Grayscale' },
                      { id: 'color', label: 'Color' },
                      { id: 'lineart', label: 'B&W' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() =>
                        onScanOptionsChange({ ...scanOptions, colorMode: mode.id })
                      }
                      className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        scanOptions.colorMode === mode.id
                          ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 pt-1">
                <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Paper Size
                </span>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                  {(
                    [
                      { id: 'a4', label: 'A4' },
                      { id: 'letter', label: 'Letter' },
                    ] as const
                  ).map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() =>
                        onScanOptionsChange({ ...scanOptions, paperSize: fmt.id })
                      }
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        scanOptions.paperSize === fmt.id
                          ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      {fmt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="border-t border-zinc-200/80 dark:border-zinc-800 pt-4">
                <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                  Captured scans are saved directly to your app workspace as lossless PNG
                  images and can be exported as PDF or sent straight to print.
                </p>
              </div>
            </div>
          )}

          {/* Quiet Software Version & Auto-Updater Row */}
          <div className="pt-3 mt-auto border-t border-zinc-200/70 dark:border-zinc-800/80 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-zinc-500 dark:text-zinc-400 tabular-nums">
                M1005 Direct · v{updateInfo?.currentVersion ?? '1.0.0'}
              </span>
              {updateInfo?.available ? (
                <button
                  type="button"
                  disabled={isInstallingUpdate}
                  onClick={onInstallUpdate}
                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isInstallingUpdate
                    ? 'Installing...'
                    : `Install v${updateInfo.version ?? 'New'}`}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isCheckingUpdate}
                  onClick={onCheckUpdates}
                  className="inline-flex items-center gap-1 font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${isCheckingUpdate ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{isCheckingUpdate ? 'Checking...' : 'Check Updates'}</span>
                </button>
              )}
            </div>
            {updateInfo && !updateInfo.available && updateInfo.message && (
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">
                {updateInfo.message}
              </p>
            )}
          </div>
        </div>

        {/* Sticky Bottom Sidebar Action */}
        <div
          className={`border-t border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#1C1C1E] shrink-0 ${
            activeTab === 'cover' ? 'p-4 space-y-2.5' : 'p-5 space-y-3'
          }`}
        >
          {activeTab === 'cover' ? (
            <PhoneBackCoverSidebarFooter
              controller={phoneCoverController}
              usbStatus={usbStatus}
            />
          ) : activeTab === 'print' ? (
            <>
              {printProgress && isPrinting && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-300 tabular-nums">
                    <span>
                      Printing {options.nUp === '1-up' && !hasManualLayout ? 'page' : 'sheet'}{' '}
                      {printProgress.currentPage} of {printProgress.totalPages}
                    </span>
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
                  className={`flex items-start gap-2 px-3 py-2 rounded-lg text-xs font-medium ${
                    statusMessage.type === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/60'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/60'
                  }`}
                >
                  {statusMessage.type === 'success' && (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <span className="min-w-0 break-words leading-relaxed">{statusMessage.text}</span>
                </div>
              )}

              <button
                type="button"
                disabled={!canPrintEffective}
                onClick={onPrintNow}
                className={`w-full flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#1C1C1E] ${
                  canPrintEffective
                    ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs cursor-pointer'
                    : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                }`}
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                <span>
                  {isPrinting
                    ? 'Printing...'
                    : hasEmptyDuplexRun
                    ? options.duplexMode === 'even'
                      ? 'No Even Back Sheets'
                      : 'No Odd Front Sheets'
                    : preparedDoc && options.duplexMode !== 'off'
                    ? `Print ${estimatedSheetCount} ${
                        options.duplexMode === 'odd' ? 'Front' : 'Back'
                      } ${estimatedSheetCount === 1 ? 'Sheet' : 'Sheets'}`
                    : preparedDoc && (options.nUp !== '1-up' || hasManualLayout) && sheetIndices.length > 0
                    ? `Print ${estimatedSheetCount} ${
                        estimatedSheetCount === 1 ? 'Sheet' : 'Sheets'
                      }`
                    : options.pageRangeMode === 'custom' &&
                      isPageRangeValid &&
                      preparedDoc
                    ? `Print ${parsedSelection.pages.length} ${
                        parsedSelection.pages.length === 1 ? 'Page' : 'Pages'
                      }`
                    : 'Print Now'}
                </span>
              </button>
            </>
          ) : (
            <>
              {scanProgress && isScanning && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-300 tabular-nums">
                    <span>{scanProgress.stage}</span>
                    <span>{scanProgress.percent}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-blue-600 dark:bg-blue-500 transition-all duration-150"
                      style={{ width: `${scanProgress.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {scanMessage && !isScanning && (
                <div
                  className={`flex items-start gap-2 px-3 py-2 rounded-lg text-xs font-medium ${
                    scanMessage.type === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/60'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/60'
                  }`}
                >
                  {scanMessage.type === 'success' && (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <span className="min-w-0 break-words leading-relaxed">{scanMessage.text}</span>
                </div>
              )}

              <button
                type="button"
                disabled={!canScan}
                onClick={onStartScan}
                className={`w-full flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#1C1C1E] ${
                  canScan
                    ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs cursor-pointer'
                    : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                }`}
              >
                <ScanLine className="w-4 h-4" aria-hidden="true" />
                <span>{isScanning ? 'Scanning...' : 'Start Scan'}</span>
              </button>
            </>
          )}
        </div>
      </aside>

      {/* Right Main Area */}
      <main className="flex-1 min-w-0 flex flex-col bg-[#F5F5F7] dark:bg-[#111113] overflow-hidden">
        {activeTab === 'cover' ? (
          <PhoneBackCoverCanvasView controller={phoneCoverController} />
        ) : activeTab === 'print' ? (
          preparedDoc ? (
            <>
              {/* Clean Print Preview Toolbar */}
              <div className="h-14 px-6 border-b border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#1C1C1E] flex items-center justify-between gap-4 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    {preparedDoc.fileName}
                  </h2>
                  <span className="hidden md:inline text-xs text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap shrink-0">
                    {options.paperSize.toUpperCase()} ·{' '}
                    {options.orientation === 'landscape' ? 'Landscape' : 'Portrait'} ·{' '}
                    {hasManualLayout ? 'Custom' : options.nUp}
                    {viewMode === 'sheet' && sheetIndices.length > 0
                      ? ` · ${sheetIndices.length} ${
                          sheetIndices.length === 1 ? 'Sheet' : 'Sheets'
                        }`
                      : options.pageRangeMode === 'custom'
                      ? ` · ${parsedSelection.pages.length}/${preparedDoc.pageCount} Selected`
                      : ` · ${preparedDoc.pageCount} ${
                          preparedDoc.pageCount === 1 ? 'Page' : 'Pages'
                        }`}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {(viewMode === 'single' || viewMode === 'sheet') && (
                    <div className="flex items-center gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                      <button
                        type="button"
                        onClick={() =>
                          setInlineZoom((z) => {
                            const cur = z === 'fit' ? 100 : z;
                            return Math.max(50, cur - 25);
                          })
                        }
                        aria-label="Zoom out"
                        className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-800 transition-colors"
                      >
                        <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setInlineZoom('fit')}
                        className={`px-2 py-1 text-xs font-medium tabular-nums rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          inlineZoom === 'fit'
                            ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                        }`}
                      >
                        {inlineZoom === 'fit' ? 'Fit' : `${inlineZoom}%`}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setInlineZoom((z) => {
                            const cur = z === 'fit' ? 100 : z;
                            return Math.min(250, cur + 25);
                          })
                        }
                        aria-label="Zoom in"
                        className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-800 transition-colors"
                      >
                        <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {viewMode === 'sheet' && sheetIndices.length > 1 && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={safeSheetIndex === 0}
                        onClick={() => {
                          setSelectedItemId(null);
                          setActiveSheetIndex((i) => Math.max(0, i - 1));
                        }}
                        aria-label="Previous sheet"
                        className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                      >
                        <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300 tabular-nums whitespace-nowrap">
                        {safeSheetIndex + 1} / {sheetIndices.length}
                      </span>
                      <button
                        type="button"
                        disabled={safeSheetIndex >= sheetIndices.length - 1}
                        onClick={() => {
                          setSelectedItemId(null);
                          setActiveSheetIndex((i) =>
                            Math.min(sheetIndices.length - 1, i + 1)
                          );
                        }}
                        aria-label="Next sheet"
                        className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                      >
                        <ChevronRight className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {viewMode === 'grid' && preparedDoc.pageCount > 1 && (
                    <div className="hidden sm:flex items-center gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                      <button
                        type="button"
                        onClick={() => setGridDensity('compact')}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          gridDensity === 'compact'
                            ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                        }`}
                      >
                        Compact
                      </button>
                      <button
                        type="button"
                        onClick={() => setGridDensity('large')}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          gridDensity === 'large'
                            ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                        }`}
                      >
                        Large
                      </button>
                    </div>
                  )}

                  {viewMode === 'single' && preparedDoc.pageCount > 1 && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={safeIndex === 0}
                        onClick={() => setActivePageIndex((i) => Math.max(0, i - 1))}
                        aria-label="Previous page"
                        className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                      >
                        <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300 tabular-nums whitespace-nowrap">
                        {safeIndex + 1} / {preparedDoc.pageCount}
                      </span>
                      <button
                        type="button"
                        disabled={safeIndex >= preparedDoc.pageCount - 1}
                        onClick={() =>
                          setActivePageIndex((i) =>
                            Math.min(preparedDoc.pageCount - 1, i + 1)
                          )
                        }
                        aria-label="Next page"
                        className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                      >
                        <ChevronRight className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {viewMode === 'single' && preparedDoc.pageCount > 1 && focusedPage && (
                    <button
                      type="button"
                      onClick={() => handleTogglePageSelection(focusedPage.pageNumber)}
                      aria-pressed={selectedPageSet.has(focusedPage.pageNumber)}
                      className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        selectedPageSet.has(focusedPage.pageNumber)
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                          : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                      }`}
                    >
                      <Check
                        className={`w-3.5 h-3.5 ${
                          selectedPageSet.has(focusedPage.pageNumber)
                            ? 'opacity-100'
                            : 'opacity-40'
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {selectedPageSet.has(focusedPage.pageNumber) ? 'Selected' : 'Excluded'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      openInspector(viewMode === 'sheet' ? safeSheetIndex : safeIndex)
                    }
                    className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Inspect</span>
                  </button>

                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                    <button
                      type="button"
                      onClick={() => setViewMode('sheet')}
                      className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        viewMode === 'sheet'
                          ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Live Sheet</span>
                    </button>

                    {preparedDoc.pageCount > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setViewMode('grid')}
                          className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                            viewMode === 'grid'
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                          }`}
                        >
                          <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Pages</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode('single')}
                          className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                            viewMode === 'single'
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                          }`}
                        >
                          <Square className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Focus</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {viewMode === 'sheet' ? (
                <div className="flex-1 flex flex-col min-h-0">
                  {/* Layout Controls Bar */}
                  <div className="px-6 py-2 border-b border-zinc-200/80 dark:border-zinc-800 bg-white/90 dark:bg-[#1C1C1E]/90 flex flex-wrap items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setSnapEnabled((v) => !v)}
                        aria-pressed={snapEnabled}
                        title="Toggle 10mm snap grid and center/margin/edge alignment guides (hold Alt to bypass temporarily)"
                        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                          snapEnabled
                            ? 'border-blue-500/70 bg-blue-50 dark:bg-blue-950/35 text-blue-700 dark:text-blue-300'
                            : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                        }`}
                      >
                        <Grid3x3 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Snap</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowMarginGuides((v) => !v)}
                        aria-pressed={showMarginGuides}
                        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                          showMarginGuides
                            ? 'border-blue-500/70 bg-blue-50 dark:bg-blue-950/35 text-blue-700 dark:text-blue-300'
                            : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                        }`}
                      >
                        <span>Margins</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onOptionsChange({ ...options, showRuler: !options.showRuler })
                        }
                        aria-pressed={options.showRuler}
                        title="Toggle 1:1 millimeter / centimeter ruler overlay on sheet canvas"
                        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                          options.showRuler
                            ? 'border-blue-500/70 bg-blue-50 dark:bg-blue-950/35 text-blue-700 dark:text-blue-300'
                            : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                        }`}
                      >
                        <Ruler className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Ruler</span>
                      </button>

                      <button
                        type="button"
                        disabled={!targetLayoutItem}
                        onClick={() => {
                          if (targetLayoutItem) setCropModalItemId(targetLayoutItem.id);
                        }}
                        title="Open precision Crop & Erase/Mask tool for the selected or top item"
                        className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
                      >
                        <Crop className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Crop / Mask</span>
                      </button>

                      <span aria-hidden="true" className="hidden sm:block h-4 w-px bg-zinc-200 dark:bg-zinc-800 mx-0.5" />

                      <button
                        type="button"
                        disabled={layoutItems.length === 0}
                        onClick={() => onFitSheetToPage(selectedItemId, activeSheetIdx)}
                        title={
                          selectedItemId
                            ? 'Fit selected item to printable page area'
                            : 'Fit top item on sheet to printable page area'
                        }
                        className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
                      >
                        <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Fit to Page</span>
                      </button>

                      <button
                        type="button"
                        onClick={onResetToNUp}
                        title="Rearrange items back into the selected N-up grid preset"
                        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                          hasManualLayout
                            ? 'border-amber-400/80 dark:border-amber-600/70 bg-amber-50/90 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-950/55'
                            : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                        }`}
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reset Grid</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => addImagesInputRef.current?.click()}
                        className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
                      >
                        <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Add Image</span>
                      </button>

                      <button
                        type="button"
                        disabled={isExportingPdf || layoutItems.length === 0}
                        onClick={onExportPdf}
                        title="Export exact sheet layout as a multi-page PDF"
                        className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
                      >
                        <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isExportingPdf ? 'Exporting...' : 'Save PDF'}</span>
                      </button>
                    </div>
                  </div>

                  {options.pageRangeMode === 'custom' &&
                  parsedSelection.pages.length === 0 &&
                  layoutItems.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center p-8 min-h-0">
                      <div className="max-w-sm w-full rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 bg-white/80 dark:bg-zinc-900/70 p-8 text-center space-y-2">
                        <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          No Pages Selected
                        </p>
                        <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                          Custom page selection starts blank. Check pages in the sidebar or switch to Pages view to place them on the sheet.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <FreeformSheetCanvas
                      pages={pages}
                      items={layoutItems}
                      activeSheetIndex={activeSheetIdx}
                      selectedItemId={selectedItemId}
                      onSelectItem={setSelectedItemId}
                      onUpdateItem={onUpdateLayoutItem}
                      onDeleteItem={onDeleteLayoutItem}
                      onReorderItem={onReorderLayoutItem}
                      onResetToNUp={onResetToNUp}
                      onOpenCropModal={setCropModalItemId}
                      options={options}
                      zoom={inlineZoom}
                      showMargins={showMarginGuides}
                      snapEnabled={snapEnabled}
                      hasMultipleSheets={sheetIndices.length > 1}
                    />
                  )}

                  {sheetIndices.length > 1 && (
                    <div className="border-t border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#1C1C1E] px-6 py-3 shrink-0">
                      <div className="flex items-center gap-3 overflow-x-auto pb-1">
                        {sheetIndices.map((sheetIdx, idx) => {
                          const thumb = composedSheets[idx];
                          return (
                            <button
                              key={sheetIdx}
                              type="button"
                              onClick={() => {
                                setSelectedItemId(null);
                                setActiveSheetIndex(idx);
                              }}
                              className="flex flex-col items-center gap-1 shrink-0 focus-visible:outline-none"
                            >
                              <div
                                className={`bg-white rounded overflow-hidden border transition-all flex items-center justify-center ${
                                  options.orientation === 'landscape'
                                    ? options.paperSize === 'letter'
                                      ? 'w-20 aspect-[11/8.5]'
                                      : 'w-20 aspect-[297/210]'
                                    : options.paperSize === 'letter'
                                    ? 'w-14 aspect-[8.5/11]'
                                    : 'w-14 aspect-[210/297]'
                                } ${
                                  safeSheetIndex === idx
                                    ? 'border-blue-500 shadow-xs'
                                    : 'border-zinc-200 dark:border-zinc-700 opacity-80 hover:opacity-100'
                                }`}
                              >
                                {thumb ? (
                                  <img
                                    src={thumb.dataUrl}
                                    alt={`Sheet ${idx + 1}`}
                                    className="w-full h-full object-contain block select-none"
                                  />
                                ) : (
                                  <span className="text-[10px] font-medium text-zinc-400 tabular-nums">
                                    {idx + 1}
                                  </span>
                                )}
                              </div>
                              <span
                                className={`text-[11px] tabular-nums ${
                                  safeSheetIndex === idx
                                    ? 'font-semibold text-blue-600 dark:text-blue-400'
                                    : 'text-zinc-500 dark:text-zinc-400'
                                }`}
                              >
                                Sheet {idx + 1}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ) : viewMode === 'grid' ? (
                <div className="flex-1 overflow-y-auto p-6 lg:p-8">
                  <div
                    className={`grid gap-6 max-w-7xl mx-auto ${
                      gridDensity === 'large'
                        ? 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3'
                        : 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5'
                    }`}
                  >
                    {pages.map((page, index) => {
                      const isPageSelected = selectedPageSet.has(page.pageNumber);
                      return (
                        <div
                          key={page.pageNumber}
                          className="flex flex-col items-center gap-2.5"
                        >
                          <div className="group relative w-full">
                            <button
                              type="button"
                              onClick={() => openInspector(index)}
                              aria-label={`Inspect Page ${page.pageNumber}`}
                              className={`w-full bg-white rounded-lg overflow-hidden border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                                isPageSelected
                                  ? activePageIndex === index
                                    ? 'border-blue-500 shadow-[0_2px_10px_rgba(37,99,235,0.14)]'
                                    : 'border-zinc-200 dark:border-zinc-700/80 shadow-[0_1px_4px_rgba(0,0,0,0.06)] hover:border-blue-400 hover:shadow-[0_4px_14px_rgba(0,0,0,0.08)]'
                                  : 'border-zinc-200/70 dark:border-zinc-800 opacity-60 hover:opacity-90'
                              }`}
                            >
                              <img
                                src={page.thumbnailDataUrl}
                                alt={`Page ${page.pageNumber}`}
                                className={`w-full h-auto block select-none ${filterClass}`}
                              />
                              <span className="opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute bottom-2.5 right-2.5 flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-900/80 text-white text-[11px] font-medium backdrop-blur-xs">
                                <ZoomIn className="w-3 h-3" aria-hidden="true" />
                                <span>Zoom</span>
                              </span>
                            </button>

                            {(preparedDoc.pageCount > 1 || options.pageRangeMode === 'custom') && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleTogglePageSelection(page.pageNumber);
                                }}
                                aria-pressed={isPageSelected}
                                aria-label={
                                  isPageSelected
                                    ? `Exclude page ${page.pageNumber}`
                                    : `Include page ${page.pageNumber}`
                                }
                                className={`absolute top-2.5 left-2.5 w-6 h-6 rounded-md flex items-center justify-center border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                                  options.pageRangeMode === 'custom'
                                    ? isPageSelected
                                      ? 'bg-blue-600 border-blue-600 text-white shadow-xs opacity-100'
                                      : 'bg-white/95 dark:bg-zinc-900/95 border-zinc-300 dark:border-zinc-600 text-transparent opacity-100 hover:border-blue-500'
                                    : 'bg-white/90 dark:bg-zinc-900/90 border-zinc-300 dark:border-zinc-600 text-blue-600 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 shadow-xs'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                          <span
                            className={`text-xs font-medium tabular-nums ${
                              isPageSelected
                                ? 'text-zinc-500 dark:text-zinc-400'
                                : 'text-zinc-400 dark:text-zinc-600'
                            }`}
                          >
                            Page {page.pageNumber}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="flex-1 overflow-auto p-6 lg:p-8 flex items-center justify-center min-h-0">
                    {focusedPage && (
                      <div
                        style={
                          inlineZoom === 'fit'
                            ? undefined
                            : {
                                width: `${Math.round((sheetBaseWidth * inlineZoom) / 100)}px`,
                              }
                        }
                        onClick={() => openInspector(safeIndex)}
                        title="Click to open full-screen Zoom Inspector"
                        className={`bg-white rounded-lg border border-zinc-200 dark:border-zinc-700/80 shadow-[0_4px_16px_rgba(0,0,0,0.08)] overflow-hidden cursor-zoom-in ${
                          inlineZoom === 'fit'
                            ? 'inline-flex max-h-full max-w-full'
                            : 'shrink-0 my-auto'
                        }`}
                      >
                        <img
                          src={inlineZoomedUrl ?? focusedPage.highResDataUrl}
                          alt={`Page ${focusedPage.pageNumber}`}
                          className={`block select-none ${
                            inlineZoom === 'fit'
                              ? preparedDoc.pageCount > 1
                                ? 'max-h-[calc(100vh-15.5rem)] max-w-full w-auto h-auto object-contain'
                                : 'max-h-[calc(100vh-8.5rem)] max-w-full w-auto h-auto object-contain'
                              : 'w-full h-auto'
                          } ${filterClass}`}
                        />
                      </div>
                    )}
                  </div>

                  {preparedDoc.pageCount > 1 && (
                    <div className="border-t border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#1C1C1E] px-6 py-3 shrink-0">
                      <div className="flex items-center gap-3 overflow-x-auto pb-1">
                        {pages.map((page, idx) => {
                          const isThumbSelected = selectedPageSet.has(page.pageNumber);
                          return (
                            <button
                              key={page.pageNumber}
                              type="button"
                              onClick={() => setActivePageIndex(idx)}
                              className="flex flex-col items-center gap-1 shrink-0 focus-visible:outline-none"
                            >
                              <div
                                className={`w-14 bg-white rounded overflow-hidden border transition-all ${
                                  safeIndex === idx
                                    ? 'border-blue-500 shadow-xs'
                                    : isThumbSelected
                                    ? 'border-zinc-200 dark:border-zinc-700 opacity-80 hover:opacity-100'
                                    : 'border-zinc-200 dark:border-zinc-800 opacity-40 hover:opacity-75'
                                }`}
                              >
                                <img
                                  src={page.thumbnailDataUrl}
                                  alt={`Thumbnail page ${page.pageNumber}`}
                                  className={`w-full h-auto block select-none ${filterClass}`}
                                />
                              </div>
                              <span
                                className={`text-[11px] tabular-nums ${
                                  safeIndex === idx
                                    ? 'font-semibold text-blue-600 dark:text-blue-400'
                                    : isThumbSelected
                                    ? 'text-zinc-500 dark:text-zinc-400'
                                    : 'text-zinc-400 dark:text-zinc-600 line-through'
                                }`}
                              >
                                {page.pageNumber}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8">
              <div
                className={`max-w-md w-full rounded-2xl border border-dashed p-10 text-center transition-colors ${
                  isDragging
                    ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/25'
                    : 'border-zinc-300/80 dark:border-zinc-800 bg-white/75 dark:bg-[#1C1C1E]/60'
                }`}
              >
                <div className="mx-auto w-14 h-14 rounded-[22%] overflow-hidden bg-zinc-900 shadow-sm ring-1 ring-black/10 dark:ring-white/15 flex items-center justify-center mb-4">
                  {!iconFailed ? (
                    <img
                      src={APP_ICON_SRC}
                      alt="M1005 Direct icon"
                      referrerPolicy="no-referrer"
                      onError={() => setIconFailed(true)}
                      className="w-full h-full object-cover scale-[1.28]"
                    />
                  ) : (
                    <FileText className="w-6 h-6 text-zinc-200" aria-hidden="true" />
                  )}
                </div>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Drop a Document to Preview
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                  Drag and drop a PDF, image (PNG/JPEG), or text document (.txt, .md, .csv, .rtf)
                  to preview sheets before printing directly to your M1005.
                </p>
                <div className="mt-5 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    Choose File
                  </button>
                  <button
                    type="button"
                    onClick={onLoadSamplePdf}
                    className="px-4 py-2 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    Load Sample PDF
                  </button>
                </div>
              </div>
            </div>
          )
        ) : activeScan ? (
          /* Scan Tab: Captured Scan Preview + Local Workspace Gallery */
          <>
            <div className="h-14 px-4 lg:px-6 border-b border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#1C1C1E] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  {activeScan.fileName}
                </h2>
                <span className="hidden xl:inline text-xs text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap shrink-0">
                  {activeScan.dpi} DPI ·{' '}
                  {activeScan.colorMode === 'lineart'
                    ? 'B&W'
                    : activeScan.colorMode === 'color'
                    ? 'Color'
                    : 'Grayscale'}
                </span>
              </div>

              <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() =>
                      setScanZoom((z) => {
                        const cur = z === 'fit' ? 100 : z;
                        return Math.max(50, cur - 25);
                      })
                    }
                    aria-label="Zoom out scanned image"
                    className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-800 transition-colors"
                  >
                    <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setScanZoom('fit')}
                    className={`px-2 py-1 text-xs font-medium tabular-nums rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      scanZoom === 'fit'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {scanZoom === 'fit' ? 'Fit' : `${scanZoom}%`}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setScanZoom((z) => {
                        const cur = z === 'fit' ? 100 : z;
                        return Math.min(250, cur + 25);
                      })
                    }
                    aria-label="Zoom in scanned image"
                    className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-800 transition-colors"
                  >
                    <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setScanInspectorOpen(true)}
                  className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Inspect</span>
                </button>

                <button
                  type="button"
                  onClick={() => onPrintScan(activeScan)}
                  className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Print Copy</span>
                </button>

                <button
                  type="button"
                  onClick={() => onDownloadScan(activeScan, 'png')}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save PNG</span>
                </button>

                <button
                  type="button"
                  onClick={() => onDownloadScan(activeScan, 'pdf')}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save PDF</span>
                </button>
              </div>
            </div>

            {/* Active Scanned Image Viewport */}
            <div className="flex-1 overflow-auto p-6 lg:p-8 flex items-center justify-center min-h-0">
              <div
                style={
                  scanZoom === 'fit'
                    ? undefined
                    : { width: `${Math.round((scanBaseWidth * scanZoom) / 100)}px` }
                }
                onClick={() => setScanInspectorOpen(true)}
                title="Click to inspect scanned image"
                className={`bg-white rounded-lg border border-zinc-200 dark:border-zinc-700/80 shadow-[0_4px_16px_rgba(0,0,0,0.08)] overflow-hidden cursor-zoom-in ${
                  scanZoom === 'fit'
                    ? 'inline-flex max-h-full max-w-full'
                    : 'shrink-0 my-auto'
                }`}
              >
                <img
                  src={activeScan.pngDataUrl}
                  alt={`Scanned document ${activeScan.fileName}`}
                  className={`block select-none ${
                    scanZoom === 'fit'
                      ? 'max-h-[calc(100vh-16rem)] max-w-full w-auto h-auto object-contain'
                      : 'w-full h-auto'
                  }`}
                />
              </div>
            </div>

            {/* Local Workspace Scans Strip */}
            <div className="border-t border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#1C1C1E] px-6 py-3 shrink-0">
              <div className="flex items-center justify-between gap-4 mb-2">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300 tabular-nums">
                  Local Workspace ({workspaceScans.length})
                </span>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                  {activeScan.savedPath}
                </span>
              </div>
              <div className="flex items-center gap-3 overflow-x-auto pb-1">
                {workspaceScans.map((item) => {
                  const selected = item.id === activeScan.id;
                  return (
                    <div
                      key={item.id}
                      className="group relative flex flex-col items-center gap-1 shrink-0"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectScan(item.id)}
                        className={`w-16 bg-white rounded overflow-hidden border transition-all ${
                          selected
                            ? 'border-blue-500 shadow-xs'
                            : 'border-zinc-200 dark:border-zinc-700 opacity-75 hover:opacity-100'
                        }`}
                      >
                        <img
                          src={item.pngDataUrl}
                          alt={item.fileName}
                          className="w-full h-auto block select-none"
                        />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${item.fileName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteScan(item);
                        }}
                        className="opacity-0 group-hover:opacity-100 transition-opacity absolute -top-1.5 -right-1.5 p-1 rounded-full bg-zinc-900/85 text-white hover:bg-red-600 shadow-xs"
                      >
                        <Trash2 className="w-2.5 h-2.5" aria-hidden="true" />
                      </button>
                      <span
                        className={`text-[10px] max-w-[68px] truncate ${
                          selected
                            ? 'font-semibold text-blue-600 dark:text-blue-400'
                            : 'text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        {item.dpi} DPI
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          /* Scan Empty State */
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="max-w-md w-full rounded-2xl border border-dashed border-zinc-300/80 dark:border-zinc-800 bg-white/75 dark:bg-[#1C1C1E]/60 p-10 text-center">
              <div className="mx-auto w-14 h-14 rounded-2xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 flex items-center justify-center mb-4 text-zinc-500 dark:text-zinc-400">
                <ScanLine className="w-6 h-6" aria-hidden="true" />
              </div>
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Ready to Scan
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                Place a document face-down on the M1005 flatbed glass and click Start Scan to
                capture and save it directly into your local workspace.
              </p>
              <div className="mt-5 flex justify-center">
                <button
                  type="button"
                  disabled={!canScan}
                  onClick={onStartScan}
                  className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    canScan
                      ? 'bg-blue-600 hover:bg-blue-700 text-white cursor-pointer'
                      : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                  }`}
                >
                  <ScanLine className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isScanning ? 'Scanning...' : 'Start Scan'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* High-Resolution Zoom & Inspect Modal (Print Sheets or Individual Pages) */}
      {inspectorOpen && preparedDoc && (
        <PageInspectorModal
          document={viewMode === 'sheet' && sheetInspectorDoc ? sheetInspectorDoc : preparedDoc}
          initialPageIndex={viewMode === 'sheet' ? safeSheetIndex : safeIndex}
          grayscale={viewMode === 'sheet' ? false : options.grayscale}
          paperSize={options.paperSize}
          selectedPages={viewMode === 'sheet' ? undefined : selectedPageSet}
          onTogglePageSelection={viewMode === 'sheet' ? undefined : handleTogglePageSelection}
          onClose={() => setInspectorOpen(false)}
        />
      )}

      {/* High-Resolution Zoom & Inspect Modal (Scanned Workspace Image) */}
      {scanInspectorOpen && scanAsInspectorDoc && activeScan && (
        <PageInspectorModal
          document={scanAsInspectorDoc}
          initialPageIndex={0}
          grayscale={false}
          paperSize={activeScan.paperSize === 'letter' ? 'letter' : 'a4'}
          onClose={() => setScanInspectorOpen(false)}
        />
      )}

      {/* Precision Crop & Erase/Mask Modal */}
      {activeCropItem && activeCropPage && (
        <CropMaskModal
          item={activeCropItem}
          page={activeCropPage}
          options={options}
          onApply={(nextCrop, nextMasks) => {
            const cropped = applyCropToItem(activeCropItem, activeCropPage, nextCrop, sheetMm);
            onUpdateLayoutItem(
              activeCropItem.id,
              {
                ...cropped,
                masks: nextMasks.length > 0 ? nextMasks : undefined,
              },
              true
            );
            setCropModalItemId(null);
          }}
          onClose={() => setCropModalItemId(null)}
        />
      )}
    </div>
  );
}
