import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Eraser,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  ZERO_CROP,
  clampCropRegion,
  getSheetDimensionsMm,
} from '../lib/layoutEngine';
import type {
  CropRegion,
  CropUnit,
  MaskRect,
  PlacedSheetItem,
  PrintJobOptions,
  RenderedPagePreview,
} from '../types/device';

type EdgeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const HANDLES: Array<{
  id: EdgeHandle;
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

type DragOp =
  | {
      kind: 'crop';
      hx: -1 | 0 | 1;
      hy: -1 | 0 | 1;
      startX: number;
      startY: number;
      startCrop: CropRegion;
      boxW: number;
      boxH: number;
    }
  | {
      kind: 'mask-move';
      id: string;
      startX: number;
      startY: number;
      startMask: MaskRect;
      boxW: number;
      boxH: number;
    }
  | {
      kind: 'mask-resize';
      id: string;
      hx: -1 | 0 | 1;
      hy: -1 | 0 | 1;
      startX: number;
      startY: number;
      startMask: MaskRect;
      boxW: number;
      boxH: number;
    }
  | {
      kind: 'mask-draw';
      id: string;
      originNormX: number;
      originNormY: number;
      rect: DOMRect;
    };

interface CropMaskModalProps {
  item: PlacedSheetItem;
  page: RenderedPagePreview;
  options: PrintJobOptions;
  initialMode?: 'crop' | 'mask';
  onApply: (nextCrop: CropRegion, nextMasks: MaskRect[]) => void;
  onClose: () => void;
}

export function CropMaskModal({
  item,
  page,
  options,
  initialMode = 'crop',
  onApply,
  onClose,
}: CropMaskModalProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'crop' | 'mask'>(initialMode);
  const [unit, setUnit] = useState<CropUnit>('mm');
  const [crop, setCrop] = useState<CropRegion>(() => clampCropRegion(item.crop));
  const [masks, setMasks] = useState<MaskRect[]>(() => item.masks ? [...item.masks] : []);
  const [selectedMaskId, setSelectedMaskId] = useState<string | null>(
    item.masks?.[0]?.id ?? null
  );
  const [dragOp, setDragOp] = useState<DragOp | null>(null);

  const sheetMm = useMemo(
    () => getSheetDimensionsMm(options.paperSize, options.orientation),
    [options.paperSize, options.orientation]
  );

  // Full uncropped item physical size (so numeric mm/cm inputs correspond to real paper trim!)
  const prevCrop = clampCropRegion(item.crop);
  const fullPhysWMm = (item.width * sheetMm.width) / Math.max(0.04, 1 - prevCrop.left - prevCrop.right);
  const fullPhysHMm = (item.height * sheetMm.height) / Math.max(0.04, 1 - prevCrop.top - prevCrop.bottom);

  const resultPhysWMm = fullPhysWMm * (1 - crop.left - crop.right);
  const resultPhysHMm = fullPhysHMm * (1 - crop.top - crop.bottom);

  const srcW = page.sourceWidth ?? page.width;
  const srcH = page.sourceHeight ?? page.height;

  const toDisplayUnit = (normVal: number, totalMm: number): string => {
    if (unit === '%') return (normVal * 100).toFixed(1);
    const mm = normVal * totalMm;
    if (unit === 'cm') return (mm / 10).toFixed(2);
    return mm.toFixed(1);
  };

  const fromDisplayUnit = (val: number, totalMm: number): number => {
    if (!Number.isFinite(val)) return 0;
    if (unit === '%') return val / 100;
    if (unit === 'cm') return (val * 10) / Math.max(1, totalMm);
    return val / Math.max(1, totalMm);
  };

  const updateCropEdge = (edge: keyof CropRegion, rawInput: string) => {
    const parsed = parseFloat(rawInput);
    if (Number.isNaN(parsed)) return;
    const totalMm = edge === 'left' || edge === 'right' ? fullPhysWMm : fullPhysHMm;
    const norm = Math.max(0, Math.min(0.49, fromDisplayUnit(parsed, totalMm)));
    setCrop((prev) => clampCropRegion({ ...prev, [edge]: norm }));
  };

  useEffect(() => {
    if (!dragOp) return;

    const onMove = (e: PointerEvent) => {
      if (dragOp.kind === 'crop') {
        const dx = (e.clientX - dragOp.startX) / Math.max(1, dragOp.boxW);
        const dy = (e.clientY - dragOp.startY) / Math.max(1, dragOp.boxH);
        const next: CropRegion = { ...dragOp.startCrop };
        if (dragOp.hx === -1) next.left = Math.max(0, dragOp.startCrop.left + dx);
        if (dragOp.hx === 1) next.right = Math.max(0, dragOp.startCrop.right - dx);
        if (dragOp.hy === -1) next.top = Math.max(0, dragOp.startCrop.top + dy);
        if (dragOp.hy === 1) next.bottom = Math.max(0, dragOp.startCrop.bottom - dy);
        setCrop(clampCropRegion(next));
        return;
      }

      if (dragOp.kind === 'mask-move') {
        const dx = (e.clientX - dragOp.startX) / Math.max(1, dragOp.boxW);
        const dy = (e.clientY - dragOp.startY) / Math.max(1, dragOp.boxH);
        setMasks((prev) =>
          prev.map((m) =>
            m.id === dragOp.id
              ? {
                  ...m,
                  x: Math.max(0, Math.min(1 - m.width, dragOp.startMask.x + dx)),
                  y: Math.max(0, Math.min(1 - m.height, dragOp.startMask.y + dy)),
                }
              : m
          )
        );
        return;
      }

      if (dragOp.kind === 'mask-resize') {
        const dx = (e.clientX - dragOp.startX) / Math.max(1, dragOp.boxW);
        const dy = (e.clientY - dragOp.startY) / Math.max(1, dragOp.boxH);
        let { x, y, width, height } = dragOp.startMask;
        const minSize = 0.02;

        if (dragOp.hx === -1) {
          const right = x + width;
          x = Math.max(0, Math.min(right - minSize, x + dx));
          width = right - x;
        } else if (dragOp.hx === 1) {
          width = Math.max(minSize, Math.min(1 - x, width + dx));
        }

        if (dragOp.hy === -1) {
          const bottom = y + height;
          y = Math.max(0, Math.min(bottom - minSize, y + dy));
          height = bottom - y;
        } else if (dragOp.hy === 1) {
          height = Math.max(minSize, Math.min(1 - y, height + dy));
        }

        setMasks((prev) =>
          prev.map((m) => (m.id === dragOp.id ? { ...m, x, y, width, height } : m))
        );
        return;
      }

      if (dragOp.kind === 'mask-draw') {
        const curX = Math.max(0, Math.min(1, (e.clientX - dragOp.rect.left) / Math.max(1, dragOp.rect.width)));
        const curY = Math.max(0, Math.min(1, (e.clientY - dragOp.rect.top) / Math.max(1, dragOp.rect.height)));
        const x = Math.min(dragOp.originNormX, curX);
        const y = Math.min(dragOp.originNormY, curY);
        const width = Math.max(0.015, Math.abs(curX - dragOp.originNormX));
        const height = Math.max(0.015, Math.abs(curY - dragOp.originNormY));
        setMasks((prev) =>
          prev.map((m) => (m.id === dragOp.id ? { ...m, x, y, width, height } : m))
        );
      }
    };

    const onUp = () => setDragOp(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragOp]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const startCropDrag = (e: React.PointerEvent, hx: -1 | 0 | 1, hy: -1 | 0 | 1) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    setDragOp({
      kind: 'crop',
      hx,
      hy,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: crop,
      boxW: rect.width,
      boxH: rect.height,
    });
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== 'mask' || e.button !== 0) return;
    if (e.target !== e.currentTarget) return;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const originNormX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const originNormY = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    const id = `mask-${Date.now()}`;
    const newMask: MaskRect = {
      id,
      x: originNormX,
      y: originNormY,
      width: 0.02,
      height: 0.02,
    };
    setMasks((prev) => [...prev, newMask]);
    setSelectedMaskId(id);
    setDragOp({ kind: 'mask-draw', id, originNormX, originNormY, rect });
  };

  const addQuickMaskStrip = (edge: 'top' | 'bottom') => {
    const id = `mask-${Date.now()}`;
    const strip: MaskRect =
      edge === 'top'
        ? { id, x: 0, y: 0, width: 1, height: 0.1 }
        : { id, x: 0, y: 0.9, width: 1, height: 0.1 };
    setMasks((prev) => [...prev, strip]);
    setSelectedMaskId(id);
    setMode('mask');
  };

  const selectedMask = masks.find((m) => m.id === selectedMaskId) ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Crop and mask region"
      className="fixed inset-0 z-50 bg-zinc-950/75 backdrop-blur-xs flex items-center justify-center p-4 lg:p-6"
    >
      <div className="w-full max-w-5xl h-[88vh] bg-white dark:bg-[#1C1C1E] border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="h-14 px-5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              Crop &amp; Mask — Page {item.pageNumber}
            </h2>
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setMode('crop')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'crop'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                <Crop className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Keep Area (Crop)</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('mask')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'mask'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Erase Region ({masks.length})</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close crop tool"
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
          {/* Interactive Stage */}
          <div className="flex-1 bg-[#EAEAEF] dark:bg-[#111113] p-6 flex items-center justify-center overflow-auto min-h-0">
            <div
              ref={stageRef}
              onPointerDown={handleStagePointerDown}
              style={{ aspectRatio: `${srcW} / ${srcH}` }}
              className={`relative bg-white shadow-lg select-none max-h-full max-w-full h-full ${
                mode === 'mask' ? 'cursor-crosshair' : ''
              }`}
            >
              <img
                src={page.highResDataUrl}
                alt={`Page ${item.pageNumber} source`}
                draggable={false}
                className="w-full h-full object-fill block pointer-events-none select-none"
              />

              {/* Existing Whiteout / Erase Masks */}
              {masks.map((m) => {
                const isSelected = m.id === selectedMaskId;
                return (
                  <div
                    key={m.id}
                    style={{
                      left: `${m.x * 100}%`,
                      top: `${m.y * 100}%`,
                      width: `${m.width * 100}%`,
                      height: `${m.height * 100}%`,
                    }}
                    onPointerDown={(e) => {
                      if (mode !== 'mask' || e.button !== 0) return;
                      e.stopPropagation();
                      const rect = stageRef.current?.getBoundingClientRect();
                      if (!rect) return;
                      setSelectedMaskId(m.id);
                      setDragOp({
                        kind: 'mask-move',
                        id: m.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        startMask: m,
                        boxW: rect.width,
                        boxH: rect.height,
                      });
                    }}
                    className={`absolute bg-white/95 border ${
                      mode === 'mask'
                        ? isSelected
                          ? 'border-red-500 border-2 cursor-move z-30 shadow-xs'
                          : 'border-red-400/70 border-dashed cursor-move z-20'
                        : 'border-zinc-300/60 pointer-events-none z-10'
                    }`}
                  >
                    {mode === 'mask' && isSelected && (
                      <>
                        {HANDLES.map((h) => (
                          <button
                            key={h.id}
                            type="button"
                            aria-label={`Resize mask ${h.id}`}
                            style={{ cursor: h.cursor }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              const rect = stageRef.current?.getBoundingClientRect();
                              if (!rect) return;
                              setDragOp({
                                kind: 'mask-resize',
                                id: m.id,
                                hx: h.hx,
                                hy: h.hy,
                                startX: e.clientX,
                                startY: e.clientY,
                                startMask: m,
                                boxW: rect.width,
                                boxH: rect.height,
                              });
                            }}
                            className={`absolute ${h.className} w-2.5 h-2.5 rounded-full bg-white border-2 border-red-500`}
                          />
                        ))}
                      </>
                    )}
                  </div>
                );
              })}

              {/* Dimmed Outer Crop Overlay */}
              <div
                aria-hidden="true"
                style={{ height: `${crop.top * 100}%` }}
                className="pointer-events-none absolute inset-x-0 top-0 bg-zinc-950/55 z-20"
              />
              <div
                aria-hidden="true"
                style={{ height: `${crop.bottom * 100}%` }}
                className="pointer-events-none absolute inset-x-0 bottom-0 bg-zinc-950/55 z-20"
              />
              <div
                aria-hidden="true"
                style={{
                  top: `${crop.top * 100}%`,
                  bottom: `${crop.bottom * 100}%`,
                  width: `${crop.left * 100}%`,
                }}
                className="pointer-events-none absolute left-0 bg-zinc-950/55 z-20"
              />
              <div
                aria-hidden="true"
                style={{
                  top: `${crop.top * 100}%`,
                  bottom: `${crop.bottom * 100}%`,
                  width: `${crop.right * 100}%`,
                }}
                className="pointer-events-none absolute right-0 bg-zinc-950/55 z-20"
              />

              {/* Active Crop Box with 8 Precision Handles */}
              <div
                style={{
                  top: `${crop.top * 100}%`,
                  bottom: `${crop.bottom * 100}%`,
                  left: `${crop.left * 100}%`,
                  right: `${crop.right * 100}%`,
                }}
                className={`absolute z-30 border-2 ${
                  mode === 'crop'
                    ? 'border-blue-500 pointer-events-none'
                    : 'border-blue-500/40 border-dashed pointer-events-none'
                }`}
              >
                {mode === 'crop' && (
                  <>
                    {/* Clean rule-of-thirds reference grid */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none"
                    >
                      <div className="border-r border-b border-white/35" />
                      <div className="border-r border-b border-white/35" />
                      <div className="border-b border-white/35" />
                      <div className="border-r border-b border-white/35" />
                      <div className="border-r border-b border-white/35" />
                      <div className="border-b border-white/35" />
                      <div className="border-r border-white/35" />
                      <div className="border-r border-white/35" />
                      <div />
                    </div>
                    {HANDLES.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        aria-label={`Drag crop handle ${h.id}`}
                        style={{ cursor: h.cursor }}
                        onPointerDown={(e) => startCropDrag(e, h.hx, h.hy)}
                        className={`pointer-events-auto absolute ${h.className} ${
                          h.hx !== 0 && h.hy !== 0
                            ? 'w-3.5 h-3.5 rounded-full bg-white border-2 border-blue-600 shadow-xs'
                            : h.hy === 0
                            ? 'w-2 h-5 rounded-full bg-white border-2 border-blue-600 shadow-xs'
                            : 'w-5 h-2 rounded-full bg-white border-2 border-blue-600 shadow-xs'
                        } hover:scale-110 transition-transform`}
                      />
                    ))}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Right Numeric Precision Sidebar */}
          <aside className="w-full lg:w-[290px] border-t lg:border-t-0 lg:border-l border-zinc-200 dark:border-zinc-800 p-5 overflow-y-auto space-y-5 shrink-0 bg-white dark:bg-[#1C1C1E]">
            {mode === 'crop' ? (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      Trim Margins
                    </span>
                    <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                      {(['mm', 'cm', '%'] as const).map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => setUnit(u)}
                          className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                            unit === u
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                              : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
                          }`}
                        >
                          {u}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Drag any handle on the preview or enter exact values to keep only the selected area.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {(
                    [
                      { key: 'top', label: 'Top', total: fullPhysHMm },
                      { key: 'bottom', label: 'Bottom', total: fullPhysHMm },
                      { key: 'left', label: 'Left', total: fullPhysWMm },
                      { key: 'right', label: 'Right', total: fullPhysWMm },
                    ] as const
                  ).map((field) => (
                    <label key={field.key} className="space-y-1">
                      <span className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                        {field.label} ({unit})
                      </span>
                      <input
                        type="number"
                        step={unit === '%' ? 0.5 : unit === 'cm' ? 0.1 : 1}
                        min={0}
                        value={toDisplayUnit(crop[field.key], field.total)}
                        onChange={(e) => updateCropEdge(field.key, e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs tabular-nums rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </label>
                  ))}
                </div>

                <div className="rounded-lg bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/80 dark:border-zinc-800 px-3 py-2 text-[11px] text-zinc-600 dark:text-zinc-300 tabular-nums">
                  Resulting size:{' '}
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                    {resultPhysWMm.toFixed(1)} × {resultPhysHMm.toFixed(1)} mm
                  </span>
                </div>

                <div className="space-y-2 border-t border-zinc-200/80 dark:border-zinc-800 pt-4">
                  <span className="block text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Quick Trim Presets
                  </span>
                  <div className="grid grid-cols-1 gap-1.5">
                    {[
                      { label: 'Trim Header (10% Top)', next: { ...ZERO_CROP, top: 0.1 } },
                      { label: 'Trim Footer (10% Bottom)', next: { ...ZERO_CROP, bottom: 0.1 } },
                      { label: 'Trim Top & Bottom (8%)', next: { ...ZERO_CROP, top: 0.08, bottom: 0.08 } },
                      { label: 'Trim All Margins (5%)', next: { top: 0.05, bottom: 0.05, left: 0.05, right: 0.05 } },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setCrop(preset.next)}
                        className="w-full text-left px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setCrop(ZERO_CROP)}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Reset Crop (Full Page)</span>
                </button>
              </>
            ) : (
              <>
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Erase / Whiteout Regions
                  </span>
                  <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                    Click and drag anywhere on the image to place a clean rectangular whiteout box, then resize with handles.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    onClick={() => addQuickMaskStrip('top')}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Mask Top Strip (10%)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => addQuickMaskStrip('bottom')}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Mask Bottom Strip (10%)</span>
                  </button>
                </div>

                {selectedMask && (
                  <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/80 dark:border-zinc-800 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                        Selected Region (%)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setMasks((prev) => prev.filter((m) => m.id !== selectedMask.id));
                          setSelectedMaskId(null);
                        }}
                        className="p-1 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                        aria-label="Delete selected mask"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { k: 'x', label: 'X %' },
                          { k: 'y', label: 'Y %' },
                          { k: 'width', label: 'W %' },
                          { k: 'height', label: 'H %' },
                        ] as const
                      ).map((f) => (
                        <label key={f.k} className="space-y-0.5">
                          <span className="text-[10px] text-zinc-500">{f.label}</span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.5}
                            value={(selectedMask[f.k] * 100).toFixed(1)}
                            onChange={(e) => {
                              const v = Math.max(0, Math.min(1, parseFloat(e.target.value) / 100 || 0));
                              setMasks((prev) =>
                                prev.map((m) =>
                                  m.id === selectedMask.id ? { ...m, [f.k]: v } : m
                                )
                              );
                            }}
                            className="w-full px-2 py-1 text-xs tabular-nums rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {masks.length > 0 && (
                  <div className="space-y-1.5 border-t border-zinc-200/80 dark:border-zinc-800 pt-3">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                        Active Masks ({masks.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setMasks([]);
                          setSelectedMaskId(null);
                        }}
                        className="text-red-600 dark:text-red-400 hover:underline"
                      >
                        Clear All
                      </button>
                    </div>
                    <div className="space-y-1 max-h-36 overflow-y-auto">
                      {masks.map((m, idx) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSelectedMaskId(m.id)}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] tabular-nums border transition-colors ${
                            m.id === selectedMaskId
                              ? 'border-red-400 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                              : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                          }`}
                        >
                          <span>Mask #{idx + 1}</span>
                          <span>
                            {(m.width * 100).toFixed(0)}% × {(m.height * 100).toFixed(0)}%
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </aside>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/50 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onApply(crop, masks);
              onClose();
            }}
            className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
          >
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Apply Crop &amp; Masks</span>
          </button>
        </div>
      </div>
    </div>
  );
}
