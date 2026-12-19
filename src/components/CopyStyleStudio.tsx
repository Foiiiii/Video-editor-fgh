import React, { useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Film,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  DEFAULT_COLOR_SETTINGS,
  type AspectRatio,
  type ClipAnimation,
  type MotionKeyframePreset,
  type SpeedCurvePreset,
  type TransitionType,
  type VideoEffectType,
} from '../types/editor';
import { formatDurationShort, probeImageFile, probeVideoFile } from '../lib/mediaUtils';
import { sanitizeColorPatch } from '../lib/autoGrade';
import {
  ALL_COPY_PARTS,
  TRENDING_STYLES,
  type CopyPartId,
  type StylePreset,
} from '../lib/stylePresets';
import {
  analyzeReferenceVideoLocal,
  buildOfflineStylePreset,
  type ReferenceVideoAnalysis,
} from '../lib/referenceAnalyzer';
import { VoiceMicButton } from './VoiceMicButton';

export interface TargetClipItem {
  id: string;
  file: File;
  kind: 'video' | 'image';
  duration: number;
  width: number;
  height: number;
  thumbnailDataUrl: string;
}

interface CopyStyleStudioProps {
  savedStyles: StylePreset[];
  useOfflineEngine: boolean;
  onSaveStyle: (preset: StylePreset) => void;
  onDeleteStyle: (id: string) => void;
  onRenameStyle: (id: string, name: string) => void;
  onApplyPresetToTargets: (
    preset: StylePreset,
    targets: TargetClipItem[],
    copyParts: CopyPartId[],
    customNote: string
  ) => Promise<void>;
  onSelectStyleForEditTab: (preset: StylePreset) => void;
}

const VALID_TRANSITIONS = new Set<TransitionType>([
  'none', 'fade', 'dissolve', 'slide-left', 'slide-right', 'zoom-in', 'zoom-out', 'wipe-right', 'spin', 'flash-white',
]);
const VALID_MOTIONS = new Set<MotionKeyframePreset>([
  'none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'drift-up',
]);
const VALID_ANIMS = new Set<ClipAnimation>([
  'none', 'fade-in', 'zoom-in', 'slide-up', 'slide-left', 'spin-in', 'pop',
]);
const VALID_EFFECTS = new Set<VideoEffectType>([
  'none', 'blur', 'glitch', 'vhs', 'shake', 'grain', 'light-leak', 'flash', 'zoom-pulse', 'cinema-bars',
]);
const VALID_CURVES = new Set<SpeedCurvePreset>(['normal', 'montage', 'hero', 'bullet']);
const VALID_RATIOS = new Set<AspectRatio>(['9:16', '16:9', '1:1', '4:5', '3:4', '21:9']);

function normalizeAiStyleResponse(
  raw: Record<string, unknown>,
  analysis: ReferenceVideoAnalysis,
  sourceName: string,
  userStyleName: string,
  copyParts: CopyPartId[]
): StylePreset {
  const transitions = Array.isArray(raw.transitions)
    ? raw.transitions.filter((t): t is TransitionType => VALID_TRANSITIONS.has(t as TransitionType))
    : [];
  const motionPresets = Array.isArray(raw.motionPresets)
    ? raw.motionPresets.filter((m): m is MotionKeyframePreset => VALID_MOTIONS.has(m as MotionKeyframePreset))
    : [];
  const avgCutSec = Math.max(1.0, Math.min(6.0, Number(raw.avgCutSec) || analysis.avgCutSec));
  const beat =
    raw.suggestedBeat === 'ambient' ||
    raw.suggestedBeat === 'lofi-beat' ||
    raw.suggestedBeat === 'pulse' ||
    raw.suggestedBeat === 'none'
      ? raw.suggestedBeat
      : analysis.suggestedBeat;

  const fallbackName = `${sourceName.replace(/\.[^/.]+$/, '').slice(0, 20)} Style`;
  const finalName =
    userStyleName.trim() ||
    (typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 44) : fallbackName);

  const colorRaw =
    raw.colorPatch && typeof raw.colorPatch === 'object'
      ? (raw.colorPatch as Record<string, unknown>)
      : {};

  return {
    id: `style_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: finalName,
    description:
      typeof raw.description === 'string' && raw.description.trim()
        ? raw.description.trim()
        : `Cloned style (${avgCutSec.toFixed(1)}s cuts${analysis.bpm ? `, ${analysis.bpm} BPM` : ''}).`,
    category: 'saved',
    platform:
      raw.platform === 'TikTok' ||
      raw.platform === 'IG Reels' ||
      raw.platform === 'FB Ad' ||
      raw.platform === 'YouTube'
        ? raw.platform
        : analysis.width < analysis.height
          ? 'IG Reels'
          : 'YouTube',
    tags: Array.isArray(raw.tags)
      ? raw.tags.map(String).slice(0, 4)
      : [`${avgCutSec.toFixed(1)}s cuts`, beat, String(colorRaw.preset || analysis.localPreset)],
    createdAt: Date.now(),
    thumbnailDataUrl: analysis.thumbnailDataUrl,
    sourceName,
    aspectRatio: VALID_RATIOS.has(raw.aspectRatio as AspectRatio)
      ? (raw.aspectRatio as AspectRatio)
      : analysis.width > analysis.height
        ? '16:9'
        : '9:16',
    bgMode: raw.bgMode === 'color' ? 'color' : 'blur',
    avgCutSec: Number(avgCutSec.toFixed(2)),
    speed: Math.max(0.55, Math.min(1.6, Number(raw.speed) || 1)),
    speedCurve: VALID_CURVES.has(raw.speedCurve as SpeedCurvePreset)
      ? (raw.speedCurve as SpeedCurvePreset)
      : 'normal',
    transitions: transitions.length > 0 ? transitions.slice(0, 3) : ['dissolve', 'fade'],
    transitionDuration: Math.max(0.22, Math.min(1.0, Number(raw.transitionDuration) || 0.4)),
    animIn: VALID_ANIMS.has(raw.animIn as ClipAnimation) ? (raw.animIn as ClipAnimation) : 'fade-in',
    motionPresets: motionPresets.length > 0 ? motionPresets.slice(0, 3) : ['zoom-in', 'drift-up'],
    effect: VALID_EFFECTS.has(raw.effect as VideoEffectType) ? (raw.effect as VideoEffectType) : 'none',
    effectIntensity: Math.max(0, Math.min(85, Number(raw.effectIntensity) || 30)),
    color: {
      ...DEFAULT_COLOR_SETTINGS,
      ...analysis.localColorPatch,
      ...sanitizeColorPatch(colorRaw),
    },
    suggestedBeat: beat,
    beatVolume: Math.max(0.15, Math.min(0.6, Number(raw.beatVolume) || 0.34)),
    addWhooshOnCuts: Boolean(raw.addWhooshOnCuts ?? avgCutSec <= 2.3),
    autoCutSilence: Boolean(raw.autoCutSilence ?? avgCutSec <= 2.6),
    captionTemplateId:
      typeof raw.captionTemplateId === 'string' && raw.captionTemplateId.trim()
        ? raw.captionTemplateId.trim()
        : 'karaoke-teal',
    generateAutoCaptions: Boolean(raw.generateAutoCaptions),
    copyParts,
    sampleMetrics: {
      bpm: analysis.bpm,
      detectedCuts: analysis.detectedCuts,
      lightingLabel: analysis.lightingLabel,
      duration: analysis.duration,
    },
  };
}

export const CopyStyleStudio: React.FC<CopyStyleStudioProps> = ({
  savedStyles,
  useOfflineEngine,
  onSaveStyle,
  onDeleteStyle,
  onRenameStyle,
  onApplyPresetToTargets,
  onSelectStyleForEditTab,
}) => {
  const refInputRef = useRef<HTMLInputElement>(null);
  const targetInputRef = useRef<HTMLInputElement>(null);

  const [refFile, setRefFile] = useState<File | null>(null);
  const [refThumb, setRefThumb] = useState<string>('');
  const [refDuration, setRefDuration] = useState(0);
  const [lastAnalysis, setLastAnalysis] = useState<ReferenceVideoAnalysis | null>(null);

  const [copyParts, setCopyParts] = useState<CopyPartId[]>([
    'cuts',
    'color',
    'transitions',
    'motion',
    'music',
    'captions',
  ]);
  const [styleName, setStyleName] = useState('');
  const [notes, setNotes] = useState('');

  const [targets, setTargets] = useState<TargetClipItem[]>([]);
  const [running, setRunning] = useState(false);
  const [statusStep, setStatusStep] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const togglePart = (id: CopyPartId) => {
    setCopyParts((prev) =>
      prev.includes(id)
        ? prev.length > 1
          ? prev.filter((p) => p !== id)
          : prev
        : [...prev, id]
    );
  };

  const handleRefFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setSavedNotice(null);
    setLastAnalysis(null);
    setRefFile(file);
    try {
      if (file.type.startsWith('video/')) {
        const meta = await probeVideoFile(file);
        setRefThumb(meta.thumbnailDataUrl);
        setRefDuration(meta.duration);
      } else {
        const meta = await probeImageFile(file);
        setRefThumb(meta.thumbnailDataUrl);
        setRefDuration(4);
      }
      if (!styleName.trim()) {
        setStyleName(`${file.name.replace(/\.[^/.]+$/, '').slice(0, 20)} Style`);
      }
    } catch {
      setError('Could not read reference file. Please try MP4, WebM, JPG, or PNG.');
    }
  };

  const handleTargetFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    const added: TargetClipItem[] = [];
    for (const file of Array.from(fileList)) {
      try {
        if (file.type.startsWith('video/')) {
          const meta = await probeVideoFile(file);
          added.push({
            id: `tgt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            file,
            kind: 'video',
            duration: meta.duration,
            width: meta.width,
            height: meta.height,
            thumbnailDataUrl: meta.thumbnailDataUrl,
          });
        } else if (file.type.startsWith('image/')) {
          const meta = await probeImageFile(file);
          added.push({
            id: `tgt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            file,
            kind: 'image',
            duration: 4,
            width: meta.width,
            height: meta.height,
            thumbnailDataUrl: meta.thumbnailDataUrl,
          });
        }
      } catch {
        // skip unreadable file
      }
    }
    setTargets((prev) => [...prev, ...added]);
  };

  const analyzeAndClone = async (applyToTarget: boolean, forceOffline = false) => {
    setError(null);
    setSavedNotice(null);
    if (!refFile) {
      setError('Upload a reference video first to copy its editing style.');
      return;
    }
    if (applyToTarget && targets.length === 0) {
      setError('Add your own video clip below to apply this style, or tap "Save Style Only".');
      return;
    }

    setRunning(true);
    try {
      setStatusStep('Analyzing cuts, color grade & music tempo...');
      const analysis = lastAnalysis ?? (await analyzeReferenceVideoLocal(refFile));
      setLastAnalysis(analysis);

      let preset: StylePreset;
      if (forceOffline || useOfflineEngine) {
        preset = buildOfflineStylePreset(analysis, styleName, refFile.name, copyParts);
      } else {
        setStatusStep('Cloning exact editing style with fast AI...');
        try {
          const res = await fetch('/api/ai/analyze-style', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(25000),
            body: JSON.stringify({
              frames: analysis.aiFramesBase64,
              metrics: {
                duration: analysis.duration,
                detectedCuts: analysis.detectedCuts,
                avgCutSec: analysis.avgCutSec,
                bpm: analysis.bpm,
                suggestedBeat: analysis.suggestedBeat,
                lightingLabel: analysis.lightingLabel,
                aspect: analysis.width < analysis.height ? '9:16' : '16:9',
              },
              copyParts,
              styleName: styleName.trim(),
              notes: notes.trim(),
            }),
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || 'Could not analyze reference style.');
          }
          preset = normalizeAiStyleResponse(
            data as Record<string, unknown>,
            analysis,
            refFile.name,
            styleName,
            copyParts
          );
        } catch (netErr) {
          if (netErr instanceof TypeError && !navigator.onLine) {
            preset = buildOfflineStylePreset(analysis, styleName, refFile.name, copyParts);
          } else {
            throw netErr;
          }
        }
      }

      onSaveStyle(preset);
      setSavedNotice(`Saved "${preset.name}" — ${preset.avgCutSec.toFixed(1)}s cuts, ${preset.color.preset}, ${preset.suggestedBeat} beat.`);

      if (applyToTarget && targets.length > 0) {
        setStatusStep('Applying cloned style to your video...');
        await onApplyPresetToTargets(preset, targets, copyParts, notes);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Style cloning failed. Try Instant Offline Clone.');
    } finally {
      setRunning(false);
      setStatusStep('');
    }
  };

  return (
    <div className="space-y-4">
      {/* Step 1: Reference Video */}
      <section className="space-y-3 rounded-2xl border border-white/10 bg-[#12141A] p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xs font-semibold text-white">1. Reference Video (Style Source)</h2>
            <p className="text-[11px] text-zinc-400">
              Upload any video you love — we detect its cuts, color look, BPM, transitions &amp; vibe.
            </p>
          </div>
          {refFile && (
            <button
              type="button"
              onClick={() => refInputRef.current?.click()}
              className="rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-white/15"
            >
              Change
            </button>
          )}
        </div>

        <input
          ref={refInputRef}
          type="file"
          accept="video/*,image/*"
          className="hidden"
          onChange={(e) => {
            handleRefFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {!refFile ? (
          <button
            type="button"
            onClick={() => refInputRef.current?.click()}
            className="flex min-h-[104px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#00C2B8]/40 bg-[#00C2B8]/[0.04] px-4 py-5 text-center hover:border-[#00C2B8]"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#00C2B8]/15 text-[#00C2B8]">
              <Copy className="h-5 w-5" />
            </div>
            <div className="text-xs font-semibold text-white">Upload Reference Video</div>
            <div className="text-[11px] text-zinc-400">Copy cuts, color grading, transitions &amp; beat</div>
          </button>
        ) : (
          <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/30 p-2.5">
            {refThumb ? (
              <img src={refThumb} alt={refFile.name} className="h-16 w-16 shrink-0 rounded-lg object-cover" />
            ) : (
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-white/5 text-zinc-400">
                <Film className="h-6 w-6" />
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="truncate text-xs font-semibold text-white">{refFile.name}</div>
              <div className="flex flex-wrap gap-1.5 text-[10px]">
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-zinc-200">
                  {formatDurationShort(refDuration)}
                </span>
                {lastAnalysis && (
                  <>
                    <span className="rounded bg-[#00C2B8]/18 px-1.5 py-0.5 font-medium text-[#00C2B8]">
                      {lastAnalysis.avgCutSec.toFixed(1)}s cuts
                    </span>
                    {lastAnalysis.bpm && (
                      <span className="rounded bg-amber-400/18 px-1.5 py-0.5 font-medium text-amber-200">
                        {lastAnalysis.bpm} BPM
                      </span>
                    )}
                    <span className="rounded bg-white/10 px-1.5 py-0.5 text-zinc-300">
                      {lastAnalysis.lightingLabel}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* What to Copy Toggles */}
        <div>
          <div className="mb-1.5 text-[11px] font-medium text-zinc-300">Select what to copy</div>
          <div className="flex flex-wrap gap-1.5">
            {ALL_COPY_PARTS.map((part) => {
              const active = copyParts.includes(part.id);
              return (
                <button
                  key={part.id}
                  type="button"
                  onClick={() => togglePart(part.id)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                    active
                      ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                      : 'border-white/10 bg-white/5 text-zinc-400 hover:text-white'
                  }`}
                >
                  {active && <Check className="h-3 w-3" />}
                  <span>{part.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Name & Notes */}
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            type="text"
            value={styleName}
            onChange={(e) => setStyleName(e.target.value)}
            placeholder="Style name (e.g. Viral Bike Edit)"
            className="min-h-[38px] rounded-xl border border-white/10 bg-black/40 px-3 text-xs text-white placeholder:text-zinc-500 focus:border-[#00C2B8] focus:outline-none"
          />
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              dir="auto"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional note (e.g. keep Urdu captions)"
              className="min-h-[38px] min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 text-xs text-white placeholder:text-zinc-500 focus:border-[#00C2B8] focus:outline-none"
            />
            <VoiceMicButton
              label=""
              disabled={running}
              onTranscript={(txt) => setNotes((p) => (p.trim() ? `${p.trim()} ${txt}` : txt))}
              onError={(msg) => setError(msg)}
            />
          </div>
        </div>
      </section>

      {/* Step 2: Optional Target Video to Apply Immediately */}
      <section className="space-y-3 rounded-2xl border border-white/10 bg-[#12141A] p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xs font-semibold text-white">2. Apply to Your Video (Optional)</h2>
            <p className="text-[11px] text-zinc-400">
              Skip this to just save the style, or add your video to clone the style onto it now.
            </p>
          </div>
          <button
            type="button"
            onClick={() => targetInputRef.current?.click()}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-white/10 px-2.5 text-[11px] font-medium text-white hover:bg-white/15"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add</span>
          </button>
        </div>

        <input
          ref={targetInputRef}
          type="file"
          accept="video/*,image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            handleTargetFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {targets.length > 0 ? (
          <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
            {targets.map((t) => (
              <div key={t.id} className="relative h-16 w-20 shrink-0 overflow-hidden rounded-lg border border-white/12 bg-black">
                <img src={t.thumbnailDataUrl} alt={t.file.name} className="h-full w-full object-cover" />
                <button
                  type="button"
                  onClick={() => setTargets((prev) => prev.filter((x) => x.id !== t.id))}
                  aria-label="Remove target clip"
                  className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-white hover:bg-red-500"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
                <span className="absolute bottom-0.5 left-1 rounded bg-black/70 px-1 text-[9px] text-white">
                  {formatDurationShort(t.duration)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => targetInputRef.current?.click()}
            className="flex min-h-[60px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/14 bg-black/20 text-xs text-zinc-400 hover:border-white/30 hover:text-white"
          >
            <Upload className="h-4 w-4" />
            <span>Add your clip(s) to apply cloned style</span>
          </button>
        )}
      </section>

      {savedNotice && (
        <div className="rounded-xl border border-[#00C2B8]/30 bg-[#00C2B8]/10 px-4 py-2.5 text-xs text-[#C7F9F5]">
          {savedNotice}
        </div>
      )}

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/12 px-4 py-2.5 text-xs text-red-200">
          <span>{error}</span>
          {refFile && (
            <button
              type="button"
              onClick={() => analyzeAndClone(targets.length > 0, true)}
              className="shrink-0 rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/25"
            >
              Instant Offline Clone
            </button>
          )}
        </div>
      )}

      {/* Primary Actions */}
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={running || !refFile}
          onClick={() => analyzeAndClone(false, false)}
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/8 px-4 text-xs font-bold text-white hover:bg-white/14 disabled:opacity-45"
        >
          {running && !targets.length ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Bookmark className="h-4 w-4 text-[#00C2B8]" />
          )}
          <span>{running && statusStep ? statusStep : 'Analyze & Save Style'}</span>
        </button>

        <button
          type="button"
          disabled={running || !refFile || targets.length === 0}
          onClick={() => analyzeAndClone(true, false)}
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-[#00C2B8] px-4 text-xs font-bold text-[#041416] hover:bg-[#19D4CA] disabled:opacity-45"
        >
          {running && targets.length > 0 ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Wand2 className="h-4 w-4" />
          )}
          <span>Copy &amp; Apply to My Video</span>
        </button>
      </div>

      {/* Saved Styles Shelf */}
      <section className="space-y-2.5 rounded-2xl border border-white/10 bg-[#12141A] p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-white">
            Saved Styles Library ({savedStyles.length})
          </h2>
          <span className="text-[10px] text-zinc-500">Stored locally &amp; works offline</span>
        </div>

        {savedStyles.length === 0 ? (
          <div className="rounded-xl bg-black/25 px-4 py-5 text-center text-xs text-zinc-500">
            No saved styles yet. Upload a reference video above to clone and save its exact cuts, grade &amp; beat.
          </div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {savedStyles.map((st) => (
              <div
                key={st.id}
                className="flex flex-col gap-2 rounded-xl border border-white/10 bg-black/30 p-2.5"
              >
                <div className="flex items-start gap-2.5">
                  {st.thumbnailDataUrl ? (
                    <img
                      src={st.thumbnailDataUrl}
                      alt={st.name}
                      className="h-12 w-12 shrink-0 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#00C2B8]/12 text-[#00C2B8]">
                      <Sparkles className="h-5 w-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    {editingId === st.id ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              onRenameStyle(st.id, renameDraft);
                              setEditingId(null);
                            }
                          }}
                          autoFocus
                          className="w-full rounded bg-black/60 px-2 py-0.5 text-xs text-white focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onRenameStyle(st.id, renameDraft);
                            setEditingId(null);
                          }}
                          className="rounded bg-[#00C2B8] px-1.5 py-0.5 text-[10px] font-bold text-black"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <div className="truncate text-xs font-semibold text-white">{st.name}</div>
                    )}
                    <div className="mt-0.5 line-clamp-1 text-[10px] text-zinc-400">
                      {st.avgCutSec.toFixed(1)}s cuts · {st.color.preset} · {st.suggestedBeat}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (targets.length > 0) {
                        onApplyPresetToTargets(st, targets, st.copyParts || copyParts, notes);
                      } else {
                        onSelectStyleForEditTab(st);
                      }
                    }}
                    className="flex-1 rounded-lg bg-[#00C2B8]/18 py-1.5 text-[11px] font-semibold text-[#00C2B8] hover:bg-[#00C2B8]/28"
                  >
                    {targets.length > 0 ? 'Apply to My Video' : 'Use in Edit Video'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(st.id);
                      setRenameDraft(st.name);
                    }}
                    aria-label="Rename style"
                    className="rounded-lg bg-white/8 p-1.5 text-zinc-300 hover:bg-white/15"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteStyle(st.id)}
                    aria-label="Delete style"
                    className="rounded-lg bg-white/8 p-1.5 text-zinc-300 hover:bg-red-500/20 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Trending Social Designs Preview */}
      <section className="space-y-2 rounded-2xl border border-white/10 bg-[#12141A] p-4">
        <div className="text-xs font-semibold text-white">Trending Social &amp; Ad Designs</div>
        <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
          {TRENDING_STYLES.map((trend) => (
            <button
              key={trend.id}
              type="button"
              onClick={() => onSelectStyleForEditTab(trend)}
              className="min-w-[168px] shrink-0 rounded-xl border border-white/10 bg-black/30 p-3 text-left transition-colors hover:border-[#00C2B8]/60 hover:bg-[#00C2B8]/[0.05]"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold text-white">{trend.name}</span>
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] text-zinc-300">
                  {trend.platform}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-zinc-400">
                {trend.description}
              </p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
};
