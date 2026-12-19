import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  FileAudio,
  Languages,
  Loader2,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type { FilterPreset, TextOverlay, VideoProject } from '../types/editor';
import {
  extractSingleMediaWavBase64,
  extractTimelineAudioWavBase64,
  formatTimecode,
  generateSrtString,
  downloadBlob,
  getProjectDuration,
} from '../lib/mediaUtils';

interface AIToolsViewProps {
  projects: VideoProject[];
  activeProjectId: string | null;
  onApplyCaptionsToProject: (projectId: string, overlays: TextOverlay[]) => void;
  onApplyAssistToProject: (projectId: string, hookTitle: string, filterPreset: FilterPreset) => void;
}

interface CaptionItem {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

interface AssistResult {
  summary: string;
  hookTitle: string;
  suggestedFilter: FilterPreset;
  tips: Array<{ title: string; detail: string; actionType: string }>;
  scriptLines: string[];
}

export const AIToolsView: React.FC<AIToolsViewProps> = ({
  projects,
  activeProjectId,
  onApplyCaptionsToProject,
  onApplyAssistToProject,
}) => {
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(activeProjectId || projects[0]?.id || '');
  const [language, setLanguage] = useState<'auto' | 'ur' | 'en' | 'hi'>('auto');
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [loadingCaptions, setLoadingCaptions] = useState(false);
  const [captionError, setCaptionError] = useState<string | null>(null);
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [captions, setCaptions] = useState<CaptionItem[]>([]);
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);

  const [assistGoal, setAssistGoal] = useState('');
  const [assistLang, setAssistLang] = useState<'en' | 'ur' | 'hi'>('en');
  const [loadingAssist, setLoadingAssist] = useState(false);
  const [assistError, setAssistError] = useState<string | null>(null);
  const [assistResult, setAssistResult] = useState<AssistResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch('/api/ai/status')
      .then((r) => r.json())
      .then((d: { configured?: boolean }) => setAiConfigured(Boolean(d.configured)))
      .catch(() => setAiConfigured(false));
  }, []);

  useEffect(() => {
    if (!selectedProjectId && projects.length > 0) {
      setSelectedProjectId(projects[0].id);
    }
  }, [projects, selectedProjectId]);

  const handleGenerateCaptions = async () => {
    setCaptionError(null);
    setAppliedMsg(null);
    setLoadingCaptions(true);

    try {
      let audioPayload: { audioBase64: string; mimeType: string; durationSec: number };

      if (uploadedFile) {
        audioPayload = await extractSingleMediaWavBase64(uploadedFile);
      } else {
        const proj = projects.find((p) => p.id === selectedProjectId);
        if (!proj) {
          throw new Error('Select a saved project or upload a video/audio file first.');
        }
        audioPayload = await extractTimelineAudioWavBase64(proj);
      }

      const res = await fetch('/api/ai/auto-captions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...audioPayload,
          language,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate captions.');
      }

      setDetectedLang(data.detectedLanguage || null);
      const items: CaptionItem[] = (data.segments || []).map(
        (s: { startSec: number; endSec: number; text: string }, idx: number) => ({
          id: `cap_${Date.now()}_${idx}`,
          startSec: s.startSec,
          endSec: s.endSec,
          text: s.text,
        })
      );
      setCaptions(items);
      if (items.length === 0) {
        setCaptionError('No clear speech was detected in this audio clip.');
      }
    } catch (err) {
      setCaptionError(err instanceof Error ? err.message : 'Caption generation failed.');
    } finally {
      setLoadingCaptions(false);
    }
  };

  const toTextOverlays = (): TextOverlay[] =>
    captions.map((c) => ({
      id: `txt_${c.id}`,
      text: c.text,
      startTime: c.startSec,
      duration: Math.max(0.4, c.endSec - c.startSec),
      x: 0.5,
      y: 0.82,
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 48,
      color: '#FFFFFF',
      bgColor: '#000000',
      bgOpacity: 0.72,
      bold: true,
      italic: false,
      align: 'center',
      outline: true,
      shadow: true,
      letterSpacing: 0,
      rotationDeg: 0,
      animation: 'fade',
      isCaption: true,
      isSticker: false,
    }));

  const handleDownloadSrt = () => {
    const srt = generateSrtString(toTextOverlays());
    downloadBlob(new Blob([srt], { type: 'text/plain;charset=utf-8' }), 'captions.srt');
  };

  const handleApplyCaptions = () => {
    if (!selectedProjectId) {
      setCaptionError('Choose a target project from the dropdown to apply captions.');
      return;
    }
    onApplyCaptionsToProject(selectedProjectId, toTextOverlays());
    setAppliedMsg('Captions added to project timeline.');
  };

  const handleRunAssist = async () => {
    setAssistError(null);
    setLoadingAssist(true);
    try {
      const proj = projects.find((p) => p.id === selectedProjectId);
      const projectSummary = proj
        ? {
            title: proj.title,
            aspectRatio: proj.aspectRatio,
            totalDuration: getProjectDuration(proj),
            clipCount: proj.clips.length,
            clips: proj.clips.map((c) => ({
              name: c.name,
              duration: c.duration,
              speed: c.speed,
              filter: c.color.preset,
            })),
            captionsCount: proj.textOverlays.length,
          }
        : null;

      const res = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goal: assistGoal || 'Improve pacing, hook, and visual style for social video',
          language: assistLang,
          projectSummary,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'AI Assistant request failed.');
      }
      setAssistResult(data as AssistResult);
    } catch (err) {
      setAssistError(err instanceof Error ? err.message : 'AI request failed.');
    } finally {
      setLoadingAssist(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-24 lg:pb-10">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">AI Studio Tools</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Generate time-synced subtitles in Urdu, English, and Hindi with SRT export, or get smart editing direction.
        </p>
      </div>

      {aiConfigured === false && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 text-sm text-amber-100">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <div className="font-semibold">GEMINI_API_KEY is not configured in Secrets</div>
            <p className="mt-1 text-xs leading-relaxed text-amber-200/85">
              AI Auto Captions and Smart Editing Assistance require <code className="font-mono">GEMINI_API_KEY</code> in your AI Studio Secrets panel (or hosting environment variables). Local timeline editing, photo studio, and MP4 export continue working without an API key.
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* AI Auto Captions Card */}
        <section className="rounded-2xl border border-white/8 bg-[#12141A] p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <Languages className="h-5 w-5 text-[#00C2B8]" />
            <h2 className="text-lg font-semibold text-white">AI Auto Captions</h2>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium text-zinc-400">Source Audio (Project or File)</label>
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                <select
                  value={selectedProjectId}
                  onChange={(e) => {
                    setSelectedProjectId(e.target.value);
                    setUploadedFile(null);
                  }}
                  className="min-h-[44px] flex-1 rounded-xl border border-white/10 bg-[#181B23] px-3 text-sm text-white focus:border-[#00C2B8] focus:outline-none"
                >
                  {projects.length === 0 && <option value="">No saved projects</option>}
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      Project: {p.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#181B23] px-3.5 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  <FileAudio className="h-4 w-4 text-[#00C2B8]" />
                  <span>{uploadedFile ? 'Change File' : 'Upload Media'}</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/*,audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setUploadedFile(f);
                    e.target.value = '';
                  }}
                />
              </div>
              {uploadedFile && (
                <div className="mt-1.5 flex items-center justify-between text-xs text-[#00C2B8]">
                  <span className="truncate">Selected file: {uploadedFile.name}</span>
                  <button type="button" onClick={() => setUploadedFile(null)} className="underline ml-2">
                    Clear
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="text-xs font-medium text-zinc-400">Caption Language</label>
              <div className="mt-1.5 grid grid-cols-4 gap-1.5">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'ur', label: 'اردو' },
                    { id: 'en', label: 'English' },
                    { id: 'hi', label: 'हिन्दी' },
                  ] as const
                ).map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => setLanguage(l.id)}
                    className={`min-h-[40px] rounded-xl border text-xs font-medium transition-colors ${
                      language === l.id
                        ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                        : 'border-white/10 bg-[#181B23] text-zinc-300'
                    }`}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={loadingCaptions}
              onClick={handleGenerateCaptions}
              className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#00C2B8] text-sm font-semibold text-[#061214] transition-colors hover:bg-[#19D4CA] disabled:opacity-50"
            >
              {loadingCaptions ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Transcribing Speech...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  <span>Generate Auto Captions</span>
                </>
              )}
            </button>
          </div>

          {captionError && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
              {captionError}
            </div>
          )}

          {captions.length > 0 && (
            <div className="space-y-3 border-t border-white/8 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-zinc-300 tabular-nums">
                  {captions.length} segments {detectedLang ? `· ${detectedLang}` : ''}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadSrt}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#181B23] px-3 text-xs font-medium text-white hover:bg-white/10"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export .SRT</span>
                  </button>
                  {selectedProjectId && (
                    <button
                      type="button"
                      onClick={handleApplyCaptions}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#00C2B8] px-3 text-xs font-semibold text-[#061214]"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Add to Project</span>
                    </button>
                  )}
                </div>
              </div>

              {appliedMsg && <div className="text-xs font-medium text-emerald-400">{appliedMsg}</div>}

              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {captions.map((cap, idx) => (
                  <div key={cap.id} className="rounded-xl border border-white/8 bg-[#181B23] p-2.5">
                    <div className="mb-1 flex items-center justify-between text-[11px] font-mono-tabular text-zinc-400">
                      <span>
                        {formatTimecode(cap.startSec)} → {formatTimecode(cap.endSec)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCaptions((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-zinc-500 hover:text-red-300"
                      >
                        Remove
                      </button>
                    </div>
                    <input
                      type="text"
                      dir="auto"
                      value={cap.text}
                      onChange={(e) => {
                        const v = e.target.value;
                        setCaptions((prev) => prev.map((item, i) => (i === idx ? { ...item, text: v } : item)));
                      }}
                      className="w-full rounded-lg bg-[#12141A] px-2.5 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-[#00C2B8]"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Smart Editing Assistant Card */}
        <section className="rounded-2xl border border-white/8 bg-[#12141A] p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <Wand2 className="h-5 w-5 text-[#00C2B8]" />
            <h2 className="text-lg font-semibold text-white">Smart Editing Assistant</h2>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium text-zinc-400">Response Language</label>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'en', label: 'English' },
                    { id: 'ur', label: 'اردو' },
                    { id: 'hi', label: 'हिन्दी' },
                  ] as const
                ).map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => setAssistLang(l.id)}
                    className={`min-h-[40px] rounded-xl border text-xs font-medium ${
                      assistLang === l.id
                        ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                        : 'border-white/10 bg-[#181B23] text-zinc-300'
                    }`}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-zinc-400">What do you want to achieve?</label>
              <textarea
                rows={3}
                dir="auto"
                value={assistGoal}
                onChange={(e) => setAssistGoal(e.target.value)}
                placeholder="e.g. Make a punchy 20-second travel reel with a strong hook and cinematic look..."
                className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#181B23] p-3 text-sm text-white placeholder:text-zinc-500 focus:border-[#00C2B8] focus:outline-none"
              />
            </div>

            <button
              type="button"
              disabled={loadingAssist}
              onClick={handleRunAssist}
              className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-[#0A0B0E] transition-colors hover:bg-zinc-200 disabled:opacity-50"
            >
              {loadingAssist ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Analyzing Project...</span>
                </>
              ) : (
                <>
                  <Wand2 className="h-4 w-4" />
                  <span>Get Editing Recommendations</span>
                </>
              )}
            </button>
          </div>

          {assistError && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
              {assistError}
            </div>
          )}

          {assistResult && (
            <div className="space-y-3 border-t border-white/8 pt-4 text-sm">
              <p dir="auto" className="text-xs leading-relaxed text-zinc-300">
                {assistResult.summary}
              </p>

              <div className="rounded-xl border border-white/8 bg-[#181B23] p-3">
                <div className="text-[11px] font-medium text-zinc-400">Suggested Opening Hook & Look</div>
                <div dir="auto" className="mt-1 font-semibold text-white">
                  {assistResult.hookTitle}
                </div>
                <div className="mt-1 text-xs text-[#00C2B8]">Filter preset: {assistResult.suggestedFilter}</div>
                {selectedProjectId && (
                  <button
                    type="button"
                    onClick={() =>
                      onApplyAssistToProject(
                        selectedProjectId,
                        assistResult.hookTitle,
                        assistResult.suggestedFilter
                      )
                    }
                    className="mt-2.5 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#00C2B8] px-3 text-xs font-semibold text-[#061214]"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Apply Hook & Filter to Project</span>
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {assistResult.tips.map((tip, idx) => (
                  <div key={idx} className="rounded-xl border border-white/6 bg-[#181B23]/60 p-3">
                    <div dir="auto" className="text-xs font-semibold text-white">
                      {tip.title}
                    </div>
                    <div dir="auto" className="mt-0.5 text-xs text-zinc-400">
                      {tip.detail}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
