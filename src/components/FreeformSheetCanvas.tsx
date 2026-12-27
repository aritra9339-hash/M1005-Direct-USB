import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Grid3x3,
  Lock,
  Maximize2,
  RotateCcw,
  RotateCw,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  M1005_MARGIN_X,
  M1005_MARGIN_Y,
  computeSnapMove,
  fitItemToSheet,
  formatMm,
  getSheetDimensionsMm,
  normalizeDegrees,
  snapRotationAngle,
} from '../lib/layoutEngine';
import { renderTonedPageUrl } from '../lib/pclProcessor';
import type {
  PlacedSheetItem,
  PrintJobOptions,
  RenderedPagePreview,
  SnapGuide,
} from '../types/device';

type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const HANDLE_SPECS: Array<{
  id: HandleId;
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

type InteractionState =
  | {
      kind: 'move';
      itemId: string;
      startClientX: number;
      startClientY: number;
      startItem: PlacedSheetItem;
      sheetWidthPx: number;
      sheetHeightPx: number;
    }
  | {
      kind: 'resize';
      itemId: string;
      hx: -1 | 0 | 1;
      hy: -1 | 0 | 1;
      startClientX: number;
      startClientY: number;
      startCx: number;
      startCy: number;
      startW: number;
      startH: number;
      startItem: PlacedSheetItem;
      sheetWidthPx: number;
      sheetHeightPx: number;
    }
  | {
      kind: 'rotate';
      itemId: string;
      centerClientX: number;
      centerClientY: number;
      startPointerAngle: number;
      startRotation: number;
      startItem: PlacedSheetItem;
    };

interface FreeformSheetCanvasProps {
  pages: RenderedPagePreview[];
  items: PlacedSheetItem[];
  activeSheetIndex: number;
  selectedItemId: string | null;
  onSelectItem: (id: string | null) => void;
  onUpdateItem: (id: string, next: PlacedSheetItem, markManual?: boolean) => void;
  onDeleteItem: (id: string) => void;
  onReorderItem: (id: string, direction: 'forward' | 'backward') => void;
  onResetToNUp: () => void;
  options: PrintJobOptions;
  zoom: number | 'fit';
  showMargins: boolean;
  snapEnabled: boolean;
  hasMultipleSheets: boolean;
}

export function FreeformSheetCanvas({
  pages,
  items,
  activeSheetIndex,
  selectedItemId,
  onSelectItem,
  onUpdateItem,
  onDeleteItem,
  onReorderItem,
  onResetToNUp,
  options,
  zoom,
  showMargins,
  snapEnabled,
  hasMultipleSheets,
}: FreeformSheetCanvasProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [interaction, setInteraction] = useState<InteractionState | null>(null);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [tonedUrls, setTonedUrls] = useState<Record<number, string>>({});

  const sheetMm = useMemo(
    () => getSheetDimensionsMm(options.paperSize, options.orientation),
    [options.paperSize, options.orientation]
  );

  const sheetItems = useMemo(
    () =>
      items
        .filter((it) => it.sheetIndex === activeSheetIndex)
        .sort((a, b) => a.zIndex - b.zIndex),
    [items, activeSheetIndex]
  );

  const selectedItem = useMemo(
    () => sheetItems.find((it) => it.id === selectedItemId) ?? null,
    [sheetItems, selectedItemId]
  );

  // Cache pixel-exact Xerox toned textures per unique pageNumber on the current document
  useEffect(() => {
    const uniquePages = Array.from(new Set(sheetItems.map((it) => it.pageNumber)))
      .map((num) => pages.find((p) => p.pageNumber === num))
      .filter((p): p is RenderedPagePreview => Boolean(p));

    if (uniquePages.length === 0) return;

    const needsTone =
      options.darkness !== 0 ||
      options.contrast !== 100 ||
      options.brightness !== 100 ||
      options.grayscale;

    if (!needsTone) {
      const direct: Record<number, string> = {};
      for (const p of uniquePages) {
        direct[p.pageNumber] = p.highResDataUrl;
      }
      setTonedUrls(direct);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      Promise.all(
        uniquePages.map(async (p) => ({
          pageNumber: p.pageNumber,
          url: await renderTonedPageUrl(p.highResDataUrl, options),
        }))
      )
        .then((entries) => {
          if (cancelled) return;
          const next: Record<number, string> = {};
          for (const e of entries) {
            next[e.pageNumber] = e.url;
          }
          setTonedUrls(next);
        })
        .catch(() => {});
    }, 30);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    pages,
    sheetItems,
    options.darkness,
    options.contrast,
    options.brightness,
    options.grayscale,
  ]);

  // Pointer drag / resize / rotate lifecycle
  useEffect(() => {
    if (!interaction) return;

    const handlePointerMove = (e: PointerEvent) => {
      if (interaction.kind === 'move') {
        const dxNorm = (e.clientX - interaction.startClientX) / interaction.sheetWidthPx;
        const dyNorm = (e.clientY - interaction.startClientY) / interaction.sheetHeightPx;
        let nextX = interaction.startItem.x + dxNorm;
        let nextY = interaction.startItem.y + dyNorm;

        if (snapEnabled && !e.altKey) {
          const siblings = sheetItems.filter((it) => it.id !== interaction.itemId);
          const snapped = computeSnapMove(
            nextX,
            nextY,
            interaction.startItem.width,
            interaction.startItem.height,
            siblings,
            sheetMm.width,
            sheetMm.height,
            7 / interaction.sheetWidthPx,
            7 / interaction.sheetHeightPx,
            10
          );
          nextX = snapped.x;
          nextY = snapped.y;
          setGuides(snapped.guides);
        } else {
          setGuides([]);
        }

        // Keep at least 10% of the item reachable inside the sheet bounds
        nextX = Math.max(-interaction.startItem.width * 0.85, Math.min(1 - interaction.startItem.width * 0.15, nextX));
        nextY = Math.max(-interaction.startItem.height * 0.85, Math.min(1 - interaction.startItem.height * 0.15, nextY));

        onUpdateItem(
          interaction.itemId,
          {
            ...interaction.startItem,
            x: nextX,
            y: nextY,
          },
          true
        );
        return;
      }

      if (interaction.kind === 'resize') {
        const {
          hx,
          hy,
          startClientX,
          startClientY,
          startCx,
          startCy,
          startW,
          startH,
          startItem,
          sheetWidthPx,
          sheetHeightPx,
        } = interaction;

        const rad = (startItem.rotation * Math.PI) / 180;
        const uxX = Math.cos(rad);
        const uxY = Math.sin(rad);
        const uyX = -Math.sin(rad);
        const uyY = Math.cos(rad);

        const dx = e.clientX - startClientX;
        const dy = e.clientY - startClientY;
        const localDx = dx * uxX + dy * uxY;
        const localDy = dx * uyX + dy * uyY;

        const MIN_PX = 24;
        let nextW = hx !== 0 ? startW + hx * localDx : startW;
        let nextH = hy !== 0 ? startH + hy * localDy : startH;
        const isCorner = hx !== 0 && hy !== 0;
        // Corner handles respect lockAspect (Shift temporarily toggles); edge handles resize freely
        const lockCorner = isCorner && (e.shiftKey ? !startItem.lockAspect : startItem.lockAspect);

        if (lockCorner) {
          const pixelAspect = startW / Math.max(1, startH);
          const relX = Math.abs(localDx) / Math.max(1, startW);
          const relY = Math.abs(localDy) / Math.max(1, startH);
          if (relX >= relY) {
            nextW = Math.max(MIN_PX, nextW);
            nextH = nextW / pixelAspect;
          } else {
            nextH = Math.max(MIN_PX, nextH);
            nextW = nextH * pixelAspect;
          }
          if (nextW < MIN_PX) {
            nextW = MIN_PX;
            nextH = nextW / pixelAspect;
          }
          if (nextH < MIN_PX) {
            nextH = MIN_PX;
            nextW = nextH * pixelAspect;
          }
        } else {
          nextW = Math.max(MIN_PX, nextW);
          nextH = Math.max(MIN_PX, nextH);
        }

        // Optional snap on non-rotated items when Snap is enabled
        const nextGuides: SnapGuide[] = [];
        if (snapEnabled && !e.altKey && Math.abs(startItem.rotation) < 0.1) {
          const threshX = 6;
          const threshY = 6;
          const targetsX = [
            { px: M1005_MARGIN_X * sheetWidthPx, norm: M1005_MARGIN_X, kind: 'margin' as const },
            { px: 0.5 * sheetWidthPx, norm: 0.5, kind: 'center' as const },
            { px: (1 - M1005_MARGIN_X) * sheetWidthPx, norm: 1 - M1005_MARGIN_X, kind: 'margin' as const },
          ];
          const targetsY = [
            { px: M1005_MARGIN_Y * sheetHeightPx, norm: M1005_MARGIN_Y, kind: 'margin' as const },
            { px: 0.5 * sheetHeightPx, norm: 0.5, kind: 'center' as const },
            { px: (1 - M1005_MARGIN_Y) * sheetHeightPx, norm: 1 - M1005_MARGIN_Y, kind: 'margin' as const },
          ];

          if (hx !== 0) {
            const movingEdgeX = startCx + hx * (nextW - startW / 2);
            for (const t of targetsX) {
              if (Math.abs(movingEdgeX - t.px) <= threshX) {
                const snappedW = Math.max(MIN_PX, hx === 1 ? t.px - (startCx - startW / 2) : (startCx + startW / 2) - t.px);
                if (lockCorner) {
                  const pixelAspect = startW / Math.max(1, startH);
                  nextW = snappedW;
                  nextH = nextW / pixelAspect;
                } else {
                  nextW = snappedW;
                }
                nextGuides.push({ axis: 'x', position: t.norm, kind: t.kind });
                break;
              }
            }
          }
          if (hy !== 0 && !lockCorner) {
            const movingEdgeY = startCy + hy * (nextH - startH / 2);
            for (const t of targetsY) {
              if (Math.abs(movingEdgeY - t.px) <= threshY) {
                nextH = Math.max(MIN_PX, hy === 1 ? t.px - (startCy - startH / 2) : (startCy + startH / 2) - t.px);
                nextGuides.push({ axis: 'y', position: t.norm, kind: t.kind });
                break;
              }
            }
          }
        }
        setGuides(nextGuides);

        const dW = nextW - startW;
        const dH = nextH - startH;
        const shiftLocalX = (hx * dW) / 2;
        const shiftLocalY = (hy * dH) / 2;
        const nextCx = startCx + shiftLocalX * uxX + shiftLocalY * uyX;
        const nextCy = startCy + shiftLocalX * uxY + shiftLocalY * uyY;

        onUpdateItem(
          interaction.itemId,
          {
            ...startItem,
            x: (nextCx - nextW / 2) / sheetWidthPx,
            y: (nextCy - nextH / 2) / sheetHeightPx,
            width: nextW / sheetWidthPx,
            height: nextH / sheetHeightPx,
            normAspect: (nextW / sheetWidthPx) / Math.max(0.001, nextH / sheetHeightPx),
          },
          true
        );
        return;
      }

      if (interaction.kind === 'rotate') {
        const currentAngle =
          (Math.atan2(
            e.clientY - interaction.centerClientY,
            e.clientX - interaction.centerClientX
          ) *
            180) /
          Math.PI;
        const rawRotation =
          interaction.startRotation + (currentAngle - interaction.startPointerAngle);
        const nextRotation =
          snapEnabled || e.shiftKey
            ? snapRotationAngle(rawRotation, e.shiftKey ? 15 : 4)
            : normalizeDegrees(rawRotation);

        onUpdateItem(
          interaction.itemId,
          {
            ...interaction.startItem,
            rotation: nextRotation,
          },
          true
        );
      }
    };

    const handlePointerUp = () => {
      setInteraction(null);
      setGuides([]);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [interaction, onUpdateItem, sheetItems, sheetMm.height, sheetMm.width, snapEnabled]);

  // Keyboard nudging, delete, escape, rotate
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!selectedItem) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape') {
        onSelectItem(null);
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        onDeleteItem(selectedItem.id);
        return;
      }

      const stepMm = e.shiftKey ? 10 : 1;
      const stepX = stepMm / sheetMm.width;
      const stepY = stepMm / sheetMm.height;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onUpdateItem(selectedItem.id, { ...selectedItem, x: selectedItem.x - stepX }, true);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onUpdateItem(selectedItem.id, { ...selectedItem, x: selectedItem.x + stepX }, true);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        onUpdateItem(selectedItem.id, { ...selectedItem, y: selectedItem.y - stepY }, true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onUpdateItem(selectedItem.id, { ...selectedItem, y: selectedItem.y + stepY }, true);
      } else if (e.key.toLowerCase() === 'r' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        onUpdateItem(
          selectedItem.id,
          { ...selectedItem, rotation: normalizeDegrees(selectedItem.rotation + 90) },
          true
        );
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onDeleteItem, onSelectItem, onUpdateItem, selectedItem, sheetMm.height, sheetMm.width]);

  const startMove = useCallback(
    (e: React.PointerEvent, item: PlacedSheetItem) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const rect = sheetRef.current?.getBoundingClientRect();
      if (!rect) return;
      onSelectItem(item.id);
      setInteraction({
        kind: 'move',
        itemId: item.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startItem: item,
        sheetWidthPx: rect.width,
        sheetHeightPx: rect.height,
      });
    },
    [onSelectItem]
  );

  const startResize = useCallback(
    (e: React.PointerEvent, item: PlacedSheetItem, hx: -1 | 0 | 1, hy: -1 | 0 | 1) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const rect = sheetRef.current?.getBoundingClientRect();
      if (!rect) return;
      const startW = item.width * rect.width;
      const startH = item.height * rect.height;
      const startCx = item.x * rect.width + startW / 2;
      const startCy = item.y * rect.height + startH / 2;
      onSelectItem(item.id);
      setInteraction({
        kind: 'resize',
        itemId: item.id,
        hx,
        hy,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startCx,
        startCy,
        startW,
        startH,
        startItem: item,
        sheetWidthPx: rect.width,
        sheetHeightPx: rect.height,
      });
    },
    [onSelectItem]
  );

  const startRotate = useCallback(
    (e: React.PointerEvent, item: PlacedSheetItem) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const rect = sheetRef.current?.getBoundingClientRect();
      if (!rect) return;
      const centerClientX = rect.left + (item.x + item.width / 2) * rect.width;
      const centerClientY = rect.top + (item.y + item.height / 2) * rect.height;
      const startPointerAngle =
        (Math.atan2(e.clientY - centerClientY, e.clientX - centerClientX) * 180) / Math.PI;
      onSelectItem(item.id);
      setInteraction({
        kind: 'rotate',
        itemId: item.id,
        centerClientX,
        centerClientY,
        startPointerAngle,
        startRotation: item.rotation,
        startItem: item,
      });
    },
    [onSelectItem]
  );

  const sheetBaseWidth =
    options.orientation === 'landscape'
      ? options.paperSize === 'letter'
        ? 860
        : 880
      : options.paperSize === 'letter'
      ? 680
      : 660;

  const sheetStyle: React.CSSProperties =
    zoom === 'fit'
      ? {
          aspectRatio: `${sheetMm.width} / ${sheetMm.height}`,
          height: hasMultipleSheets ? 'calc(100vh - 18.5rem)' : 'calc(100vh - 11.5rem)',
          maxHeight: '100%',
          maxWidth: '100%',
        }
      : {
          aspectRatio: `${sheetMm.width} / ${sheetMm.height}`,
          width: `${Math.round((sheetBaseWidth * zoom) / 100)}px`,
        };

  const gridPctX = (10 / sheetMm.width) * 100;
  const gridPctY = (10 / sheetMm.height) * 100;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Contextual Selected Item Bar */}
      <div className="px-6 py-2 border-b border-zinc-200/70 dark:border-zinc-800/80 bg-zinc-50/90 dark:bg-[#171719] flex flex-wrap items-center justify-between gap-3 shrink-0 min-h-[42px]">
        {selectedItem ? (
          <>
            <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300 tabular-nums whitespace-nowrap min-w-0">
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                Page {selectedItem.pageNumber}
              </span>
              <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
              <span>
                X {formatMm(selectedItem.x, sheetMm.width)} · Y{' '}
                {formatMm(selectedItem.y, sheetMm.height)} mm
              </span>
              <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
              <span>
                {formatMm(selectedItem.width, sheetMm.width)} ×{' '}
                {formatMm(selectedItem.height, sheetMm.height)} mm
              </span>
              <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
              <span>{Math.round(selectedItem.rotation)}°</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  onUpdateItem(
                    selectedItem.id,
                    { ...selectedItem, lockAspect: !selectedItem.lockAspect },
                    true
                  )
                }
                aria-pressed={selectedItem.lockAspect}
                title="Lock aspect ratio when dragging corner handles (hold Shift to temporarily toggle)"
                className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  selectedItem.lockAspect
                    ? 'border-blue-500/70 bg-blue-50 dark:bg-blue-950/35 text-blue-700 dark:text-blue-300'
                    : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                {selectedItem.lockAspect ? (
                  <Lock className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <Unlock className="w-3 h-3" aria-hidden="true" />
                )}
                <span>Ratio</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onUpdateItem(
                    selectedItem.id,
                    {
                      ...selectedItem,
                      rotation: normalizeDegrees(selectedItem.rotation - 90),
                    },
                    true
                  )
                }
                title="Rotate 90° counter-clockwise"
                aria-label="Rotate left 90 degrees"
                className="p-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() =>
                  onUpdateItem(
                    selectedItem.id,
                    {
                      ...selectedItem,
                      rotation: normalizeDegrees(selectedItem.rotation + 90),
                    },
                    true
                  )
                }
                title="Rotate 90° clockwise (R)"
                aria-label="Rotate right 90 degrees"
                className="p-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
              >
                <RotateCw className="w-3 h-3" aria-hidden="true" />
              </button>

              {sheetItems.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => onReorderItem(selectedItem.id, 'forward')}
                    title="Bring forward"
                    aria-label="Bring forward"
                    className="p-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                  >
                    <ArrowUp className="w-3 h-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onReorderItem(selectedItem.id, 'backward')}
                    title="Send backward"
                    aria-label="Send backward"
                    className="p-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                  >
                    <ArrowDown className="w-3 h-3" aria-hidden="true" />
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() =>
                  onUpdateItem(selectedItem.id, fitItemToSheet(selectedItem), true)
                }
                title="Fit selected item to printable page area"
                className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Maximize2 className="w-3 h-3" aria-hidden="true" />
                <span>Fit Item</span>
              </button>

              <button
                type="button"
                onClick={() => onDeleteItem(selectedItem.id)}
                title="Remove item from sheet (Delete)"
                aria-label="Delete selected item"
                className="p-1.5 rounded-md border border-red-200/80 dark:border-red-900/60 bg-white dark:bg-zinc-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <Grid3x3 className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500" aria-hidden="true" />
            <span>
              Click any page or image on the sheet to drag, resize from 8 handles, rotate, or layer freely.
            </span>
          </div>
        )}
      </div>

      {/* Interactive Paper Sheet Viewport */}
      <div
        className="flex-1 overflow-auto p-6 lg:p-8 flex items-center justify-center min-h-0"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) onSelectItem(null);
        }}
      >
        <div
          ref={sheetRef}
          style={sheetStyle}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) onSelectItem(null);
          }}
          className="relative bg-white border border-zinc-300/90 dark:border-zinc-700 shadow-[0_6px_28px_rgba(0,0,0,0.10)] select-none shrink-0 my-auto"
        >
          {/* Subtle 10mm Snap Grid Overlay */}
          {snapEnabled && (
            <div
              aria-hidden="true"
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(37,99,235,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(37,99,235,0.08) 1px, transparent 1px)',
                backgroundSize: `${gridPctX}% ${gridPctY}%`,
              }}
              className="pointer-events-none absolute inset-0"
            />
          )}

          {/* HP LaserJet M1005 Printable Margin Guide */}
          {showMargins && (
            <div
              aria-hidden="true"
              style={{
                left: `${M1005_MARGIN_X * 100}%`,
                right: `${M1005_MARGIN_X * 100}%`,
                top: `${M1005_MARGIN_Y * 100}%`,
                bottom: `${M1005_MARGIN_Y * 100}%`,
              }}
              className="pointer-events-none absolute border border-dashed border-blue-500/45 z-[5]"
            />
          )}

          {/* Empty Sheet State */}
          {sheetItems.length === 0 ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center gap-3">
              <p className="text-sm font-medium text-zinc-700">
                This sheet is empty
              </p>
              <button
                type="button"
                onClick={onResetToNUp}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
              >
                Reset to N-up Grid
              </button>
            </div>
          ) : (
            <div className="absolute inset-0 overflow-hidden">
              {sheetItems.map((item) => {
                const page = pages.find((p) => p.pageNumber === item.pageNumber);
                const imgSrc =
                  tonedUrls[item.pageNumber] ?? page?.highResDataUrl ?? '';
                const isSelected = item.id === selectedItemId;

                return (
                  <div
                    key={item.id}
                    style={{
                      left: `${item.x * 100}%`,
                      top: `${item.y * 100}%`,
                      width: `${item.width * 100}%`,
                      height: `${item.height * 100}%`,
                      transform: `rotate(${item.rotation}deg)`,
                      transformOrigin: 'center center',
                      zIndex: 10 + item.zIndex,
                    }}
                    onPointerDown={(e) => startMove(e, item)}
                    className={`absolute touch-none ${
                      interaction?.kind === 'move' && interaction.itemId === item.id
                        ? 'cursor-grabbing'
                        : 'cursor-grab'
                    } ${
                      isSelected ? '' : 'hover:ring-1 hover:ring-blue-400/70'
                    }`}
                  >
                    <img
                      src={imgSrc}
                      alt={`Page ${item.pageNumber}`}
                      draggable={false}
                      className="w-full h-full block object-fill pointer-events-none select-none"
                    />
                  </div>
                );
              })}
            </div>
          )}

          {/* Selection Overlay Layer (outside overflow-hidden so corner handles & rotate knob never clip) */}
          {selectedItem && (
            <div
              style={{
                left: `${selectedItem.x * 100}%`,
                top: `${selectedItem.y * 100}%`,
                width: `${selectedItem.width * 100}%`,
                height: `${selectedItem.height * 100}%`,
                transform: `rotate(${selectedItem.rotation}deg)`,
                transformOrigin: 'center center',
                zIndex: 999,
              }}
              className="pointer-events-none absolute border-2 border-blue-600"
            >
              {/* Rotation Lollipop Handle */}
              <div className="absolute left-1/2 -top-7 -translate-x-1/2 flex flex-col items-center pointer-events-none">
                <button
                  type="button"
                  aria-label="Drag to rotate item"
                  title="Drag to rotate (hold Shift for 15° steps)"
                  onPointerDown={(e) => startRotate(e, selectedItem)}
                  className="pointer-events-auto w-4 h-4 rounded-full bg-white border-2 border-blue-600 shadow-xs hover:scale-110 transition-transform cursor-grab active:cursor-grabbing"
                />
                <div className="w-px h-3 bg-blue-600" />
              </div>

              {/* 8 Resize Handles (4 corners + 4 edges) */}
              {HANDLE_SPECS.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  aria-label={`Resize ${h.id}`}
                  onPointerDown={(e) => startResize(e, selectedItem, h.hx, h.hy)}
                  style={{ cursor: h.cursor }}
                  className={`pointer-events-auto absolute ${h.className} ${
                    h.hx !== 0 && h.hy !== 0
                      ? 'w-3 h-3 rounded-full bg-white border-2 border-blue-600 shadow-xs'
                      : h.hy === 0
                      ? 'w-2 h-4 rounded-full bg-white border-2 border-blue-600 shadow-xs'
                      : 'w-4 h-2 rounded-full bg-white border-2 border-blue-600 shadow-xs'
                  } hover:scale-110 transition-transform`}
                />
              ))}
            </div>
          )}

          {/* Active Snap Alignment Guides */}
          {guides.map((g, idx) => (
            <div
              key={`${g.axis}-${g.position}-${idx}`}
              aria-hidden="true"
              style={
                g.axis === 'x'
                  ? {
                      left: `${g.position * 100}%`,
                      top: 0,
                      bottom: 0,
                      width: '1px',
                    }
                  : {
                      top: `${g.position * 100}%`,
                      left: 0,
                      right: 0,
                      height: '1px',
                    }
              }
              className={`pointer-events-none absolute z-[1000] ${
                g.kind === 'center'
                  ? 'bg-pink-500/85'
                  : g.kind === 'margin'
                  ? 'bg-blue-500/85'
                  : 'bg-cyan-500/90'
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
