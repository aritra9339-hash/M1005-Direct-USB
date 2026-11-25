import { useCallback, useEffect, useRef, useState } from 'react';
import { PrintWorkspace } from './components/PrintWorkspace';
import {
  createSampleDocumentPdf,
  dataUrlToPngFile,
  getNUpGrid,
  isSupportedUploadFile,
  parsePageRange,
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

export default function App() {
  const tauriMode = isTauriRuntime();

  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [activeTab, setActiveTab] = useState<'print' | 'scan'>('print');
  const [usbStatus, setUsbStatus] = useState<UsbDeviceStatus>({ connected: false });
  const [webUsbDevice, setWebUsbDevice] = useState<WebUsbDevice | null>(null);

  // Print state
  const [printOptions, setPrintOptions] = useState<PrintJobOptions>({
    copies: 1,
    grayscale: true,
    dpi: 300,
    paperSize: 'a4',
    pageRangeMode: 'all',
    pageRangeInput: '',
    darkness: 0,
    contrast: 100,
    brightness: 100,
    scalePercent: 100,
    orientation: 'portrait',
    nUp: '1-up',
  });
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preparedDoc, setPreparedDoc] = useState<PreparedPrintDocument | null>(null);
  const [parseProgress, setParseProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);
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

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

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

  const parseRef = useRef(0);
  useEffect(() => {
    if (!selectedFile) {
      setPreparedDoc(null);
      setParseProgress(null);
      return;
    }

    const requestId = ++parseRef.current;
    setParseProgress({ current: 1, total: 1 });
    setStatusMessage(null);

    preparePrintDocument(
      selectedFile,
      { paperSize: printOptions.paperSize },
      (current, total) => {
        if (parseRef.current === requestId) {
          setParseProgress({ current, total });
        }
      }
    )
      .then((doc) => {
        if (parseRef.current === requestId) {
          setPreparedDoc(doc);
        }
      })
      .catch((err) => {
        if (parseRef.current === requestId) {
          setPreparedDoc(null);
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
  }, [selectedFile, printOptions.paperSize]);

  const handleFileSelected = useCallback((file: File) => {
    if (!isSupportedUploadFile(file)) {
      setStatusMessage({
        type: 'error',
        text: 'Please choose a PDF, image (PNG/JPEG/WebP), or document (.txt, .md, .csv, .rtf, .html).',
      });
      return;
    }

    setStatusMessage(null);
    setPrintProgress(null);
    setPrintOptions((prev) => ({
      ...prev,
      pageRangeMode: 'all',
      pageRangeInput: '',
    }));
    setSelectedFile(file);
  }, []);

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

  const handlePrintOptionsChange = useCallback((next: PrintJobOptions) => {
    setPrintOptions(next);
    setStatusMessage((prev) => (prev?.type === 'error' ? null : prev));
  }, []);

  const handlePrintNow = useCallback(async () => {
    if (!preparedDoc) return;

    let selectedCount = preparedDoc.pageCount;
    if (printOptions.pageRangeMode === 'custom') {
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
      selectedCount = parsed.pages.length;
    }

    const perSheet = getNUpGrid(printOptions.nUp, printOptions.orientation).perSheet;
    const totalSheets = Math.max(1, Math.ceil(selectedCount / perSheet));

    setIsPrinting(true);
    setStatusMessage(null);
    setPrintProgress({
      percent: 5,
      currentPage: 1,
      totalPages: totalSheets,
    });

    try {
      const res = await executeDirectPrint(
        preparedDoc,
        printOptions,
        usbStatus,
        webUsbDevice,
        (prog) => setPrintProgress(prog)
      );
      const unit = printOptions.nUp === '1-up'
        ? res.pagesPrinted === 1 ? 'page' : 'pages'
        : res.pagesPrinted === 1 ? 'sheet' : 'sheets';
      setStatusMessage({
        type: 'success',
        text: `Sent ${res.pagesPrinted} ${unit} to printer.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: extractErrorMessage(err, 'Unable to send document to printer.'),
      });
    } finally {
      setIsPrinting(false);
    }
  }, [preparedDoc, printOptions, usbStatus, webUsbDevice]);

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

  return (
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
      preparedDoc={preparedDoc}
      parseProgress={parseProgress}
      isPrinting={isPrinting}
      printProgress={printProgress}
      statusMessage={statusMessage}
      onFileSelected={handleFileSelected}
      onLoadSamplePdf={handleLoadSamplePdf}
      onClearDocument={() => {
        setSelectedFile(null);
        setPreparedDoc(null);
        setPrintProgress(null);
        setStatusMessage(null);
        setPrintOptions((prev) => ({
          ...prev,
          pageRangeMode: 'all',
          pageRangeInput: '',
        }));
      }}
      onPrintNow={handlePrintNow}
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
  );
}
