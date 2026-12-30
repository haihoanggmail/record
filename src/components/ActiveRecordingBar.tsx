import React from 'react';
import { Play, Pause, Square, Mic, MicOff } from 'lucide-react';
import { formatDuration } from '../lib/fileSaver';

interface ActiveRecordingBarProps {
  micAvailable: boolean;
  isPaused: boolean;
  elapsedSeconds: number;
  isMicMuted: boolean;
  onToggleMicMute: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}

export const ActiveRecordingBar: React.FC<ActiveRecordingBarProps> = ({
  micAvailable,
  isPaused,
  elapsedSeconds,
  isMicMuted,
  onToggleMicMute,
  onPause,
  onResume,
  onStop,
}) => {
  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-xl">
      <div className="bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 backdrop-blur-md rounded-2xl px-3.5 py-2.5 shadow-xl flex flex-wrap items-center justify-between gap-2.5 text-slate-900 dark:text-white">
        {/* 🔴 Thời gian */}
        <div className="flex items-center gap-2.5 shrink-0">
          <span
            className={`w-3 h-3 rounded-full shrink-0 ${
              isPaused ? 'bg-amber-500' : 'bg-red-600 rec-pulse'
            }`}
            aria-hidden="true"
          />
          <span className="font-mono font-bold text-base sm:text-lg tabular-nums tracking-tight">
            {formatDuration(elapsedSeconds)}
          </span>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isPaused ? 'Tạm dừng' : 'Đang quay'}
          </span>
        </div>

        {/* Trạng thái mic · Tạm dừng/Tiếp tục · Dừng quay */}
        <div className="flex items-center gap-2 flex-wrap">
          {micAvailable ? (
            <button
              id="btn-active-mic-toggle"
              type="button"
              onClick={onToggleMicMute}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isMicMuted
                  ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                  : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
              title={isMicMuted ? 'Bật lại Micro' : 'Tắt tiếng Micro'}
            >
              {isMicMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />}
              <span>{isMicMuted ? 'Mic tắt' : 'Mic bật'}</span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
              <MicOff className="w-3.5 h-3.5" />
              <span>Không mic</span>
            </span>
          )}

          {isPaused ? (
            <button
              id="btn-active-resume"
              type="button"
              onClick={onResume}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Tiếp tục</span>
            </button>
          ) : (
            <button
              id="btn-active-pause"
              type="button"
              onClick={onPause}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Tạm dừng</span>
            </button>
          )}

          <button
            id="btn-active-stop"
            type="button"
            onClick={onStop}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Dừng quay</span>
          </button>
        </div>
      </div>
    </div>
  );
};
