import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Monitor,
  PictureInPicture2,
  Webcam,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Circle,
  Square,
  Pause,
  Play,
  AlertCircle,
  RefreshCw,
  SlidersHorizontal,
  ShieldCheck,
  Eye,
  EyeOff,
  Check,
  ChevronDown,
} from 'lucide-react';
import {
  RecordingStatus,
  CaptureSourceMode,
  VideoConfig,
  AudioConfig,
  WebcamConfig,
  MediaDeviceInfoOption,
  StoredRecording,
} from '../types';
import { ActiveRecordingBar } from './ActiveRecordingBar';
import { VideoPlayerPreview } from './VideoPlayerPreview';
import { CountdownOverlay } from './CountdownOverlay';
import { WebcamStageOverlay } from './WebcamStageOverlay';
import {
  createRecordingStreams,
  getBestMimeType,
  getResolutionShortLabel,
  isMp4Supported,
  ScreenPickerCancelledError,
  CompositeStreamResult,
} from '../lib/streamComposer';
import { saveRecordingToDb } from '../lib/indexedDb';
import { generateDefaultRecordingName, formatDuration } from '../lib/fileSaver';

interface RecorderStudioProps {
  videoConfig: VideoConfig;
  audioConfig: AudioConfig;
  webcamConfig: WebcamConfig;
  captureMode: CaptureSourceMode;
  limitMinutes: number;
  microphones: MediaDeviceInfoOption[];
  cameras: MediaDeviceInfoOption[];
  onCaptureModeChange: (mode: CaptureSourceMode) => void;
  onVideoConfigChange: (cfg: VideoConfig) => void;
  onAudioConfigChange: (cfg: AudioConfig) => void;
  onWebcamConfigChange: (cfg: WebcamConfig) => void;
  onOpenSettings: (section?: 'video' | 'audio' | 'webcam') => void;
  onRefreshDevices: () => Promise<void>;
  onRefreshSavedCount: () => void;
  onStatusChange?: (status: RecordingStatus) => void;
}

export const RecorderStudio: React.FC<RecorderStudioProps> = ({
  videoConfig,
  audioConfig,
  webcamConfig,
  captureMode,
  limitMinutes,
  microphones,
  cameras,
  onCaptureModeChange,
  onVideoConfigChange,
  onAudioConfigChange,
  onWebcamConfigChange,
  onOpenSettings,
  onRefreshDevices,
  onRefreshSavedCount,
  onStatusChange,
}) => {
  const [status, setStatus] = useState<RecordingStatus>('idle');
  const [countdown, setCountdown] = useState<number>(0);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  // Error states right at the action needed
  const [screenCancelledError, setScreenCancelledError] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);

  // Mic inline monitor (when idle & micEnabled)
  const [idleMicLevel, setIdleMicLevel] = useState<number>(0);
  const [micSilentWarning, setMicSilentWarning] = useState<boolean>(false);
  const [micPermissionError, setMicPermissionError] = useState<string | null>(null);
  const idleMicStreamRef = useRef<MediaStream | null>(null);
  const idleMicCtxRef = useRef<AudioContext | null>(null);
  const idleMicTimerRef = useRef<number | null>(null);
  const silenceStartRef = useRef<number>(0);

  // Webcam live preview (when idle & captureMode includes webcam)
  const [webcamPreviewError, setWebcamPreviewError] = useState<string | null>(null);
  const [idleWebcamStream, setIdleWebcamStream] = useState<MediaStream | null>(null);
  const webcamPreviewVideoRef = useRef<HTMLVideoElement>(null);
  const webcamPreviewStreamRef = useRef<MediaStream | null>(null);

  // Active recording webcam state (supports hot-open/close & live drag/resize)
  const [isLiveWebcamActive, setIsLiveWebcamActive] = useState<boolean>(false);
  const [liveWebcamStream, setLiveWebcamStream] = useState<MediaStream | null>(null);
  const [liveWebcamBusy, setLiveWebcamBusy] = useState<boolean>(false);
  const [recordedCanvasAspect, setRecordedCanvasAspect] = useState<number>(16 / 9);

  // Active recording states
  const [isMicMuted, setIsMicMuted] = useState<boolean>(false);
  const [opening, setOpening] = useState<boolean>(false);
  const openingRef = useRef<boolean>(false);
  const supported =
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices?.getDisplayMedia &&
    typeof MediaRecorder !== 'undefined';

  const videoSettingsRef = useRef<MediaTrackSettings>({});
  const streamResultRef = useRef<CompositeStreamResult | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const startTimeRef = useRef<number>(0);
  const elapsedBeforePauseRef = useRef<number>(0);
  const timerIntervalRef = useRef<number | null>(null);

  // Finished state
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedDuration, setRecordedDuration] = useState<number>(0);
  const [activeSourceLabel, setActiveSourceLabel] = useState<string>('Màn hình');
  const [savedRecordingId, setSavedRecordingId] = useState<string | null>(null);
  const [defaultRecordName, setDefaultRecordName] = useState<string>(() =>
    generateDefaultRecordingName()
  );

  // Anti-mirror live preview toggle during recording
  const [showLivePreview, setShowLivePreview] = useState<boolean>(false);
  const [captureSurfaceType, setCaptureSurfaceType] = useState<string | null>(null);
  const livePreviewVideoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    onStatusChange?.(status);
  }, [status, onStatusChange]);

  // Stop idle webcam preview helper
  const stopIdleWebcamPreview = useCallback(() => {
    if (webcamPreviewStreamRef.current) {
      webcamPreviewStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamPreviewStreamRef.current = null;
    }
    setIdleWebcamStream(null);
    if (webcamPreviewVideoRef.current) {
      webcamPreviewVideoRef.current.srcObject = null;
    }
  }, []);

  const webcamReqIdRef = useRef<number>(0);

  // Start / retry idle webcam preview (callable from effect or user click)
  const requestIdleWebcamPreview = useCallback(async () => {
    const reqId = ++webcamReqIdRef.current;
    stopIdleWebcamPreview();
    setWebcamPreviewError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          ...(webcamConfig.deviceId ? { deviceId: { exact: webcamConfig.deviceId } } : {}),
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      if (reqId !== webcamReqIdRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      webcamPreviewStreamRef.current = stream;
      setIdleWebcamStream(stream);
      if (webcamPreviewVideoRef.current) {
        webcamPreviewVideoRef.current.srcObject = stream;
        webcamPreviewVideoRef.current.play().catch(() => {});
      }
      onRefreshDevices().catch(() => {});
    } catch (err: any) {
      if (reqId === webcamReqIdRef.current) {
        setWebcamPreviewError(
          err?.name === 'NotAllowedError'
            ? 'Trình duyệt chưa được cấp quyền camera. Hãy bấm "Bật webcam / camera" hoặc cho phép camera trên thanh địa chỉ.'
            : 'Chưa kết nối được webcam. Hãy kiểm tra thiết bị hoặc chọn camera khác.'
        );
      }
    }
  }, [webcamConfig.deviceId, stopIdleWebcamPreview, onRefreshDevices]);

  // Manage idle webcam preview whenever captureMode includes webcam & status === 'idle'
  useEffect(() => {
    const needsCamPreview =
      status === 'idle' && (captureMode === 'webcam' || captureMode === 'screen-webcam');

    if (!needsCamPreview) {
      webcamReqIdRef.current += 1;
      stopIdleWebcamPreview();
      setWebcamPreviewError(null);
      return;
    }

    requestIdleWebcamPreview();
    return () => {
      webcamReqIdRef.current += 1;
      stopIdleWebcamPreview();
    };
  }, [status, captureMode, requestIdleWebcamPreview, stopIdleWebcamPreview]);

  // Re-attach stream smoothly when switching between 'screen-webcam' and 'webcam'
  useEffect(() => {
    if (status === 'idle' && captureMode === 'webcam' && webcamPreviewVideoRef.current) {
      const el = webcamPreviewVideoRef.current;
      if (idleWebcamStream) {
        if (el.srcObject !== idleWebcamStream) {
          el.srcObject = idleWebcamStream;
        }
        el.play().catch(() => {});
      } else {
        el.srcObject = null;
      }
    }
  }, [status, captureMode, idleWebcamStream]);

  // Keep canvas compositor synced with live webcamConfig changes during recording
  useEffect(() => {
    if ((status === 'recording' || status === 'paused') && streamResultRef.current) {
      streamResultRef.current.updateWebcamConfig({
        ...webcamConfig,
        enabled: captureMode === 'webcam' ? true : isLiveWebcamActive,
      });
    }
  }, [webcamConfig, status, captureMode, isLiveWebcamActive]);

  // Re-attach live recording stream whenever livePreviewVideoRef remounts (e.g. toggling webcam or preview)
  useEffect(() => {
    if (
      (status === 'recording' || status === 'paused') &&
      showLivePreview &&
      livePreviewVideoRef.current &&
      streamResultRef.current
    ) {
      const el = livePreviewVideoRef.current;
      if (el.srcObject !== streamResultRef.current.recordingStream) {
        el.srcObject = streamResultRef.current.recordingStream;
      }
      el.play().catch(() => {});
    }
  }, [status, showLivePreview, isLiveWebcamActive]);

  // Stop idle mic monitor helper
  const stopIdleMicMonitor = useCallback(() => {
    if (idleMicTimerRef.current) {
      window.clearInterval(idleMicTimerRef.current);
      idleMicTimerRef.current = null;
    }
    if (idleMicStreamRef.current) {
      idleMicStreamRef.current.getTracks().forEach((t) => t.stop());
      idleMicStreamRef.current = null;
    }
    if (idleMicCtxRef.current && idleMicCtxRef.current.state !== 'closed') {
      idleMicCtxRef.current.close().catch(() => {});
      idleMicCtxRef.current = null;
    }
    setIdleMicLevel(0);
    setMicSilentWarning(false);
  }, []);

  // Monitor mic level when user enables Mic on idle screen (for instant feedback & silence alert)
  const startIdleMicMonitor = useCallback(async () => {
    stopIdleMicMonitor();
    setMicPermissionError(null);
    setMicSilentWarning(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(audioConfig.micDeviceId ? { deviceId: { exact: audioConfig.micDeviceId } } : {}),
          echoCancellation: audioConfig.echoCancellation,
          noiseSuppression: audioConfig.noiseSuppression,
          autoGainControl: true,
        },
        video: false,
      });
      idleMicStreamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      idleMicCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      silenceStartRef.current = Date.now();
      let hadSoundOnce = false;

      onRefreshDevices().catch(() => {});

      idleMicTimerRef.current = window.setInterval(() => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / data.length;
        const pct = Math.min(100, Math.round((avg / 255) * 100 * 1.8));
        setIdleMicLevel(pct);
        if (pct > 3) {
          hadSoundOnce = true;
          silenceStartRef.current = Date.now();
          setMicSilentWarning(false);
        } else if (!hadSoundOnce && Date.now() - silenceStartRef.current > 2400) {
          setMicSilentWarning(true);
        }
      }, 80);
    } catch (err: any) {
      setMicPermissionError(
        err?.name === 'NotAllowedError'
          ? 'Micro chưa được cấp quyền truy cập.'
          : 'Không thể kết nối Micro.'
      );
      stopIdleMicMonitor();
    }
  }, [audioConfig.micDeviceId, audioConfig.echoCancellation, audioConfig.noiseSuppression, onRefreshDevices, stopIdleMicMonitor]);

  // Only auto-start mic monitor on idle if permission is already granted OR when user clicks mic toggle
  useEffect(() => {
    let active = true;
    if (status !== 'idle' || !audioConfig.micEnabled) {
      stopIdleMicMonitor();
      setMicPermissionError(null);
      return;
    }

    async function checkAndStart() {
      try {
        if (navigator.permissions && navigator.permissions.query) {
          const perm = await navigator.permissions.query({ name: 'microphone' as PermissionName });
          if (perm.state === 'granted' && active) {
            await startIdleMicMonitor();
          }
        }
      } catch {
        // Ignore if permissions API unsupported
      }
    }
    checkAndStart();

    return () => {
      active = false;
      stopIdleMicMonitor();
    };
  }, [status, audioConfig.micEnabled, audioConfig.micDeviceId, startIdleMicMonitor, stopIdleMicMonitor]);

  const handleToggleMic = async () => {
    const next = !audioConfig.micEnabled;
    onAudioConfigChange({ ...audioConfig, micEnabled: next });
    if (next) {
      // Directly start monitor on user gesture so browser prompt (if needed) works immediately
      await startIdleMicMonitor();
    } else {
      stopIdleMicMonitor();
      setMicPermissionError(null);
    }
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopTimer();
      stopIdleMicMonitor();
      stopIdleWebcamPreview();
      if (streamResultRef.current) {
        streamResultRef.current.cleanup();
      }
    };
  }, [stopIdleMicMonitor, stopIdleWebcamPreview]);

  // Timer helpers
  const startTimer = () => {
    startTimeRef.current = Date.now();
    timerIntervalRef.current = window.setInterval(() => {
      const now = Date.now();
      const currentElapsed = elapsedBeforePauseRef.current + (now - startTimeRef.current) / 1000;
      setElapsedSeconds(currentElapsed);
    }, 250);
  };

  const pauseTimer = () => {
    elapsedBeforePauseRef.current += (Date.now() - startTimeRef.current) / 1000;
    if (timerIntervalRef.current) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  };

  const resumeTimer = () => {
    startTimeRef.current = Date.now();
    timerIntervalRef.current = window.setInterval(() => {
      const now = Date.now();
      const currentElapsed = elapsedBeforePauseRef.current + (now - startTimeRef.current) / 1000;
      setElapsedSeconds(currentElapsed);
    }, 250);
  };

  const stopTimer = () => {
    if (timerIntervalRef.current) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  };

  // Start Recording
  const initiateRecording = useCallback(async () => {
    if (openingRef.current || !supported) return;
    openingRef.current = true;
    setOpening(true);
    setScreenCancelledError(null);
    setGeneralError(null);
    setIsMicMuted(false);
    setSavedRecordingId(null);

    // Stop idle monitors/previews before acquiring recording streams
    stopIdleMicMonitor();
    stopIdleWebcamPreview();

    try {
      const effectiveWebcamConfig: WebcamConfig = {
        ...webcamConfig,
        enabled: captureMode === 'screen-webcam' || captureMode === 'webcam',
      };

      const composer = await createRecordingStreams(
        videoConfig,
        audioConfig,
        effectiveWebcamConfig,
        captureMode
      );
      streamResultRef.current = composer;
      const track = composer.recordingStream.getVideoTracks()[0];
      if (track) {
        videoSettingsRef.current = track.getSettings();
      }
      if (composer.canvasElement && composer.canvasElement.width && composer.canvasElement.height) {
        setRecordedCanvasAspect(composer.canvasElement.width / composer.canvasElement.height);
      } else {
        setRecordedCanvasAspect(16 / 9);
      }
      setIsLiveWebcamActive(!!composer.webcamStream && (captureMode === 'screen-webcam' || captureMode === 'webcam'));
      setLiveWebcamStream(composer.webcamStream);

      const missing: string[] = [];
      if (audioConfig.micEnabled && !composer.micStream) missing.push('micro');
      if (captureMode === 'screen-webcam' && !composer.webcamStream) missing.push('webcam');
      if (
        captureMode !== 'webcam' &&
        audioConfig.systemAudioEnabled &&
        composer.displayStream &&
        !composer.displayStream.getAudioTracks().length
      ) {
        // Optional note only if user expected system audio
      }
      if (missing.length) {
        setGeneralError('Lưu ý: Bản quay không thu được ' + missing.join(', ') + '.');
      }
      setActiveSourceLabel(composer.sourceLabel || 'Màn hình');

      // Attach live preview video
      if (livePreviewVideoRef.current) {
        livePreviewVideoRef.current.srcObject = composer.recordingStream;
        livePreviewVideoRef.current.play().catch(() => {});
      }

      if (captureMode === 'webcam') {
        setCaptureSurfaceType('webcam');
        setShowLivePreview(true);
      } else if (composer.displayStream) {
        const videoTrack = composer.displayStream.getVideoTracks()[0];
        if (videoTrack) {
          const settings = videoTrack.getSettings() as MediaTrackSettings & {
            displaySurface?: string;
          };
          setCaptureSurfaceType(settings.displaySurface ?? null);
          if (settings.displaySurface === 'browser') {
            setShowLivePreview(false);
          }

          videoTrack.onended = () => {
            if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
              stopRecording();
            }
          };
        }
      }

      // Countdown
      if (videoConfig.countdownSeconds > 0) {
        setStatus('countdown');
        for (let i = videoConfig.countdownSeconds; i > 0; i--) {
          setCountdown(i);
          await new Promise((r) => setTimeout(r, 1000));
        }
        setCountdown(0);
        await new Promise((r) => setTimeout(r, 250));
      }

      if (composer.displayStream) {
        const vt = composer.displayStream.getVideoTracks()[0];
        if (vt && vt.readyState === 'ended') {
          throw new ScreenPickerCancelledError('Chia sẻ màn hình đã dừng. Hãy chọn lại màn hình.');
        }
      }

      recordedChunksRef.current = [];
      elapsedBeforePauseRef.current = 0;
      setElapsedSeconds(0);

      const actualPreferredFormat = isMp4Supported() ? videoConfig.outputFormat : 'webm';
      const { mimeType, videoBitsPerSecond } = getBestMimeType(
        videoConfig.bitrate,
        actualPreferredFormat,
        videoConfig.resolution
      );

      const recorderOptions: MediaRecorderOptions = {
        ...(mimeType ? { mimeType } : {}),
        ...(videoBitsPerSecond ? { videoBitsPerSecond } : {}),
      };

      const recorder = new MediaRecorder(composer.recordingStream, recorderOptions);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        const finalMime = recorder.mimeType || mimeType || 'video/webm';
        const finalBlob = new Blob(recordedChunksRef.current, { type: finalMime });
        const finalDuration = Math.max(1, elapsedBeforePauseRef.current || 1);
        const generatedName = generateDefaultRecordingName(new Date());

        setDefaultRecordName(generatedName);
        setRecordedBlob(finalBlob);
        setRecordedDuration(finalDuration);
        setStatus('finished');
        setIsLiveWebcamActive(false);
        setLiveWebcamStream(null);

        if (streamResultRef.current) {
          streamResultRef.current.cleanup();
          streamResultRef.current = null;
        }

        // Automatically store into local device "Bản ghi" (IndexedDB) so user always has it
        try {
          const recId = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const item: StoredRecording = {
            id: recId,
            name: generatedName,
            blob: finalBlob,
            mimeType: finalBlob.type || finalMime,
            duration: finalDuration,
            size: finalBlob.size,
            createdAt: Date.now(),
            width: videoSettingsRef.current.width ?? 0,
            height: videoSettingsRef.current.height ?? 0,
            fps: videoSettingsRef.current.frameRate ?? videoConfig.frameRate,
            sourceType: composer.sourceLabel || 'Màn hình',
          };
          await saveRecordingToDb(item);
          setSavedRecordingId(recId);
          onRefreshSavedCount();
        } catch (saveErr) {
          console.warn('Could not auto-store recording to local library:', saveErr);
        }
      };

      recorder.start(1000);
      startTimer();
      setStatus('recording');
    } catch (err: any) {
      if (err instanceof ScreenPickerCancelledError || err?.name === 'ScreenPickerCancelledError') {
        setScreenCancelledError(err.message);
      } else {
        setGeneralError(err?.message || 'Không thể bắt đầu quay.');
      }
      setStatus('idle');
      if (streamResultRef.current) {
        streamResultRef.current.cleanup();
        streamResultRef.current = null;
      }
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  }, [
    supported,
    webcamConfig,
    captureMode,
    videoConfig,
    audioConfig,
    stopIdleMicMonitor,
    stopIdleWebcamPreview,
    onRefreshSavedCount,
  ]);

  const pauseRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.pause();
      if (streamResultRef.current) {
        streamResultRef.current.recordingStream.getTracks().forEach((track) => {
          track.enabled = false;
        });
      }
      pauseTimer();
      setStatus('paused');
    }
  }, []);

  const resumeRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'paused') {
      if (streamResultRef.current) {
        streamResultRef.current.recordingStream.getTracks().forEach((track) => {
          track.enabled = true;
        });
      }
      mediaRecorderRef.current.resume();
      resumeTimer();
      setStatus('recording');
    }
  }, []);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current?.state === 'recording') pauseTimer();
    stopTimer();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }, []);

  useEffect(() => {
    if (limitMinutes > 0 && status === 'recording' && elapsedSeconds >= limitMinutes * 60) {
      stopRecording();
    }
  }, [elapsedSeconds, limitMinutes, status, stopRecording]);

  const toggleMicMute = useCallback(() => {
    if (streamResultRef.current && streamResultRef.current.micStream) {
      const tracks = streamResultRef.current.micStream.getAudioTracks();
      tracks.forEach((t) => {
        t.enabled = isMicMuted;
      });
      setIsMicMuted((prev) => !prev);
    }
  }, [isMicMuted]);

  // Open/close webcam dynamically inside the active recording frame
  const toggleLiveWebcam = useCallback(async () => {
    const composer = streamResultRef.current;
    if (!composer || captureMode === 'webcam' || liveWebcamBusy) return;

    if (isLiveWebcamActive) {
      composer.updateWebcamConfig({ ...webcamConfig, enabled: false });
      composer.setWebcamStream(null);
      setLiveWebcamStream(null);
      setIsLiveWebcamActive(false);
      setWebcamPreviewError(null);
      return;
    }

    setLiveWebcamBusy(true);
    setWebcamPreviewError(null);
    setGeneralError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          ...(webcamConfig.deviceId ? { deviceId: { exact: webcamConfig.deviceId } } : {}),
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: videoConfig.frameRate || 30 },
        },
        audio: false,
      });
      composer.setWebcamStream(stream);
      composer.updateWebcamConfig({ ...webcamConfig, enabled: true });
      setLiveWebcamStream(stream);
      setIsLiveWebcamActive(true);
      onRefreshDevices().catch(() => {});
    } catch (err: any) {
      setWebcamPreviewError(
        err?.name === 'NotAllowedError'
          ? 'Chưa được cấp quyền Camera.'
          : 'Không thể mở webcam khi đang quay.'
      );
      setGeneralError(
        err?.name === 'NotAllowedError'
          ? 'Chưa được cấp quyền Camera. Hãy cho phép camera trên trình duyệt.'
          : 'Không thể mở webcam.'
      );
    } finally {
      setLiveWebcamBusy(false);
    }
  }, [captureMode, isLiveWebcamActive, liveWebcamBusy, webcamConfig, videoConfig.frameRate, onRefreshDevices]);

  // Global keyboard shortcuts (Alt+R, Alt+P, Alt+M)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'r') {
        e.preventDefault();
        if (status === 'idle') initiateRecording();
        else if (status === 'recording' || status === 'paused') stopRecording();
      } else if (key === 'p') {
        e.preventDefault();
        if (status === 'recording') pauseRecording();
        else if (status === 'paused') resumeRecording();
      } else if (key === 'm') {
        e.preventDefault();
        if (status === 'idle') {
          onAudioConfigChange({ ...audioConfig, micEnabled: !audioConfig.micEnabled });
        } else if (status === 'recording' || status === 'paused') {
          toggleMicMute();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    status,
    initiateRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,
    toggleMicMute,
    audioConfig,
    onAudioConfigChange,
  ]);

  const handleRecordAgain = () => {
    setRecordedBlob(null);
    setRecordedDuration(0);
    setElapsedSeconds(0);
    setSavedRecordingId(null);
    setStatus('idle');
    setScreenCancelledError(null);
    setGeneralError(null);
    setShowLivePreview(false);
    setCaptureSurfaceType(null);
    setIsLiveWebcamActive(false);
    setLiveWebcamStream(null);
  };

  // Determine exact actual output format shown below Start button
  const actualFormat = isMp4Supported()
    ? videoConfig.outputFormat.toUpperCase()
    : 'WEBM';
  const resolutionLabel = getResolutionShortLabel(videoConfig.resolution);

  const sourceOptions: {
    id: CaptureSourceMode;
    label: string;
    description: string;
    icon: React.ComponentType<any>;
  }[] = [
    {
      id: 'screen-webcam',
      label: 'Camera và màn hình',
      description: 'Kéo thả webcam ngay trên khung quay',
      icon: PictureInPicture2,
    },
    {
      id: 'screen',
      label: 'Màn hình',
      description: 'Chỉ ghi màn hình, cửa sổ hoặc tab',
      icon: Monitor,
    },
    {
      id: 'webcam',
      label: 'Camera',
      description: 'Ghi toàn khung hình từ webcam',
      icon: Webcam,
    },
  ];

  const handleCameraSelectChange = (deviceId: string) => {
    onWebcamConfigChange({ ...webcamConfig, deviceId });
    if (captureMode === 'screen') {
      onCaptureModeChange('screen-webcam');
    }
    onRefreshDevices().catch(() => {});
  };

  const handleMicSelectChange = (deviceId: string) => {
    onAudioConfigChange({ ...audioConfig, micDeviceId: deviceId });
    onRefreshDevices().catch(() => {});
  };

  const handleToggleCountdown = () => {
    onVideoConfigChange({
      ...videoConfig,
      countdownSeconds: videoConfig.countdownSeconds > 0 ? 0 : 3,
    });
  };

  const isCountdownEnabled = videoConfig.countdownSeconds > 0;

  return (
    <div
      className={`mx-auto px-4 sm:px-6 py-5 sm:py-8 transition-[max-width] duration-200 ${
        status === 'idle' ? 'max-w-5xl' : 'max-w-4xl'
      }`}
    >
      {status === 'countdown' && <CountdownOverlay count={countdown} />}

      {/* FINISHED: Preview & Download Flow */}
      {status === 'finished' && recordedBlob && (
        <div className="max-w-3xl mx-auto">
          <VideoPlayerPreview
            blob={recordedBlob}
            duration={recordedDuration}
            initialName={defaultRecordName}
            savedRecordingId={savedRecordingId}
            sourceLabel={activeSourceLabel}
            onRecordAgain={handleRecordAgain}
            onRefreshLibrary={onRefreshSavedCount}
          />
        </div>
      )}

      {/* ACTIVE RECORDING FLOATING BAR */}
      {(status === 'recording' || status === 'paused') && (
        <ActiveRecordingBar
          isPaused={status === 'paused'}
          elapsedSeconds={elapsedSeconds}
          micAvailable={!!streamResultRef.current?.micStream}
          isMicMuted={isMicMuted}
          onToggleMicMute={toggleMicMute}
          onPause={pauseRecording}
          onResume={resumeRecording}
          onStop={stopRecording}
        />
      )}

      {/* IDLE / ACTIVE STAGE */}
      {status !== 'finished' && (
        <div
          className={
            status === 'idle'
              ? ''
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-8 shadow-sm space-y-6'
          }
        >
          {/* IDLE: 2-Column "Sẵn sàng ghi" Layout */}
          {status === 'idle' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
              {/* LEFT COLUMN: Live Preview Stage + Device Dropdowns */}
              <div className="lg:col-span-7 space-y-3.5">
                {/* Preview stage card */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4 shadow-sm space-y-3">
                  {captureMode === 'screen-webcam' && (
                    <WebcamStageOverlay
                      webcamConfig={webcamConfig}
                      webcamStream={idleWebcamStream}
                      webcamError={webcamPreviewError}
                      onChange={onWebcamConfigChange}
                      onRetryWebcam={requestIdleWebcamPreview}
                      onOpenWebcamSettings={() => onOpenSettings('webcam')}
                      stageHint="Kéo webcam vào vị trí muốn đặt · Kéo 4 góc để đổi cỡ"
                      showToolbar
                    />
                  )}

                  {captureMode === 'webcam' && (
                    <div className="relative aspect-video w-full bg-slate-950 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 flex items-center justify-center">
                      {webcamPreviewError ? (
                        <div className="p-5 text-center space-y-3 max-w-xs">
                          <div className="w-12 h-12 rounded-full bg-sky-500/20 border border-sky-400/30 flex items-center justify-center mx-auto">
                            <Webcam className="w-6 h-6 text-sky-300" />
                          </div>
                          <p className="text-xs sm:text-sm text-slate-100 leading-relaxed">
                            {webcamPreviewError}
                          </p>
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            <button
                              type="button"
                              onClick={requestIdleWebcamPreview}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer transition-colors"
                            >
                              <Webcam className="w-3.5 h-3.5" />
                              <span>Bật webcam / camera</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenSettings('webcam')}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer transition-colors"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                              <span>Cài đặt</span>
                            </button>
                          </div>
                        </div>
                      ) : idleWebcamStream ? (
                        <>
                          <video
                            ref={webcamPreviewVideoRef}
                            autoPlay
                            muted
                            playsInline
                            className={`w-full h-full object-cover ${
                              webcamConfig.mirrored ? '-scale-x-100' : ''
                            }`}
                          />
                          <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
                            <button
                              type="button"
                              onClick={handleToggleMic}
                              className={`pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold shadow-sm backdrop-blur-xs cursor-pointer transition-colors ${
                                audioConfig.micEnabled
                                  ? 'bg-sky-600/95 hover:bg-sky-700 text-white'
                                  : 'bg-slate-900/75 hover:bg-slate-900/90 text-white'
                              }`}
                            >
                              {audioConfig.micEnabled ? (
                                <Mic className="w-3.5 h-3.5" />
                              ) : (
                                <MicOff className="w-3.5 h-3.5" />
                              )}
                              <span>{audioConfig.micEnabled ? 'Mic bật' : 'Bật mic'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenSettings('webcam')}
                              className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/95 hover:bg-white text-slate-900 text-xs font-semibold shadow-sm cursor-pointer transition-colors"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5 text-sky-600" />
                              <span>Chỉnh webcam</span>
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="text-center space-y-2.5 p-4">
                          <Webcam className="w-7 h-7 text-slate-400 mx-auto" />
                          <p className="text-xs text-slate-300">Đang chuẩn bị camera...</p>
                          <button
                            type="button"
                            onClick={requestIdleWebcamPreview}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            <span>Bật webcam / camera</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {captureMode === 'screen' && (
                    <div className="relative aspect-video w-full rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
                      <div className="text-center space-y-3 max-w-sm">
                        <div className="w-12 h-12 rounded-2xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 flex items-center justify-center mx-auto">
                          <Monitor className="w-6 h-6 text-sky-600 dark:text-sky-400" />
                        </div>
                        <div className="space-y-1">
                          <p className="text-sm font-bold text-slate-900 dark:text-white">
                            Chế độ chỉ quay màn hình
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                            Màn hình hoặc cửa sổ sẽ được chọn ngay sau khi bạn bấm Bắt đầu quay.
                          </p>
                        </div>
                        <button
                          id="btn-enable-webcam-from-stage"
                          type="button"
                          onClick={() => onCaptureModeChange('screen-webcam')}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 hover:bg-sky-50 dark:hover:bg-sky-950/50 text-sky-700 dark:text-sky-300 text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <Webcam className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                          <span>Mở webcam / camera</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Two Quick Device Dropdowns right under the preview */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-0.5">
                    <div className="relative">
                      <label htmlFor="quick-camera-select" className="sr-only">
                        Chọn webcam / camera
                      </label>
                      <Webcam className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <select
                        id="quick-camera-select"
                        value={webcamConfig.deviceId}
                        disabled={opening}
                        onChange={(e) => handleCameraSelectChange(e.target.value)}
                        className="w-full appearance-none pl-9 pr-8 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:border-sky-500 hover:border-slate-300 dark:hover:border-slate-700 truncate cursor-pointer disabled:opacity-50"
                      >
                        <option value="">Camera mặc định</option>
                        {cameras.map((cam) => (
                          <option key={cam.deviceId} value={cam.deviceId}>
                            {cam.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-4 h-4 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>

                    <div className="relative">
                      <label htmlFor="quick-mic-select" className="sr-only">
                        Chọn micro
                      </label>
                      {audioConfig.micEnabled ? (
                        <Mic className="w-4 h-4 text-sky-600 dark:text-sky-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      ) : (
                        <MicOff className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      )}
                      <select
                        id="quick-mic-select"
                        value={audioConfig.micDeviceId}
                        disabled={opening}
                        onChange={(e) => handleMicSelectChange(e.target.value)}
                        className="w-full appearance-none pl-9 pr-8 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:border-sky-500 hover:border-slate-300 dark:hover:border-slate-700 truncate cursor-pointer disabled:opacity-50"
                      >
                        <option value="">Micro mặc định</option>
                        {microphones.map((mic) => (
                          <option key={mic.deviceId} value={mic.deviceId}>
                            {mic.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-4 h-4 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                  </div>

                  {/* Inline Mic Level Feedback (shown when mic is enabled) */}
                  {audioConfig.micEnabled && (idleMicStreamRef.current || micSilentWarning || micPermissionError) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                      {micPermissionError ? (
                        <button
                          type="button"
                          onClick={startIdleMicMonitor}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 dark:text-red-400 cursor-pointer"
                        >
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{micPermissionError} Thử lại</span>
                        </button>
                      ) : (
                        <>
                          <div className="flex items-center gap-2.5 flex-1 min-w-[140px]">
                            <span className="text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              Âm lượng micro
                            </span>
                            <div
                              className="flex-1 h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden max-w-[180px]"
                              title={`Mức âm lượng micro: ${idleMicLevel}%`}
                            >
                              <div
                                className={`h-full rounded-full transition-all duration-75 ${
                                  idleMicLevel > 70
                                    ? 'bg-red-500'
                                    : idleMicLevel > 5
                                    ? 'bg-sky-600'
                                    : 'bg-amber-500'
                                }`}
                                style={{ width: `${Math.max(4, idleMicLevel)}%` }}
                              />
                            </div>
                            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {idleMicLevel}%
                            </span>
                          </div>
                          {micSilentWarning && (
                            <button
                              type="button"
                              onClick={() => onOpenSettings('audio')}
                              className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap cursor-pointer"
                            >
                              Chưa nhận tiếng · Kiểm tra mic
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* RIGHT COLUMN: "Sẵn sàng ghi" Control Panel */}
              <aside className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm space-y-5">
                <div className="text-center lg:text-left space-y-1">
                  <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                    Sẵn sàng ghi
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Chọn chế độ ghi, thiết lập nhanh rồi bấm bắt đầu.
                  </p>
                </div>

                {/* Vertical Capture Mode List */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-sky-700 dark:text-sky-400">
                    Chế độ ghi
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="Chế độ ghi"
                    className="space-y-1.5"
                  >
                    {sourceOptions.map((opt) => {
                      const Icon = opt.icon;
                      const active = captureMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          id={`btn-source-${opt.id}`}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={opening}
                          onClick={() => {
                            setScreenCancelledError(null);
                            setGeneralError(null);
                            onCaptureModeChange(opt.id);
                          }}
                          className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                            active
                              ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-600 text-sky-900 dark:text-sky-100'
                              : 'bg-slate-50/70 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                active
                                  ? 'bg-sky-600 text-white'
                                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold leading-tight truncate">
                                {opt.label}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {opt.description}
                              </div>
                            </div>
                          </div>
                          {active && (
                            <Check className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Quick Toggle Switches */}
                <div className="space-y-3 pt-1 border-t border-slate-200 dark:border-slate-800">
                  {/* Micro */}
                  <div className="flex items-center justify-between gap-3 pt-3">
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        {audioConfig.micEnabled ? (
                          <Mic className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                        ) : (
                          <MicOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <span>Micro</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Thu giọng nói của bạn khi quay
                      </div>
                    </div>
                    <button
                      id="btn-toggle-mic"
                      type="button"
                      role="switch"
                      aria-checked={audioConfig.micEnabled}
                      aria-label="Bật hoặc tắt micro"
                      disabled={opening}
                      onClick={handleToggleMic}
                      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer disabled:opacity-50 ${
                        audioConfig.micEnabled ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm flex items-center justify-center transition-transform ${
                          audioConfig.micEnabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      >
                        {audioConfig.micEnabled && <Check className="w-3 h-3 text-sky-600" />}
                      </span>
                    </button>
                  </div>

                  {/* Âm thanh máy */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        {audioConfig.systemAudioEnabled && captureMode !== 'webcam' ? (
                          <Volume2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                        ) : (
                          <VolumeX className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <span>Âm thanh máy</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {captureMode === 'webcam'
                          ? 'Chỉ dùng khi quay màn hình'
                          : 'Thu âm phát ra từ máy tính'}
                      </div>
                    </div>
                    <button
                      id="btn-toggle-system-audio"
                      type="button"
                      role="switch"
                      aria-checked={audioConfig.systemAudioEnabled && captureMode !== 'webcam'}
                      aria-label="Bật hoặc tắt âm thanh máy"
                      disabled={opening || captureMode === 'webcam'}
                      onClick={() =>
                        onAudioConfigChange({
                          ...audioConfig,
                          systemAudioEnabled: !audioConfig.systemAudioEnabled,
                        })
                      }
                      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        audioConfig.systemAudioEnabled && captureMode !== 'webcam'
                          ? 'bg-sky-600'
                          : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm flex items-center justify-center transition-transform ${
                          audioConfig.systemAudioEnabled && captureMode !== 'webcam'
                            ? 'translate-x-5'
                            : 'translate-x-0'
                        }`}
                      >
                        {audioConfig.systemAudioEnabled && captureMode !== 'webcam' && (
                          <Check className="w-3 h-3 text-sky-600" />
                        )}
                      </span>
                    </button>
                  </div>

                  {/* Khử tiếng ồn */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200">
                        Khử tiếng ồn
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Giảm tạp âm nền từ micro
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={audioConfig.noiseSuppression}
                      aria-label="Bật hoặc tắt khử tiếng ồn"
                      disabled={opening}
                      onClick={() =>
                        onAudioConfigChange({
                          ...audioConfig,
                          noiseSuppression: !audioConfig.noiseSuppression,
                        })
                      }
                      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer disabled:opacity-50 ${
                        audioConfig.noiseSuppression ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm flex items-center justify-center transition-transform ${
                          audioConfig.noiseSuppression ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      >
                        {audioConfig.noiseSuppression && <Check className="w-3 h-3 text-sky-600" />}
                      </span>
                    </button>
                  </div>

                  {/* Đếm ngược trước khi quay */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200">
                        Đếm ngược trước khi quay
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {isCountdownEnabled
                          ? `Hiện đồng hồ ${videoConfig.countdownSeconds} giây trước khi ghi`
                          : 'Bắt đầu ghi ngay lập tức'}
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isCountdownEnabled}
                      aria-label="Bật hoặc tắt đếm ngược trước khi quay"
                      disabled={opening}
                      onClick={handleToggleCountdown}
                      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer disabled:opacity-50 ${
                        isCountdownEnabled ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm flex items-center justify-center transition-transform ${
                          isCountdownEnabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      >
                        {isCountdownEnabled && <Check className="w-3 h-3 text-sky-600" />}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Primary Action Button + Actual Format Line */}
                <div className="pt-2 space-y-3">
                  {screenCancelledError ? (
                    <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-center space-y-2.5">
                      <p className="text-xs font-medium text-amber-900 dark:text-amber-200">
                        {screenCancelledError}
                      </p>
                      <button
                        id="btn-retry-screen-picker"
                        type="button"
                        disabled={opening || !supported}
                        onClick={initiateRecording}
                        className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-sm transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw className="w-4 h-4" />
                        <span>Chọn lại màn hình</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      id="btn-start-recording-hero"
                      type="button"
                      disabled={opening || !supported}
                      onClick={initiateRecording}
                      className="w-full inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white font-bold text-base shadow-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                    >
                      <Circle className="w-4 h-4 fill-red-500 text-red-500 shrink-0" />
                      <span>{opening ? 'Đang chuẩn bị...' : 'Bắt đầu quay'}</span>
                    </button>
                  )}

                  {/* Honest Format · Resolution (incl. 2K/4K) · FPS · Thay đổi */}
                  <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                      {actualFormat} · {resolutionLabel} · {videoConfig.frameRate} fps
                    </span>
                    <span aria-hidden="true">·</span>
                    <button
                      id="btn-change-format-inline"
                      type="button"
                      onClick={() => onOpenSettings('video')}
                      className="font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      Thay đổi
                    </button>
                  </div>

                  {!supported && (
                    <p
                      role="alert"
                      className="text-xs text-red-600 dark:text-red-400 text-center"
                    >
                      Trình duyệt hiện tại không hỗ trợ quay màn hình. Hãy dùng Chrome, Edge hoặc Cốc Cốc trên máy tính qua HTTPS.
                    </p>
                  )}

                  {generalError && (
                    <div
                      role="alert"
                      className="flex items-center gap-2 text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-lg px-3.5 py-2"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{generalError}</span>
                    </div>
                  )}
                </div>
              </aside>
            </div>
          )}

          {/* RECORDING / PAUSED STAGE */}
          {(status === 'recording' || status === 'paused') && (
            <div className="space-y-5">
              {/* Compact Inline Control Bar right inside the page (always reachable at 150% zoom) */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <span
                    className={`w-3.5 h-3.5 rounded-full shrink-0 ${
                      status === 'paused' ? 'bg-amber-500' : 'bg-red-600 rec-pulse'
                    }`}
                  />
                  <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatDuration(elapsedSeconds)}
                  </span>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {activeSourceLabel}
                    {limitMinutes > 0 ? ` · Tự dừng sau ${limitMinutes} phút` : ''}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {streamResultRef.current?.micStream && (
                    <button
                      type="button"
                      onClick={toggleMicMute}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold whitespace-nowrap cursor-pointer ${
                        isMicMuted
                          ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {isMicMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-sky-600" />}
                      <span>{isMicMuted ? 'Mic tắt' : 'Mic bật'}</span>
                    </button>
                  )}

                  {captureMode !== 'webcam' && (
                    <button
                      id="btn-live-toggle-webcam"
                      type="button"
                      disabled={liveWebcamBusy}
                      onClick={toggleLiveWebcam}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                        isLiveWebcamActive
                          ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-600 text-sky-700 dark:text-sky-300'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Webcam className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      <span>
                        {liveWebcamBusy
                          ? 'Đang mở...'
                          : isLiveWebcamActive
                          ? 'Tắt webcam'
                          : 'Mở webcam'}
                      </span>
                    </button>
                  )}

                  {status === 'paused' ? (
                    <button
                      type="button"
                      onClick={resumeRecording}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Tiếp tục</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={pauseRecording}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>Tạm dừng</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={stopRecording}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>Dừng quay</span>
                  </button>
                </div>
              </div>

              {generalError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-lg px-3.5 py-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{generalError}</span>
                </div>
              )}

              {/* Video monitor with live drag-and-drop webcam overlay */}
              {captureMode !== 'webcam' && isLiveWebcamActive ? (
                <div className="space-y-2.5">
                  <WebcamStageOverlay
                    webcamConfig={webcamConfig}
                    webcamStream={liveWebcamStream}
                    webcamError={webcamPreviewError}
                    onChange={onWebcamConfigChange}
                    isRecordingStage
                    stageAspect={recordedCanvasAspect}
                    hasLiveCanvasBackground={showLivePreview}
                    stageHint="Kéo webcam để đổi vị trí · Kéo 4 góc để chỉnh kích thước trực tiếp"
                    backgroundSlot={
                      showLivePreview ? (
                        <video
                          ref={livePreviewVideoRef}
                          autoPlay
                          muted
                          playsInline
                          className="w-full h-full object-contain bg-slate-950"
                        />
                      ) : undefined
                    }
                    showToolbar
                  />

                  <div className="flex items-center justify-end gap-2">
                    {showLivePreview ? (
                      <button
                        type="button"
                        onClick={() => setShowLivePreview(false)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        <span>Ẩn màn hình xem trước</span>
                      </button>
                    ) : captureSurfaceType !== 'browser' ? (
                      <button
                        type="button"
                        onClick={() => setShowLivePreview(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Hiện màn hình xem trước</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-800 min-h-[220px] flex items-center justify-center">
                  <video
                    ref={livePreviewVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className={`w-full max-h-[55vh] object-contain ${
                      showLivePreview ? 'block' : 'hidden'
                    }`}
                  />

                  {!showLivePreview && (
                    <div className="p-6 text-center space-y-3 max-w-md">
                      <ShieldCheck className="w-7 h-7 text-sky-400 mx-auto" />
                      <p className="text-sm font-semibold text-white">
                        Đang ghi hình ở chế độ chống lặp gương
                      </p>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Hãy chuyển sang cửa sổ bạn cần quay. Bấm &quot;Mở webcam&quot; để kéo thả camera vào khung hình hoặc bấm Dừng quay khi hoàn tất.
                      </p>
                      {captureSurfaceType !== 'browser' && (
                        <button
                          type="button"
                          onClick={() => setShowLivePreview(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Hiện xem trước</span>
                        </button>
                      )}
                    </div>
                  )}

                  {showLivePreview && captureMode !== 'webcam' && (
                    <button
                      type="button"
                      onClick={() => setShowLivePreview(false)}
                      className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/75 hover:bg-black text-white text-xs font-semibold cursor-pointer"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>Ẩn xem trước</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
