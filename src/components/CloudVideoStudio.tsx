import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  Columns2,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Play,
  RefreshCw,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  Wand2,
  XCircle,
} from 'lucide-react';
import {
  CLOUD_EDITING_PRESETS,
  type CloudCapabilities,
  type CloudEditingPresetId,
  type CloudJobSnapshot,
  type CloudOutputRatio,
  type CloudOutputResolution,
  type CloudVideoMeta,
} from '../types/cloudEdit';
import {
  cancelCloudJob,
  deleteCloudJob,
  fetchCloudCapabilities,
  formatBytes,
  listCloudJobs,
  refineCloudEditJob,
  startCloudEditJob,
  subscribeToCloudJob,
  uploadVideoInChunks,
} from '../lib/cloudVideoClient';
import { VoiceMicButton } from './VoiceMicButton';
import { perfMonitor } from '../lib/perfMonitor';

interface CloudVideoStudioProps {
  onOpenRenderedInEditor?: (videoUrl: string, title: string, aspectRatio: CloudOutputRatio) => Promise<void>;
}

const EXAMPLE_PROMPTS = [
  'Turn this into a cinematic motivational reel with punchy cuts, dramatic color grading, animated subtitles, rising music, and smooth transitions.',
  'Remove unnecessary pauses, make captions bold yellow, convert to 9:16 for Instagram Reels, and make the first 3 seconds engaging.',
  'Documentary style: crisp natural colors, clean voice clarity, subtle ambient music, and professional pacing.',
  'کیپشن ہٹا دو، میوزک بند رکھو اور صرف اصل آواز کے ساتھ سلو موشن 0.7x اور سنیما کلر لگا دو۔',
];

const FOLLOW_UP_CHIPS = [
  'Make captions bigger and yellow',
  'Remove background music',
  'Convert to 9:16 for Reels',
  'Switch to black and white noir',
  'Remove captions completely',
  'Make cuts faster and more energetic',
];

const ACTIVE_STATUSES = new Set([
  'queued',
  'probing',
  'analyzing',
  'transcribing',
  'planning',
  'rendering',
  'verifying',
]);

export const CloudVideoStudio: React.FC<CloudVideoStudioProps> = ({ onOpenRenderedInEditor }) => {
  const [capabilities, setCapabilities] = useState<CloudCapabilities | null>(null);
  const [uploadedAsset, setUploadedAsset] = useState<{ assetId: string; meta: CloudVideoMeta } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ percent: number; stage: string; uploadedBytes: number; totalBytes: number } | null>(null);

  const [presetId, setPresetId] = useState<CloudEditingPresetId>('cinematic');
  const [aspectRatio, setAspectRatio] = useState<CloudOutputRatio>('auto');
  const [resolution, setResolution] = useState<CloudOutputResolution>('720p');
  const [language, setLanguage] = useState<'auto' | 'en' | 'ur' | 'hi'>('auto');
  const [removeSilence, setRemoveSilence] = useState(true);
  const [enableCaptions, setEnableCaptions] = useState(true);
  const [musicEnabled, setMusicEnabled] = useState(true);
  const [prompt, setPrompt] = useState(
    'Create a professional cinematic edit with tight cuts, smooth transitions, balanced audio, and crisp color grading.'
  );

  const [activeJob, setActiveJob] = useState<CloudJobSnapshot | null>(null);
  const [recentJobs, setRecentJobs] = useState<CloudJobSnapshot[]>([]);
  const [compareMode, setCompareMode] = useState<'after' | 'before' | 'split'>('after');
  const [refineText, setRefineText] = useState('');
  const [refining, setRefining] = useState(false);
  const [showEdl, setShowEdl] = useState(false);
  const [openingInEditor, setOpeningInEditor] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const origVideoRef = useRef<HTMLVideoElement>(null);
  const outVideoRef = useRef<HTMLVideoElement>(null);
  const unsubRef = useRef<(() => void) | null>(null);

  const selectedPreset =
    CLOUD_EDITING_PRESETS.find((p) => p.id === presetId) || CLOUD_EDITING_PRESETS[0];

  const refreshJobs = useCallback(async () => {
    const list = await listCloudJobs();
    setRecentJobs(list);
  }, []);

  useEffect(() => {
    fetchCloudCapabilities()
      .then(setCapabilities)
      .catch(() => null);
    refreshJobs();
    return () => {
      unsubRef.current?.();
    };
  }, [refreshJobs]);

  // Apply preset defaults cleanly when user taps a preset
  const handleSelectPreset = (id: CloudEditingPresetId) => {
    setPresetId(id);
    const p = CLOUD_EDITING_PRESETS.find((item) => item.id === id);
    if (p) {
      setRemoveSilence(p.removeSilence);
      setEnableCaptions(p.enableCaptions);
      setMusicEnabled(p.musicMood !== 'none');
    }
  };

  // Real elapsed timer during active render
  useEffect(() => {
    if (!activeJob || !ACTIVE_STATUSES.has(activeJob.status)) return;
    const base = activeJob.startedAt || activeJob.createdAt;
    const tick = () => setElapsedSec(Math.max(0, Math.round((Date.now() - base) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [activeJob]);

  const attachJobStream = useCallback(
    (jobId: string) => {
      unsubRef.current?.();
      unsubRef.current = subscribeToCloudJob(jobId, (snap) => {
        setActiveJob(snap);
        if (typeof snap.analysisMs === 'number' && snap.analysisMs > 0) {
          perfMonitor.recordAiAnalysisMs(snap.analysisMs);
        }
        if (typeof snap.renderMs === 'number' && snap.renderMs > 0) {
          perfMonitor.recordCloudRenderMs(snap.renderMs);
        }
        if (snap.status === 'completed' || snap.status === 'failed' || snap.status === 'cancelled') {
          refreshJobs();
        }
      });
    },
    [refreshJobs]
  );

  const handleFileSelect = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setUploading(true);
    setUploadProgress({ percent: 2, stage: 'Initializing chunked upload...', uploadedBytes: 0, totalBytes: file.size });
    try {
      const result = await uploadVideoInChunks(file, setUploadProgress);
      setUploadedAsset(result);
      setActiveJob(null);
      setCompareMode('after');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleStartEdit = async () => {
    if (!uploadedAsset) {
      setError('Please upload a raw video first.');
      return;
    }
    setError(null);
    try {
      const job = await startCloudEditJob({
        assetId: uploadedAsset.assetId,
        prompt: prompt.trim(),
        presetId,
        aspectRatio,
        resolution,
        language,
        removeSilence,
        enableCaptions,
        musicEnabled,
      });
      setActiveJob(job);
      setCompareMode('after');
      attachJobStream(job.jobId);
      refreshJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start cloud editing job.');
    }
  };

  const handleRefine = async (customText?: string) => {
    const instruction = (customText ?? refineText).trim();
    if (!activeJob || !instruction) return;
    setError(null);
    setRefining(true);
    try {
      const nextJob = await refineCloudEditJob(activeJob.jobId, {
        instruction,
        presetId,
        aspectRatio,
        resolution,
      });
      setRefineText('');
      setActiveJob(nextJob);
      setCompareMode('after');
      attachJobStream(nextJob.jobId);
      refreshJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refinement failed.');
    } finally {
      setRefining(false);
    }
  };

  const handleCancel = async () => {
    if (!activeJob) return;
    await cancelCloudJob(activeJob.jobId);
  };

  const handleDeleteJob = async (jobId: string) => {
    await deleteCloudJob(jobId);
    if (activeJob?.jobId === jobId) setActiveJob(null);
    refreshJobs();
  };

  const handleSyncSplitPlay = () => {
    const a = origVideoRef.current;
    const b = outVideoRef.current;
    if (!a || !b) return;
    a.currentTime = 0;
    b.currentTime = 0;
    a.muted = true;
    a.play().catch(() => undefined);
    b.play().catch(() => undefined);
  };

  const handleOpenInEditor = async () => {
    if (!activeJob?.outputUrl || !onOpenRenderedInEditor) return;
    setOpeningInEditor(true);
    setError(null);
    try {
      await onOpenRenderedInEditor(
        activeJob.outputUrl,
        activeJob.edl?.title || activeJob.originalMeta.fileName,
        activeJob.edl?.aspectRatio || '9:16'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open rendered video in timeline.');
    } finally {
      setOpeningInEditor(false);
    }
  };

  const isRunning = Boolean(activeJob && ACTIVE_STATUSES.has(activeJob.status));

  return (
    <div className="space-y-4">
      {/* Compact Engine Readiness Strip */}
      {capabilities && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-2xl border border-white/10 bg-[#12141A] px-4 py-2.5 text-[11px] text-zinc-300">
          <span className="inline-flex items-center gap-1.5 font-semibold text-white">
            <Cloud className="h-3.5 w-3.5 text-[#00C2B8]" />
            Cloud FFmpeg Engine
          </span>
          <span className={capabilities.ffmpegAvailable ? 'text-emerald-300' : 'text-red-300'}>
            {capabilities.ffmpegAvailable ? `FFmpeg ${capabilities.ffmpegVersion.split('-')[0]}` : 'FFmpeg missing'}
          </span>
          <span className={capabilities.geminiConfigured ? 'text-emerald-300' : 'text-amber-300'}>
            {capabilities.geminiConfigured ? 'Gemini Multimodal ON' : 'Gemini Key Missing'}
          </span>
          <span className="text-zinc-400">
            {capabilities.libassAvailable ? 'Animated Subtitles (Urdu RTL + EN)' : 'Basic Filters'}
          </span>
          <span className={capabilities.hwAccelEncoder ? 'text-emerald-300' : 'text-zinc-400'}>
            {capabilities.hwAccelEncoder ? `GPU: ${capabilities.hwAccelEncoder}` : 'CPU x264'}
          </span>
          <span className="text-zinc-500">
            {capabilities.gcsConfigured ? `GCS: ${capabilities.gcsBucket}` : 'Server Temp Storage'}
          </span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
          <div className="flex-1">{error}</div>
          <button type="button" onClick={() => setError(null)} className="text-red-300 hover:text-white">
            Dismiss
          </button>
        </div>
      )}

      {/* Step 1: Chunked Raw Video Upload */}
      <section className="space-y-3 rounded-2xl border border-white/10 bg-[#12141A] p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">1. Upload Raw Video</h2>
            <p className="text-[11px] text-zinc-400">
              Chunked server upload up to 250 MB (MP4, MOV, WebM, MKV).
            </p>
          </div>
          {uploadedAsset && !uploading && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15"
            >
              Replace
            </button>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={(e) => {
            handleFileSelect(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {!uploadedAsset && !uploading ? (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex min-h-[124px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 bg-black/25 px-4 py-6 text-center transition-colors hover:border-[#00C2B8]/70 hover:bg-[#00C2B8]/[0.05]"
          >
            <Upload className="h-7 w-7 text-[#00C2B8]" />
            <span className="text-sm font-semibold text-zinc-100">Tap to upload raw footage</span>
            <span className="text-xs text-zinc-400">
              Analyzed & rendered on the server via real FFmpeg + Gemini
            </span>
          </button>
        ) : uploading && uploadProgress ? (
          <div className="space-y-2 rounded-xl border border-[#00C2B8]/25 bg-[#00C2B8]/[0.06] p-3.5">
            <div className="flex items-center justify-between text-xs font-medium text-white">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-[#00C2B8]" />
                {uploadProgress.stage}
              </span>
              <span className="tabular-nums text-[#00C2B8]">{uploadProgress.percent}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-[#00C2B8] transition-all duration-150"
                style={{ width: `${uploadProgress.percent}%` }}
              />
            </div>
            <div className="text-[11px] text-zinc-400 tabular-nums">
              {formatBytes(uploadProgress.uploadedBytes)} / {formatBytes(uploadProgress.totalBytes)}
            </div>
          </div>
        ) : uploadedAsset ? (
          <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/30 p-2.5">
            {uploadedAsset.meta.thumbnailDataUrl ? (
              <img
                src={uploadedAsset.meta.thumbnailDataUrl}
                alt={uploadedAsset.meta.fileName}
                className="h-16 w-20 shrink-0 rounded-lg object-cover bg-black"
              />
            ) : (
              <div className="flex h-16 w-20 shrink-0 items-center justify-center rounded-lg bg-white/5">
                <Film className="h-6 w-6 text-zinc-500" />
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="truncate text-sm font-semibold text-white">
                {uploadedAsset.meta.fileName}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-zinc-400 tabular-nums">
                <span>{uploadedAsset.meta.durationSec.toFixed(1)}s</span>
                <span>·</span>
                <span>
                  {uploadedAsset.meta.width}x{uploadedAsset.meta.height}
                </span>
                <span>·</span>
                <span>{uploadedAsset.meta.fps}fps</span>
                {uploadedAsset.meta.isVfr && (
                  <span
                    className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300"
                    title="Variable Frame Rate detected — normalized to CFR 30fps on cloud render"
                  >
                    VFR
                  </span>
                )}
                <span>·</span>
                <span>{formatBytes(uploadedAsset.meta.sizeBytes)}</span>
                <span>·</span>
                <span>{uploadedAsset.meta.hasAudio ? 'Audio OK' : 'Silent'}</span>
              </div>
            </div>
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
          </div>
        ) : null}
      </section>

      {/* Step 2: 10 Professional Editing Presets */}
      <section className="space-y-3 rounded-2xl border border-white/10 bg-[#12141A] p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">2. Choose Editing Style</h2>
          <span className="text-[11px] text-[#00C2B8]">{selectedPreset.platformHint}</span>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {CLOUD_EDITING_PRESETS.map((p) => {
            const active = presetId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectPreset(p.id)}
                className={`flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition-colors ${
                  active
                    ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-white'
                    : 'border-white/10 bg-black/25 text-zinc-300 hover:border-white/25 hover:text-white'
                }`}
              >
                <span className="text-xs font-semibold leading-tight">{p.shortLabel}</span>
                <span className="mt-0.5 text-[10px] text-zinc-400 leading-tight">{p.platformHint}</span>
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-zinc-400">{selectedPreset.description}</p>
      </section>

      {/* Step 3: Natural Language Instructions + Output Settings */}
      <section className="space-y-3.5 rounded-2xl border border-white/10 bg-[#12141A] p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">3. Editing Instructions</h2>
          <VoiceMicButton
            compact
            label="Speak"
            onTranscript={(txt) => setPrompt((prev) => (prev.trim() ? `${prev.trim()} ${txt}` : txt))}
            onError={(msg) => setError(msg)}
          />
        </div>

        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          placeholder="Describe cuts, transitions, color grading, subtitles, music, aspect ratio, or anything to remove (English, Urdu, Roman Urdu, Hindi)..."
          className="w-full rounded-xl border border-white/12 bg-black/35 px-3 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#00C2B8] focus:outline-none"
        />

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {EXAMPLE_PROMPTS.map((ex, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setPrompt(ex)}
              className="shrink-0 max-w-[260px] truncate rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-zinc-300 hover:border-[#00C2B8]/50 hover:text-white"
            >
              {ex}
            </button>
          ))}
        </div>

        {/* Output Format, Resolution, Language & Smart Toggles */}
        <div className="grid grid-cols-3 gap-2">
          <label className="space-y-1">
            <span className="text-[11px] text-zinc-400">Aspect Ratio</span>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as CloudOutputRatio)}
              className="w-full rounded-xl border border-white/12 bg-black/40 px-2.5 py-2 text-xs text-white focus:border-[#00C2B8] focus:outline-none"
            >
              <option value="auto">Auto ({selectedPreset.defaultRatio})</option>
              <option value="9:16">9:16 (Reels/TikTok)</option>
              <option value="16:9">16:9 (YouTube)</option>
              <option value="4:5">4:5 (IG Post)</option>
              <option value="1:1">1:1 (Square)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-zinc-400">Resolution</span>
            <select
              value={resolution}
              onChange={(e) => setResolution(e.target.value as CloudOutputResolution)}
              className="w-full rounded-xl border border-white/12 bg-black/40 px-2.5 py-2 text-xs text-white focus:border-[#00C2B8] focus:outline-none"
            >
              <option value="480p">480p (Fast)</option>
              <option value="720p">720p HD</option>
              <option value="1080p">1080p Full HD</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-zinc-400">Captions Lang</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'auto' | 'en' | 'ur' | 'hi')}
              className="w-full rounded-xl border border-white/12 bg-black/40 px-2.5 py-2 text-xs text-white focus:border-[#00C2B8] focus:outline-none"
            >
              <option value="auto">Auto Detect</option>
              <option value="en">English</option>
              <option value="ur">Urdu (اردو)</option>
              <option value="hi">Hindi (हिन्दी)</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setRemoveSilence((v) => !v)}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border text-[11px] font-medium transition-colors ${
              removeSilence
                ? 'border-[#00C2B8]/50 bg-[#00C2B8]/12 text-[#00C2B8]'
                : 'border-white/10 bg-black/25 text-zinc-400'
            }`}
          >
            <Scissors className="h-3.5 w-3.5" />
            <span>Cut Pauses</span>
          </button>
          <button
            type="button"
            onClick={() => setEnableCaptions((v) => !v)}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border text-[11px] font-medium transition-colors ${
              enableCaptions
                ? 'border-[#00C2B8]/50 bg-[#00C2B8]/12 text-[#00C2B8]'
                : 'border-white/10 bg-black/25 text-zinc-400'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Subtitles</span>
          </button>
          <button
            type="button"
            onClick={() => setMusicEnabled((v) => !v)}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border text-[11px] font-medium transition-colors ${
              musicEnabled
                ? 'border-[#00C2B8]/50 bg-[#00C2B8]/12 text-[#00C2B8]'
                : 'border-white/10 bg-black/25 text-zinc-400'
            }`}
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>Music & SFX</span>
          </button>
        </div>

        <button
          type="button"
          disabled={!uploadedAsset || uploading || isRunning}
          onClick={handleStartEdit}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#00C2B8] px-5 text-sm font-bold text-[#041416] transition-colors hover:bg-[#19D4CA] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {isRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
          <span>{isRunning ? 'Cloud Rendering in Progress...' : 'Start AI Cloud Edit'}</span>
        </button>
      </section>

      {/* Active Job Progress (Real FFmpeg & SSE) */}
      {activeJob && (isRunning || activeJob.status === 'failed' || activeJob.status === 'cancelled') && (
        <section className="space-y-3 rounded-2xl border border-white/12 bg-[#12141A] p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              {isRunning ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#00C2B8]" />
              ) : (
                <XCircle className="h-4 w-4 text-red-400" />
              )}
              <span className="capitalize">{activeJob.status}</span>
              {activeJob.renderSpeed && isRunning && (
                <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-mono text-[#00C2B8]">
                  {activeJob.renderSpeed}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs text-zinc-400 tabular-nums">
              <Clock className="h-3.5 w-3.5" />
              <span>{elapsedSec}s</span>
              {isRunning && (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="rounded-lg border border-red-400/30 px-2.5 py-1 text-[11px] font-medium text-red-300 hover:bg-red-500/15"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>

          <div className="h-2.5 overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                activeJob.status === 'failed' ? 'bg-red-500' : 'bg-[#00C2B8]'
              }`}
              style={{ width: `${Math.max(2, activeJob.progress)}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-300">{activeJob.stageMessage}</span>
            <span className="font-semibold tabular-nums text-[#00C2B8]">{activeJob.progress}%</span>
          </div>

          {activeJob.error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
              {activeJob.error}
            </div>
          )}

          {activeJob.logs.length > 0 && (
            <div className="max-h-28 overflow-y-auto rounded-xl bg-black/35 p-2.5 font-mono text-[10px] text-zinc-400 space-y-1">
              {activeJob.logs.slice(-8).map((l, idx) => (
                <div key={idx} className="flex gap-2">
                  <span className="text-[#00C2B8] shrink-0">[{l.stage}]</span>
                  <span className="truncate">{l.message}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Completed Result: Before/After Preview + Download + Edit Again Agent */}
      {activeJob && activeJob.status === 'completed' && activeJob.outputUrl && (
        <section className="space-y-4 rounded-2xl border border-[#00C2B8]/35 bg-[#12141A] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-white">
                <CheckCircle2 className="h-4.5 w-4.5 text-emerald-400" />
                <span>{activeJob.edl?.title || 'AI Edited Video'}</span>
                <span className="rounded-md bg-[#00C2B8]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#00C2B8]">
                  v{activeJob.version}
                </span>
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                {activeJob.edl?.summary}
              </p>
            </div>
            {activeJob.processingMs && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400 tabular-nums">
                <span>{(activeJob.processingMs / 1000).toFixed(1)}s total</span>
                {typeof activeJob.analysisMs === 'number' && (
                  <span className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-zinc-300">
                    AI {(activeJob.analysisMs / 1000).toFixed(1)}s
                  </span>
                )}
                {typeof activeJob.renderMs === 'number' && (
                  <span className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-zinc-300">
                    Render {(activeJob.renderMs / 1000).toFixed(1)}s
                  </span>
                )}
                {activeJob.singlePassRender && (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                    Single-pass
                  </span>
                )}
                {activeJob.cacheHit && (
                  <span className="rounded bg-[#00C2B8]/15 px-1.5 py-0.5 text-[10px] text-[#00C2B8]">
                    Cache hit
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Before / After Mode Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-1">
              {(
                [
                  { id: 'after', label: 'AI Edited' },
                  { id: 'before', label: 'Original' },
                  { id: 'split', label: 'Compare Side-by-Side' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setCompareMode(m.id)}
                  className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    compareMode === m.id
                      ? 'bg-[#00C2B8] text-[#041416]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {m.id === 'split' && <Columns2 className="h-3.5 w-3.5" />}
                  <span>{m.label}</span>
                </button>
              ))}
            </div>
            {compareMode === 'split' && (
              <button
                type="button"
                onClick={handleSyncSplitPlay}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Play Both Synced</span>
              </button>
            )}
          </div>

          {/* Video Preview(s) */}
          {compareMode === 'split' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-zinc-400">
                  Before (Original · {activeJob.originalMeta.durationSec.toFixed(1)}s · {formatBytes(activeJob.originalMeta.sizeBytes)})
                </div>
                <video
                  ref={origVideoRef}
                  src={activeJob.originalUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-[360px] w-full rounded-xl bg-black"
                />
              </div>
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-[#00C2B8]">
                  After (AI Edited · {activeJob.outputMeta?.durationSec.toFixed(1)}s · {formatBytes(activeJob.outputMeta?.sizeBytes || 0)})
                </div>
                <video
                  ref={outVideoRef}
                  src={activeJob.outputUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-[360px] w-full rounded-xl bg-black"
                />
              </div>
            </div>
          ) : (
            <video
              key={compareMode === 'after' ? activeJob.outputUrl : activeJob.originalUrl}
              src={compareMode === 'after' ? activeJob.outputUrl : activeJob.originalUrl}
              controls
              playsInline
              preload="metadata"
              className="max-h-[460px] w-full rounded-xl bg-black shadow-xl"
            />
          )}

          {/* Output Metrics */}
          {activeJob.outputMeta && (
            <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              <div className="rounded-xl bg-black/30 p-2">
                <div className="text-[10px] text-zinc-500">Output Format</div>
                <div className="text-xs font-semibold text-white">
                  {activeJob.outputMeta.width}x{activeJob.outputMeta.height} MP4
                </div>
              </div>
              <div className="rounded-xl bg-black/30 p-2">
                <div className="text-[10px] text-zinc-500">Duration</div>
                <div className="text-xs font-semibold text-white tabular-nums">
                  {activeJob.originalMeta.durationSec.toFixed(1)}s → {activeJob.outputMeta.durationSec.toFixed(1)}s
                </div>
              </div>
              <div className="rounded-xl bg-black/30 p-2">
                <div className="text-[10px] text-zinc-500">File Size</div>
                <div className="text-xs font-semibold text-white tabular-nums">
                  {formatBytes(activeJob.outputMeta.sizeBytes)}
                </div>
              </div>
              <div className="rounded-xl bg-black/30 p-2">
                <div className="text-[10px] text-zinc-500">Cuts / Subtitles</div>
                <div className="text-xs font-semibold text-white tabular-nums">
                  {activeJob.edl?.segments.length ?? 0} cuts · {activeJob.edl?.subtitles.length ?? 0} subs
                </div>
              </div>
            </div>
          )}

          {/* Applied Rules Strip */}
          {activeJob.edl?.appliedRules && activeJob.edl.appliedRules.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {activeJob.edl.appliedRules.map((rule, idx) => (
                <span
                  key={idx}
                  className="rounded-lg bg-white/8 px-2.5 py-1 text-[11px] font-medium text-zinc-200"
                >
                  {rule}
                </span>
              ))}
            </div>
          )}

          {/* Primary Actions: Download Final MP4 + Open in Timeline Editor */}
          <div className="flex flex-wrap gap-2">
            <a
              href={activeJob.downloadUrl || `${activeJob.outputUrl}?download=1`}
              download
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#00C2B8] px-4 text-sm font-bold text-[#041416] hover:bg-[#19D4CA]"
            >
              <Download className="h-4 w-4" />
              <span>Download Final MP4</span>
            </a>

            {onOpenRenderedInEditor && (
              <button
                type="button"
                disabled={openingInEditor}
                onClick={handleOpenInEditor}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/8 px-4 text-xs font-semibold text-white hover:bg-white/15 disabled:opacity-50"
              >
                {openingInEditor ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
                <span>Open in Editor</span>
              </button>
            )}
          </div>

          {/* Iterative AI Agent: "Edit Again" */}
          <div className="space-y-2.5 rounded-xl border border-white/10 bg-black/30 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">Edit Again (AI Editing Agent)</span>
              <VoiceMicButton
                compact
                label="Speak"
                onTranscript={(txt) => setRefineText((prev) => (prev.trim() ? `${prev.trim()} ${txt}` : txt))}
                onError={(msg) => setError(msg)}
              />
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={refineText}
                onChange={(e) => setRefineText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && refineText.trim()) handleRefine();
                }}
                placeholder='e.g. "Make captions yellow, remove music, speed up intro"'
                className="min-w-0 flex-1 rounded-xl border border-white/12 bg-black/45 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-[#00C2B8] focus:outline-none"
              />
              <button
                type="button"
                disabled={refining || !refineText.trim()}
                onClick={() => handleRefine()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-white px-3.5 text-xs font-semibold text-black hover:bg-zinc-200 disabled:opacity-40"
              >
                {refining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                <span>Re-Edit</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FOLLOW_UP_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={refining}
                  onClick={() => handleRefine(chip)}
                  className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] text-zinc-300 hover:border-[#00C2B8]/50 hover:text-white"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          {/* Expandable Real Scene Analysis & EDL Inspector */}
          <div className="rounded-xl border border-white/10 bg-black/25">
            <button
              type="button"
              onClick={() => setShowEdl((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-zinc-200 hover:text-white"
            >
              <span>Scene Analysis & Executable EDL ({activeJob.edl?.segments.length ?? 0} cuts)</span>
              {showEdl ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
            {showEdl && (
              <div className="space-y-3 border-t border-white/8 p-3.5 text-[11px] text-zinc-300">
                {activeJob.analysis && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="rounded-lg bg-black/35 p-2.5">
                      <div className="text-zinc-500">Tone / Language / Model</div>
                      <div className="mt-0.5 font-medium text-white">
                        {activeJob.analysis.emotionalTone} · {activeJob.analysis.detectedLanguage} · {activeJob.analysis.aiModel}
                      </div>
                    </div>
                    <div className="rounded-lg bg-black/35 p-2.5">
                      <div className="text-zinc-500">FFmpeg Analysis</div>
                      <div className="mt-0.5 font-medium text-white">
                        {activeJob.analysis.sceneChangesSec.length} scene changes · {activeJob.analysis.silences.length} silent pauses
                      </div>
                    </div>
                  </div>
                )}

                {activeJob.edl?.segments && (
                  <div className="space-y-1">
                    <div className="font-semibold text-zinc-400">EDL Cuts</div>
                    {activeJob.edl.segments.map((seg, i) => (
                      <div key={seg.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-black/35 px-2.5 py-1.5 font-mono text-[10px]">
                        <span className="text-[#00C2B8]">
                          #{i + 1} {seg.sourceStartSec.toFixed(2)}s → {seg.sourceEndSec.toFixed(2)}s
                        </span>
                        <span className="text-zinc-300">
                          {seg.speed}x · zoom:{seg.zoomMode} · trans:{seg.transitionIn}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {activeJob.history.length > 1 && (
                  <div className="space-y-1">
                    <div className="font-semibold text-zinc-400">Edit Version History</div>
                    {activeJob.history.map((h) => (
                      <div key={h.version} className="rounded-lg bg-black/35 px-2.5 py-1.5 text-[10px]">
                        <span className="font-semibold text-[#00C2B8]">v{h.version}:</span> {h.instruction}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Recent Cloud Renders */}
      {recentJobs.length > 0 && (
        <section className="space-y-2 rounded-2xl border border-white/10 bg-[#12141A] p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-zinc-200">Recent Cloud Renders</h3>
            <button
              type="button"
              onClick={refreshJobs}
              className="text-[11px] text-zinc-400 hover:text-white"
            >
              Refresh
            </button>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {recentJobs.slice(0, 6).map((job) => (
              <div key={job.jobId} className="flex items-center gap-3 py-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveJob(job);
                    if (ACTIVE_STATUSES.has(job.status)) attachJobStream(job.jobId);
                  }}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="truncate text-xs font-semibold text-white">
                    {job.edl?.title || job.originalMeta.fileName}{' '}
                    <span className="text-[10px] font-normal text-zinc-400">v{job.version}</span>
                  </div>
                  <div className="text-[10px] text-zinc-400">
                    {job.status} · {job.progress}% · {job.presetId} · {job.resolution}
                  </div>
                </button>
                {job.downloadUrl && job.status === 'completed' && (
                  <a
                    href={job.downloadUrl}
                    download
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#00C2B8]/15 text-[#00C2B8] hover:bg-[#00C2B8]/25"
                    aria-label="Download MP4"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => handleDeleteJob(job.jobId)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-red-500/15 hover:text-red-300"
                  aria-label="Delete job"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
