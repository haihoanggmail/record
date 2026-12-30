import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  Film,
  Download,
  Trash2,
  Play,
  Pencil,
  Check,
  MoreHorizontal,
  Scissors,
  Loader2,
  FileVideo,
} from 'lucide-react';
import { StoredRecording } from '../types';
import { formatBytes, formatDuration, formatDateTime, saveVideoToFile } from '../lib/fileSaver';
import { trimVideoBlob } from '../lib/videoTrimmer';
import { resolveSaveDirectoryHandle } from '../lib/appSettings';
import { TrimRangeSlider } from './TrimRangeSlider';

interface RecordingsLibraryModalProps {
  recordings: StoredRecording[];
  onClose: () => void;
  onDelete: (id: string) => Promise<void>;
  onRename: (id: string, newName: string) => Promise<void>;
  onClearAll: () => Promise<void>;
}

export const RecordingsLibraryModal: React.FC<RecordingsLibraryModalProps> = ({
  recordings,
  onClose,
  onDelete,
  onRename,
  onClearAll,
}) => {
  const [activePlayback, setActivePlayback] = useState<{
    url: string;
    name: string;
    blob: Blob;
    mimeType: string;
  } | null>(null);
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState('new');
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string>('');
  const [confirmClear, setConfirmClear] = useState<boolean>(false);

  // Playback trim state
  const playbackVideoRef = useRef<HTMLVideoElement>(null);
  const [isTrimMode, setIsTrimMode] = useState<boolean>(false);
  const [playbackDuration, setPlaybackDuration] = useState<number>(0);
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(0);
  const [isTrimming, setIsTrimming] = useState<boolean>(false);
  const [trimProgress, setTrimProgress] = useState<number>(0);
  const [trimStatus, setTrimStatus] = useState<string | null>(null);

  useEffect(() => {
    const closeMenus = () => setOpenMenuId(null);
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openMenuId) setOpenMenuId(null);
        else onClose();
      }
    };
    window.addEventListener('click', closeMenus);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('click', closeMenus);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [openMenuId, onClose]);

  const normalize = (value: string) =>
    value
      .toLocaleLowerCase('vi')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd');

  const visible = recordings
    .filter((rec) => normalize(rec.name).includes(normalize(query.trim())))
    .sort((a, b) =>
      order === 'size'
        ? b.size - a.size
        : order === 'name'
        ? a.name.localeCompare(b.name, 'vi')
        : b.createdAt - a.createdAt
    );

  const handleStartRename = (rec: StoredRecording) => {
    setEditingId(rec.id);
    setEditingName(rec.name);
    setOpenMenuId(null);
  };

  const handleSaveRename = async (id: string) => {
    const cleaned = editingName.trim().replace(/\.(mp4|webm)$/i, '');
    if (cleaned) {
      await onRename(id, cleaned);
    }
    setEditingId(null);
  };

  const handlePlayVideo = (rec: StoredRecording) => {
    if (activePlayback) URL.revokeObjectURL(activePlayback.url);
    const url = URL.createObjectURL(rec.blob);
    setActivePlayback({
      url,
      name: rec.name,
      blob: rec.blob,
      mimeType: rec.mimeType || rec.blob.type || 'video/webm',
    });
    setIsTrimMode(false);
    setPlaybackDuration(rec.duration || 0);
    setTrimStart(0);
    setTrimEnd(rec.duration || 0);
    setTrimStatus(null);
  };

  const handleClosePlayback = () => {
    if (activePlayback) URL.revokeObjectURL(activePlayback.url);
    setActivePlayback(null);
    setIsTrimMode(false);
  };

  const handlePlaybackLoadedMetadata = () => {
    const v = playbackVideoRef.current;
    if (!v) return;
    if (v.duration && isFinite(v.duration)) {
      setPlaybackDuration(v.duration);
      setTrimEnd(v.duration);
      return;
    }
    const onTimeUpdate = () => {
      v.removeEventListener('timeupdate', onTimeUpdate);
      const fixedDuration = isFinite(v.duration) ? v.duration : playbackDuration;
      if (fixedDuration > 0) {
        setPlaybackDuration(fixedDuration);
        setTrimEnd(fixedDuration);
      }
      v.currentTime = 0;
    };
    v.addEventListener('timeupdate', onTimeUpdate);
    v.currentTime = Number.MAX_SAFE_INTEGER;
  };

  const handleDownloadToPc = async (rec: StoredRecording) => {
    try {
      const dirHandle = await resolveSaveDirectoryHandle();
      const isMp4 = (rec.mimeType || rec.blob.type || '').toLowerCase().includes('mp4');
      await saveVideoToFile(rec.blob, rec.name, isMp4 ? 'mp4' : 'webm', dirHandle);
    } catch (err) {
      console.warn('Save failed:', err);
    }
  };

  const handleTrimAndDownload = async () => {
    if (!activePlayback) return;
    setIsTrimming(true);
    setTrimProgress(0);
    setTrimStatus('Đang cắt video...');
    try {
      const trimmedBlob = await trimVideoBlob(
        activePlayback.blob,
        trimStart,
        trimEnd,
        activePlayback.mimeType,
        (p) => {
          setTrimProgress(p);
          setTrimStatus(`Đang cắt video... ${p}%`);
        }
      );
      const isMp4 = (trimmedBlob.type || activePlayback.mimeType).toLowerCase().includes('mp4');
      await saveVideoToFile(
        trimmedBlob,
        `${activePlayback.name}_cat`,
        isMp4 ? 'mp4' : 'webm',
        await resolveSaveDirectoryHandle()
      );
      setTrimStatus('Đã cắt và tải video về máy.');
      setTimeout(() => setTrimStatus(null), 4000);
    } catch (err: any) {
      setTrimStatus(`Lỗi khi cắt video: ${err?.message || 'Không xác định'}`);
      setTimeout(() => setTrimStatus(null), 4000);
    } finally {
      setIsTrimming(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0">
              <Film className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Bản ghi</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Lưu trên thiết bị này · {recordings.length} video
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {recordings.length > 0 && !confirmClear && (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline px-2 py-1 cursor-pointer"
              >
                Xóa tất cả
              </button>
            )}
            {confirmClear && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await onClearAll();
                    setConfirmClear(false);
                  }}
                  className="text-xs font-semibold px-2.5 py-1 rounded-md bg-red-600 text-white cursor-pointer"
                >
                  Xác nhận xóa
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="text-xs font-medium px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Hủy
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng danh sách bản ghi"
              className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Active Playback Area */}
        {activePlayback && (
          <div className="p-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate font-mono">
                {activePlayback.name}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsTrimMode((v) => !v)}
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                    isTrimMode
                      ? 'bg-sky-600 border-sky-600 text-white'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>Cắt đầu/cuối</span>
                </button>
                <button
                  type="button"
                  onClick={handleClosePlayback}
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer"
                >
                  Đóng phát
                </button>
              </div>
            </div>

            <video
              ref={playbackVideoRef}
              src={activePlayback.url}
              controls
              autoPlay
              onLoadedMetadata={handlePlaybackLoadedMetadata}
              className="w-full max-h-[320px] bg-black rounded-xl object-contain"
            />

            {isTrimMode && playbackDuration > 0 && (
              <div className="p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
                <TrimRangeSlider
                  duration={playbackDuration}
                  trimStart={trimStart}
                  trimEnd={trimEnd}
                  onStartChange={(val) => {
                    setTrimStart(val);
                    if (playbackVideoRef.current) playbackVideoRef.current.currentTime = val;
                  }}
                  onEndChange={(val) => {
                    setTrimEnd(val);
                    if (playbackVideoRef.current) playbackVideoRef.current.currentTime = val;
                  }}
                />
                <button
                  type="button"
                  onClick={handleTrimAndDownload}
                  disabled={isTrimming}
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {isTrimming ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{isTrimming ? `Đang cắt... ${trimProgress}%` : 'Cắt và tải đoạn này'}</span>
                </button>
                {trimStatus && (
                  <p className="text-xs text-center font-medium text-sky-700 dark:text-sky-300">
                    {trimStatus}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* List Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {recordings.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                aria-label="Tìm bản ghi"
                placeholder="Tìm theo tên video..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="flex-1 min-w-[180px] text-xs sm:text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-sky-500"
              />
              <select
                aria-label="Sắp xếp bản ghi"
                value={order}
                onChange={(e) => setOrder(e.target.value)}
                className="text-xs sm:text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-sky-500 cursor-pointer"
              >
                <option value="new">Mới nhất</option>
                <option value="name">Tên A–Z</option>
                <option value="size">Dung lượng lớn nhất</option>
              </select>
            </div>
          )}

          {recordings.length > 0 && !visible.length && (
            <p role="status" className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
              Không tìm thấy bản ghi phù hợp.
            </p>
          )}

          {recordings.length === 0 ? (
            <div className="text-center py-14 space-y-2.5">
              <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
                <FileVideo className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                Chưa có bản ghi nào trên thiết bị này
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                Sau khi quay xong, video sẽ tự động xuất hiện tại đây để bạn xem lại hoặc tải về bất cứ lúc nào.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-visible">
              {visible.map((rec) => {
                const isMp4 = (rec.mimeType || rec.blob.type || '').toLowerCase().includes('mp4');
                const extLabel = isMp4 ? 'MP4' : 'WebM';
                return (
                  <div
                    key={rec.id}
                    className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      {editingId === rec.id ? (
                        <div className="flex items-center gap-1.5 max-w-sm">
                          <input
                            type="text"
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSaveRename(rec.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            className="w-full text-xs sm:text-sm font-mono bg-white dark:bg-slate-950 border border-sky-500 text-slate-900 dark:text-white rounded-md px-2 py-1 focus:outline-none"
                            autoFocus
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveRename(rec.id)}
                            className="p-1.5 rounded-md bg-sky-600 text-white cursor-pointer"
                            aria-label="Lưu tên mới"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="font-mono text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {rec.name}.{isMp4 ? 'mp4' : 'webm'}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>{formatDateTime(rec.createdAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatDuration(rec.duration)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(rec.size)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{extLabel}</span>
                      </div>
                    </div>

                    {/* Actions: Xem · Tải · Menu ⋯ */}
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handlePlayVideo(rec)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>Xem</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDownloadToPc(rec)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Tải {extLabel}</span>
                      </button>

                      {/* Menu ⋯ (Đổi tên / Xóa) */}
                      <div className="relative" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          aria-haspopup="menu"
                          aria-expanded={openMenuId === rec.id}
                          aria-label={`Tùy chọn cho ${rec.name}`}
                          onClick={() =>
                            setOpenMenuId((prev) => (prev === rec.id ? null : rec.id))
                          }
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>

                        {openMenuId === rec.id && (
                          <div
                            role="menu"
                            className="absolute right-0 mt-1.5 w-36 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg py-1 z-30"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => handleStartRename(rec)}
                              className="w-full flex items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                              <span>Đổi tên</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                onDelete(rec.id);
                              }}
                              className="w-full flex items-center gap-2 px-3 py-2 text-left text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Xóa</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
