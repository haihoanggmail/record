import React, { useState, useRef, useEffect } from 'react';
import {
  Video,
  Film,
  Settings,
  MoreHorizontal,
  Sun,
  Moon,
  HelpCircle,
  Keyboard,
} from 'lucide-react';
import { RecordingStatus, AppTheme } from '../types';

interface HeaderProps {
  status: RecordingStatus;
  savedCount: number;
  theme: AppTheme;
  onToggleTheme: () => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onOpenGuide: () => void;
  onOpenShortcuts: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  status = 'idle',
  savedCount = 0,
  theme = 'light',
  onToggleTheme,
  onOpenLibrary,
  onOpenSettings,
  onOpenGuide,
  onOpenShortcuts,
}) => {
  const isLight = theme === 'light';
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  return (
    <header className="border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md sticky top-0 z-40 transition-colors duration-200">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        {/* Left: Brand */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-sky-600 flex items-center justify-center text-white shrink-0">
            <Video className="w-4 h-4" />
          </div>
          <span className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            <span className="text-sky-600 dark:text-sky-400">HACHIHI</span> Record
          </span>
          {(status === 'recording' || status === 'paused') && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 dark:text-red-400 ml-2 whitespace-nowrap">
              <span
                className={`w-2 h-2 rounded-full ${
                  status === 'paused' ? 'bg-amber-500' : 'bg-red-600 rec-pulse'
                }`}
              />
              {status === 'paused' ? 'Tạm dừng' : 'Đang quay'}
            </span>
          )}
        </div>

        {/* Right: Bản ghi · Cài đặt · Menu ⋯ */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            id="btn-open-library"
            type="button"
            onClick={onOpenLibrary}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Film className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>Bản ghi</span>
            {savedCount > 0 && (
              <span className="text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                ({savedCount})
              </span>
            )}
          </button>

          <button
            id="btn-open-settings"
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Settings className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>Cài đặt</span>
          </button>

          {/* More Menu ⋯ */}
          <div className="relative" ref={menuRef}>
            <button
              id="btn-header-more"
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="Mở menu tùy chọn khác"
              onClick={() => setMenuOpen((prev) => !prev)}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 transition-colors cursor-pointer"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg py-1.5 z-50"
              >
                <button
                  id="btn-toggle-darkmode"
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    onToggleTheme();
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 text-left text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    {isLight ? (
                      <Moon className="w-4 h-4 text-slate-500" />
                    ) : (
                      <Sun className="w-4 h-4 text-amber-400" />
                    )}
                    <span>{isLight ? 'Giao diện tối' : 'Giao diện sáng'}</span>
                  </span>
                </button>

                <button
                  id="btn-open-guide"
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenGuide();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <HelpCircle className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span>Hướng dẫn</span>
                </button>

                <button
                  id="btn-open-shortcuts"
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenShortcuts();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <Keyboard className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span>Phím tắt</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
