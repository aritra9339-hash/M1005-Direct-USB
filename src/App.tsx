import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PrintWorkspace } from './components/PrintWorkspace';
import {
  applyUniformScaleRatio,
  buildDuplexSheetOrder,
  buildNUpPlacedItems,
  clampCropRegion,
  fitItemToSheet,
  getLayoutSheetIndices,
  getSheetDimensionsMm,
  reconcileItemsWithPageSelection,
  reprojectItemsForPaperChange,
} from './lib/layoutEngine';
import {
  appendImagesToDocument,
  createSampleDocumentPdf,
  dataUrlToPngFile,
  exportPlacedItemsToPdfBlob,
  hasItemCustomTransforms,
  isAnyImageFile,
  isSupportedUploadFile,
  parsePageRange,
  prepareMultipleImagesDocument,
  preparePrintDocument,
} from './lib/pclProcessor';
import {
  checkAppUpdates,
  downloadWorkspaceScan,
  executeDirectPrint,
  executeDirectScan,
  fetchUsbStatus,
  installAppUpdate,
  isTauriRuntime,
  loadWorkspaceScans,
  removeWorkspaceScan,
  subscribeTauriEvents,
} from './lib/tauriBridge';
import type {
  AppUpdateInfo,
  NUpLayout,
  PlacedSheetItem,
  PreparedPrintDocument,
  PrintJobOptions,
  PrintProgress,
  ScanOptions,
  ScanProgress,
  UsbDeviceStatus,
  WebUsbApi,
  WebUsbConnectionEvent,
  WebUsbDevice,
  WorkspaceScanItem,
} from './types/device';

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) return err.message;
  if (typeof err === 'string' && err.trim().length > 0) return err;
  return fallback;
}

const THEME_STORAGE_KEY = 'm1005-theme';

function loadInitialTheme(): 'light' | 'dark' {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage errors
  }
  return 'dark';
}

export default function App() {
  const tauriMode = isTauriRuntime();

  const [theme, setTheme] = useState<'light' | 'dark'>(loadInitialTheme);
  const [activeTab, setActiveTab] = useState<'print' | 'scan' | 'cover'>('print');
  const [usbStatus, setUsbStatus] = useState<UsbDeviceStatus>({ connected: false });
  const [webUsbDevice, setWebUsbDevice] = useState<WebUsbDevice | null>(null);

  // Print state
  const [printOptions, setPrintOptions] = useState<PrintJobOptions>({
    copies: 1,
    grayscale: true,
    dpi: 600,
    paperSize: 'a4',
    pageRangeMode: 'all',
    pageRangeInput: '',
    darkness: 0,
    contrast: 100,
    brightness: 100,
    scalePercent: 100,
    scaleMode: 'auto',
    orientation: 'portrait',
    nUp: '1-up',
    printQualityMode: 'smooth',
    ditherThreshold: 138,
    tonerCap: 100,
    blackPoint: 12,
    duplexMode: 'off',
    duplexFlipEdge: 'long',
    duplexRotateEven180: false,
    showRuler: false,
  });
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedMultiImages, setSelectedMultiImages] = useState<File[] | null>(null);
  const [preparedDoc, setPreparedDoc] = useState<PreparedPrintDocument | null>(null);
  const [layoutItems, setLayoutItems] = useState<PlacedSheetItem[]>([]);
  const [hasManualLayout, setHasManualLayout] = useState(false);
  const [parseProgress, setParseProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [printProgress, setPrintProgress] = useState<PrintProgress | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Scan state
  const [scanOptions, setScanOptions] = useState<ScanOptions>({
    dpi: 300,
    colorMode: 'grayscale',
    paperSize: 'a4',
  });
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [scanMessage, setScanMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [workspaceScans, setWorkspaceScans] = useState<WorkspaceScanItem[]>([]);
  const [activeScanId, setActiveScanId] = useState<string | null>(null);

  // Auto-updater state
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);

  const prevPaperRef = useRef({
    paperSize: printOptions.paperSize,
    orientation: printOptions.orientation,
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  // Keep @page print CSS synced with selected A4/Letter & Portrait/Landscape
  useEffect(() => {
    const styleId = 'm1005-dynamic-page-style';
    let el = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = styleId;
      document.head.appendChild(el);
    }
    const sizeToken = printOptions.paperSize === 'letter' ? 'letter' : 'A4';
    el.textContent = `@page { size: ${sizeToken} ${printOptions.orientation}; margin: 0; }`;
  }, [printOptions.paperSize, printOptions.orientation]);

  // Load saved scans & silently probe for releases in Tauri
  useEffect(() => {
    loadWorkspaceScans()
      .then((items) => {
        setWorkspaceScans(items);
        if (items.length > 0) {
          setActiveScanId(items[0].id);
        }
      })
      .catch((err) => {
        console.error('[M1005 Direct] Failed to load workspace scans:', err);
      });

    if (tauriMode) {
      checkAppUpdates()
        .then((info) => {
          if (info.available) {
            setUpdateInfo(info);
          }
        })
        .catch(() => {});
    }
  }, [tauriMode]);

  useEffect(() => {
    if (!tauriMode) {
      const usbApi = (navigator as Navigator & { usb?: WebUsbApi }).usb;
      if (!usbApi) return;

      const onConnect = (ev: WebUsbConnectionEvent) => {
        if (ev.device.vendorId === 0x03f0 && ev.device.productId === 0x3b17) {
          setWebUsbDevice(ev.device);
          setUsbStatus({ connected: true });
        }
      };

      const onDisconnect = (ev: WebUsbConnectionEvent) => {
        if (ev.device.vendorId === 0x03f0 && ev.device.productId === 0x3b17) {
          setWebUsbDevice(null);
          setUsbStatus({ connected: false });
        }
      };

      usbApi.addEventListener('connect', onConnect);
      usbApi.addEventListener('disconnect', onDisconnect);
      return () => {
        usbApi.removeEventListener('connect', onConnect);
        usbApi.removeEventListener('disconnect', onDisconnect);
      };
    }

    let active = true;
    let unsub: (() => void) | null = null;

    fetchUsbStatus()
      .then((initial) => {
        if (active) setUsbStatus(initial);
      })
      .catch((err) => {
        if (active) {
          setStatusMessage({
            type: 'error',
            text: extractErrorMessage(err, 'Could not query USB printer status.'),
          });
        }
      });

    subscribeTauriEvents({
      onUsbStatus: (status) => setUsbStatus(status),
      onPrintProgress: (prog) => setPrintProgress(prog),
      onScanProgress: (prog) => setScanProgress(prog),
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });

    return () => {
      active = false;
      if (unsub) unsub();
    };
  }, [tauriMode]);

  // Parse selected single file OR multiple image files
  const parseRef = useRef(0);
  useEffect(() => {
    if (!selectedFile && (!selectedMultiImages || selectedMultiImages.length === 0)) {
      setPreparedDoc(null);
      setLayoutItems([]);
      setHasManualLayout(false);
      setParseProgress(null);
      return;
    }

    const requestId = ++parseRef.current;
    setParseProgress({ current: 1, total: selectedMultiImages?.length ?? 1 });
    setStatusMessage(null);

    const task =
      selectedMultiImages && selectedMultiImages.length > 0
        ? prepareMultipleImagesDocument(
            selectedMultiImages,
            printOptions.paperSize,
            (current, total) => {
              if (parseRef.current === requestId) {
                setParseProgress({ current, total });
              }
            }
          )
        : preparePrintDocument(
            selectedFile!,
            { paperSize: printOptions.paperSize },
            (current, total) => {
              if (parseRef.current === requestId) {
                setParseProgress({ current, total });
              }
            }
          );

    task
      .then((doc) => {
        if (parseRef.current === requestId) {
          setPreparedDoc(doc);
          // Initialize N-up starting layout cleanly ONLY when a brand-new document loads
          setHasManualLayout(false);
          setLayoutItems(
            buildNUpPlacedItems(doc.pages, null, {
              paperSize: printOptions.paperSize,
              orientation: printOptions.orientation,
              nUp: printOptions.nUp,
              scalePercent: printOptions.scalePercent,
            })
          );
        }
      })
      .catch((err) => {
        if (parseRef.current === requestId) {
          setPreparedDoc(null);
          setLayoutItems([]);
          setHasManualLayout(false);
          setStatusMessage({
            type: 'error',
            text: extractErrorMessage(err, 'Unable to open document.'),
          });
        }
      })
      .finally(() => {
        if (parseRef.current === requestId) {
          setParseProgress(null);
        }
      });
    // Intentionally NOT re-parsing when paperSize/orientation changes if user already has a doc loaded;
    // paper changes reproject existing placed items cleanly without losing manual layout!
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFile, selectedMultiImages]);

  // Synchronize layoutItems when paper size, orientation, scale, or custom page selection changes
  useEffect(() => {
    const prevPaper = prevPaperRef.current;
    const paperChanged =
      prevPaper.paperSize !== printOptions.paperSize ||
      prevPaper.orientation !== printOptions.orientation;
    prevPaperRef.current = {
      paperSize: printOptions.paperSize,
      orientation: printOptions.orientation,
    };

    if (!preparedDoc || preparedDoc.pages.length === 0) return;

    const selectedPages =
      printOptions.pageRangeMode === 'custom'
        ? (() => {
            const parsed = parsePageRange(printOptions.pageRangeInput, preparedDoc.pageCount);
            return parsed.error ? [] : parsed.pages;
          })()
        : Array.from({ length: preparedDoc.pageCount }, (_, i) => preparedDoc.pages[i]?.pageNumber ?? i + 1);

    if (hasManualLayout) {
      setLayoutItems((prev) => {
        let next = paperChanged
          ? reprojectItemsForPaperChange(
              prev,
              prevPaper.paperSize,
              prevPaper.orientation,
              printOptions.paperSize,
              printOptions.orientation
            )
          : prev;

        next = reconcileItemsWithPageSelection(
          next,
          preparedDoc.pages,
          selectedPages,
          { paperSize: printOptions.paperSize, orientation: printOptions.orientation },
          0
        );
        return next;
      });
    } else {
      setLayoutItems(
        buildNUpPlacedItems(preparedDoc.pages, selectedPages, {
          paperSize: printOptions.paperSize,
          orientation: printOptions.orientation,
          nUp: printOptions.nUp,
          scalePercent: printOptions.scalePercent,
        })
      );
    }
  }, [
    preparedDoc,
    hasManualLayout,
    printOptions.paperSize,
    printOptions.orientation,
    printOptions.nUp,
    printOptions.scalePercent,
    printOptions.pageRangeMode,
    printOptions.pageRangeInput,
  ]);

  const handleFilesSelected = useCallback((files: File[]) => {
    if (files.length === 0) return;

    if (files.length === 1) {
      const file = files[0];
      if (!isSupportedUploadFile(file)) {
        setStatusMessage({
          type: 'error',
          text: 'Please choose a PDF, image (PNG/JPEG/WebP), or document (.txt, .md, .csv, .rtf, .html).',
        });
        return;
      }
      setStatusMessage(null);
      setPrintProgress(null);
      setHasManualLayout(false);
      setPrintOptions((prev) => ({
        ...prev,
        pageRangeMode: 'all',
        pageRangeInput: '',
      }));
      setSelectedMultiImages(null);
      setSelectedFile(file);
      return;
    }

    const imageFiles = files.filter((f) => isAnyImageFile(f));
    if (imageFiles.length === 0) {
      setStatusMessage({
        type: 'error',
        text: 'Select a single PDF/document or multiple image files (PNG, JPEG, WebP, GIF, BMP).',
      });
      return;
    }

    const suggestedNUp: NUpLayout =
      imageFiles.length === 2
        ? '2x1'
        : imageFiles.length <= 4
        ? '2x2'
        : imageFiles.length <= 9
        ? '3x3'
        : '3x4';

    setStatusMessage(null);
    setPrintProgress(null);
    setHasManualLayout(false);
    setPrintOptions((prev) => ({
      ...prev,
      nUp: suggestedNUp,
      pageRangeMode: 'all',
      pageRangeInput: '',
    }));
    setSelectedFile(null);
    setSelectedMultiImages(imageFiles);
  }, []);

  const handleFileSelected = useCallback(
    (file: File) => {
      handleFilesSelected([file]);
    },
    [handleFilesSelected]
  );

  const handleAddImagesToCanvas = useCallback(
    async (files: File[], targetSheetIndex = 0) => {
      const imageFiles = files.filter((f) => isAnyImageFile(f));
      if (imageFiles.length === 0) {
        setStatusMessage({
          type: 'error',
          text: 'Choose image files (PNG, JPEG, WebP, GIF, BMP) to add onto the sheet.',
        });
        return;
      }

      if (!preparedDoc) {
        handleFilesSelected(imageFiles);
        return;
      }

      try {
        const { doc: updatedDoc, addedPageNumbers } = await appendImagesToDocument(
          preparedDoc,
          imageFiles,
          printOptions.paperSize
        );
        setPreparedDoc(updatedDoc);
        setHasManualLayout(true);
        setLayoutItems((prev) =>
          reconcileItemsWithPageSelection(
            prev,
            updatedDoc.pages,
            [
              ...prev.map((it) => it.pageNumber),
              ...addedPageNumbers,
            ],
            { paperSize: printOptions.paperSize, orientation: printOptions.orientation },
            targetSheetIndex
          )
        );
        setStatusMessage({
          type: 'success',
          text: `Added ${imageFiles.length} ${imageFiles.length === 1 ? 'image' : 'images'} to Sheet ${targetSheetIndex + 1}.`,
        });
      } catch (err) {
        setStatusMessage({
          type: 'error',
          text: extractErrorMessage(err, 'Unable to add images to sheet.'),
        });
      }
    },
    [handleFilesSelected, preparedDoc, printOptions.orientation, printOptions.paperSize]
  );

  const handleLoadSamplePdf = useCallback(() => {
    const samplePdf = createSampleDocumentPdf();
    handleFileSelected(samplePdf);
  }, [handleFileSelected]);

  const handleWebUsbPair = useCallback(async () => {
    const usbApi = (navigator as Navigator & { usb?: WebUsbApi }).usb;
    if (!usbApi) {
      setStatusMessage({
        type: 'error',
        text: 'WebUSB is unavailable in this browser. Build the Tauri macOS app for direct USB access.',
      });
      return;
    }

    try {
      const device = await usbApi.requestDevice({
        filters: [{ vendorId: 0x03f0, productId: 0x3b17 }],
      });
      setWebUsbDevice(device);
      setUsbStatus({ connected: true });
      setStatusMessage(null);
      setScanMessage(null);
    } catch {
      // User cancelled USB picker
    }
  }, []);

  const handlePrintOptionsChange = useCallback(
    (next: PrintJobOptions) => {
      const prevScale = printOptions.scalePercent;
      const scaleChanged = next.scalePercent !== prevScale;
      setPrintOptions(next);
      setStatusMessage((prev) => (prev?.type === 'error' ? null : prev));

      // Never leave Page Scale as a dead-end in manual layout mode:
      // when the user adjusts Page Scale while items are manually arranged,
      // apply the ratio uniformly around each item's center (preserving exact physicalSizeMode items).
      if (scaleChanged && hasManualLayout && prevScale > 0) {
        const ratio = next.scalePercent / prevScale;
        setLayoutItems((prev) => applyUniformScaleRatio(prev, ratio));
      }
    },
    [hasManualLayout, printOptions.scalePercent]
  );

  const handleApplyNUpPreset = useCallback(
    (nUp: NUpLayout) => {
      setPrintOptions((prev) => ({ ...prev, nUp }));
      if (!preparedDoc) return;
      const selectedPages =
        printOptions.pageRangeMode === 'custom'
          ? (() => {
              const parsed = parsePageRange(printOptions.pageRangeInput, preparedDoc.pageCount);
              return parsed.error ? [] : parsed.pages;
            })()
          : null;
      setHasManualLayout(false);
      setLayoutItems(
        buildNUpPlacedItems(preparedDoc.pages, selectedPages, {
          paperSize: printOptions.paperSize,
          orientation: printOptions.orientation,
          nUp,
          scalePercent: printOptions.scalePercent,
        })
      );
    },
    [
      preparedDoc,
      printOptions.orientation,
      printOptions.pageRangeInput,
      printOptions.pageRangeMode,
      printOptions.paperSize,
      printOptions.scalePercent,
    ]
  );

  const handleResetToNUp = useCallback(() => {
    if (!preparedDoc) return;
    const selectedPages =
      printOptions.pageRangeMode === 'custom'
        ? (() => {
            const parsed = parsePageRange(printOptions.pageRangeInput, preparedDoc.pageCount);
            return parsed.error ? [] : parsed.pages;
          })()
        : null;
    setHasManualLayout(false);
    setLayoutItems(
      buildNUpPlacedItems(preparedDoc.pages, selectedPages, {
        paperSize: printOptions.paperSize,
        orientation: printOptions.orientation,
        nUp: printOptions.nUp,
        scalePercent: printOptions.scalePercent,
      })
    );
  }, [
    preparedDoc,
    printOptions.nUp,
    printOptions.orientation,
    printOptions.pageRangeInput,
    printOptions.pageRangeMode,
    printOptions.paperSize,
    printOptions.scalePercent,
  ]);

  const handleUpdateLayoutItem = useCallback(
    (id: string, next: PlacedSheetItem, markManual = true) => {
      if (markManual) setHasManualLayout(true);
      setLayoutItems((prev) => prev.map((it) => (it.id === id ? next : it)));
    },
    []
  );

  const handleDeleteLayoutItem = useCallback((id: string) => {
    setHasManualLayout(true);
    setLayoutItems((prev) => prev.filter((it) => it.id !== id));
  }, []);

  const handleReorderLayoutItem = useCallback(
    (id: string, direction: 'forward' | 'backward') => {
      setHasManualLayout(true);
      setLayoutItems((prev) => {
        const target = prev.find((it) => it.id === id);
        if (!target) return prev;
        const sheetItems = prev
          .filter((it) => it.sheetIndex === target.sheetIndex)
          .sort((a, b) => a.zIndex - b.zIndex);
        const idx = sheetItems.findIndex((it) => it.id === id);
        if (idx === -1) return prev;
        const swapIdx = direction === 'forward' ? idx + 1 : idx - 1;
        if (swapIdx < 0 || swapIdx >= sheetItems.length) return prev;

        const reordered = [...sheetItems];
        const [moved] = reordered.splice(idx, 1);
        reordered.splice(swapIdx, 0, moved);
        const zMap = new Map(reordered.map((it, i) => [it.id, i + 1]));

        return prev.map((it) =>
          zMap.has(it.id) ? { ...it, zIndex: zMap.get(it.id)! } : it
        );
      });
    },
    []
  );

  const handleFitSheetToPage = useCallback(
    (targetId: string | null, sheetIndex: number) => {
      const sheetMm = getSheetDimensionsMm(printOptions.paperSize, printOptions.orientation);
      setHasManualLayout(true);
      setLayoutItems((prev) => {
        if (targetId) {
          return prev.map((it) => (it.id === targetId ? fitItemToSheet(it, sheetMm) : it));
        }
        const firstOnSheet = prev
          .filter((it) => it.sheetIndex === sheetIndex)
          .sort((a, b) => b.zIndex - a.zIndex)[0];
        if (!firstOnSheet) return prev;
        return prev.map((it) => (it.id === firstOnSheet.id ? fitItemToSheet(it, sheetMm) : it));
      });
    },
    [printOptions.orientation, printOptions.paperSize]
  );

  const handleExportPdf = useCallback(async () => {
    if (!preparedDoc || layoutItems.length === 0) return;
    setIsExportingPdf(true);
    setStatusMessage(null);
    try {
      const pdfBlob = await exportPlacedItemsToPdfBlob(
        preparedDoc.pages,
        layoutItems,
        printOptions
      );
      const url = URL.createObjectURL(pdfBlob);
      const link = document.createElement('a');
      const baseName = preparedDoc.fileName.replace(/\.[^.]+$/, '');
      link.href = url;
      link.download = `${baseName}_layout.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusMessage({
        type: 'success',
        text: 'Exported exact sheet layout as PDF.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: extractErrorMessage(err, 'Unable to export PDF layout.'),
      });
    } finally {
      setIsExportingPdf(false);
    }
  }, [layoutItems, preparedDoc, printOptions]);

  const handlePrintNow = useCallback(async () => {
    if (!preparedDoc) return;

    if (!hasManualLayout && printOptions.pageRangeMode === 'custom') {
      const parsed = parsePageRange(printOptions.pageRangeInput, preparedDoc.pageCount);
      if (parsed.error) {
        setStatusMessage({
          type: 'error',
          text: parsed.error,
        });
        return;
      }
      if (parsed.pages.length === 0) {
        setStatusMessage({
          type: 'error',
          text: 'No pages selected. Select at least one page to print in Custom mode.',
        });
        return;
      }
    }

    if (hasManualLayout && layoutItems.length === 0) {
      setStatusMessage({
        type: 'error',
        text: 'No items placed on the sheet. Click Reset to N-up Grid to restore pages.',
      });
      return;
    }

    const allIndices = getLayoutSheetIndices(layoutItems);
    const duplexPlan = buildDuplexSheetOrder(
      allIndices,
      printOptions.duplexMode,
      printOptions.duplexFlipEdge,
      printOptions.duplexRotateEven180
    );
    const sheetCount = duplexPlan.length;

    if (printOptions.duplexMode !== 'off' && sheetCount === 0) {
      setStatusMessage({
        type: 'error',
        text:
          printOptions.duplexMode === 'even'
            ? 'No even (back) sheets exist for a 1-sheet document. Switch Duplex to Off or Odd (Front).'
            : 'No odd (front) sheets available to print.',
      });
      return;
    }

    const useCustom = hasManualLayout || hasItemCustomTransforms(layoutItems);

    setIsPrinting(true);
    setStatusMessage(null);
    setPrintProgress({
      percent: 5,
      currentPage: 1,
      totalPages: Math.max(1, sheetCount),
    });

    try {
      const res = await executeDirectPrint(
        preparedDoc,
        printOptions,
        usbStatus,
        webUsbDevice,
        (prog) => setPrintProgress(prog),
        layoutItems,
        useCustom
      );
      const unit =
        printOptions.nUp === '1-up' && !useCustom && printOptions.duplexMode === 'off'
          ? res.pagesPrinted === 1
            ? 'page'
            : 'pages'
          : res.pagesPrinted === 1
          ? 'sheet'
          : 'sheets';
      const duplexNote =
        printOptions.duplexMode === 'odd'
          ? ' (Odd / Front side)'
          : printOptions.duplexMode === 'even'
          ? ' (Even / Back side)'
          : '';
      setStatusMessage({
        type: 'success',
        text: `Sent ${res.pagesPrinted} ${unit}${duplexNote} to printer.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: extractErrorMessage(err, 'Unable to send document to printer.'),
      });
    } finally {
      setIsPrinting(false);
    }
  }, [hasManualLayout, layoutItems, preparedDoc, printOptions, usbStatus, webUsbDevice]);

  const handleStartScan = useCallback(async () => {
    setIsScanning(true);
    setScanMessage(null);
    setScanProgress({
      percent: 5,
      stage: 'Preparing scanner',
    });

    try {
      const captured = await executeDirectScan(scanOptions, usbStatus, (prog) =>
        setScanProgress(prog)
      );
      setWorkspaceScans((prev) => [captured, ...prev.filter((i) => i.id !== captured.id)]);
      setActiveScanId(captured.id);
      setScanMessage({
        type: 'success',
        text: 'Saved to workspace.',
      });
    } catch (err) {
      setScanMessage({
        type: 'error',
        text: extractErrorMessage(err, 'Unable to scan from M1005.'),
      });
    } finally {
      setIsScanning(false);
    }
  }, [scanOptions, usbStatus]);

  const handleDownloadScan = useCallback(
    async (item: WorkspaceScanItem, format: 'png' | 'pdf') => {
      try {
        await downloadWorkspaceScan(item, format);
      } catch (err) {
        setScanMessage({
          type: 'error',
          text: extractErrorMessage(err, 'Unable to export scan.'),
        });
      }
    },
    []
  );

  const handleDeleteScan = useCallback(
    async (item: WorkspaceScanItem) => {
      try {
        await removeWorkspaceScan(item);
        const remaining = workspaceScans.filter((x) => x.id !== item.id);
        setWorkspaceScans(remaining);
        if (activeScanId === item.id) {
          setActiveScanId(remaining[0]?.id ?? null);
        }
      } catch (err) {
        setScanMessage({
          type: 'error',
          text: extractErrorMessage(err, 'Unable to delete scan.'),
        });
      }
    },
    [activeScanId, workspaceScans]
  );

  const handlePrintScan = useCallback(
    async (item: WorkspaceScanItem) => {
      try {
        const file = await dataUrlToPngFile(item.pngDataUrl, item.fileName);
        setActiveTab('print');
        handleFileSelected(file);
      } catch (err) {
        setScanMessage({
          type: 'error',
          text: extractErrorMessage(err, 'Unable to send scan to print.'),
        });
      }
    },
    [handleFileSelected]
  );

  const handleCheckUpdates = useCallback(async () => {
    setIsCheckingUpdate(true);
    try {
      const info = await checkAppUpdates();
      setUpdateInfo(info);
    } catch (err) {
      setUpdateInfo({
        configured: true,
        available: false,
        currentVersion: '1.0.0',
        message: extractErrorMessage(err, 'Unable to check for updates.'),
      });
    } finally {
      setIsCheckingUpdate(false);
    }
  }, []);

  const handleInstallUpdate = useCallback(async () => {
    setIsInstallingUpdate(true);
    try {
      await installAppUpdate();
    } catch (err) {
      setUpdateInfo((prev) => ({
        configured: prev?.configured ?? true,
        available: prev?.available ?? false,
        currentVersion: prev?.currentVersion ?? '1.0.0',
        version: prev?.version,
        message: extractErrorMessage(err, 'Failed to install update.'),
      }));
      setIsInstallingUpdate(false);
    }
  }, []);

  // Build exact CSS @media print sheets matching canvas coordinates, crop/masks & duplex order
  const printSheetIndices = useMemo(
    () => getLayoutSheetIndices(layoutItems),
    [layoutItems]
  );
  const printDuplexPlan = useMemo(
    () =>
      buildDuplexSheetOrder(
        printSheetIndices,
        printOptions.duplexMode,
        printOptions.duplexFlipEdge,
        printOptions.duplexRotateEven180
      ),
    [
      printSheetIndices,
      printOptions.duplexMode,
      printOptions.duplexFlipEdge,
      printOptions.duplexRotateEven180,
    ]
  );
  const printSheetMm = useMemo(
    () => getSheetDimensionsMm(printOptions.paperSize, printOptions.orientation),
    [printOptions.paperSize, printOptions.orientation]
  );
  const cssToneFilter = useMemo(() => {
    const parts: string[] = [];
    if (printOptions.grayscale) parts.push('grayscale(1)');
    const brightnessVal = Math.max(0.2, printOptions.brightness / 100 - printOptions.darkness / 220);
    const contrastVal = Math.max(0.2, printOptions.contrast / 100 + Math.max(0, printOptions.darkness) / 180);
    if (Math.abs(brightnessVal - 1) > 0.01) parts.push(`brightness(${brightnessVal.toFixed(3)})`);
    if (Math.abs(contrastVal - 1) > 0.01) parts.push(`contrast(${contrastVal.toFixed(3)})`);
    return parts.length > 0 ? parts.join(' ') : undefined;
  }, [printOptions.brightness, printOptions.contrast, printOptions.darkness, printOptions.grayscale]);

  return (
    <>
      <div className="app-shell">
        <PrintWorkspace
          activeTab={activeTab}
          onTabChange={setActiveTab}
          usbStatus={usbStatus}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          isTauri={tauriMode}
          onWebUsbPair={handleWebUsbPair}
          onToggleSimulatedCable={() =>
            setUsbStatus((prev) => ({ connected: !prev.connected }))
          }
          options={printOptions}
          onOptionsChange={handlePrintOptionsChange}
          onApplyNUpPreset={handleApplyNUpPreset}
          preparedDoc={preparedDoc}
          layoutItems={layoutItems}
          hasManualLayout={hasManualLayout}
          onUpdateLayoutItem={handleUpdateLayoutItem}
          onDeleteLayoutItem={handleDeleteLayoutItem}
          onReorderLayoutItem={handleReorderLayoutItem}
          onResetToNUp={handleResetToNUp}
          onFitSheetToPage={handleFitSheetToPage}
          parseProgress={parseProgress}
          isPrinting={isPrinting}
          isExportingPdf={isExportingPdf}
          printProgress={printProgress}
          statusMessage={statusMessage}
          onFilesSelected={handleFilesSelected}
          onAddImages={handleAddImagesToCanvas}
          onLoadSamplePdf={handleLoadSamplePdf}
          onClearDocument={() => {
            setSelectedFile(null);
            setSelectedMultiImages(null);
            setPreparedDoc(null);
            setLayoutItems([]);
            setHasManualLayout(false);
            setPrintProgress(null);
            setStatusMessage(null);
            setPrintOptions((prev) => ({
              ...prev,
              pageRangeMode: 'all',
              pageRangeInput: '',
            }));
          }}
          onPrintNow={handlePrintNow}
          onExportPdf={handleExportPdf}
          scanOptions={scanOptions}
          onScanOptionsChange={setScanOptions}
          isScanning={isScanning}
          scanProgress={scanProgress}
          scanMessage={scanMessage}
          workspaceScans={workspaceScans}
          activeScanId={activeScanId}
          onSelectScan={setActiveScanId}
          onStartScan={handleStartScan}
          onDownloadScan={handleDownloadScan}
          onDeleteScan={handleDeleteScan}
          onPrintScan={handlePrintScan}
          updateInfo={updateInfo}
          isCheckingUpdate={isCheckingUpdate}
          isInstallingUpdate={isInstallingUpdate}
          onCheckUpdates={handleCheckUpdates}
          onInstallUpdate={handleInstallUpdate}
        />
      </div>

      {/* Exact Browser / WebView Print CSS Output Matching Canvas Coordinates, Crop/Masks & Duplex */}
      {preparedDoc && printDuplexPlan.length > 0 && (
        <div className="print-sheets-root" aria-hidden="true">
          {printDuplexPlan.map((plan) => {
            const sheetItems = layoutItems
              .filter((it) => it.sheetIndex === plan.sheetIndex)
              .sort((a, b) => a.zIndex - b.zIndex);
            return (
              <div
                key={`${plan.sheetIndex}-${plan.sheetNumber}`}
                className="print-sheet-page"
                style={{
                  width: `${printSheetMm.width}mm`,
                  height: `${printSheetMm.height}mm`,
                  transform: plan.rotate180 ? 'rotate(180deg)' : undefined,
                }}
              >
                {sheetItems.map((item) => {
                  const page = preparedDoc.pages.find(
                    (p) => p.pageNumber === item.pageNumber
                  );
                  if (!page) return null;
                  const crop = clampCropRegion(item.crop);
                  const visW = Math.max(0.04, 1 - crop.left - crop.right);
                  const visH = Math.max(0.04, 1 - crop.top - crop.bottom);
                  return (
                    <div
                      key={item.id}
                      style={{
                        position: 'absolute',
                        left: `${item.x * 100}%`,
                        top: `${item.y * 100}%`,
                        width: `${item.width * 100}%`,
                        height: `${item.height * 100}%`,
                        transform: `rotate(${item.rotation}deg)`,
                        transformOrigin: 'center center',
                        zIndex: item.zIndex,
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          position: 'relative',
                          width: `${(1 / visW) * 100}%`,
                          height: `${(1 / visH) * 100}%`,
                          left: `${-(crop.left / visW) * 100}%`,
                          top: `${-(crop.top / visH) * 100}%`,
                        }}
                      >
                        <img
                          src={page.highResDataUrl}
                          alt=""
                          style={{
                            width: '100%',
                            height: '100%',
                            display: 'block',
                            objectFit: 'fill',
                            filter: cssToneFilter,
                          }}
                        />
                        {item.masks?.map((m) => (
                          <div
                            key={m.id}
                            style={{
                              position: 'absolute',
                              left: `${m.x * 100}%`,
                              top: `${m.y * 100}%`,
                              width: `${m.width * 100}%`,
                              height: `${m.height * 100}%`,
                              backgroundColor: '#ffffff',
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
