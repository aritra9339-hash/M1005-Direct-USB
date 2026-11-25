import { useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { renderPdfPageForZoom } from '../lib/pclProcessor';
import type { PreparedPrintDocument } from '../types/device';

interface PageInspectorModalProps {
  document: PreparedPrintDocument;
  initialPageIndex: number;
  grayscale: boolean;
  paperSize: 'a4' | 'letter';
  selectedPages?: Set<number>;
  onTogglePageSelection?: (pageNumber: number) => void;
  onClose: () => void;
}

const ZOOM_STEPS = [50, 75, 100, 125, 150, 200, 250];

export function PageInspectorModal({
  document: doc,
  initialPageIndex,
  grayscale,
  paperSize,
  selectedPages,
  onTogglePageSelection,
  onClose,
}: PageInspectorModalProps) {
  const [pageIndex, setPageIndex] = useState(initialPageIndex);
  const [zoomPercent, setZoomPercent] = useState<number | 'fit'>('fit');
  const [zoomedDataUrl, setZoomedDataUrl] = useState<string | null>(null);
  const [isRenderingZoom, setIsRenderingZoom] = useState(false);

  const safeIndex = Math.min(pageIndex, Math.max(0, doc.pages.length - 1));
  const currentPage = doc.pages[safeIndex];
  const currentPageNumber = currentPage?.pageNumber ?? 1;
  const numericZoom = zoomPercent === 'fit' ? 100 : zoomPercent;

  // Re-render vector PDF page at ultra-high resolution when zoomed in
  useEffect(() => {
    setZoomedDataUrl(null);
    if (
      !currentPage ||
      doc.mimeType !== 'application/pdf' ||
      zoomPercent === 'fit' ||
      zoomPercent <= 100
    ) {
      return;
    }

    let cancelled = false;
    setIsRenderingZoom(true);

    renderPdfPageForZoom(
      doc.rawBytes,
      currentPageNumber,
      zoomPercent,
      paperSize
    )
      .then((url) => {
        if (!cancelled) {
          setZoomedDataUrl(url);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setIsRenderingZoom(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [currentPage, currentPageNumber, doc.mimeType, doc.rawBytes, zoomPercent, paperSize]);

  // Keyboard shortcuts for fast inspection
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft') {
        setPageIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight') {
        setPageIndex((i) => Math.min(doc.pages.length - 1, i + 1));
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        setZoomPercent((prev) => {
          const cur = prev === 'fit' ? 100 : prev;
          const next = ZOOM_STEPS.find((s) => s > cur);
          return next ?? 250;
        });
      } else if (e.key === '-') {
        e.preventDefault();
        setZoomPercent((prev) => {
          const cur = prev === 'fit' ? 100 : prev;
          const reversed = [...ZOOM_STEPS].reverse();
          const next = reversed.find((s) => s < cur);
          return next ?? 50;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doc.pages.length, onClose]);

  const handleZoomOut = () => {
    setZoomPercent((prev) => {
      const cur = prev === 'fit' ? 100 : prev;
      const next = [...ZOOM_STEPS].reverse().find((s) => s < cur);
      return next ?? 50;
    });
  };

  const handleZoomIn = () => {
    setZoomPercent((prev) => {
      const cur = prev === 'fit' ? 100 : prev;
      const next = ZOOM_STEPS.find((s) => s > cur);
      return next ?? 250;
    });
  };

  if (!currentPage) {
    return null;
  }

  const isSelected = selectedPages ? selectedPages.has(currentPage.pageNumber) : true;
  const displaySrc = zoomedDataUrl ?? currentPage.highResDataUrl;
  const sheetBaseWidth = paperSize === 'letter' ? 720 : 700;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Inspecting ${doc.fileName} page ${currentPage.pageNumber}`}
      className="fixed inset-0 z-50 flex flex-col bg-zinc-950/85 backdrop-blur-md"
    >
      {/* Top Floating Inspector Toolbar */}
      <div className="h-14 px-5 border-b border-white/10 bg-zinc-900/90 flex items-center justify-between gap-4 shrink-0">
        {/* Left: Filename & Page Navigation */}
        <div className="flex items-center gap-4 min-w-0">
          <span className="text-sm font-medium text-zinc-100 truncate max-w-[240px]">
            {doc.fileName}
          </span>

          {doc.pageCount > 1 && (
            <div className="flex items-center gap-1.5 bg-zinc-800/80 rounded-lg px-1.5 py-1 border border-white/10">
              <button
                type="button"
                disabled={safeIndex === 0}
                onClick={() => setPageIndex((i) => Math.max(0, i - 1))}
                aria-label="Previous page"
                className="p-1 rounded text-zinc-300 hover:text-white hover:bg-zinc-700 disabled:opacity-35 disabled:pointer-events-none transition-colors"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <span className="px-2 text-xs font-medium text-zinc-200 tabular-nums whitespace-nowrap">
                Page {safeIndex + 1} of {doc.pageCount}
              </span>
              <button
                type="button"
                disabled={safeIndex >= doc.pageCount - 1}
                onClick={() =>
                  setPageIndex((i) => Math.min(doc.pageCount - 1, i + 1))
                }
                aria-label="Next page"
                className="p-1 rounded text-zinc-300 hover:text-white hover:bg-zinc-700 disabled:opacity-35 disabled:pointer-events-none transition-colors"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Center: Smooth Zoom Controls */}
        <div className="flex items-center gap-1.5 bg-zinc-800/90 rounded-lg p-1 border border-white/10 shrink-0">
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={numericZoom <= 50 && zoomPercent !== 'fit'}
            aria-label="Zoom out"
            className="p-1.5 rounded-md text-zinc-300 hover:text-white hover:bg-zinc-700 disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <ZoomOut className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setZoomPercent('fit')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              zoomPercent === 'fit'
                ? 'bg-blue-600 text-white'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-700'
            }`}
          >
            Fit
          </button>

          {[100, 150, 200].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setZoomPercent(preset)}
              className={`hidden sm:inline-flex px-2.5 py-1 text-xs font-medium tabular-nums rounded-md transition-colors whitespace-nowrap shrink-0 ${
                zoomPercent === preset
                  ? 'bg-blue-600 text-white'
                  : 'text-zinc-300 hover:text-white hover:bg-zinc-700'
              }`}
            >
              {preset}%
            </button>
          ))}

          <span className="sm:hidden px-2 text-xs font-medium text-zinc-200 tabular-nums">
            {zoomPercent === 'fit' ? 'Fit' : `${zoomPercent}%`}
          </span>

          <button
            type="button"
            onClick={handleZoomIn}
            disabled={numericZoom >= 250}
            aria-label="Zoom in"
            className="p-1.5 rounded-md text-zinc-300 hover:text-white hover:bg-zinc-700 disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <ZoomIn className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Right: Print Selection Toggle & Close Inspector */}
        <div className="flex items-center gap-2.5 shrink-0">
          {isRenderingZoom && (
            <span className="text-xs text-zinc-400 hidden md:inline">
              Sharpening...
            </span>
          )}
          {doc.pageCount > 1 && onTogglePageSelection && (
            <button
              type="button"
              onClick={() => onTogglePageSelection(currentPage.pageNumber)}
              aria-pressed={isSelected}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                isSelected
                  ? 'bg-blue-600 border-blue-500 text-white hover:bg-blue-700'
                  : 'bg-zinc-800 border-white/10 text-zinc-300 hover:text-white hover:bg-zinc-700'
              }`}
            >
              <span
                className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                  isSelected
                    ? 'bg-white text-blue-600 border-white'
                    : 'border-zinc-500 text-transparent'
                }`}
              >
                <Check className="w-2.5 h-2.5 stroke-[3]" aria-hidden="true" />
              </span>
              <span>{isSelected ? 'Selected' : 'Include Page'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close page inspector"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-100 border border-white/10 transition-colors whitespace-nowrap shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* Scrollable High-Resolution Sheet Viewport */}
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        className="flex-1 overflow-auto p-6 sm:p-10 flex items-start justify-center"
      >
        <div
          style={
            zoomPercent === 'fit'
              ? undefined
              : {
                  width: `${Math.round((sheetBaseWidth * zoomPercent) / 100)}px`,
                }
          }
          className={`bg-white rounded-md shadow-2xl overflow-hidden shrink-0 my-auto ${
            zoomPercent === 'fit' ? 'max-h-[calc(100vh-120px)] w-auto' : ''
          }`}
        >
          <img
            src={displaySrc}
            alt={`Page ${currentPage.pageNumber}`}
            className={`block select-none ${
              zoomPercent === 'fit'
                ? 'max-h-[calc(100vh-120px)] w-auto h-auto object-contain'
                : 'w-full h-auto'
            } ${grayscale ? 'grayscale contrast-[1.06]' : ''}`}
          />
        </div>
      </div>

      {/* Subtle Bottom Hint Bar */}
      <div className="h-9 px-5 border-t border-white/10 bg-zinc-900/75 flex items-center justify-center gap-4 text-[11px] text-zinc-400 shrink-0">
        <span className="flex items-center gap-1.5">
          <Maximize2 className="w-3 h-3" aria-hidden="true" />
          <span>Click Fit or 100%–250% to inspect fine text</span>
        </span>
        <span aria-hidden="true">·</span>
        <span>Use Arrow keys to switch pages, Esc to close</span>
      </div>
    </div>
  );
}
