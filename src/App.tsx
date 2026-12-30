/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Header } from './components/Header';
import { RecorderStudio } from './components/RecorderStudio';
import { RecordingsLibraryModal } from './components/RecordingsLibraryModal';
import { SettingsDrawer } from './components/SettingsDrawer';
import { GuideModal } from './components/GuideModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import {
  StoredRecording,
  AppTheme,
  RecordingStatus,
  DefaultDirectoryInfo,
  CaptureSourceMode,
  VideoConfig,
  AudioConfig,
  WebcamConfig,
  MediaDeviceInfoOption,
} from './types';
import {
  getAllRecordingsFromDb,
  deleteRecordingFromDb,
  updateRecordingNameInDb,
  clearAllRecordingsFromDb,
  getDefaultDirectoryHandle,
  saveDefaultDirectoryHandle,
  clearDefaultDirectoryHandle,
} from './lib/indexedDb';
import { promptChooseDirectory } from './lib/fileSaver';
import {
  detectDefaultOutputFormat,
  isMp4Supported,
  getMicrophoneDevices,
  getCameraDevices,
} from './lib/streamComposer';
import { loadStudioPreferences, saveStudioPreferences } from './lib/appSettings';
import { Phone } from 'lucide-react';

export default function App() {
  const [theme, setTheme] = useState<AppTheme>(() => {
    const saved = localStorage.getItem('hachihi_record_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return 'light';
  });

  const [status, setStatus] = useState<RecordingStatus>('idle');
  const [defaultDirectory, setDefaultDirectory] = useState<DefaultDirectoryInfo>({
    handle: null,
    name: null,
  });

  const [isLibraryOpen, setIsLibraryOpen] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [settingsFocusSection, setSettingsFocusSection] = useState<
    'video' | 'audio' | 'webcam' | null
  >(null);
  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState<boolean>(false);

  const [recordings, setRecordings] = useState<StoredRecording[]>([]);
  const [microphones, setMicrophones] = useState<MediaDeviceInfoOption[]>([]);
  const [cameras, setCameras] = useState<MediaDeviceInfoOption[]>([]);

  // Initial saved settings with live browser MP4 capability check
  const savedPrefs = loadStudioPreferences();
  const mp4Supported = isMp4Supported();

  const [captureMode, setCaptureMode] = useState<CaptureSourceMode>(
    savedPrefs?.captureMode || 'screen-webcam'
  );

  const [videoConfig, setVideoConfig] = useState<VideoConfig>(() => {
    const base: VideoConfig = {
      resolution: '1080p',
      frameRate: 30,
      bitrate: 'high',
      countdownSeconds: 3,
      outputFormat: detectDefaultOutputFormat(),
      ...savedPrefs?.videoConfig,
    };
    if (!mp4Supported) {
      base.outputFormat = 'webm';
    }
    return base;
  });

  const [audioConfig, setAudioConfig] = useState<AudioConfig>({
    micEnabled: false,
    micDeviceId: '',
    micVolume: 1.0,
    echoCancellation: true,
    noiseSuppression: true,
    systemAudioEnabled: true,
    ...savedPrefs?.audioConfig,
  });

  const [webcamConfig, setWebcamConfig] = useState<WebcamConfig>({
    enabled: false,
    deviceId: '',
    position: 'bottom-right',
    shape: 'rounded',
    size: 'medium',
    mirrored: true,
    opacity: 1.0,
    ...savedPrefs?.webcamConfig,
  });

  const [limitMinutes, setLimitMinutes] = useState<number>(savedPrefs?.limitMinutes ?? 0);

  // Persist user preferences on device whenever changed
  useEffect(() => {
    saveStudioPreferences({
      captureMode,
      videoConfig,
      audioConfig,
      webcamConfig,
      limitMinutes,
    });
  }, [captureMode, videoConfig, audioConfig, webcamConfig, limitMinutes]);

  // Apply theme class to <html>
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('hachihi_record_theme', theme);
  }, [theme]);

  const refreshDevices = useCallback(async () => {
    const [mics, cams] = await Promise.all([getMicrophoneDevices(), getCameraDevices()]);
    setMicrophones(mics);
    setCameras(cams);
  }, []);

  useEffect(() => {
    refreshDevices();
  }, [refreshDevices]);

  useEffect(() => {
    async function loadDirectory() {
      try {
        const dir = await getDefaultDirectoryHandle();
        if (dir && dir.name) {
          setDefaultDirectory(dir);
        }
      } catch (err) {
        console.warn('Could not retrieve default directory handle:', err);
      }
    }
    loadDirectory();
  }, []);

  const refreshRecordings = useCallback(async () => {
    try {
      const items = await getAllRecordingsFromDb();
      setRecordings(items);
    } catch (err) {
      console.warn('Could not load recordings from IndexedDB:', err);
    }
  }, []);

  useEffect(() => {
    refreshRecordings();
  }, [refreshRecordings]);

  const handleOpenSettings = (section?: 'video' | 'audio' | 'webcam') => {
    setSettingsFocusSection(section || null);
    setIsSettingsOpen(true);
  };

  const handleSelectDefaultDirectory = async () => {
    try {
      const res = await promptChooseDirectory();
      if (res && res.handle) {
        await saveDefaultDirectoryHandle(res.handle, res.name);
        setDefaultDirectory({ handle: res.handle, name: res.name });
      }
    } catch (err) {
      console.warn('Error choosing directory:', err);
    }
  };

  const handleClearDefaultDirectory = async () => {
    try {
      await clearDefaultDirectoryHandle();
      setDefaultDirectory({ handle: null, name: null });
    } catch (err) {
      console.warn('Error clearing directory handle:', err);
    }
  };

  const handleDeleteRecording = async (id: string) => {
    await deleteRecordingFromDb(id);
    await refreshRecordings();
  };

  const handleRenameRecording = async (id: string, newName: string) => {
    await updateRecordingNameInDb(id, newName);
    await refreshRecordings();
  };

  const handleClearAllRecordings = async () => {
    await clearAllRecordingsFromDb();
    await refreshRecordings();
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col transition-colors duration-200">
      <Header
        status={status}
        savedCount={recordings.length}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
        onOpenLibrary={() => setIsLibraryOpen(true)}
        onOpenSettings={() => handleOpenSettings()}
        onOpenGuide={() => setIsGuideOpen(true)}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
      />

      <main className="flex-1">
        <RecorderStudio
          videoConfig={videoConfig}
          audioConfig={audioConfig}
          webcamConfig={webcamConfig}
          captureMode={captureMode}
          limitMinutes={limitMinutes}
          microphones={microphones}
          cameras={cameras}
          onCaptureModeChange={setCaptureMode}
          onVideoConfigChange={setVideoConfig}
          onAudioConfigChange={setAudioConfig}
          onWebcamConfigChange={setWebcamConfig}
          onOpenSettings={handleOpenSettings}
          onRefreshDevices={refreshDevices}
          onRefreshSavedCount={refreshRecordings}
          onStatusChange={setStatus}
        />
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 py-5 bg-white dark:bg-slate-950 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
            <span className="font-bold text-sky-600 dark:text-sky-400">HACHIHI Record</span>
            <span aria-hidden="true">·</span>
            <span>hachihi.vn</span>
            <span aria-hidden="true">·</span>
            <a
              href="tel:0918001944"
              className="text-sky-600 dark:text-sky-400 hover:underline font-semibold inline-flex items-center gap-1"
            >
              <Phone className="w-3.5 h-3.5" />
              <span>Hỗ trợ Hải Hoàng 09-1800-1944</span>
            </a>
          </div>
          <div>Xử lý cục bộ trên trình duyệt</div>
        </div>
      </footer>

      <SettingsDrawer
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        videoConfig={videoConfig}
        onVideoChange={setVideoConfig}
        audioConfig={audioConfig}
        onAudioChange={setAudioConfig}
        webcamConfig={webcamConfig}
        onWebcamChange={setWebcamConfig}
        limitMinutes={limitMinutes}
        onLimitMinutesChange={setLimitMinutes}
        microphones={microphones}
        cameras={cameras}
        onRefreshDevices={refreshDevices}
        defaultDirectory={defaultDirectory}
        onSelectDefaultDirectory={handleSelectDefaultDirectory}
        onClearDefaultDirectory={handleClearDefaultDirectory}
        disabled={status !== 'idle'}
        focusSection={settingsFocusSection}
      />

      {isLibraryOpen && (
        <RecordingsLibraryModal
          recordings={recordings}
          onClose={() => setIsLibraryOpen(false)}
          onDelete={handleDeleteRecording}
          onRename={handleRenameRecording}
          onClearAll={handleClearAllRecordings}
        />
      )}

      {isGuideOpen && <GuideModal onClose={() => setIsGuideOpen(false)} />}

      {isShortcutsOpen && <ShortcutsModal onClose={() => setIsShortcutsOpen(false)} />}
    </div>
  );
}
