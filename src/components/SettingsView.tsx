import React, { useEffect, useState } from 'react';
import {
  Check,
  DownloadCloud,
  HardDrive,
  Loader2,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { clearAllLocalData, getStorageStats } from '../lib/storage';
import { formatBytes } from '../lib/mediaUtils';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsViewProps {
  onDataCleared: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ onDataCleared }) => {
  const [stats, setStats] = useState({ projectCount: 0, mediaCount: 0, estimatedBytes: 0 });
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearedMsg, setClearedMsg] = useState(false);

  // Real offline readiness tracking
  const [swActive, setSwActive] = useState(false);
  const [storagePersisted, setStoragePersisted] = useState<boolean | null>(null);
  const [cacheCount, setCacheCount] = useState<number>(0);
  const [preparingOffline, setPreparingOffline] = useState(false);
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);

  const isOnline = useOnlineStatus();
  const { isInstalled } = usePWAInstall();

  const refreshStats = async () => {
    const s = await getStorageStats();
    setStats(s);
  };

  const refreshOfflineStatus = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        setSwActive(Boolean(reg?.active || reg?.waiting || reg?.installing || navigator.serviceWorker.controller));
      }
      if (navigator.storage?.persisted) {
        const p = await navigator.storage.persisted();
        setStoragePersisted(p);
      }
      if ('caches' in window) {
        const names = await caches.keys();
        let total = 0;
        for (const name of names) {
          const c = await caches.open(name);
          const keys = await c.keys();
          total += keys.length;
        }
        setCacheCount(total);
      }
    } catch {
      // ignore unavailable cache APIs
    }
  };

  useEffect(() => {
    refreshStats();
    refreshOfflineStatus();

    const onReady = () => {
      setSwActive(true);
      refreshOfflineStatus();
    };
    window.addEventListener('kinetix-offline-ready', onReady);

    if (navigator.onLine) {
      fetch('/api/ai/status')
        .then((r) => r.json())
        .then((d: { configured?: boolean }) => setAiConfigured(Boolean(d.configured)))
        .catch(() => setAiConfigured(null));
    } else {
      setAiConfigured(null);
    }

    return () => window.removeEventListener('kinetix-offline-ready', onReady);
  }, []);

  const handlePrepareOffline = async () => {
    setPreparingOffline(true);
    setOfflineMsg(null);
    try {
      // 1. Request persistent storage so Android/iOS doesn't purge IndexedDB video projects
      if (navigator.storage?.persist) {
        const granted = await navigator.storage.persist().catch(() => false);
        setStoragePersisted(granted);
      }

      // 2. Warm the app shell & icon assets into Cache Storage so cold reloads work offline
      if ('caches' in window) {
        const cache = await caches.open('kinetix-offline-essentials');
        const urls = [
          '/',
          '/index.html',
          '/icon.svg',
          '/apple-touch-icon.png',
          '/pwa-192x192.png',
          '/pwa-512x512.png',
          '/pwa-maskable-512x512.png',
        ];
        await Promise.allSettled(
          urls.map(async (u) => {
            const res = await fetch(u, { cache: 'reload' });
            if (res.ok) await cache.put(u, res);
          })
        );
      }

      // 3. Warm the Google Fonts stylesheet if online (Workbox caches the .woff2 files automatically)
      if (navigator.onLine) {
        const fontLink = document.querySelector<HTMLLinkElement>('link[href*="fonts.googleapis.com"]');
        if (fontLink?.href) {
          await fetch(fontLink.href).catch(() => undefined);
        }
      }

      // 4. Trigger service worker update check
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && navigator.onLine) {
          await reg.update().catch(() => undefined);
        }
      }

      await refreshOfflineStatus();
      setOfflineMsg('App shell & assets cached — ready for offline editing.');
    } catch {
      setOfflineMsg('Could not cache every file. Stay online a moment and try again.');
    } finally {
      setPreparingOffline(false);
    }
  };

  const handleClear = async () => {
    await clearAllLocalData();
    await refreshStats();
    setConfirmClear(false);
    setClearedMsg(true);
    onDataCleared();
    setTimeout(() => setClearedMsg(false), 3000);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-24 lg:pb-10">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Studio Settings</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Offline editing readiness, device installation, local storage, and privacy controls.
        </p>
      </div>

      {/* Dedicated Offline Readiness Card */}
      <div className="rounded-2xl border border-[#00C2B8]/25 bg-[#12141A] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              {isOnline ? (
                <DownloadCloud className="h-4 w-4 text-[#00C2B8]" />
              ) : (
                <WifiOff className="h-4 w-4 text-amber-400" />
              )}
              <span>Offline Mode &amp; Cache</span>
            </div>
            <p className="max-w-xl text-xs leading-relaxed text-zinc-400">
              All video editing, multi-track timeline, 3-way color grading, Auto Color Grade, Wink HD enhance, Photo Studio, local audio beats, Offline Smart Auto Edit, Motion Reels, and MP4 export work without internet.
            </p>
          </div>

          <button
            type="button"
            disabled={preparingOffline}
            onClick={handlePrepareOffline}
            className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl bg-[#00C2B8] px-4 py-2 text-xs font-bold text-[#041416] hover:bg-[#19D4CA] disabled:opacity-60"
          >
            {preparingOffline ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Caching...</span>
              </>
            ) : (
              <>
                <DownloadCloud className="h-4 w-4" />
                <span>Prepare for Offline</span>
              </>
            )}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2.5 text-center">
          <div className="rounded-xl border border-white/6 bg-[#181B23] p-3">
            <div className={`text-xs font-semibold ${swActive ? 'text-emerald-400' : 'text-amber-300'}`}>
              {swActive ? 'Ready' : 'Initializing'}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-400">Offline Engine</div>
          </div>
          <div className="rounded-xl border border-white/6 bg-[#181B23] p-3">
            <div className="font-mono-tabular text-xs font-semibold text-white">{cacheCount}</div>
            <div className="mt-0.5 text-[11px] text-zinc-400">Cached Files</div>
          </div>
          <div className="rounded-xl border border-white/6 bg-[#181B23] p-3">
            <div className={`text-xs font-semibold ${storagePersisted ? 'text-emerald-400' : 'text-zinc-200'}`}>
              {storagePersisted === null ? 'Standard' : storagePersisted ? 'Protected' : 'Standard'}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-400">Storage Lock</div>
          </div>
        </div>

        {offlineMsg && (
          <p className="mt-3 text-xs font-medium text-emerald-400">{offlineMsg}</p>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-white/8 bg-[#12141A] p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Smartphone className="h-4 w-4 text-[#00C2B8]" />
                <span>App Installation (PWA)</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                {isInstalled
                  ? 'Running in installed standalone app mode.'
                  : 'Install Kinetix Studio on Android or iPhone home screen so it launches directly offline like a native app.'}
              </p>
            </div>
            {isInstalled && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                <Check className="h-4 w-4" />
                Installed
              </span>
            )}
          </div>
          {!isInstalled && (
            <div className="mt-4">
              <PWAInstallButton />
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-white/8 bg-[#12141A] p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Wifi className="h-4 w-4 text-[#00C2B8]" />
            <span>Connectivity &amp; AI Service</span>
          </div>
          <div className="mt-3 space-y-2 text-xs text-zinc-300">
            <div className="flex items-center justify-between border-b border-white/6 pb-2">
              <span className="text-zinc-400">Network</span>
              <span className="font-medium text-white">{isOnline ? 'Online' : 'Offline (Cached)'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-zinc-400">Cloud AI (Optional)</span>
              <span
                className={
                  !isOnline
                    ? 'font-medium text-amber-300'
                    : aiConfigured
                      ? 'font-medium text-emerald-400'
                      : 'font-medium text-amber-300'
                }
              >
                {!isOnline
                  ? 'Using Offline Engine'
                  : aiConfigured === null
                    ? 'Checking...'
                    : aiConfigured
                      ? 'Configured'
                      : 'Not Configured'}
              </span>
            </div>
          </div>
          {isOnline && aiConfigured === false && (
            <p className="mt-3 text-xs leading-relaxed text-amber-200/80">
              Add GEMINI_API_KEY in AI Studio Secrets for cloud auto-captions and voice transcription. Offline editing works either way.
            </p>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-white/8 bg-[#12141A] p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <HardDrive className="h-4 w-4 text-[#00C2B8]" />
          <span>Local Storage (IndexedDB)</span>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-3 text-center">
          <div className="rounded-xl border border-white/6 bg-[#181B23] p-3">
            <div className="font-mono-tabular text-lg font-semibold text-white">{stats.projectCount}</div>
            <div className="mt-0.5 text-xs text-zinc-400">Projects</div>
          </div>
          <div className="rounded-xl border border-white/6 bg-[#181B23] p-3">
            <div className="font-mono-tabular text-lg font-semibold text-white">{stats.mediaCount}</div>
            <div className="mt-0.5 text-xs text-zinc-400">Media Files</div>
          </div>
          <div className="rounded-xl border border-white/6 bg-[#181B23] p-3">
            <div className="font-mono-tabular text-lg font-semibold text-white">{formatBytes(stats.estimatedBytes)}</div>
            <div className="mt-0.5 text-xs text-zinc-400">Browser Usage</div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/20"
            >
              <Trash2 className="h-4 w-4" />
              <span>Clear All Local Projects</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-red-200">Delete all saved projects and imported media?</span>
              <button
                type="button"
                onClick={handleClear}
                className="min-h-[40px] rounded-lg bg-red-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-600"
              >
                Confirm Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="min-h-[40px] rounded-lg border border-white/15 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/10"
              >
                Cancel
              </button>
            </div>
          )}
          {clearedMsg && <span className="text-xs font-medium text-emerald-400">All local projects cleared.</span>}
        </div>
      </div>

      <div className="rounded-2xl border border-white/8 bg-[#12141A] p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <ShieldCheck className="h-4 w-4 text-[#00C2B8]" />
          <span>Privacy &amp; No-Watermark Guarantee</span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">
          Your videos, photos, and timeline edits stay on your device inside browser IndexedDB and are rendered locally to MP4 without watermarks, ads, or accounts.
        </p>
      </div>
    </div>
  );
};
