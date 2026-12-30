import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Film,
  Mic,
  Webcam,
  FolderDown,
  Volume2,
  FlipHorizontal,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  AudioConfig,
  DefaultDirectoryInfo,
  MediaDeviceInfoOption,
  VideoConfig,
  VideoFrameRate,
  VideoOutputFormat,
  VideoResolution,
  WebcamConfig,
  WebcamPosition,
  WebcamShape,
  WebcamSize,
} from '../types';
import {
  getScreenPixelDimensions,
  getSupportedOutputFormats,
  isMp4Supported,
} from '../lib/streamComposer';
import { getAskBeforeSave, setAskBeforeSave } from '../lib/appSettings';
import {
  clampWebcamRect,
  computePresetPosition,
  getPresetWidthRatio,
  getWebcamHeightRatio,
  nearestCornerPosition,
  resolveWebcamRect,
} from '../lib/webcamLayout';

interface SettingsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  videoConfig: VideoConfig;
  onVideoChange: (cfg: VideoConfig) => void;
  audioConfig: AudioConfig;
  onAudioChange: (cfg: AudioConfig) => void;
  webcamConfig: WebcamConfig;
  onWebcamChange: (cfg: WebcamConfig) => void;
  limitMinutes: number;
  onLimitMinutesChange: (minutes: number) => void;
  microphones: MediaDeviceInfoOption[];
  cameras: MediaDeviceInfoOption[];
  onRefreshDevices: () => Promise<void>;
  defaultDirectory: DefaultDirectoryInfo;
  onSelectDefaultDirectory: () => Promise<void>;
  onClearDefaultDirectory: () => Promise<void>;
  disabled?: boolean;
  focusSection?: 'video' | 'audio' | 'webcam' | null;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  isOpen,
  onClose,
  videoConfig,
  onVideoChange,
  audioConfig,
  onAudioChange,
  webcamConfig,
  onWebcamChange,
  limitMinutes,
  onLimitMinutesChange,
  microphones,
  cameras,
  onRefreshDevices,
  defaultDirectory,
  onSelectDefaultDirectory,
  onClearDefaultDirectory,
  disabled = false,
  focusSection = null,
}) => {
  const [askBeforeSave, setAskBeforeSaveState] = useState<boolean>(() => getAskBeforeSave());
  const [isTestingMic, setIsTestingMic] = useState(false);
  const [micTestLevel, setMicTestLevel] = useState(0);
  const [micTestError, setMicTestError] = useState<string | null>(null);
  const [micNoSignalHint, setMicNoSignalHint] = useState(false);

  const testStreamRef = useRef<MediaStream | null>(null);
  const testCtxRef = useRef<AudioContext | null>(null);
  const testTimerRef = useRef<number | null>(null);
  const silenceSinceRef = useRef<number>(0);

  const videoSectionRef = useRef<HTMLElement>(null);
  const audioSectionRef = useRef<HTMLElement>(null);
  const webcamSectionRef = useRef<HTMLElement>(null);

  const outputFormats = getSupportedOutputFormats();
  const mp4Available = isMp4Supported();
  const screenDims = getScreenPixelDimensions();

  const stopMicTest = () => {
    if (testTimerRef.current) {
      window.clearInterval(testTimerRef.current);
      testTimerRef.current = null;
    }
    if (testStreamRef.current) {
      testStreamRef.current.getTracks().forEach((t) => t.stop());
      testStreamRef.current = null;
    }
    if (testCtxRef.current && testCtxRef.current.state !== 'closed') {
      testCtxRef.current.close().catch(() => {});
      testCtxRef.current = null;
    }
    setIsTestingMic(false);
    setMicTestLevel(0);
    setMicNoSignalHint(false);
  };

  const startMicTest = async () => {
    stopMicTest();
    setMicTestError(null);
    setMicNoSignalHint(false);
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
      testStreamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      testCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      silenceSinceRef.current = Date.now();
      setIsTestingMic(true);

      // Refresh devices after permission granted so real labels appear
      onRefreshDevices().catch(() => {});

      testTimerRef.current = window.setInterval(() => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / data.length;
        const pct = Math.min(100, Math.round((avg / 255) * 100 * 1.8));
        setMicTestLevel(pct);
        if (pct > 3) {
          silenceSinceRef.current = Date.now();
          setMicNoSignalHint(false);
        } else if (Date.now() - silenceSinceRef.current > 2500) {
          setMicNoSignalHint(true);
        }
      }, 75);
    } catch (err: any) {
      setMicTestError(
        err?.name === 'NotAllowedError'
          ? 'Trình duyệt chưa được cấp quyền truy cập micro.'
          : 'Không thể mở micro để thử tiếng.'
      );
      stopMicTest();
    }
  };

  useEffect(() => {
    if (!isOpen) {
      stopMicTest();
      return;
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !focusSection) return;
    const map = {
      video: videoSectionRef,
      audio: audioSectionRef,
      webcam: webcamSectionRef,
    };
    const target = map[focusSection]?.current;
    if (target) {
      setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
    }
  }, [isOpen, focusSection]);

  useEffect(() => {
    return () => stopMicTest();
  }, []);

  if (!isOpen) return null;

  const resolutions: { id: VideoResolution; label: string }[] = [
    { id: '720p', label: '720p HD' },
    { id: '1080p', label: '1080p Full HD' },
    { id: '2k', label: '2K (1440p)' },
    { id: '4k', label: '4K (2160p)' },
    { id: 'original', label: 'Gốc màn hình' },
  ];

  const frameRates: { id: VideoFrameRate; label: string }[] = [
    { id: 30, label: '30 fps' },
    { id: 60, label: '60 fps' },
  ];

  const positions: { id: WebcamPosition; label: string }[] = [
    { id: 'top-left', label: 'Trên - Trái' },
    { id: 'top-right', label: 'Trên - Phải' },
    { id: 'bottom-left', label: 'Dưới - Trái' },
    { id: 'bottom-right', label: 'Dưới - Phải' },
  ];

  const sizes: { id: WebcamSize; label: string }[] = [
    { id: 'small', label: 'Nhỏ' },
    { id: 'medium', label: 'Vừa' },
    { id: 'large', label: 'Lớn' },
  ];

  const shapes: { id: WebcamShape; label: string }[] = [
    { id: 'circle', label: 'Tròn' },
    { id: 'rounded', label: 'Bo góc' },
    { id: 'square', label: 'Vuông' },
  ];

  const handleToggleAskBeforeSave = () => {
    const next = !askBeforeSave;
    setAskBeforeSaveState(next);
    setAskBeforeSave(next);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex justify-end"
      onClick={onClose}
    >
      <aside
        aria-label="Bảng cài đặt quay"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col shadow-2xl"
      >
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Cài đặt</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tự động ghi nhớ trên thiết bị này cho lần quay sau
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cài đặt"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {disabled && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
              Đang trong quá trình ghi hình. Kết thúc bản quay để thay đổi cài đặt video/webcam.
            </div>
          )}

          {/* 1. NHÓM VIDEO */}
          <section ref={videoSectionRef} className="space-y-4">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Film className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <h3>Video</h3>
            </div>

            {/* Định dạng */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                Định dạng xuất file
              </label>
              <div className="grid grid-cols-2 gap-2">
                {outputFormats.map((fmt) => {
                  const active = videoConfig.outputFormat === fmt.id;
                  return (
                    <button
                      key={fmt.id}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        onVideoChange({ ...videoConfig, outputFormat: fmt.id as VideoOutputFormat })
                      }
                      className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-600 text-sky-900 dark:text-sky-200'
                          : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-sm font-bold">{fmt.label}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        {fmt.description}
                      </div>
                    </button>
                  );
                })}
              </div>
              {!mp4Available && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Trình duyệt này chỉ hỗ trợ ghi trực tiếp định dạng WebM.
                </p>
              )}
            </div>

            {/* Độ phân giải */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                Độ phân giải
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {resolutions.map((res) => {
                  const active = videoConfig.resolution === res.id;
                  return (
                    <button
                      key={res.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => onVideoChange({ ...videoConfig, resolution: res.id })}
                      className={`px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                        active
                          ? 'bg-sky-600 border-sky-600 text-white'
                          : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      {res.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Màn hình hiện tại: <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">{screenDims.width}×{screenDims.height}</span>. Chọn 2K hoặc 4K giúp video nét hơn trên màn hình độ phân giải cao (dung lượng file lớn hơn và phụ thuộc thiết bị).
              </p>
            </div>

            {/* Tốc độ khung hình */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                Tốc độ khung hình (FPS)
              </label>
              <div className="grid grid-cols-2 gap-2">
                {frameRates.map((fr) => {
                  const active = videoConfig.frameRate === fr.id;
                  return (
                    <button
                      key={fr.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => onVideoChange({ ...videoConfig, frameRate: fr.id })}
                      className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'bg-sky-600 border-sky-600 text-white'
                          : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      {fr.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Đếm ngược & Tự dừng */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="drawer-countdown"
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-400"
                >
                  Đếm ngược
                </label>
                <select
                  id="drawer-countdown"
                  value={videoConfig.countdownSeconds}
                  disabled={disabled}
                  onChange={(e) =>
                    onVideoChange({ ...videoConfig, countdownSeconds: Number(e.target.value) })
                  }
                  className="w-full text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 rounded-lg px-2.5 py-2 focus:outline-none focus:border-sky-500 cursor-pointer"
                >
                  <option value={0}>Không (0 giây)</option>
                  <option value={3}>3 giây</option>
                  <option value={5}>5 giây</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="drawer-limit"
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-400"
                >
                  Tự dừng sau
                </label>
                <select
                  id="drawer-limit"
                  value={limitMinutes}
                  disabled={disabled}
                  onChange={(e) => onLimitMinutesChange(Number(e.target.value))}
                  className="w-full text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 rounded-lg px-2.5 py-2 focus:outline-none focus:border-sky-500 cursor-pointer"
                >
                  <option value={0}>Không giới hạn</option>
                  <option value={5}>5 phút</option>
                  <option value={15}>15 phút</option>
                  <option value={30}>30 phút</option>
                  <option value={60}>60 phút</option>
                </select>
              </div>
            </div>
          </section>

          <hr className="border-slate-200 dark:border-slate-800" />

          {/* 2. NHÓM ÂM THANH */}
          <section ref={audioSectionRef} className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <Mic className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <h3>Âm thanh</h3>
              </div>
              <button
                type="button"
                onClick={() => onRefreshDevices()}
                className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Làm mới thiết bị</span>
              </button>
            </div>

            {/* Chọn Micro */}
            <div className="space-y-1.5">
              <label
                htmlFor="drawer-mic-select"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-400"
              >
                Chọn Micro
              </label>
              <select
                id="drawer-mic-select"
                value={audioConfig.micDeviceId}
                disabled={disabled}
                onChange={(e) => {
                  onAudioChange({ ...audioConfig, micDeviceId: e.target.value });
                  if (isTestingMic) stopMicTest();
                }}
                className="w-full text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 rounded-lg px-2.5 py-2 focus:outline-none focus:border-sky-500 cursor-pointer"
              >
                <option value="">Micro mặc định của hệ thống</option>
                {microphones.map((m) => (
                  <option key={m.deviceId} value={m.deviceId}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Thử tiếng Micro */}
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>Thử tiếng Micro</span>
                </span>
                <button
                  id="btn-drawer-test-mic"
                  type="button"
                  onClick={isTestingMic ? stopMicTest : startMicTest}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    isTestingMic
                      ? 'bg-red-600 hover:bg-red-700 text-white'
                      : 'bg-sky-600 hover:bg-sky-700 text-white'
                  }`}
                >
                  {isTestingMic ? 'Dừng thử' : 'Thử micro'}
                </button>
              </div>

              <div className="flex items-center gap-2.5">
                <div className="flex-1 h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-75 rounded-full ${
                      micTestLevel > 70
                        ? 'bg-red-500'
                        : micTestLevel > 15
                        ? 'bg-sky-600'
                        : 'bg-slate-400'
                    }`}
                    style={{ width: `${micTestLevel}%` }}
                  />
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 w-9 text-right">
                  {micTestLevel}%
                </span>
              </div>

              {micTestError && (
                <p className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{micTestError}</span>
                </p>
              )}

              {isTestingMic && micNoSignalHint && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Chưa nhận thấy âm thanh. Hãy nói thử hoặc chọn lại đúng micro ở trên.
                </p>
              )}
            </div>

            {/* Lọc nhiễu & Khử vang */}
            <div className="flex items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={audioConfig.noiseSuppression}
                  disabled={disabled}
                  onChange={(e) =>
                    onAudioChange({ ...audioConfig, noiseSuppression: e.target.checked })
                  }
                  className="w-4 h-4 rounded text-sky-600 focus:ring-sky-500"
                />
                <span>Lọc tiếng ồn</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={audioConfig.echoCancellation}
                  disabled={disabled}
                  onChange={(e) =>
                    onAudioChange({ ...audioConfig, echoCancellation: e.target.checked })
                  }
                  className="w-4 h-4 rounded text-sky-600 focus:ring-sky-500"
                />
                <span>Khử tiếng vang</span>
              </label>
            </div>
          </section>

          <hr className="border-slate-200 dark:border-slate-800" />

          {/* 3. NHÓM WEBCAM */}
          <section ref={webcamSectionRef} className="space-y-4">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Webcam className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <h3>Webcam</h3>
            </div>

            {/* Chọn Camera */}
            <div className="space-y-1.5">
              <label
                htmlFor="drawer-camera-select"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-400"
              >
                Chọn Camera
              </label>
              <select
                id="drawer-camera-select"
                value={webcamConfig.deviceId}
                disabled={disabled}
                onChange={(e) => onWebcamChange({ ...webcamConfig, deviceId: e.target.value })}
                className="w-full text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 rounded-lg px-2.5 py-2 focus:outline-none focus:border-sky-500 cursor-pointer"
              >
                <option value="">Camera mặc định</option>
                {cameras.map((cam) => (
                  <option key={cam.deviceId} value={cam.deviceId}>
                    {cam.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Kích thước */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                Kích thước khung webcam (khi quay màn hình + webcam)
              </label>
              <div className="grid grid-cols-3 gap-2">
                {sizes.map((sz) => {
                  const active = webcamConfig.size === sz.id;
                  return (
                    <button
                      key={sz.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        const nextW = getPresetWidthRatio(sz.id);
                        const cur = resolveWebcamRect(webcamConfig);
                        const clamped = clampWebcamRect(cur.x, cur.y, nextW, webcamConfig.shape);
                        onWebcamChange({
                          ...webcamConfig,
                          size: sz.id,
                          widthRatio: clamped.widthRatio,
                          x: clamped.x,
                          y: clamped.y,
                          position: nearestCornerPosition(clamped),
                        });
                      }}
                      className={`px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'bg-sky-600 border-sky-600 text-white'
                          : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      {sz.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Vị trí góc */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                Vị trí trên màn hình (có thể kéo thả trực tiếp trên khung quay)
              </label>
              <div className="grid grid-cols-2 gap-2">
                {positions.map((pos) => {
                  const active = webcamConfig.position === pos.id;
                  return (
                    <button
                      key={pos.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        const cur = resolveWebcamRect(webcamConfig);
                        const h = getWebcamHeightRatio(cur.widthRatio, webcamConfig.shape);
                        const coords = computePresetPosition(pos.id, cur.widthRatio, h);
                        const clamped = clampWebcamRect(coords.x, coords.y, cur.widthRatio, webcamConfig.shape);
                        onWebcamChange({
                          ...webcamConfig,
                          position: pos.id,
                          x: clamped.x,
                          y: clamped.y,
                          widthRatio: clamped.widthRatio,
                        });
                      }}
                      className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'bg-sky-600 border-sky-600 text-white'
                          : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      {pos.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Khung hình & Lật gương */}
            <div className="space-y-2.5">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                Kiểu khung hình
              </label>
              <div className="grid grid-cols-3 gap-2">
                {shapes.map((sh) => {
                  const active = webcamConfig.shape === sh.id;
                  return (
                    <button
                      key={sh.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        const cur = resolveWebcamRect(webcamConfig);
                        const clamped = clampWebcamRect(cur.x, cur.y, cur.widthRatio, sh.id);
                        onWebcamChange({
                          ...webcamConfig,
                          shape: sh.id,
                          x: clamped.x,
                          y: clamped.y,
                          widthRatio: clamped.widthRatio,
                          position: nearestCornerPosition(clamped),
                        });
                      }}
                      className={`px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'bg-sky-600 border-sky-600 text-white'
                          : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      {sh.label}
                    </button>
                  );
                })}
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={webcamConfig.mirrored}
                  disabled={disabled}
                  onChange={(e) => onWebcamChange({ ...webcamConfig, mirrored: e.target.checked })}
                  className="w-4 h-4 rounded text-sky-600"
                />
                <FlipHorizontal className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>Lật gương camera (Mirror)</span>
              </label>
            </div>
          </section>

          <hr className="border-slate-200 dark:border-slate-800" />

          {/* 4. THƯ MỤC TỰ LƯU (tiện ích HACHIHI) */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <FolderDown className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <h3>Thư mục tự lưu</h3>
            </div>

            {defaultDirectory.name ? (
              <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span className="text-xs font-semibold text-sky-900 dark:text-sky-200 truncate">
                    {defaultDirectory.name}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={onSelectDefaultDirectory}
                    className="text-xs font-semibold text-sky-700 dark:text-sky-300 hover:underline px-2 py-1 cursor-pointer"
                  >
                    Đổi
                  </button>
                  <button
                    type="button"
                    onClick={onClearDefaultDirectory}
                    className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline px-1.5 py-1 cursor-pointer"
                  >
                    Bỏ
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={onSelectDefaultDirectory}
                className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                <FolderDown className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <span>Chọn thư mục tự động lưu video</span>
              </button>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={askBeforeSave}
                onChange={handleToggleAskBeforeSave}
                className="w-4 h-4 rounded text-sky-600"
              />
              <span>Luôn hỏi lại nơi lưu khi bấm tải video</span>
            </label>
          </section>
        </div>

        {/* Drawer Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
          >
            Xong
          </button>
        </div>
      </aside>
    </div>
  );
};
