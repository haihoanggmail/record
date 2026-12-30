import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  Move,
  FlipHorizontal,
  SlidersHorizontal,
  CornerUpLeft,
  CornerUpRight,
  CornerDownLeft,
  CornerDownRight,
  Webcam,
} from 'lucide-react';
import {
  WebcamConfig,
  WebcamPosition,
  WebcamShape,
} from '../types';
import {
  applySnapToCorners,
  clampWebcamRect,
  computePresetPosition,
  getWebcamHeightRatio,
  getWebcamSizeFromRatio,
  nearestCornerPosition,
  resolveWebcamRect,
} from '../lib/webcamLayout';

type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

interface DragState {
  mode: 'move' | 'resize';
  corner?: ResizeCorner;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startX: number;
  startY: number;
  startWidthRatio: number;
  startHeightRatio: number;
  stageWidth: number;
  stageHeight: number;
}

interface WebcamStageOverlayProps {
  webcamConfig: WebcamConfig;
  webcamStream: MediaStream | null;
  webcamError?: string | null;
  onChange: (next: WebcamConfig) => void;
  onRetryWebcam?: () => void;
  onOpenWebcamSettings?: () => void;
  /** True when live recording canvas video is rendered as the background layer */
  hasLiveCanvasBackground?: boolean;
  /** Optional stage background element (e.g., live <video> recording stream) */
  backgroundSlot?: React.ReactNode;
  /** Label shown in bottom-left when no screen preview is visible */
  stageHint?: string;
  /** Show compact shape/corner/mirror controls bar below the stage */
  showToolbar?: boolean;
  /** True when inside recording mode */
  isRecordingStage?: boolean;
  /** Actual aspect ratio of the recorded screen/canvas (default 16/9) */
  stageAspect?: number;
}

export const WebcamStageOverlay: React.FC<WebcamStageOverlayProps> = ({
  webcamConfig,
  webcamStream,
  webcamError = null,
  onChange,
  onRetryWebcam,
  onOpenWebcamSettings,
  hasLiveCanvasBackground = false,
  backgroundSlot,
  stageHint = 'Kéo webcam để đổi vị trí · Kéo góc để chỉnh kích thước',
  showToolbar = true,
  isRecordingStage = false,
  stageAspect = 16 / 9,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const camVideoRef = useRef<HTMLVideoElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const [isInteracting, setIsInteracting] = useState<'move' | 'resize' | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ x: boolean; y: boolean }>({ x: false, y: false });
  const [measuredAspect, setMeasuredAspect] = useState<number>(stageAspect);

  // Sync webcam video element with active stream
  useEffect(() => {
    const el = camVideoRef.current;
    if (!el) return;
    if (webcamStream) {
      if (el.srcObject !== webcamStream) {
        el.srcObject = webcamStream;
      }
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [webcamStream, hasLiveCanvasBackground]);

  // Update measured aspect ratio when stage resizes
  useEffect(() => {
    setMeasuredAspect(stageAspect);
  }, [stageAspect]);

  const effectiveAspect = measuredAspect > 0 ? measuredAspect : 16 / 9;
  const rect = resolveWebcamRect(webcamConfig, effectiveAspect);

  const handleMoveStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const stageEl = stageRef.current;
      if (!stageEl) return;
      const bounds = stageEl.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;

      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);

      dragRef.current = {
        mode: 'move',
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: rect.x,
        startY: rect.y,
        startWidthRatio: rect.widthRatio,
        startHeightRatio: rect.heightRatio,
        stageWidth: bounds.width,
        stageHeight: bounds.height,
      };
      setIsInteracting('move');
    },
    [rect.x, rect.y, rect.widthRatio, rect.heightRatio]
  );

  const handleResizeStart = useCallback(
    (corner: ResizeCorner) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const stageEl = stageRef.current;
      if (!stageEl) return;
      const bounds = stageEl.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;

      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);

      dragRef.current = {
        mode: 'resize',
        corner,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: rect.x,
        startY: rect.y,
        startWidthRatio: rect.widthRatio,
        startHeightRatio: rect.heightRatio,
        stageWidth: bounds.width,
        stageHeight: bounds.height,
      };
      setIsInteracting('resize');
    },
    [rect.x, rect.y, rect.widthRatio, rect.heightRatio]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;

      e.preventDefault();
      const dx = (e.clientX - drag.startClientX) / drag.stageWidth;
      const dy = (e.clientY - drag.startClientY) / drag.stageHeight;

      if (drag.mode === 'move') {
        const { rect: snapped, snappedX, snappedY } = applySnapToCorners(
          drag.startX + dx,
          drag.startY + dy,
          drag.startWidthRatio,
          webcamConfig.shape,
          effectiveAspect
        );
        setSnapGuides({ x: snappedX, y: snappedY });
        onChange({
          ...webcamConfig,
          x: snapped.x,
          y: snapped.y,
          widthRatio: snapped.widthRatio,
          size: getWebcamSizeFromRatio(snapped.widthRatio),
          position: nearestCornerPosition(snapped),
        });
      } else if (drag.mode === 'resize' && drag.corner) {
        const corner = drag.corner;
        let nextWidthRatio = drag.startWidthRatio;
        let nextX = drag.startX;
        let nextY = drag.startY;

        if (corner === 'se') {
          nextWidthRatio = drag.startWidthRatio + dx;
        } else if (corner === 'ne') {
          nextWidthRatio = drag.startWidthRatio + dx;
        } else if (corner === 'sw') {
          nextWidthRatio = drag.startWidthRatio - dx;
        } else if (corner === 'nw') {
          nextWidthRatio = drag.startWidthRatio - dx;
        }

        // Also allow vertical drag to gently contribute when user drags diagonally
        const tempHeight = getWebcamHeightRatio(nextWidthRatio, webcamConfig.shape, effectiveAspect);
        const aspectFactor = webcamConfig.shape === 'circle' ? effectiveAspect : 0.75 * effectiveAspect;
        const widthFromDy =
          corner === 'se' || corner === 'sw'
            ? drag.startWidthRatio + dy / aspectFactor
            : drag.startWidthRatio - dy / aspectFactor;

        if (Math.abs(dy) > Math.abs(dx) * 1.1) {
          nextWidthRatio = widthFromDy;
        }

        const clamped = clampWebcamRect(
          nextX,
          nextY,
          nextWidthRatio,
          webcamConfig.shape,
          effectiveAspect
        );

        // Anchor the opposite corner during resize
        const newHeight = clamped.heightRatio;
        if (corner === 'nw') {
          nextX = drag.startX + (drag.startWidthRatio - clamped.widthRatio);
          nextY = drag.startY + (drag.startHeightRatio - newHeight);
        } else if (corner === 'ne') {
          nextX = drag.startX;
          nextY = drag.startY + (drag.startHeightRatio - newHeight);
        } else if (corner === 'sw') {
          nextX = drag.startX + (drag.startWidthRatio - clamped.widthRatio);
          nextY = drag.startY;
        } else {
          nextX = drag.startX;
          nextY = drag.startY;
        }

        const finalRect = clampWebcamRect(
          nextX,
          nextY,
          clamped.widthRatio,
          webcamConfig.shape,
          effectiveAspect
        );

        // Avoid unused var warning
        void tempHeight;

        onChange({
          ...webcamConfig,
          x: finalRect.x,
          y: finalRect.y,
          widthRatio: finalRect.widthRatio,
          size: getWebcamSizeFromRatio(finalRect.widthRatio),
          position: nearestCornerPosition(finalRect),
        });
      }
    },
    [webcamConfig, effectiveAspect, onChange]
  );

  const handlePointerEnd = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (dragRef.current && dragRef.current.pointerId === e.pointerId) {
      dragRef.current = null;
      setIsInteracting(null);
      setSnapGuides({ x: false, y: false });
    }
  }, []);

  const handleSnapCorner = (position: WebcamPosition) => {
    const heightRatio = getWebcamHeightRatio(rect.widthRatio, webcamConfig.shape, effectiveAspect);
    const pos = computePresetPosition(position, rect.widthRatio, heightRatio);
    const clamped = clampWebcamRect(pos.x, pos.y, rect.widthRatio, webcamConfig.shape, effectiveAspect);
    onChange({
      ...webcamConfig,
      position,
      x: clamped.x,
      y: clamped.y,
      widthRatio: clamped.widthRatio,
    });
  };

  const handleShapeChange = (shape: WebcamShape) => {
    const clamped = clampWebcamRect(rect.x, rect.y, rect.widthRatio, shape, effectiveAspect);
    onChange({
      ...webcamConfig,
      shape,
      x: clamped.x,
      y: clamped.y,
      widthRatio: clamped.widthRatio,
      position: nearestCornerPosition(clamped),
    });
  };

  const cornerRadiusClass =
    webcamConfig.shape === 'circle'
      ? 'rounded-full'
      : webcamConfig.shape === 'square'
      ? 'rounded-none'
      : 'rounded-xl';

  const snapButtons: { id: WebcamPosition; title: string; icon: React.ComponentType<any> }[] = [
    { id: 'top-left', title: 'Góc trên - trái', icon: CornerUpLeft },
    { id: 'top-right', title: 'Góc trên - phải', icon: CornerUpRight },
    { id: 'bottom-left', title: 'Góc dưới - trái', icon: CornerDownLeft },
    { id: 'bottom-right', title: 'Góc dưới - phải', icon: CornerDownRight },
  ];

  const shapeButtons: { id: WebcamShape; label: string }[] = [
    { id: 'rounded', label: 'Bo góc' },
    { id: 'circle', label: 'Tròn' },
    { id: 'square', label: 'Vuông' },
  ];

  return (
    <div className="space-y-2.5">
      {/* 16:9 Interactive Recording Frame Stage */}
      <div
        ref={stageRef}
        style={{ aspectRatio: `${effectiveAspect}` }}
        className={`relative w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 select-none ${
          hasLiveCanvasBackground
            ? 'bg-slate-950'
            : isRecordingStage
            ? 'bg-slate-900'
            : 'bg-slate-100 dark:bg-slate-950'
        }`}
      >
        {/* Background: either live composed screen video OR subtle minimalist screen representation */}
        {backgroundSlot ? (
          backgroundSlot
        ) : (
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none flex flex-col"
          >
            {/* Subtle desktop window chrome hint matching clean white/slate aesthetic */}
            <div
              className={`h-7 px-3 flex items-center justify-between border-b ${
                isRecordingStage
                  ? 'bg-slate-800/80 border-slate-700/70'
                  : 'bg-white/90 dark:bg-slate-900/90 border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-700" />
                <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-700" />
                <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-700" />
              </div>
              <span
                className={`text-[11px] font-medium ${
                  isRecordingStage
                    ? 'text-slate-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {isRecordingStage
                  ? 'Khung màn hình đang ghi (đang ẩn xem trước chống lặp gương)'
                  : 'Khung màn hình đang quay'}
              </span>
              <span className="w-8" />
            </div>

            {/* Subtle layout skeleton lines so users clearly imagine their app/screen underneath */}
            <div className="flex-1 p-4 sm:p-6 flex flex-col justify-between">
              <div className="space-y-2.5 max-w-[60%] opacity-60">
                <div
                  className={`h-3 w-2/3 rounded ${
                    isRecordingStage ? 'bg-slate-700/60' : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
                <div
                  className={`h-2.5 w-full rounded ${
                    isRecordingStage ? 'bg-slate-700/40' : 'bg-slate-200/80 dark:bg-slate-800/70'
                  }`}
                />
                <div
                  className={`h-2.5 w-4/5 rounded ${
                    isRecordingStage ? 'bg-slate-700/40' : 'bg-slate-200/80 dark:bg-slate-800/70'
                  }`}
                />
              </div>

              <div className="flex items-end justify-between">
                <span
                  className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-md ${
                    isRecordingStage
                      ? 'bg-slate-800/80 text-slate-300'
                      : 'bg-white/85 dark:bg-slate-900/85 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-800'
                  }`}
                >
                  <Move className="w-3 h-3 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>{stageHint}</span>
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Snap margin guide lines while dragging */}
        {isInteracting === 'move' && (
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none z-10"
          >
            {snapGuides.x && (
              <div
                className="absolute top-0 bottom-0 border-l border-dashed border-sky-500/80"
                style={{
                  left:
                    rect.x < 0.5
                      ? `${rect.x * 100}%`
                      : `${(rect.x + rect.widthRatio) * 100}%`,
                }}
              />
            )}
            {snapGuides.y && (
              <div
                className="absolute left-0 right-0 border-t border-dashed border-sky-500/80"
                style={{
                  top:
                    rect.y < 0.5
                      ? `${rect.y * 100}%`
                      : `${(rect.y + rect.heightRatio) * 100}%`,
                }}
              />
            )}
          </div>
        )}

        {/* Webcam Error / Permission Fallback inside stage */}
        {webcamError ? (
          <div className="absolute inset-0 flex items-center justify-center p-4 bg-slate-900/85 z-20">
            <div className="text-center space-y-3 max-w-xs">
              <div className="w-11 h-11 rounded-full bg-sky-500/20 border border-sky-400/30 flex items-center justify-center mx-auto">
                <Webcam className="w-5 h-5 text-sky-300" />
              </div>
              <p className="text-xs sm:text-sm text-slate-100 leading-relaxed">{webcamError}</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {onRetryWebcam && (
                  <button
                    type="button"
                    onClick={onRetryWebcam}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer transition-colors"
                  >
                    <Webcam className="w-3.5 h-3.5" />
                    <span>Bật webcam / camera</span>
                  </button>
                )}
                {onOpenWebcamSettings && (
                  <button
                    type="button"
                    onClick={onOpenWebcamSettings}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer transition-colors"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Chọn camera khác</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* Draggable & Resizable Webcam Box */
          <div
            role="region"
            aria-label="Khung webcam có thể kéo thả và chỉnh kích thước"
            onPointerDown={handleMoveStart}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            style={{
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.widthRatio * 100}%`,
              height: `${rect.heightRatio * 100}%`,
              touchAction: 'none',
            }}
            className={`group absolute z-20 cursor-grab active:cursor-grabbing ${cornerRadiusClass} ${
              hasLiveCanvasBackground
                ? isInteracting
                  ? 'ring-2 ring-sky-500 bg-sky-500/10'
                  : 'ring-1 ring-white/40 hover:ring-2 hover:ring-sky-400'
                : 'shadow-md ring-1 ring-black/15 dark:ring-white/25 hover:ring-2 hover:ring-sky-500'
            }`}
          >
            {/* Actual webcam live video (hidden only when live composed canvas already draws it underneath) */}
            {!hasLiveCanvasBackground && (
              <div className={`w-full h-full overflow-hidden bg-slate-900 ${cornerRadiusClass}`}>
                {webcamStream ? (
                  <video
                    ref={camVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className={`w-full h-full object-cover pointer-events-none ${
                      webcamConfig.mirrored ? '-scale-x-100' : ''
                    }`}
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-[11px] text-slate-400 font-medium">
                    Đang mở camera...
                  </div>
                )}
              </div>
            )}

            {/* Live size tooltip shown only while actively dragging or resizing */}
            {isInteracting && (
              <div className="absolute -top-7 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-slate-900/90 text-white text-[11px] font-mono font-semibold tabular-nums whitespace-nowrap pointer-events-none shadow-sm">
                {Math.round(rect.widthRatio * 100)}%
              </div>
            )}

            {/* 4 Corner Resize Handles */}
            {(['nw', 'ne', 'sw', 'se'] as ResizeCorner[]).map((corner) => {
              const posClass =
                corner === 'nw'
                  ? '-top-2 -left-2 cursor-nwse-resize'
                  : corner === 'ne'
                  ? '-top-2 -right-2 cursor-nesw-resize'
                  : corner === 'sw'
                  ? '-bottom-2 -left-2 cursor-nesw-resize'
                  : '-bottom-2 -right-2 cursor-nwse-resize';

              return (
                <button
                  key={corner}
                  type="button"
                  aria-label={`Chỉnh kích thước góc ${corner}`}
                  onPointerDown={handleResizeStart(corner)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerEnd}
                  onPointerCancel={handlePointerEnd}
                  style={{ touchAction: 'none' }}
                  className={`absolute w-5 h-5 flex items-center justify-center z-30 transition-opacity ${posClass} ${
                    isInteracting ? 'opacity-100' : 'opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100'
                  }`}
                >
                  <span className="w-3 h-3 rounded-full bg-white border-2 border-sky-600 shadow-sm block" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Compact Stage Toolbar: Shape · Quick Corner Snap · Mirror · Settings */}
      {showToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          {/* Shape selector */}
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-lg border border-slate-200/80 dark:border-slate-800">
            {shapeButtons.map((sh) => {
              const active = webcamConfig.shape === sh.id;
              return (
                <button
                  key={sh.id}
                  type="button"
                  onClick={() => handleShapeChange(sh.id)}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {sh.label}
                </button>
              );
            })}
          </div>

          {/* Quick Snap Corners + Mirror + Camera Settings */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center gap-0.5 bg-slate-100 dark:bg-slate-950 p-1 rounded-lg border border-slate-200/80 dark:border-slate-800">
              {snapButtons.map((btn) => {
                const Icon = btn.icon;
                const active = webcamConfig.position === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    title={btn.title}
                    aria-label={btn.title}
                    onClick={() => handleSnapCorner(btn.id)}
                    className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => onChange({ ...webcamConfig, mirrored: !webcamConfig.mirrored })}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                webcamConfig.mirrored
                  ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300'
                  : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
              }`}
              title="Lật gương camera"
            >
              <FlipHorizontal className="w-3.5 h-3.5" />
              <span>Lật gương</span>
            </button>

            {onOpenWebcamSettings && (
              <button
                type="button"
                onClick={onOpenWebcamSettings}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>Camera</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
