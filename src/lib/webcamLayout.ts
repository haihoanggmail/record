import { WebcamConfig, WebcamPosition, WebcamShape, WebcamSize } from '../types';

export interface WebcamRect {
  x: number;
  y: number;
  widthRatio: number;
  heightRatio: number;
}

export const MIN_WEBCAM_WIDTH_RATIO = 0.1;
export const MAX_WEBCAM_WIDTH_RATIO = 0.5;
export const DEFAULT_MARGIN_X = 0.02;
export const DEFAULT_MARGIN_Y = 0.03;

export function getPresetWidthRatio(size: WebcamSize): number {
  if (size === 'small') return 0.16;
  if (size === 'large') return 0.28;
  return 0.22;
}

export function getWebcamSizeFromRatio(widthRatio: number): WebcamSize {
  if (widthRatio <= 0.18) return 'small';
  if (widthRatio >= 0.26) return 'large';
  return 'medium';
}

export function getWebcamHeightRatio(
  widthRatio: number,
  shape: WebcamShape,
  stageAspect = 16 / 9
): number {
  const safeAspect = stageAspect > 0 ? stageAspect : 16 / 9;
  if (shape === 'circle') {
    return widthRatio * safeAspect;
  }
  return widthRatio * 0.75 * safeAspect;
}

export function computePresetPosition(
  position: WebcamPosition,
  widthRatio: number,
  heightRatio: number,
  marginX = DEFAULT_MARGIN_X,
  marginY = DEFAULT_MARGIN_Y
): { x: number; y: number } {
  switch (position) {
    case 'top-left':
      return { x: marginX, y: marginY };
    case 'top-right':
      return { x: Math.max(0, 1 - widthRatio - marginX), y: marginY };
    case 'bottom-left':
      return { x: marginX, y: Math.max(0, 1 - heightRatio - marginY) };
    case 'bottom-right':
    default:
      return {
        x: Math.max(0, 1 - widthRatio - marginX),
        y: Math.max(0, 1 - heightRatio - marginY),
      };
  }
}

export function clampWebcamRect(
  x: number,
  y: number,
  widthRatio: number,
  shape: WebcamShape,
  stageAspect = 16 / 9
): WebcamRect {
  const safeAspect = stageAspect > 0 ? stageAspect : 16 / 9;
  // Cap width so height never exceeds 85% of stage height on unusual aspect ratios
  const maxWidthByHeight = shape === 'circle' ? 0.85 / safeAspect : 0.85 / (0.75 * safeAspect);
  const effectiveMaxWidth = Math.max(
    MIN_WEBCAM_WIDTH_RATIO,
    Math.min(MAX_WEBCAM_WIDTH_RATIO, maxWidthByHeight)
  );
  const clampedW = Math.min(effectiveMaxWidth, Math.max(MIN_WEBCAM_WIDTH_RATIO, widthRatio));
  const heightRatio = getWebcamHeightRatio(clampedW, shape, safeAspect);
  const maxX = Math.max(0, 1 - clampedW);
  const maxY = Math.max(0, 1 - heightRatio);

  return {
    x: Math.min(maxX, Math.max(0, x)),
    y: Math.min(maxY, Math.max(0, y)),
    widthRatio: clampedW,
    heightRatio,
  };
}

export function resolveWebcamRect(config: WebcamConfig, stageAspect = 16 / 9): WebcamRect {
  const baseWidthRatio =
    typeof config.widthRatio === 'number' && Number.isFinite(config.widthRatio)
      ? config.widthRatio
      : getPresetWidthRatio(config.size);

  const prelimHeight = getWebcamHeightRatio(baseWidthRatio, config.shape, stageAspect);
  const fallbackPos = computePresetPosition(config.position, baseWidthRatio, prelimHeight);

  const rawX =
    typeof config.x === 'number' && Number.isFinite(config.x) ? config.x : fallbackPos.x;
  const rawY =
    typeof config.y === 'number' && Number.isFinite(config.y) ? config.y : fallbackPos.y;

  return clampWebcamRect(rawX, rawY, baseWidthRatio, config.shape, stageAspect);
}

export function nearestCornerPosition(rect: WebcamRect): WebcamPosition {
  const centerX = rect.x + rect.widthRatio / 2;
  const centerY = rect.y + rect.heightRatio / 2;
  if (centerY < 0.5) {
    return centerX < 0.5 ? 'top-left' : 'top-right';
  }
  return centerX < 0.5 ? 'bottom-left' : 'bottom-right';
}

export function applySnapToCorners(
  x: number,
  y: number,
  widthRatio: number,
  shape: WebcamShape,
  stageAspect = 16 / 9,
  threshold = 0.025
): { rect: WebcamRect; snappedX: boolean; snappedY: boolean } {
  const base = clampWebcamRect(x, y, widthRatio, shape, stageAspect);
  const targetsX = [DEFAULT_MARGIN_X, 1 - base.widthRatio - DEFAULT_MARGIN_X];
  const targetsY = [DEFAULT_MARGIN_Y, 1 - base.heightRatio - DEFAULT_MARGIN_Y];

  let nextX = base.x;
  let nextY = base.y;
  let snappedX = false;
  let snappedY = false;

  for (const tx of targetsX) {
    if (Math.abs(nextX - tx) <= threshold) {
      nextX = tx;
      snappedX = true;
      break;
    }
  }

  for (const ty of targetsY) {
    if (Math.abs(nextY - ty) <= threshold) {
      nextY = ty;
      snappedY = true;
      break;
    }
  }

  return {
    rect: clampWebcamRect(nextX, nextY, base.widthRatio, shape, stageAspect),
    snappedX,
    snappedY,
  };
}
