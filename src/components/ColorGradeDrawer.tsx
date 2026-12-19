import React, { useState } from 'react';
import { Check, Loader2, RotateCcw, Sparkles, Wand2 } from 'lucide-react';
import {
  DEFAULT_COLOR_SETTINGS,
  type ColorSettings,
  type FilterPreset,
  type TimelineClip,
} from '../types/editor';
import { ColorWheel } from './ColorWheel';
import { getFilterPresetCss } from '../lib/renderFrame';
import {
  analyzeFrameAutoGradeLocal,
  sanitizeColorPatch,
  type AutoGradeResult,
  type GradeRecommendation,
} from '../lib/autoGrade';

export interface CapturedFrameData {
  dataUrl: string;
  base64: string;
  mimeType: string;
  canvas: HTMLCanvasElement;
}

interface ColorGradeDrawerProps {
  clip: TimelineClip;
  thumb?: string;
  onUpdateClip: (id: string, patch: Partial<TimelineClip>, commit?: boolean) => void;
  onApplyColorToAll: (color: ColorSettings) => void;
  onCaptureCurrentFrame?: () => CapturedFrameData | null;
}

type GradeTab = 'auto' | 'wheels' | 'light' | 'color' | 'luts';

const LIGHT_CONTROLS = [
  { key: 'exposure', label: 'Exposure', min: -50, max: 50 },
  { key: 'contrast', label: 'Contrast', min: -50, max: 50 },
  { key: 'highlights', label: 'Highlights', min: -50, max: 50 },
  { key: 'shadows', label: 'Shadows', min: -50, max: 50 },
  { key: 'whites', label: 'Whites', min: -50, max: 50 },
  { key: 'blacks', label: 'Blacks', min: -50, max: 50 },
  { key: 'brightness', label: 'Brightness', min: -50, max: 50 },
  { key: 'fade', label: 'Film Fade', min: 0, max: 100 },
] as const;

const COLOR_CONTROLS = [
  { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
  { key: 'vibrance', label: 'Vibrance', min: -100, max: 100 },
  { key: 'temperature', label: 'Temp', min: -50, max: 50 },
  { key: 'tint', label: 'Tint', min: -50, max: 50 },
  { key: 'vignette', label: 'Vignette', min: 0, max: 100 },
  { key: 'grain', label: 'Film Grain', min: 0, max: 100 },
] as const;

const PRO_LUTS: Array<{ id: FilterPreset; label: string }> = [
  { id: 'original', label: 'Natural' },
  { id: 'teal-orange', label: 'Teal & Orange' },
  { id: 'kodak', label: 'Kodak 2383' },
  { id: 'fuji', label: 'Fuji Eterna' },
  { id: 'cinematic', label: 'Cinema' },
  { id: 'moody', label: 'Moody Film' },
  { id: 'golden', label: 'Warm Sunset' },
  { id: 'crisp', label: 'Crisp Studio' },
  { id: 'cyber', label: 'Night Neon' },
  { id: 'noir', label: 'Classic B&W' },
];

export const ColorGradeDrawer: React.FC<ColorGradeDrawerProps> = ({
  clip,
  thumb,
  onUpdateClip,
  onApplyColorToAll,
  onCaptureCurrentFrame,
}) => {
  const [tab, setTab] = useState<GradeTab>('auto');
  const [activeLightKey, setActiveLightKey] = useState<(typeof LIGHT_CONTROLS)[number]['key']>('exposure');
  const [activeColorKey, setActiveColorKey] = useState<(typeof COLOR_CONTROLS)[number]['key']>('saturation');
  const [analysis, setAnalysis] = useState<AutoGradeResult | null>(null);
  const [activeRecName, setActiveRecName] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const c = clip.color;

  const setPatch = (patch: Partial<ColorSettings>, commit = false) => {
    onUpdateClip(clip.id, { color: { ...c, ...patch } }, commit);
  };

  const applyRecommendation = (rec: GradeRecommendation) => {
    setActiveRecName(rec.name);
    onUpdateClip(
      clip.id,
      { color: { ...DEFAULT_COLOR_SETTINGS, ...rec.colorPatch } },
      true
    );
  };

  const runInstantAutoGrade = () => {
    setAiError(null);
    const snap = onCaptureCurrentFrame?.();
    if (!snap) {
      setAiError('Play or scrub to a visible video frame first.');
      return;
    }
    const result = analyzeFrameAutoGradeLocal(snap.canvas);
    setAnalysis(result);
    if (result.recommendations[0]) {
      applyRecommendation(result.recommendations[0]);
    }
  };

  const runAiAutoGrade = async () => {
    setAiError(null);
    const snap = onCaptureCurrentFrame?.();
    if (!snap || !snap.base64) {
      setAiError('Play or scrub to a visible video frame first.');
      return;
    }
    setAiLoading(true);
    try {
      const localStats = analyzeFrameAutoGradeLocal(snap.canvas);
      if (!navigator.onLine) {
        setAnalysis(localStats);
        if (localStats.recommendations[0]) applyRecommendation(localStats.recommendations[0]);
        return;
      }

      const sceneHint = localStats.stats
        ? `${localStats.lightingLabel}, p5=${localStats.stats.p5}, p50=${localStats.stats.p50}, p95=${localStats.stats.p95}, sat=${localStats.stats.avgSat.toFixed(2)}`
        : localStats.lightingLabel;

      try {
        const res = await fetch('/api/ai/auto-grade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify({
            imageBase64: snap.base64,
            mimeType: snap.mimeType,
            sceneHint,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'AI analysis failed');
        }

        const recs: GradeRecommendation[] = (Array.isArray(data.recommendations) ? data.recommendations : [])
          .slice(0, 3)
          .map((r: { name?: string; reason?: string; colorPatch?: Record<string, unknown> }) => ({
            name: String(r.name || 'Suggested Look'),
            reason: String(r.reason || 'Tailored for this frame'),
            colorPatch: sanitizeColorPatch(r.colorPatch || {}),
          }));

        if (recs.length === 0) {
          setAnalysis(localStats);
          if (localStats.recommendations[0]) applyRecommendation(localStats.recommendations[0]);
          return;
        }

        setAnalysis({
          lightingLabel: String(data.lightingLabel || localStats.lightingLabel),
          sceneAnalysis: String(data.sceneAnalysis || localStats.sceneAnalysis),
          recommendations: recs,
          source: 'ai',
        });
        applyRecommendation(recs[0]);
      } catch (netErr) {
        if (netErr instanceof TypeError || !navigator.onLine) {
          setAnalysis(localStats);
          if (localStats.recommendations[0]) applyRecommendation(localStats.recommendations[0]);
        } else {
          throw netErr;
        }
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI analysis failed. Try Instant Auto.');
    } finally {
      setAiLoading(false);
    }
  };

  const activeLightCtrl =
    LIGHT_CONTROLS.find((item) => item.key === activeLightKey) ?? LIGHT_CONTROLS[0];
  const activeColorCtrl =
    COLOR_CONTROLS.find((item) => item.key === activeColorKey) ?? COLOR_CONTROLS[0];

  return (
    <div className="space-y-2">
      {/* Compact Sub-tabs */}
      <div className="flex items-center gap-1.5">
        <div className="grid flex-1 grid-cols-5 gap-1 rounded-xl bg-black/45 p-0.5">
          {(
            [
              { id: 'auto', label: 'Auto' },
              { id: 'light', label: 'Light' },
              { id: 'color', label: 'Color' },
              { id: 'wheels', label: 'Wheels' },
              { id: 'luts', label: 'LUTs' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[28px] rounded-lg text-[11px] font-medium transition-colors ${
                tab === t.id ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => onApplyColorToAll({ ...c })}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-white/10 px-2.5 text-[10px] font-medium text-white hover:bg-white/15"
          title="Apply grade to all clips"
        >
          <Check className="h-3 w-3 text-[#00C2B8]" />
          <span>All</span>
        </button>
      </div>

      {/* AUTO COLOR GRADING */}
      {tab === 'auto' && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={runInstantAutoGrade}
              disabled={aiLoading}
              className="flex min-h-[34px] items-center justify-center gap-1.5 rounded-xl bg-white/10 px-3 text-[11px] font-semibold text-white hover:bg-white/15 disabled:opacity-50"
            >
              <Wand2 className="h-3.5 w-3.5 text-[#00C2B8]" />
              <span>Instant Auto</span>
            </button>
            <button
              type="button"
              onClick={runAiAutoGrade}
              disabled={aiLoading}
              className="flex min-h-[34px] items-center justify-center gap-1.5 rounded-xl bg-[#00C2B8] px-3 text-[11px] font-semibold text-[#041416] hover:bg-[#19D4CA] disabled:opacity-60"
            >
              {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              <span>{aiLoading ? 'Analyzing...' : 'AI Analyze'}</span>
            </button>
          </div>

          {aiError && (
            <div className="rounded-lg border border-red-500/25 bg-red-500/12 px-2.5 py-1.5 text-[10px] text-red-200">
              {aiError}
            </div>
          )}

          {analysis ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate rounded-md bg-[#00C2B8]/18 px-1.5 py-0.5 text-[10px] font-semibold text-[#00C2B8]">
                  {analysis.lightingLabel}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveRecName(null);
                    onUpdateClip(clip.id, { color: { ...DEFAULT_COLOR_SETTINGS } }, true);
                  }}
                  className="inline-flex items-center gap-1 text-[10px] text-zinc-400 hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset</span>
                </button>
              </div>

              {/* Horizontal scrollable recommendations strip */}
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
                {analysis.recommendations.map((rec) => {
                  const isActive = activeRecName === rec.name;
                  return (
                    <button
                      key={rec.name}
                      type="button"
                      onClick={() => applyRecommendation(rec)}
                      className={`min-w-[132px] shrink-0 rounded-xl border px-2.5 py-1.5 text-left transition-colors ${
                        isActive
                          ? 'border-[#00C2B8] bg-[#00C2B8]/12'
                          : 'border-white/10 bg-white/[0.04] hover:bg-white/[0.08]'
                      }`}
                    >
                      <span className="block truncate text-[11px] font-semibold text-white">
                        {rec.name}
                      </span>
                      <span className="block truncate text-[9px] text-zinc-400">
                        {rec.reason}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="py-2 text-center text-[11px] text-zinc-400">
              Tap Instant Auto or AI Analyze to get 3 tailored grades while keeping your video large.
            </p>
          )}
        </div>
      )}

      {/* CAPCUT-STYLE HORIZONTAL SCROLL LIGHT BAR + 1 BIG SLIDER */}
      {tab === 'light' && (
        <div className="space-y-2.5">
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {LIGHT_CONTROLS.map((item) => {
              const val = c[item.key] ?? 0;
              const active = activeLightKey === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveLightKey(item.key)}
                  className={`flex min-w-[66px] shrink-0 flex-col items-center rounded-xl border px-2 py-1.5 transition-colors ${
                    active
                      ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                      : 'border-white/8 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
                  }`}
                >
                  <span className="font-mono-tabular text-[11px] font-semibold leading-none">
                    {val > 0 ? `+${val}` : val}
                  </span>
                  <span className="mt-1 whitespace-nowrap text-[10px] leading-none">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 px-0.5">
            <span className="w-16 shrink-0 text-[11px] font-medium text-zinc-200">
              {activeLightCtrl.label}
            </span>
            <input
              type="range"
              min={activeLightCtrl.min}
              max={activeLightCtrl.max}
              value={c[activeLightCtrl.key] ?? 0}
              onChange={(e) => setPatch({ [activeLightCtrl.key]: Number(e.target.value) }, false)}
              onPointerUp={() => onUpdateClip(clip.id, {}, true)}
              className="studio-slider flex-1"
            />
            <button
              type="button"
              onClick={() => setPatch({ [activeLightCtrl.key]: 0 }, true)}
              className="font-mono-tabular w-9 shrink-0 text-right text-[11px] text-zinc-300 hover:text-white"
              title="Tap to reset this slider"
            >
              {c[activeLightCtrl.key] ?? 0}
            </button>
          </div>
        </div>
      )}

      {/* CAPCUT-STYLE HORIZONTAL SCROLL COLOR BAR + 1 BIG SLIDER */}
      {tab === 'color' && (
        <div className="space-y-2.5">
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {COLOR_CONTROLS.map((item) => {
              const val = c[item.key] ?? 0;
              const active = activeColorKey === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveColorKey(item.key)}
                  className={`flex min-w-[66px] shrink-0 flex-col items-center rounded-xl border px-2 py-1.5 transition-colors ${
                    active
                      ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                      : 'border-white/8 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
                  }`}
                >
                  <span className="font-mono-tabular text-[11px] font-semibold leading-none">
                    {val > 0 ? `+${val}` : val}
                  </span>
                  <span className="mt-1 whitespace-nowrap text-[10px] leading-none">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 px-0.5">
            <span className="w-16 shrink-0 text-[11px] font-medium text-zinc-200">
              {activeColorCtrl.label}
            </span>
            <input
              type="range"
              min={activeColorCtrl.min}
              max={activeColorCtrl.max}
              value={c[activeColorCtrl.key] ?? 0}
              onChange={(e) => setPatch({ [activeColorCtrl.key]: Number(e.target.value) }, false)}
              onPointerUp={() => onUpdateClip(clip.id, {}, true)}
              className="studio-slider flex-1"
            />
            <button
              type="button"
              onClick={() => {
                setActiveRecName(null);
                onUpdateClip(clip.id, { color: { ...DEFAULT_COLOR_SETTINGS } }, true);
              }}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/8 text-zinc-300 hover:bg-white/15"
              aria-label="Reset color grade"
              title="Reset entire color grade"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 3-WAY COLOR WHEELS (compact horizontal scroll row) */}
      {tab === 'wheels' && (
        <div className="flex items-center gap-4 overflow-x-auto no-scrollbar px-1 py-0.5">
          <div className="flex min-w-[260px] flex-1 items-center justify-around">
            <ColorWheel
              label="Shadows"
              r={c.liftR ?? 0}
              g={c.liftG ?? 0}
              b={c.liftB ?? 0}
              onChange={(r, g, b, commit) => setPatch({ liftR: r, liftG: g, liftB: b }, commit)}
            />
            <ColorWheel
              label="Midtones"
              r={c.gammaR ?? 0}
              g={c.gammaG ?? 0}
              b={c.gammaB ?? 0}
              onChange={(r, g, b, commit) => setPatch({ gammaR: r, gammaG: g, gammaB: b }, commit)}
            />
            <ColorWheel
              label="Highlights"
              r={c.gainR ?? 0}
              g={c.gainG ?? 0}
              b={c.gainB ?? 0}
              onChange={(r, g, b, commit) => setPatch({ gainR: r, gainG: g, gainB: b }, commit)}
            />
          </div>
          <button
            type="button"
            onClick={() =>
              setPatch(
                { liftR: 0, liftG: 0, liftB: 0, gammaR: 0, gammaG: 0, gammaB: 0, gainR: 0, gainG: 0, gainB: 0 },
                true
              )
            }
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/8 text-zinc-300 hover:bg-white/15"
            aria-label="Reset wheels"
            title="Reset wheels"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* PRO CINEMA LUTS (horizontal scroll) */}
      {tab === 'luts' && (
        <div className="space-y-2">
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {PRO_LUTS.map((lut) => {
              const active = c.preset === lut.id;
              return (
                <button
                  key={lut.id}
                  type="button"
                  onClick={() => setPatch({ preset: lut.id }, true)}
                  className="flex shrink-0 flex-col items-center gap-1"
                >
                  <div
                    className={`h-11 w-12 overflow-hidden rounded-lg border-2 ${
                      active ? 'border-[#00C2B8]' : 'border-transparent'
                    }`}
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={lut.label}
                        style={{ filter: getFilterPresetCss(lut.id) }}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div
                        style={{ filter: getFilterPresetCss(lut.id) }}
                        className="h-full w-full bg-gradient-to-br from-teal-500 via-sky-700 to-amber-500"
                      />
                    )}
                  </div>
                  <span className={`whitespace-nowrap text-[9px] ${active ? 'font-semibold text-[#00C2B8]' : 'text-zinc-400'}`}>
                    {lut.label}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-3">
            <span className="w-14 text-[11px] text-zinc-400">Strength</span>
            <input
              type="range"
              min={0}
              max={100}
              value={c.intensity ?? 100}
              onChange={(e) => setPatch({ intensity: Number(e.target.value) }, false)}
              onPointerUp={() => onUpdateClip(clip.id, {}, true)}
              className="studio-slider flex-1"
            />
            <span className="font-mono-tabular w-8 text-right text-[11px] text-white">
              {c.intensity ?? 100}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
