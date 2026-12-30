import {
  AudioConfig,
  CaptureSourceMode,
  VideoConfig,
  VideoOutputFormat,
  VideoResolution,
  WebcamConfig,
  MediaDeviceInfoOption,
} from '../types';
import { resolveWebcamRect } from './webcamLayout';

export interface CompositeStreamResult {
  recordingStream: MediaStream;
  displayStream: MediaStream | null;
  micStream: MediaStream | null;
  webcamStream: MediaStream | null;
  cleanup: () => void;
  getAudioLevel: () => number;
  updateWebcamConfig: (next: WebcamConfig) => void;
  setWebcamStream: (stream: MediaStream | null) => void;
  canvasElement?: HTMLCanvasElement;
  sourceLabel?: string;
}

export class ScreenPickerCancelledError extends Error {
  constructor(message = 'Bạn đã đóng hộp chọn màn hình.') {
    super(message);
    this.name = 'ScreenPickerCancelledError';
  }
}

/**
 * Draw a video onto a destination rectangle using CSS object-cover semantics
 * so the webcam never looks stretched regardless of camera vs frame aspect ratio.
 */
function drawVideoCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || !dw || !dh) return;

  const videoAspect = vw / vh;
  const destAspect = dw / dh;
  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;

  if (videoAspect > destAspect) {
    sw = vh * destAspect;
    sx = (vw - sw) / 2;
  } else if (videoAspect < destAspect) {
    sh = vw / destAspect;
    sy = (vh - sh) / 2;
  }

  ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
}

/**
 * Get available audio input devices (microphones)
 */
export async function getMicrophoneDevices(): Promise<MediaDeviceInfoOption[]> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, index) => ({
        deviceId: d.deviceId,
        label: d.label || `Microphone ${index + 1}`,
      }));
  } catch (err) {
    console.warn('Failed to enumerate audio devices:', err);
    return [];
  }
}

/**
 * Get available video input devices (webcams)
 */
export async function getCameraDevices(): Promise<MediaDeviceInfoOption[]> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'videoinput')
      .map((d, index) => ({
        deviceId: d.deviceId,
        label: d.label || `Camera ${index + 1}`,
      }));
  } catch (err) {
    console.warn('Failed to enumerate video devices:', err);
    return [];
  }
}

const MP4_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=h264,aac',
  'video/mp4',
];

const WEBM_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=h264,opus',
  'video/webm',
];

/**
 * Kiểm tra trình duyệt hiện tại có hỗ trợ ghi trực tiếp file MP4 không.
 */
export function isMp4Supported(): boolean {
  if (typeof MediaRecorder === 'undefined') return false;
  return MP4_CANDIDATES.some((mime) => MediaRecorder.isTypeSupported(mime));
}

/**
 * Tự động chọn định dạng mặc định chính xác theo khả năng thực tế của trình duyệt.
 */
export function detectDefaultOutputFormat(): VideoOutputFormat {
  return isMp4Supported() ? 'mp4' : 'webm';
}

/**
 * Check which output containers the browser actually supports on this device.
 */
export function getSupportedOutputFormats(): { id: VideoOutputFormat; label: string; description: string }[] {
  const formats: { id: VideoOutputFormat; label: string; description: string }[] = [];
  if (isMp4Supported()) {
    formats.push({
      id: 'mp4',
      label: 'MP4',
      description: 'Tương thích tốt với điện thoại, Zalo, Premiere',
    });
  }
  if (typeof MediaRecorder !== 'undefined' && WEBM_CANDIDATES.some((m) => MediaRecorder.isTypeSupported(m))) {
    formats.push({
      id: 'webm',
      label: 'WebM',
      description: 'Nhẹ, ổn định trên mọi trình duyệt máy tính',
    });
  }
  if (formats.length === 0) {
    formats.push({
      id: 'webm',
      label: 'WebM',
      description: 'Định dạng mặc định của trình duyệt',
    });
  }
  return formats;
}

/**
 * Estimate physical screen resolution in CSS * DPR pixels for honest 2K/4K guidance.
 */
export function getScreenPixelDimensions(): { width: number; height: number } {
  if (typeof window === 'undefined' || !window.screen) {
    return { width: 1920, height: 1080 };
  }
  const dpr = window.devicePixelRatio || 1;
  return {
    width: Math.round(window.screen.width * dpr),
    height: Math.round(window.screen.height * dpr),
  };
}

export function getResolutionDimensions(resolution: VideoResolution): { width: number; height: number } | null {
  switch (resolution) {
    case '720p':
      return { width: 1280, height: 720 };
    case '1080p':
      return { width: 1920, height: 1080 };
    case '2k':
      return { width: 2560, height: 1440 };
    case '4k':
      return { width: 3840, height: 2160 };
    case 'original':
    default:
      return null;
  }
}

export function getResolutionShortLabel(resolution: VideoResolution): string {
  switch (resolution) {
    case '720p':
      return '720p';
    case '1080p':
      return '1080p';
    case '2k':
      return '2K';
    case '4k':
      return '4K';
    case 'original':
    default:
      return 'Gốc';
  }
}

/**
 * Find best supported mime type for MediaRecorder, honoring the user's preferred output format.
 * Bitrate scales appropriately for 720p, 1080p, 2K, and 4K captures.
 */
export function getBestMimeType(
  preferredBitrate: string = 'high',
  preferredFormat: VideoOutputFormat = 'webm',
  resolution: VideoResolution = '1080p'
): { mimeType: string; videoBitsPerSecond?: number; usedFallback: boolean } {
  const orderedCandidates =
    preferredFormat === 'mp4' ? [...MP4_CANDIDATES, ...WEBM_CANDIDATES] : [...WEBM_CANDIDATES, ...MP4_CANDIDATES];

  let chosenMime = '';
  for (const mime of orderedCandidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      chosenMime = mime;
      break;
    }
  }

  const usedFallback = preferredFormat === 'mp4' && !chosenMime.startsWith('video/mp4');

  const bitrateMap: Record<VideoResolution, { standard: number; high: number; ultra: number }> = {
    '720p': { standard: 4000000, high: 6000000, ultra: 10000000 },
    '1080p': { standard: 6000000, high: 10000000, ultra: 16000000 },
    '2k': { standard: 12000000, high: 18000000, ultra: 26000000 },
    '4k': { standard: 20000000, high: 32000000, ultra: 45000000 },
    original: { standard: 6000000, high: 10000000, ultra: 18000000 },
  };

  const tier =
    preferredBitrate === 'ultra'
      ? 'ultra'
      : preferredBitrate === 'standard'
      ? 'standard'
      : 'high';
  const bitrate = bitrateMap[resolution]?.[tier] ?? 10000000;

  return { mimeType: chosenMime, videoBitsPerSecond: bitrate, usedFallback };
}

/**
 * Builds the composite recording stream based on captureMode & user configs.
 * Supports live dragging/resizing and hot-toggling of the webcam overlay mid-recording.
 */
export async function createRecordingStreams(
  videoConfig: VideoConfig,
  audioConfig: AudioConfig,
  webcamConfig: WebcamConfig,
  captureMode: CaptureSourceMode = webcamConfig.enabled ? 'screen-webcam' : 'screen'
): Promise<CompositeStreamResult> {
  let displayStream: MediaStream | null = null;
  let micStream: MediaStream | null = null;
  let webcamStream: MediaStream | null = null;
  let liveWebcamConfig: WebcamConfig = { ...webcamConfig };

  const targetDims = getResolutionDimensions(videoConfig.resolution);
  const idealWidth = targetDims?.width ?? 1920;
  const idealHeight = targetDims?.height ?? 1080;

  let sourceLabel = 'Màn hình';

  // 1. Capture Screen (unless webcam-only mode)
  if (captureMode !== 'webcam') {
    const displayMediaOptions: DisplayMediaStreamOptions = {
      video: {
        frameRate: videoConfig.frameRate || 30,
        ...(videoConfig.resolution !== 'original' ? { width: { ideal: idealWidth }, height: { ideal: idealHeight } } : {}),
        // @ts-ignore
        cursor: 'always',
      },
      audio: audioConfig.systemAudioEnabled,
      selfBrowserSurface: 'exclude',
    };

    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia(displayMediaOptions);
    } catch (err: any) {
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError' || err?.name === 'AbortError') {
        throw new ScreenPickerCancelledError('Bạn đã đóng hộp chọn màn hình. Bấm "Chọn lại màn hình" để tiếp tục.');
      }
      throw new Error(`Không thể chia sẻ màn hình: ${err?.message || err}`);
    }

    const screenVideoTrack = displayStream.getVideoTracks()[0];
    const settings = screenVideoTrack.getSettings();
    sourceLabel = (settings as any).displaySurface
      ? (settings as any).displaySurface === 'monitor'
        ? 'Toàn màn hình'
        : (settings as any).displaySurface === 'window'
        ? 'Cửa sổ ứng dụng'
        : 'Tab trình duyệt'
      : screenVideoTrack.label || 'Màn hình';
  }

  // 2. Capture Microphone if enabled
  if (audioConfig.micEnabled) {
    try {
      const micConstraints: MediaStreamConstraints = {
        audio: {
          ...(audioConfig.micDeviceId ? { deviceId: { exact: audioConfig.micDeviceId } } : {}),
          echoCancellation: audioConfig.echoCancellation,
          noiseSuppression: audioConfig.noiseSuppression,
          autoGainControl: true,
        },
        video: false,
      };
      micStream = await navigator.mediaDevices.getUserMedia(micConstraints);
    } catch (err: any) {
      console.warn('Không thể truy cập microphone:', err);
    }
  }

  // 3. Capture Webcam if needed ('screen-webcam' or 'webcam')
  const needsWebcam = captureMode === 'webcam' || captureMode === 'screen-webcam';
  if (needsWebcam) {
    try {
      const camConstraints: MediaStreamConstraints = {
        video: {
          ...(webcamConfig.deviceId ? { deviceId: { exact: webcamConfig.deviceId } } : {}),
          width: { ideal: captureMode === 'webcam' ? idealWidth : 1280 },
          height: { ideal: captureMode === 'webcam' ? idealHeight : 720 },
          frameRate: { ideal: videoConfig.frameRate || 30 },
        },
        audio: false,
      };
      webcamStream = await navigator.mediaDevices.getUserMedia(camConstraints);
    } catch (err: any) {
      console.warn('Không thể truy cập webcam:', err);
      if (captureMode === 'webcam') {
        if (micStream) micStream.getTracks().forEach((t) => t.stop());
        throw new Error('Không thể mở webcam. Hãy kiểm tra quyền truy cập camera trên trình duyệt.');
      }
    }
  }

  // 4. Setup Audio Context & Mixing
  let audioContext: AudioContext | null = null;
  let audioDestination: MediaStreamAudioDestinationNode | null = null;
  let micAnalyser: AnalyserNode | null = null;
  let dataArray: Uint8Array | null = null;

  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    const hasSysAudio = displayStream && audioConfig.systemAudioEnabled && displayStream.getAudioTracks().length > 0;
    const hasMicAudio = micStream && micStream.getAudioTracks().length > 0;

    if (AudioContextClass && (hasSysAudio || hasMicAudio)) {
      audioContext = new AudioContextClass();
      audioDestination = audioContext.createMediaStreamDestination();

      if (hasSysAudio && displayStream) {
        const sysSource = audioContext.createMediaStreamSource(new MediaStream([displayStream.getAudioTracks()[0]]));
        const sysGain = audioContext.createGain();
        sysGain.gain.value = 1.0;
        sysSource.connect(sysGain);
        sysGain.connect(audioDestination);
      }

      if (hasMicAudio && micStream) {
        const micSource = audioContext.createMediaStreamSource(micStream);
        const micGain = audioContext.createGain();
        micGain.gain.value = audioConfig.micVolume ?? 1.0;

        micAnalyser = audioContext.createAnalyser();
        micAnalyser.fftSize = 64;
        dataArray = new Uint8Array(micAnalyser.frequencyBinCount);

        micSource.connect(micGain);
        micGain.connect(micAnalyser);
        micGain.connect(audioDestination);
      }
    }
  } catch (err) {
    console.warn('Web Audio API mixing error:', err);
  }

  const getAudioLevel = (): number => {
    if (!micAnalyser || !dataArray) return 0;
    micAnalyser.getByteFrequencyData(dataArray);
    let sum = 0;
    for (let i = 0; i < dataArray.length; i++) {
      sum += dataArray[i];
    }
    const avg = sum / dataArray.length;
    return Math.min(100, Math.round((avg / 255) * 100 * 1.5));
  };

  // 5. Compose Video
  let recordingStream: MediaStream;
  let animFrameId: number | null = null;
  let bgIntervalId: number | null = null;
  let isDisposed = false;
  let canvas: HTMLCanvasElement | undefined;
  let camVideoEl: HTMLVideoElement | null = null;
  let screenVideoEl: HTMLVideoElement | null = null;
  let handleVisibilityChange: (() => void) | null = null;

  const scheduleFrameLoop = (drawFn: () => void) => {
    const fps = videoConfig.frameRate || 30;
    const stopLoops = () => {
      if (animFrameId !== null) {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
      }
      if (bgIntervalId !== null) {
        window.clearInterval(bgIntervalId);
        bgIntervalId = null;
      }
    };

    const startAppropriateLoop = () => {
      if (isDisposed) return;
      stopLoops();
      if (document.hidden) {
        // Keep recording frames smoothly even when user switches to another tab/app
        bgIntervalId = window.setInterval(drawFn, Math.max(16, Math.round(1000 / fps)));
      } else {
        const loop = () => {
          if (isDisposed || document.hidden) return;
          drawFn();
          animFrameId = requestAnimationFrame(loop);
        };
        animFrameId = requestAnimationFrame(loop);
      }
    };

    handleVisibilityChange = startAppropriateLoop;
    document.addEventListener('visibilitychange', handleVisibilityChange);
    drawFn();
    startAppropriateLoop();
  };

  if (captureMode === 'webcam' && webcamStream) {
    sourceLabel = 'Webcam';
    canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    camVideoEl = document.createElement('video');
    camVideoEl.srcObject = webcamStream;
    camVideoEl.muted = true;
    camVideoEl.playsInline = true;
    camVideoEl.play().catch(() => {});

    await new Promise<void>((resolve) => {
      if (camVideoEl && camVideoEl.readyState >= 2) resolve();
      else if (camVideoEl) {
        camVideoEl.onloadedmetadata = () => resolve();
        setTimeout(resolve, 800);
      } else resolve();
    });

    canvas.width = camVideoEl.videoWidth || idealWidth;
    canvas.height = camVideoEl.videoHeight || idealHeight;

    const drawCamFrame = () => {
      if (!ctx || !canvas || !camVideoEl || camVideoEl.readyState < 2) return;
      ctx.save();
      if (liveWebcamConfig.mirrored) {
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
      }
      drawVideoCover(ctx, camVideoEl, 0, 0, canvas.width, canvas.height);
      ctx.restore();
    };

    scheduleFrameLoop(drawCamFrame);

    const canvasStream = canvas.captureStream(videoConfig.frameRate || 30);
    recordingStream = new MediaStream();
    canvasStream.getVideoTracks().forEach((track) => recordingStream.addTrack(track));
  } else if (displayStream) {
    // Dynamic canvas compositor for screen captures so users can drag, resize,
    // or toggle webcam overlay on/off cleanly even during an active recording.
    if (captureMode === 'screen-webcam' && webcamStream) {
      sourceLabel = `${sourceLabel} + Webcam`;
    }

    canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });

    screenVideoEl = document.createElement('video');
    screenVideoEl.srcObject = displayStream;
    screenVideoEl.muted = true;
    screenVideoEl.playsInline = true;
    screenVideoEl.play().catch(() => {});

    camVideoEl = document.createElement('video');
    camVideoEl.muted = true;
    camVideoEl.playsInline = true;
    if (webcamStream) {
      camVideoEl.srcObject = webcamStream;
      camVideoEl.play().catch(() => {});
    }

    await new Promise<void>((resolve) => {
      if (screenVideoEl && screenVideoEl.readyState >= 2) {
        resolve();
      } else if (screenVideoEl) {
        screenVideoEl.onloadedmetadata = () => resolve();
        setTimeout(resolve, 800);
      } else {
        resolve();
      }
    });

    canvas.width = screenVideoEl.videoWidth || idealWidth;
    canvas.height = screenVideoEl.videoHeight || idealHeight;

    const drawFrame = () => {
      if (!ctx || !canvas || !screenVideoEl) return;

      if (screenVideoEl.readyState >= 2) {
        ctx.drawImage(screenVideoEl, 0, 0, canvas.width, canvas.height);
      } else {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      if (
        liveWebcamConfig.enabled &&
        webcamStream &&
        camVideoEl &&
        camVideoEl.readyState >= 2
      ) {
        const stageAspect = canvas.width / canvas.height;
        const rect = resolveWebcamRect(liveWebcamConfig, stageAspect);
        const posX = rect.x * canvas.width;
        const posY = rect.y * canvas.height;
        const pipWidth = rect.widthRatio * canvas.width;
        const pipHeight = rect.heightRatio * canvas.height;

        ctx.save();
        ctx.globalAlpha = liveWebcamConfig.opacity ?? 1.0;

        // Soft ambient shadow matching clean modern PiP overlay
        ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
        ctx.shadowBlur = Math.max(10, Math.round(pipWidth * 0.05));
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 4;

        if (liveWebcamConfig.shape === 'circle') {
          const radius = Math.min(pipWidth, pipHeight) / 2;
          const centerX = posX + pipWidth / 2;
          const centerY = posY + pipHeight / 2;

          ctx.beginPath();
          ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
          ctx.closePath();
          ctx.fillStyle = '#0f172a';
          ctx.fill();

          ctx.save();
          ctx.clip();
          if (liveWebcamConfig.mirrored) {
            ctx.translate(centerX * 2, 0);
            ctx.scale(-1, 1);
          }
          drawVideoCover(
            ctx,
            camVideoEl,
            centerX - radius,
            centerY - radius,
            radius * 2,
            radius * 2
          );
          ctx.restore();

          ctx.shadowColor = 'transparent';
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
          ctx.lineWidth = Math.max(2, Math.round(canvas.width * 0.0018));
          ctx.beginPath();
          ctx.arc(centerX, centerY, radius - 1, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          const radius =
            liveWebcamConfig.shape === 'square'
              ? 0
              : Math.max(8, Math.round(Math.min(pipWidth, pipHeight) * 0.085));

          ctx.beginPath();
          ctx.roundRect(posX, posY, pipWidth, pipHeight, radius);
          ctx.closePath();
          ctx.fillStyle = '#0f172a';
          ctx.fill();

          ctx.save();
          ctx.clip();
          if (liveWebcamConfig.mirrored) {
            ctx.translate(posX * 2 + pipWidth, 0);
            ctx.scale(-1, 1);
          }
          drawVideoCover(ctx, camVideoEl, posX, posY, pipWidth, pipHeight);
          ctx.restore();

          ctx.shadowColor = 'transparent';
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
          ctx.lineWidth = Math.max(1.5, Math.round(canvas.width * 0.001));
          ctx.beginPath();
          ctx.roundRect(posX, posY, pipWidth, pipHeight, radius);
          ctx.stroke();
        }

        ctx.restore();
      }
    };

    scheduleFrameLoop(drawFrame);
    const canvasStream = canvas.captureStream(videoConfig.frameRate || 30);
    recordingStream = new MediaStream();
    canvasStream.getVideoTracks().forEach((track) => recordingStream.addTrack(track));
  } else {
    recordingStream = new MediaStream();
  }

  // 6. Attach Audio Tracks to recording stream
  if (audioDestination && audioDestination.stream.getAudioTracks().length > 0) {
    audioDestination.stream.getAudioTracks().forEach((t) => recordingStream.addTrack(t));
  } else {
    if (displayStream && audioConfig.systemAudioEnabled) {
      displayStream.getAudioTracks().forEach((t) => recordingStream.addTrack(t));
    }
    if (micStream) {
      micStream.getAudioTracks().forEach((t) => recordingStream.addTrack(t));
    }
  }

  const updateWebcamConfig = (next: WebcamConfig) => {
    liveWebcamConfig = { ...next };
  };

  const setWebcamStream = (nextStream: MediaStream | null) => {
    if (webcamStream && webcamStream !== nextStream) {
      webcamStream.getTracks().forEach((t) => t.stop());
    }
    webcamStream = nextStream;
    if (camVideoEl) {
      camVideoEl.srcObject = nextStream;
      if (nextStream) {
        camVideoEl.play().catch(() => {});
      }
    }
  };

  const cleanup = () => {
    isDisposed = true;
    if (handleVisibilityChange) {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      handleVisibilityChange = null;
    }
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
    if (bgIntervalId !== null) {
      window.clearInterval(bgIntervalId);
      bgIntervalId = null;
    }
    recordingStream.getTracks().forEach((track) => track.stop());
    if (displayStream) {
      displayStream.getTracks().forEach((t) => t.stop());
    }
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
    }
    if (webcamStream) {
      webcamStream.getTracks().forEach((t) => t.stop());
      webcamStream = null;
    }
    if (screenVideoEl) {
      screenVideoEl.srcObject = null;
    }
    if (camVideoEl) {
      camVideoEl.srcObject = null;
    }
    if (audioContext && audioContext.state !== 'closed') {
      audioContext.close().catch(() => {});
    }
  };

  return {
    recordingStream,
    displayStream,
    micStream,
    webcamStream,
    cleanup,
    getAudioLevel,
    updateWebcamConfig,
    setWebcamStream,
    canvasElement: canvas,
    sourceLabel,
  };
}
