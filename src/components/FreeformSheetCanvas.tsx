import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Crop,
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
  getItemBleedWarning,
  getSheetDimensionsMm,
  hasActiveCrop,
  hasActiveMasks,
  normalizeDegrees,
  rotateItemBy90,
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
  onOpenCropModal: (itemId: string) => void;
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
  onOpenCropModal,
  options,
  zoom,
  showMargins,
  snapEnabled,
}: FreeformSheetCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [interaction, setInteraction] = useState<InteractionState | null>(null);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [itemUrls, setItemUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      setViewportSize({ w: el.clientWidth, h: el.clientHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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

  const selectedBleed = useMemo(
    () => (selectedItem ? getItemBleedWarning(selectedItem, sheetMm) : null),
    [selectedItem, sheetMm]
  );

  // Build stable signature key so dragging/moving does NOT re-encode toned/cropped textures!
  const itemVisualKey = useMemo(
    () =>
      sheetItems
        .map((it) =>
          [
            it.id,
            it.pageNumber,
            it.crop ? `${it.crop.top.toFixed(4)},${it.crop.bottom.toFixed(4)},${it.crop.left.toFixed(4)},${it.crop.right.toFixed(4)}` : 'nocrop',
            it.masks ? it.masks.map((m) => `${m.x.toFixed(3)},${m.y.toFixed(3)},${m.width.toFixed(3)},${m.height.toFixed(3)}`).join(';') : 'nomask',
          ].join('|')
        )
        .join('||'),
    [sheetItems]
  );

  // Cache pixel-exact Xerox toned + cropped + masked textures per item on the active sheet
  useEffect(() => {
    if (sheetItems.length === 0) return;

    const needsProcessing =
      options.darkness !== 0 ||
      options.contrast !== 100 ||
      options.brightness !== 100 ||
      options.grayscale ||
      options.blackPoint > 0 ||
      options.tonerCap < 100 ||
      Boolean(options.printQualityMode) ||
      sheetItems.some((it) => hasActiveCrop(it.crop) || hasActiveMasks(it));

    if (!needsProcessing) {
      const direct: Record<string, string> = {};
      for (const it of sheetItems) {
        const page = pages.find((p) => p.pageNumber === it.pageNumber);
        if (page) direct[it.id] = page.highResDataUrl;
      }
      setItemUrls(direct);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      Promise.all(
        sheetItems.map(async (it) => {
          const page = pages.find((p) => p.pageNumber === it.pageNumber);
          if (!page) return { id: it.id, url: '' };
          const url = await renderTonedPageUrl(
            page.highResDataUrl,
            options,
            it.crop,
            it.masks
          );
          return { id: it.id, url };
        })
      )
        .then((entries) => {
          if (cancelled) return;
          const next: Record<string, string> = {};
          for (const e of entries) {
            if (e.url) next[e.id] = e.url;
          }
          setItemUrls(next);
        })
        .catch(() => {});
    }, 35);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    pages,
    itemVisualKey,
    options.darkness,
    options.contrast,
    options.brightness,
    options.grayscale,
    options.printQualityMode,
    options.ditherThreshold,
    options.tonerCap,
    options.blackPoint,
    options.dpi,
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
          rotateItemBy90(selectedItem, 90, sheetMm),
          true
        );
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onDeleteItem, onSelectItem, onUpdateItem, selectedItem, sheetMm]);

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

  const sheetBaseWidth = options.orientation === 'landscape' ? 1040 : 820;

  const sheetStyle: React.CSSProperties = useMemo(() => {
    if (zoom === 'fit') {
      if (viewportSize.w > 0 && viewportSize.h > 0) {
        const padX = options.showRuler ? 48 : 24;
        const padY = options.showRuler ? 48 : 24;
        const availW = Math.max(200, viewportSize.w - padX);
        const availH = Math.max(200, viewportSize.h - padY);
        const scale = Math.min(availW / sheetMm.width, availH / sheetMm.height);
        return {
          width: `${Math.round(sheetMm.width * scale)}px`,
          height: `${Math.round(sheetMm.height * scale)}px`,
        };
      }
      return {
        aspectRatio: `${sheetMm.width} / ${sheetMm.height}`,
        height: '100%',
        maxHeight: '100%',
        maxWidth: '100%',
      };
    }
    return {
      aspectRatio: `${sheetMm.width} / ${sheetMm.height}`,
      width: `${Math.round((sheetBaseWidth * zoom) / 100)}px`,
    };
  }, [zoom, viewportSize.w, viewportSize.h, options.showRuler, sheetMm.width, sheetMm.height, sheetBaseWidth]);

  const isEvenRotated180 = options.duplexMode === 'even' && options.duplexRotateEven180;
  const flipOnTopEdge =
    (options.orientation === 'portrait' && options.duplexFlipEdge === 'short') ||
    (options.orientation === 'landscape' && options.duplexFlipEdge === 'long');

  const gridPctX = (10 / sheetMm.width) * 100;
  const gridPctY = (10 / sheetMm.height) * 100;

  // Build calibrated 1:1 physical ruler ticks (every 5 mm; major cm labels)
  const topTicks = useMemo(() => {
    const count = Math.floor(sheetMm.width / 5);
    return Array.from({ length: count + 1 }, (_, i) => i * 5);
  }, [sheetMm.width]);
  const leftTicks = useMemo(() => {
    const count = Math.floor(sheetMm.height / 5);
    return Array.from({ length: count + 1 }, (_, i) => i * 5);
  }, [sheetMm.height]);

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Contextual Selected Item Bar (only shown when an item is selected) */}
      {selectedItem && (
      <div className="px-4 py-1.5 border-b border-zinc-200/70 dark:border-zinc-800/80 bg-zinc-50/90 dark:bg-[#171719] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300 tabular-nums min-w-0">
              <span className="font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                Page {selectedItem.pageNumber}
              </span>
              <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
              <span className="whitespace-nowrap">
                {formatMm(selectedItem.width, sheetMm.width)} ×{' '}
                {formatMm(selectedItem.height, sheetMm.height)} mm
              </span>
              <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
              <span className="whitespace-nowrap">
                X {formatMm(selectedItem.x, sheetMm.width)} · Y{' '}
                {formatMm(selectedItem.y, sheetMm.height)}
              </span>
              <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
              <span className="whitespace-nowrap">{Math.round(selectedItem.rotation)}°</span>
              {selectedItem.physicalSizeMode && (
                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 whitespace-nowrap">
                  Exact Size
                </span>
              )}
              {(hasActiveCrop(selectedItem.crop) || hasActiveMasks(selectedItem)) && (
                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                  {hasActiveCrop(selectedItem.crop) ? 'Cropped' : ''}
                  {hasActiveCrop(selectedItem.crop) && hasActiveMasks(selectedItem) ? ' · ' : ''}
                  {hasActiveMasks(selectedItem) ? `${selectedItem.masks!.length} Masked` : ''}
                </span>
              )}
              {selectedBleed?.message && (
                <span
                  title={selectedBleed.message}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded whitespace-nowrap ${
                    selectedBleed.exceedsSheet
                      ? 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                      : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                  <span>{selectedBleed.exceedsSheet ? 'Clipped' : 'Margin warning'}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => onOpenCropModal(selectedItem.id)}
                title="Precision crop edges or whiteout/erase rectangular regions"
                className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Crop className="w-3 h-3" aria-hidden="true" />
                <span>Crop / Mask</span>
              </button>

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
                title={
                  selectedItem.lockAspect
                    ? 'Aspect Ratio Locked — dragging corners scales width & height proportionally (hold Shift to temporarily unlock)'
                    : 'Aspect Ratio Unlocked — dragging corners resizes width & height independently (hold Shift to temporarily lock)'
                }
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
                <span>{selectedItem.lockAspect ? 'Ratio Locked' : 'Free Resize'}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onUpdateItem(
                    selectedItem.id,
                    rotateItemBy90(selectedItem, -90, sheetMm),
                    true
                  )
                }
                title="Rotate 90° counter-clockwise (preserves dimensions and aspect ratio)"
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
                    rotateItemBy90(selectedItem, 90, sheetMm),
                    true
                  )
                }
                title="Rotate 90° clockwise (R) — preserves dimensions and aspect ratio"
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
                  onUpdateItem(
                    selectedItem.id,
                    fitItemToSheet(selectedItem, sheetMm),
                    true
                  )
                }
                title="Fit selected item to printable area while preserving rotation, crop, and aspect ratio"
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
      </div>
      )}

      {/* Interactive Paper Sheet Viewport */}
      <div
        ref={viewportRef}
        className="relative flex-1 overflow-auto p-2.5 lg:p-3 preview-desk-surface flex items-center justify-center min-h-0"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) onSelectItem(null);
        }}
      >
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute top-2.5 left-3 z-[20] px-2 py-0.5 rounded-md border text-[10px] font-semibold tabular-nums backdrop-blur-xs ${
            options.dpi >= 600
              ? 'border-blue-400/50 bg-blue-50/90 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
              : 'border-amber-400/50 bg-amber-50/90 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
          }`}
        >
          {options.dpi} DPI · {options.dpi >= 600 ? 'Fine' : 'Draft'}
        </div>
        <div
          ref={sheetRef}
          style={sheetStyle}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) onSelectItem(null);
          }}
          className={`relative preview-sheet-paper border border-zinc-300/90 dark:border-zinc-500/30 select-none shrink-0 my-auto ${
            options.showRuler ? 'mt-7 ml-7' : ''
          }`}
        >
          {/* 1:1 Actual-Size Calibrated Ruler Overlay (mm / cm) */}
          {options.showRuler && (
            <>
              {/* Top Horizontal Ruler */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-5 inset-x-0 h-5 bg-zinc-100/95 dark:bg-zinc-900/95 border border-b-0 border-zinc-300 dark:border-zinc-700 overflow-hidden z-[900]"
              >
                {topTicks.map((mm) => {
                  const pct = (mm / sheetMm.width) * 100;
                  const isCm = mm % 10 === 0;
                  const isMajor = mm % 50 === 0;
                  return (
                    <div
                      key={mm}
                      style={{ left: `${pct}%` }}
                      className="absolute bottom-0 flex flex-col items-start"
                    >
                      {isCm && mm > 0 && mm < sheetMm.width - 6 && (
                        <span className="text-[8px] leading-none text-zinc-500 dark:text-zinc-400 tabular-nums -translate-x-1/2 mb-0.5">
                          {isMajor ? `${mm / 10}cm` : mm / 10}
                        </span>
                      )}
                      <div
                        className={`w-px ${
                          isCm
                            ? 'h-2.5 bg-zinc-500 dark:bg-zinc-400'
                            : 'h-1.5 bg-zinc-300 dark:bg-zinc-600'
                        }`}
                      />
                    </div>
                  );
                })}
              </div>

              {/* Left Vertical Ruler */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -left-5 inset-y-0 w-5 bg-zinc-100/95 dark:bg-zinc-900/95 border border-r-0 border-zinc-300 dark:border-zinc-700 overflow-hidden z-[900]"
              >
                {leftTicks.map((mm) => {
                  const pct = (mm / sheetMm.height) * 100;
                  const isCm = mm % 10 === 0;
                  return (
                    <div
                      key={mm}
                      style={{ top: `${pct}%` }}
                      className="absolute right-0 flex items-center"
                    >
                      {isCm && mm > 0 && mm < sheetMm.height - 6 && (
                        <span className="text-[7px] leading-none text-zinc-500 dark:text-zinc-400 tabular-nums mr-0.5 -translate-y-1/2">
                          {mm / 10}
                        </span>
                      )}
                      <div
                        className={`h-px ${
                          isCm
                            ? 'w-2 bg-zinc-500 dark:bg-zinc-400'
                            : 'w-1 bg-zinc-300 dark:bg-zinc-600'
                        }`}
                      />
                    </div>
                  );
                })}
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-5 -left-5 w-5 h-5 bg-zinc-200 dark:bg-zinc-800 border border-b-0 border-r-0 border-zinc-300 dark:border-zinc-700 flex items-center justify-center text-[7px] font-semibold text-zinc-600 dark:text-zinc-300 z-[901]"
              >
                cm
              </div>
            </>
          )}

          {/* Subtle DPI-Scaled Snap Grid Overlay (5mm fine at 600 DPI, 10mm at 300 DPI) */}
          {snapEnabled && (
            <div
              aria-hidden="true"
              style={
                options.dpi >= 600
                  ? {
                      backgroundImage:
                        'linear-gradient(to right, rgba(37,99,235,0.09) 1px, transparent 1px), linear-gradient(to bottom, rgba(37,99,235,0.09) 1px, transparent 1px), linear-gradient(to right, rgba(37,99,235,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(37,99,235,0.04) 1px, transparent 1px)',
                      backgroundSize: `${gridPctX}% ${gridPctY}%, ${gridPctX / 2}% ${gridPctY / 2}%`,
                    }
                  : {
                      backgroundImage:
                        'linear-gradient(to right, rgba(113,113,122,0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(113,113,122,0.14) 1px, transparent 1px)',
                      backgroundSize: `${gridPctX}% ${gridPctY}%`,
                    }
              }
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

          {/* Duplex Flip Edge Indicator */}
          {options.duplexMode !== 'off' && (
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute z-[800] ${
                flipOnTopEdge
                  ? 'top-0 inset-x-0 h-1 border-t-2 border-dashed border-blue-500/80'
                  : 'left-0 inset-y-0 w-1 border-l-2 border-dashed border-blue-500/80'
              }`}
            />
          )}

          {isEvenRotated180 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-2 right-2 z-[850] px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9px] font-semibold shadow-xs"
            >
              180°
            </div>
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
            <div
              style={isEvenRotated180 ? { transform: 'rotate(180deg)', transformOrigin: 'center center' } : undefined}
              className="absolute inset-0 overflow-hidden transition-transform duration-200"
            >
              {sheetItems.map((item) => {
                const page = pages.find((p) => p.pageNumber === item.pageNumber);
                const imgSrc = itemUrls[item.id] ?? page?.highResDataUrl ?? '';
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
                      style={{
                        imageRendering: options.dpi <= 300 ? 'pixelated' : 'auto',
                      }}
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
              className={`pointer-events-none absolute border-2 ${
                selectedBleed?.exceedsSheet
                  ? 'border-red-500'
                  : selectedBleed?.exceedsMargin
                  ? 'border-amber-500'
                  : 'border-blue-600'
              }`}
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
                  title={
                    h.hx !== 0 && h.hy !== 0
                      ? selectedItem.lockAspect
                        ? 'Corner resize (proportional — hold Shift to unlock)'
                        : 'Corner resize (free — hold Shift to lock ratio)'
                      : 'Edge resize (independent width/height)'
                  }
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
