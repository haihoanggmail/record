import {
  AudioConfig,
  CaptureSourceMode,
  VideoConfig,
  VideoOutputFormat,
  WebcamConfig,
  MediaDeviceInfoOption,
} from '../types';

export interface CompositeStreamResult {
  recordingStream: MediaStream;
  displayStream: MediaStream | null;
  micStream: MediaStream | null;
  webcamStream: MediaStream | null;
  cleanup: () => void;
  getAudioLevel: () => number;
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
 * Find best supported mime type for MediaRecorder, honoring the user's preferred output format.
 */
export function getBestMimeType(
  preferredBitrate: string = 'high',
  preferredFormat: VideoOutputFormat = 'webm'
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

  let bitrate = 4500000;
  if (preferredBitrate === 'high') bitrate = 8000000;
  if (preferredBitrate === 'ultra') bitrate = 15000000;

  return { mimeType: chosenMime, videoBitsPerSecond: bitrate, usedFallback };
}

/**
 * Builds the composite recording stream based on captureMode & user configs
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

  let idealWidth = 1920;
  let idealHeight = 1080;
  if (videoConfig.resolution === '720p') {
    idealWidth = 1280;
    idealHeight = 720;
  } else if (videoConfig.resolution === '4k') {
    idealWidth = 3840;
    idealHeight = 2160;
  }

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
          width: { ideal: captureMode === 'webcam' ? idealWidth : 640 },
          height: { ideal: captureMode === 'webcam' ? idealHeight : 480 },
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
  let canvas: HTMLCanvasElement | undefined;

  if (captureMode === 'webcam' && webcamStream) {
    sourceLabel = 'Webcam';
    if (webcamConfig.mirrored) {
      canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { alpha: false });
      const camVideo = document.createElement('video');
      camVideo.srcObject = webcamStream;
      camVideo.muted = true;
      camVideo.playsInline = true;
      camVideo.play().catch(() => {});

      await new Promise<void>((resolve) => {
        if (camVideo.readyState >= 2) resolve();
        else {
          camVideo.onloadedmetadata = () => resolve();
          setTimeout(resolve, 800);
        }
      });

      canvas.width = camVideo.videoWidth || idealWidth;
      canvas.height = camVideo.videoHeight || idealHeight;

      const drawCamFrame = () => {
        if (!ctx || !canvas) return;
        ctx.save();
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(camVideo, 0, 0, canvas.width, canvas.height);
        ctx.restore();
        animFrameId = requestAnimationFrame(drawCamFrame);
      };
      animFrameId = requestAnimationFrame(drawCamFrame);

      const canvasStream = canvas.captureStream(videoConfig.frameRate || 30);
      recordingStream = new MediaStream();
      canvasStream.getVideoTracks().forEach((track) => recordingStream.addTrack(track));
    } else {
      recordingStream = new MediaStream();
      webcamStream.getVideoTracks().forEach((track) => recordingStream.addTrack(track));
    }
  } else if (
    captureMode === 'screen-webcam' &&
    displayStream &&
    webcamStream &&
    webcamStream.getVideoTracks().length > 0
  ) {
    sourceLabel = `${sourceLabel} + Webcam`;
    canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });

    const screenVideo = document.createElement('video');
    screenVideo.srcObject = displayStream;
    screenVideo.muted = true;
    screenVideo.play().catch(() => {});

    const camVideo = document.createElement('video');
    camVideo.srcObject = webcamStream;
    camVideo.muted = true;
    camVideo.play().catch(() => {});

    await new Promise<void>((resolve) => {
      if (screenVideo.readyState >= 2) {
        resolve();
      } else {
        screenVideo.onloadedmetadata = () => resolve();
        setTimeout(resolve, 800);
      }
    });

    const vWidth = screenVideo.videoWidth || idealWidth;
    const vHeight = screenVideo.videoHeight || idealHeight;
    canvas.width = vWidth;
    canvas.height = vHeight;

    const drawFrame = () => {
      if (!ctx || !canvas) return;
      ctx.drawImage(screenVideo, 0, 0, canvas.width, canvas.height);

      if (camVideo.readyState >= 2) {
        let pipWidth = canvas.width * 0.22;
        if (webcamConfig.size === 'small') pipWidth = canvas.width * 0.16;
        if (webcamConfig.size === 'large') pipWidth = canvas.width * 0.28;

        const pipHeight = (pipWidth * 3) / 4;
        const margin = 28;

        let posX = canvas.width - pipWidth - margin;
        let posY = canvas.height - pipHeight - margin;

        if (webcamConfig.position === 'bottom-left') {
          posX = margin;
          posY = canvas.height - pipHeight - margin;
        } else if (webcamConfig.position === 'top-right') {
          posX = canvas.width - pipWidth - margin;
          posY = margin;
        } else if (webcamConfig.position === 'top-left') {
          posX = margin;
          posY = margin;
        }

        ctx.save();
        ctx.globalAlpha = webcamConfig.opacity || 1.0;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
        ctx.shadowBlur = 16;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 4;

        if (webcamConfig.shape === 'circle') {
          const radius = Math.min(pipWidth, pipHeight) / 2;
          const centerX = posX + radius;
          const centerY = posY + radius;

          ctx.beginPath();
          ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
          ctx.closePath();
          ctx.clip();

          if (webcamConfig.mirrored) {
            ctx.translate(centerX * 2, 0);
            ctx.scale(-1, 1);
          }

          ctx.drawImage(camVideo, posX, posY, radius * 2, radius * 2);

          ctx.restore();
          ctx.save();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(centerX, centerY, radius - 2, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          const radius = webcamConfig.shape === 'square' ? 0 : 16;
          ctx.beginPath();
          ctx.roundRect(posX, posY, pipWidth, pipHeight, radius);
          ctx.closePath();
          ctx.clip();

          if (webcamConfig.mirrored) {
            ctx.translate(posX * 2 + pipWidth, 0);
            ctx.scale(-1, 1);
          }

          ctx.drawImage(camVideo, posX, posY, pipWidth, pipHeight);

          ctx.restore();
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.roundRect(posX, posY, pipWidth, pipHeight, radius);
          ctx.stroke();
        }

        ctx.restore();
      }

      animFrameId = requestAnimationFrame(drawFrame);
    };

    animFrameId = requestAnimationFrame(drawFrame);
    const canvasStream = canvas.captureStream(videoConfig.frameRate || 30);
    recordingStream = new MediaStream();
    canvasStream.getVideoTracks().forEach((track) => recordingStream.addTrack(track));
  } else {
    recordingStream = new MediaStream();
    if (displayStream) {
      displayStream.getVideoTracks().forEach((track) => recordingStream.addTrack(track));
    }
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

  const cleanup = () => {
    recordingStream.getTracks().forEach((track) => track.stop());
    if (animFrameId) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
    if (displayStream) {
      displayStream.getTracks().forEach((t) => t.stop());
    }
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
    }
    if (webcamStream) {
      webcamStream.getTracks().forEach((t) => t.stop());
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
    canvasElement: canvas,
    sourceLabel,
  };
}
