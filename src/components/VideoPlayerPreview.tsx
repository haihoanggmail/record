import React, { useState, useRef, useEffect } from 'react';
import {
  Download,
  Scissors,
  Pencil,
  Check,
  RotateCcw,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Loader2,
} from 'lucide-react';
import {
  formatBytes,
  formatDuration,
  saveVideoToFile,
  saveFileToDirectoryHandle,
  generateDefaultRecordingName,
} from '../lib/fileSaver';
import { getDefaultDirectoryHandle, updateRecordingNameInDb } from '../lib/indexedDb';
import { resolveSaveDirectoryHandle, getAskBeforeSave } from '../lib/appSettings';
import { trimVideoBlob } from '../lib/videoTrimmer';
import { TrimRangeSlider } from './TrimRangeSlider';

interface VideoPlayerPreviewProps {
  blob: Blob;
  duration: number;
  initialName?: string;
  savedRecordingId?: string | null;
  sourceLabel?: string;
  onRecordAgain: () => void;
  onRefreshLibrary: () => void;
}

export const VideoPlayerPreview: React.FC<VideoPlayerPreviewProps> = ({
  blob,
  duration,
  initialName,
  savedRecordingId = null,
  sourceLabel,
  onRecordAgain,
  onRefreshLibrary,
}) => {
  const isMp4 = (blob.type || '').toLowerCase().includes('mp4');
  const formatExt: 'mp4' | 'webm' = isMp4 ? 'mp4' : 'webm';
  const formatLabel = isMp4 ? 'MP4' : 'WebM';

  const [videoUrl, setVideoUrl] = useState<string>('');
  const [fileName, setFileName] = useState<string>(
    () => initialName || generateDefaultRecordingName()
  );
  const [isRenaming, setIsRenaming] = useState<boolean>(false);
  const [draftName, setDraftName] = useState<string>(fileName);

  const [savingStatus, setSavingStatus] = useState<string | null>(null);
  const [isTrimming, setIsTrimming] = useState<boolean>(false);
  const [trimProgress, setTrimProgress] = useState<number>(0);

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [videoDuration, setVideoDuration] = useState<number>(duration || 0);
  const [isMuted, setIsMuted] = useState<boolean>(false);

  // Only show trim bar when user clicks "Cắt đầu/cuối"
  const [isTrimMode, setIsTrimMode] = useState<boolean>(false);
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(duration || 10);

  const videoRef = useRef<HTMLVideoElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const url = URL.createObjectURL(blob);
    setVideoUrl(url);

    // Auto-save to configured default folder if set
    const tryAutoSave = async () => {
      if (getAskBeforeSave()) return;
      try {
        const dirInfo = await getDefaultDirectoryHandle();
        if (dirInfo && dirInfo.handle) {
          const targetName = `${fileName}.${formatExt}`;
          const success = await saveFileToDirectoryHandle(dirInfo.handle, blob, targetName);
          if (success) {
            setSavingStatus(`Đã tự lưu vào thư mục ${dirInfo.name || 'mặc định'}/${targetName}`);
          }
        }
      } catch (err) {
        console.log('Auto save note:', err);
      }
    };

    tryAutoSave();

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [blob]);

  useEffect(() => {
    if (isRenaming) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [isRenaming]);

  const handleLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;

    if (v.duration && isFinite(v.duration)) {
      setVideoDuration(v.duration);
      setTrimEnd(v.duration);
      return;
    }

    const onTimeUpdate = () => {
      v.removeEventListener('timeupdate', onTimeUpdate);
      const fixedDuration = isFinite(v.duration) ? v.duration : duration || videoDuration;
      if (fixedDuration > 0) {
        setVideoDuration(fixedDuration);
        setTrimEnd(fixedDuration);
      }
      v.currentTime = 0;
    };
    v.addEventListener('timeupdate', onTimeUpdate);
    v.currentTime = Number.MAX_SAFE_INTEGER;
  };

  const handleTimeUpdate = () => {
    if (!videoRef.current) return;
    setCurrentTime(videoRef.current.currentTime);
    if (isTrimMode && videoRef.current.currentTime >= trimEnd) {
      videoRef.current.pause();
      videoRef.current.currentTime = trimStart;
      setIsPlaying(false);
    }
  };

  const togglePlay = () => {
    if (!videoRef.current) return;
    if (isPlaying) {
      videoRef.current.pause();
      setIsPlaying(false);
    } else {
      if (
        isTrimMode &&
        (videoRef.current.currentTime < trimStart || videoRef.current.currentTime >= trimEnd)
      ) {
        videoRef.current.currentTime = trimStart;
      }
      videoRef.current.play();
      setIsPlaying(true);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    if (videoRef.current) {
      videoRef.current.currentTime = time;
      setCurrentTime(time);
    }
  };

  const commitRename = async () => {
    const cleaned = draftName.trim().replace(/\.(mp4|webm)$/i, '');
    if (cleaned) {
      setFileName(cleaned);
      setDraftName(cleaned);
      if (savedRecordingId) {
        try {
          await updateRecordingNameInDb(savedRecordingId, cleaned);
          onRefreshLibrary();
        } catch (err) {
          console.warn('Could not sync renamed title to library:', err);
        }
      }
    } else {
      setDraftName(fileName);
    }
    setIsRenaming(false);
  };

  const getBlobToSave = async (): Promise<Blob> => {
    const isRealTrim = isTrimMode && (trimStart > 0.05 || trimEnd < videoDuration - 0.05);
    if (!isRealTrim) return blob;

    setIsTrimming(true);
    setTrimProgress(0);
    setSavingStatus('Đang cắt đoạn video đã chọn...');
    try {
      const trimmed = await trimVideoBlob(blob, trimStart, trimEnd, blob.type, (p) => {
        setTrimProgress(p);
        setSavingStatus(`Đang cắt video... ${p}%`);
      });
      return trimmed;
    } finally {
      setIsTrimming(false);
    }
  };

  const handleDownloadVideo = async () => {
    try {
      const blobToSave = await getBlobToSave();
      const targetExt: 'mp4' | 'webm' = blobToSave.type.toLowerCase().includes('mp4')
        ? 'mp4'
        : formatExt;
      const dirHandle = await resolveSaveDirectoryHandle();
      const res = await saveVideoToFile(blobToSave, fileName, targetExt, dirHandle);
      if (res.method === 'directory') {
        setSavingStatus(`Đã lưu vào ${res.folderName || 'thư mục mặc định'}/${res.fileName}`);
      } else {
        setSavingStatus(`Đã tải xuống ${res.fileName}`);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setSavingStatus('Đã hủy thao tác lưu.');
      } else {
        setSavingStatus(`Không thể tải file: ${err?.message || 'Lỗi không xác định'}`);
      }
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-6 shadow-sm space-y-5">
      {/* Top Info & Record New */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          {isRenaming ? (
            <div className="flex items-center gap-2 max-w-md">
              <input
                ref={renameInputRef}
                id="input-filename"
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename();
                  if (e.key === 'Escape') {
                    setDraftName(fileName);
                    setIsRenaming(false);
                  }
                }}
                className="flex-1 min-w-0 text-sm font-mono bg-white dark:bg-slate-950 border border-sky-500 text-slate-900 dark:text-white rounded-lg px-2.5 py-1.5 focus:outline-none"
                placeholder="Nhập tên file..."
              />
              <button
                type="button"
                onClick={commitRename}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Lưu tên</span>
              </button>
            </div>
          ) : (
            <div className="space-y-0.5">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate font-mono">
                {fileName}.{formatExt}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {formatLabel} · {formatDuration(videoDuration)} · {formatBytes(blob.size)}
                {sourceLabel ? ` · ${sourceLabel}` : ''} · Đã lưu trong Bản ghi
              </p>
            </div>
          )}
        </div>

        <button
          id="btn-record-again"
          type="button"
          onClick={onRecordAgain}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Quay video mới</span>
        </button>
      </div>

      {/* Video Player Preview */}
      <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950">
        <div className="relative aspect-video max-h-[55vh] mx-auto flex items-center justify-center">
          <video
            ref={videoRef}
            src={videoUrl}
            onLoadedMetadata={handleLoadedMetadata}
            onTimeUpdate={handleTimeUpdate}
            onEnded={() => setIsPlaying(false)}
            playsInline
            onClick={togglePlay}
            className="w-full h-full object-contain cursor-pointer"
          />

          {!isPlaying && (
            <button
              type="button"
              onClick={togglePlay}
              aria-label="Phát video xem trước"
              className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-sky-600/90 hover:bg-sky-600 text-white flex items-center justify-center shadow-lg transition-transform hover:scale-105 cursor-pointer"
            >
              <Play className="w-6 h-6 fill-white translate-x-0.5" />
            </button>
          )}
        </div>

        {/* Simple Player Scrubber */}
        <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center gap-3">
          <button
            id="btn-player-play-toggle"
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Tạm dừng' : 'Phát'}
            className="p-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
          </button>

          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {formatDuration(currentTime)}
          </span>

          <input
            id="slider-video-scrubber"
            type="range"
            min="0"
            max={videoDuration || 1}
            step="0.1"
            value={currentTime}
            onChange={handleSeek}
            aria-label="Tua video"
            className="flex-1 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer accent-sky-600"
          />

          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {formatDuration(videoDuration)}
          </span>

          <button
            id="btn-player-mute-toggle"
            type="button"
            onClick={() => {
              if (videoRef.current) {
                videoRef.current.muted = !isMuted;
                setIsMuted(!isMuted);
              }
            }}
            aria-label={isMuted ? 'Bật âm thanh' : 'Tắt âm thanh'}
            className="p-1.5 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {isMuted ? <VolumeX className="w-4 h-4 text-red-500" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Trim Slider — ONLY shown when user clicks "Cắt đầu/cuối" */}
      {isTrimMode && (
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Scissors className="w-3.5 h-3.5 text-sky-600" />
              <span>Kéo 2 đầu để chọn đoạn muốn giữ lại</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setTrimStart(0);
                setTrimEnd(videoDuration);
                setIsTrimMode(false);
              }}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              Hủy cắt
            </button>
          </div>
          <TrimRangeSlider
            duration={videoDuration}
            trimStart={trimStart}
            trimEnd={trimEnd}
            onStartChange={(val) => {
              setTrimStart(val);
              if (videoRef.current) videoRef.current.currentTime = val;
            }}
            onEndChange={(val) => {
              setTrimEnd(val);
              if (videoRef.current) videoRef.current.currentTime = val;
            }}
          />
        </div>
      )}

      {/* Primary Action Row: [Tải MP4 / Tải WebM] + [Cắt đầu/cuối] + [Đổi tên] */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          id="btn-preview-save-primary"
          type="button"
          onClick={handleDownloadVideo}
          disabled={isTrimming}
          className="flex-1 sm:flex-none min-w-[180px] inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white font-bold text-sm sm:text-base shadow-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
        >
          {isTrimming ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Download className="w-4 h-4" />
          )}
          <span>
            {isTrimming ? `Đang cắt... ${trimProgress}%` : `Tải ${formatLabel}`}
          </span>
        </button>

        <button
          id="btn-player-trim-toggle"
          type="button"
          onClick={() => setIsTrimMode((prev) => !prev)}
          className={`inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            isTrimMode
              ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-600 text-sky-700 dark:text-sky-300'
              : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <Scissors className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          <span>Cắt đầu/cuối</span>
        </button>

        <button
          id="btn-player-rename"
          type="button"
          onClick={() => setIsRenaming(true)}
          className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
        >
          <Pencil className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          <span>Đổi tên</span>
        </button>
      </div>

      {savingStatus && (
        <p role="status" className="text-xs font-medium text-sky-700 dark:text-sky-300">
          {savingStatus}
        </p>
      )}
    </div>
  );
};
