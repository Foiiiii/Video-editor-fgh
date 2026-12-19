import React, { useRef, useState } from 'react';
import {
  Check,
  Download,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { TextAnimation, TextOverlay, VideoProject } from '../types/editor';
import {
  applyCaptionTemplatePatch,
  CAPTION_FONTS,
  CAPTION_TEMPLATES,
} from '../lib/captionTemplates';
import {
  downloadBlob,
  extractTimelineAudioWavBase64,
  formatTimecode,
  generateSrtString,
  parseSrtString,
} from '../lib/mediaUtils';

interface ProCaptionsDrawerProps {
  project: VideoProject;
  selectedText: TextOverlay | null;
  onAddCaptions: (caps: TextOverlay[]) => void;
  onUpdateText: (id: string, patch: Partial<TextOverlay>, commit?: boolean) => void;
  onApplyStyleToAll: (patch: Partial<TextOverlay>) => void;
  onDeleteText: (id: string) => void;
  onSelectAndSeek: (ov: TextOverlay) => void;
}

type CapTab = 'generate' | 'templates' | 'style' | 'animate';

const ANIMS: Array<{ id: TextAnimation; label: string }> = [
  { id: 'karaoke', label: 'Karaoke' },
  { id: 'word-pop', label: 'Word Pop' },
  { id: 'pop', label: 'Pop' },
  { id: 'fade', label: 'Fade' },
  { id: 'slide-up', label: 'Slide Up' },
  { id: 'bounce', label: 'Bounce' },
  { id: 'typewriter', label: 'Typewrite' },
  { id: 'none', label: 'None' },
];

export const ProCaptionsDrawer: React.FC<ProCaptionsDrawerProps> = ({
  project,
  selectedText,
  onAddCaptions,
  onUpdateText,
  onApplyStyleToAll,
  onDeleteText,
  onSelectAndSeek,
}) => {
  const [tab, setTab] = useState<CapTab>('generate');
  const [aiLang, setAiLang] = useState<'auto' | 'ur' | 'en' | 'hi'>('auto');
  const [selectedTplId, setSelectedTplId] = useState<string>('bold-impact');
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const srtInputRef = useRef<HTMLInputElement>(null);

  const activeOv = selectedText ?? project.textOverlays.find((t) => t.isCaption) ?? project.textOverlays[0] ?? null;
  const activeTemplate = CAPTION_TEMPLATES.find((t) => t.id === selectedTplId) ?? CAPTION_TEMPLATES[0];

  const runAutoCaptions = async () => {
    setErrMsg(null);
    setOkMsg(null);
    setLoading(true);
    try {
      const payload = await extractTimelineAudioWavBase64(project);
      const res = await fetch('/api/ai/auto-captions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, language: aiLang }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Auto captions failed');
      const segs = (data.segments || []) as Array<{ startSec: number; endSec: number; text: string }>;
      if (segs.length === 0) {
        setErrMsg('No clear speech detected in audio.');
        return;
      }

      // Smart template pick if Urdu or Hindi selected/detected
      let tpl = activeTemplate;
      const detected = String(data.detectedLanguage || '').toLowerCase();
      if (aiLang === 'ur' || detected.includes('urdu')) {
        tpl = CAPTION_TEMPLATES.find((t) => t.id === 'urdu-modern') ?? tpl;
        setSelectedTplId(tpl.id);
      } else if (aiLang === 'hi' || detected.includes('hindi')) {
        tpl = CAPTION_TEMPLATES.find((t) => t.id === 'hindi-bold') ?? tpl;
        setSelectedTplId(tpl.id);
      }

      const baseStyle = applyCaptionTemplatePatch(tpl);
      const overlays: TextOverlay[] = segs.map((s, idx) => ({
        id: `cap_${Date.now()}_${idx}`,
        text: s.text,
        startTime: s.startSec,
        duration: Math.max(0.4, s.endSec - s.startSec),
        x: 0.5,
        y: baseStyle.y ?? 0.8,
        fontFamily: baseStyle.fontFamily || 'Montserrat',
        fontSize: baseStyle.fontSize ?? 52,
        color: baseStyle.color || '#FFFFFF',
        bgColor: baseStyle.bgColor || '#000000',
        bgOpacity: baseStyle.bgOpacity ?? 0,
        bgRadius: baseStyle.bgRadius ?? 14,
        bold: baseStyle.bold ?? true,
        italic: baseStyle.italic ?? false,
        align: 'center',
        outline: baseStyle.outline ?? true,
        strokeColor: baseStyle.strokeColor || '#000000',
        strokeWidth: baseStyle.strokeWidth ?? 8,
        shadow: baseStyle.shadow ?? true,
        glowColor: baseStyle.glowColor || '#00C2B8',
        glowBlur: baseStyle.glowBlur ?? 0,
        highlightColor: baseStyle.highlightColor || '#FFE54C',
        uppercase: baseStyle.uppercase ?? false,
        letterSpacing: baseStyle.letterSpacing ?? 0,
        lineHeight: baseStyle.lineHeight ?? 1.28,
        rotationDeg: 0,
        animation: baseStyle.animation ?? 'karaoke',
        templateId: tpl.id,
        isCaption: true,
        isSticker: false,
      }));
      onAddCaptions(overlays);
      setOkMsg(`Added ${overlays.length} captions (${data.detectedLanguage || 'Detected'}).`);
      setTab('templates');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Caption generation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleImportSrt = async (file: File | undefined) => {
    if (!file) return;
    const raw = await file.text();
    const parsed = parseSrtString(raw);
    if (parsed.length > 0) {
      const tplPatch = applyCaptionTemplatePatch(activeTemplate);
      onAddCaptions(parsed.map((p) => ({ ...p, ...tplPatch })));
      setOkMsg(`Imported ${parsed.length} subtitles from SRT.`);
      setErrMsg(null);
      setTab('templates');
    } else {
      setErrMsg('No valid subtitle entries found in that SRT file.');
    }
  };

  const handleApplyTemplate = (tplId: string) => {
    setSelectedTplId(tplId);
    const tpl = CAPTION_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    const patch = applyCaptionTemplatePatch(tpl);
    if (project.textOverlays.length > 0) {
      if (selectedText && !selectedText.isSticker) {
        onUpdateText(selectedText.id, patch, true);
      } else {
        onApplyStyleToAll(patch);
      }
      setOkMsg(`Applied "${tpl.name}" template.`);
    }
  };

  return (
    <div className="space-y-3">
      {/* Compact CapCut-style sub-tabs */}
      <div className="grid grid-cols-4 gap-1 rounded-xl bg-black/40 p-1">
        {(
          [
            { id: 'generate', label: 'AI Auto' },
            { id: 'templates', label: 'Templates' },
            { id: 'style', label: 'Font/Color' },
            { id: 'animate', label: 'Anim/Edit' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-[30px] rounded-lg text-[11px] font-medium transition-colors ${
              tab === t.id ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: AI AUTO GENERATE + SRT */}
      {tab === 'generate' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-4 gap-1.5">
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
                onClick={() => setAiLang(l.id)}
                className={`min-h-[34px] rounded-lg text-xs font-medium ${
                  aiLang === l.id ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/8 text-zinc-200'
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={runAutoCaptions}
              className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#00C2B8] px-4 text-xs font-semibold text-[#041416] disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              <span>{loading ? 'Transcribing...' : 'Generate Auto Captions'}</span>
            </button>
            <button
              type="button"
              onClick={() => srtInputRef.current?.click()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/15"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>.SRT</span>
            </button>
            {project.textOverlays.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const srt = generateSrtString(project.textOverlays.filter((t) => !t.isSticker));
                  downloadBlob(
                    new Blob([srt], { type: 'text/plain;charset=utf-8' }),
                    `${project.title || 'captions'}.srt`
                  );
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/15"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export</span>
              </button>
            )}
          </div>
          {errMsg && <div className="text-[11px] text-red-300">{errMsg}</div>}
          {okMsg && <div className="text-[11px] text-emerald-300">{okMsg}</div>}
        </div>
      )}

      {/* TAB 2: PRO TEMPLATES (15 CapCut / Premiere / DaVinci-style looks) */}
      {tab === 'templates' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {CAPTION_TEMPLATES.map((tpl) => {
              const active = (activeOv?.templateId ?? selectedTplId) === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => handleApplyTemplate(tpl.id)}
                  className={`flex h-16 flex-col items-center justify-center rounded-xl border p-1.5 transition-colors ${
                    active
                      ? 'border-[#00C2B8] bg-[#00C2B8]/15'
                      : 'border-white/10 bg-[#1B1F29] hover:border-white/25'
                  }`}
                >
                  <span
                    className="text-xs leading-tight truncate max-w-full px-1.5 py-0.5"
                    style={{
                      fontFamily: `"${tpl.style.fontFamily}", sans-serif`,
                      color: tpl.style.color,
                      fontWeight: tpl.style.bold ? 800 : 500,
                      fontStyle: tpl.style.italic ? 'italic' : 'normal',
                      backgroundColor:
                        tpl.style.bgOpacity > 0.05 ? tpl.style.bgColor : 'transparent',
                      borderRadius: tpl.style.bgOpacity > 0.05 ? 6 : 0,
                      textShadow: tpl.style.glowBlur
                        ? `0 0 8px ${tpl.style.glowColor || '#00C2B8'}`
                        : tpl.style.outline
                          ? `1px 1px 0 ${tpl.style.strokeColor || '#000'}, -1px -1px 0 ${tpl.style.strokeColor || '#000'}`
                          : undefined,
                    }}
                  >
                    {tpl.previewText}
                    {tpl.previewHighlight && (
                      <span style={{ color: tpl.style.highlightColor }}> {tpl.previewHighlight}</span>
                    )}
                  </span>
                  <span className="mt-1 text-[9px] text-zinc-400 truncate max-w-full">{tpl.name}</span>
                </button>
              );
            })}
          </div>
          {project.textOverlays.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onApplyStyleToAll(applyCaptionTemplatePatch(activeTemplate));
                setOkMsg(`Applied "${activeTemplate.name}" to all captions.`);
              }}
              className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg bg-white/10 text-xs font-medium text-white hover:bg-white/15"
            >
              <Check className="h-3.5 w-3.5 text-[#00C2B8]" />
              <span>Apply &ldquo;{activeTemplate.name}&rdquo; to all captions</span>
            </button>
          )}
        </div>
      )}

      {/* TAB 3: FONT, COLOR, STROKE, GLOW, BOX, POSITION */}
      {tab === 'style' && (
        <div className="space-y-3">
          {!activeOv ? (
            <p className="text-xs text-zinc-400">Generate or add a caption first to customize font &amp; colors.</p>
          ) : (
            <>
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {CAPTION_FONTS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => onUpdateText(activeOv.id, { fontFamily: f.value }, true)}
                    style={{ fontFamily: `"${f.value}", sans-serif` }}
                    className={`shrink-0 rounded-lg px-2.5 py-1.5 text-xs ${
                      activeOv.fontFamily === f.value
                        ? 'bg-[#00C2B8] font-semibold text-[#041416]'
                        : 'bg-white/8 text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
                <label className="flex items-center gap-1 text-zinc-300">
                  Text
                  <input
                    type="color"
                    value={activeOv.color}
                    onChange={(e) => onUpdateText(activeOv.id, { color: e.target.value }, true)}
                    className="h-6 w-7 rounded bg-transparent"
                  />
                </label>
                <label className="flex items-center gap-1 text-zinc-300">
                  Active
                  <input
                    type="color"
                    value={activeOv.highlightColor || '#FFE54C'}
                    onChange={(e) => onUpdateText(activeOv.id, { highlightColor: e.target.value }, true)}
                    className="h-6 w-7 rounded bg-transparent"
                  />
                </label>
                <label className="flex items-center gap-1 text-zinc-300">
                  Stroke
                  <input
                    type="color"
                    value={activeOv.strokeColor || '#000000'}
                    onChange={(e) => onUpdateText(activeOv.id, { strokeColor: e.target.value, outline: true }, true)}
                    className="h-6 w-7 rounded bg-transparent"
                  />
                </label>
                <label className="flex items-center gap-1 text-zinc-300">
                  Box
                  <input
                    type="color"
                    value={activeOv.bgColor}
                    onChange={(e) => onUpdateText(activeOv.id, { bgColor: e.target.value }, true)}
                    className="h-6 w-7 rounded bg-transparent"
                  />
                </label>
                <label className="flex items-center gap-1 text-zinc-300">
                  Glow
                  <input
                    type="color"
                    value={activeOv.glowColor || '#00C2B8'}
                    onChange={(e) => onUpdateText(activeOv.id, { glowColor: e.target.value }, true)}
                    className="h-6 w-7 rounded bg-transparent"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => onUpdateText(activeOv.id, { uppercase: !activeOv.uppercase }, true)}
                  className={`rounded-md px-2 py-1 font-semibold ${
                    activeOv.uppercase ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/10 text-zinc-200'
                  }`}
                >
                  AA
                </button>
                <div className="flex gap-1">
                  {[
                    { label: 'Top', y: 0.16 },
                    { label: 'Mid', y: 0.5 },
                    { label: 'Bot', y: 0.82 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => onUpdateText(activeOv.id, { y: p.y }, true)}
                      className={`rounded-md px-2 py-1 ${
                        Math.abs(activeOv.y - p.y) < 0.08 ? 'bg-white text-black' : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                <div>
                  <div className="flex justify-between text-[10px]">
                    <span className="text-zinc-400">Size</span>
                    <span className="font-mono-tabular text-zinc-200">{activeOv.fontSize}</span>
                  </div>
                  <input
                    type="range"
                    min={24}
                    max={110}
                    value={activeOv.fontSize}
                    onChange={(e) => onUpdateText(activeOv.id, { fontSize: Number(e.target.value) }, false)}
                    onPointerUp={() => onUpdateText(activeOv.id, {}, true)}
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[10px]">
                    <span className="text-zinc-400">Stroke Width</span>
                    <span className="font-mono-tabular text-zinc-200">{activeOv.strokeWidth ?? 0}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={18}
                    value={activeOv.strokeWidth ?? 0}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      onUpdateText(activeOv.id, { strokeWidth: v, outline: v > 0 }, false);
                    }}
                    onPointerUp={() => onUpdateText(activeOv.id, {}, true)}
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[10px]">
                    <span className="text-zinc-400">Box Opacity</span>
                    <span className="font-mono-tabular text-zinc-200">{Math.round(activeOv.bgOpacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={activeOv.bgOpacity}
                    onChange={(e) => onUpdateText(activeOv.id, { bgOpacity: Number(e.target.value) }, false)}
                    onPointerUp={() => onUpdateText(activeOv.id, {}, true)}
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[10px]">
                    <span className="text-zinc-400">Glow Blur</span>
                    <span className="font-mono-tabular text-zinc-200">{activeOv.glowBlur ?? 0}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={28}
                    value={activeOv.glowBlur ?? 0}
                    onChange={(e) => onUpdateText(activeOv.id, { glowBlur: Number(e.target.value) }, false)}
                    onPointerUp={() => onUpdateText(activeOv.id, {}, true)}
                    className="studio-slider w-full"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  onApplyStyleToAll({
                    fontFamily: activeOv.fontFamily,
                    fontSize: activeOv.fontSize,
                    color: activeOv.color,
                    highlightColor: activeOv.highlightColor,
                    bgColor: activeOv.bgColor,
                    bgOpacity: activeOv.bgOpacity,
                    bgRadius: activeOv.bgRadius,
                    outline: activeOv.outline,
                    strokeColor: activeOv.strokeColor,
                    strokeWidth: activeOv.strokeWidth,
                    shadow: activeOv.shadow,
                    glowColor: activeOv.glowColor,
                    glowBlur: activeOv.glowBlur,
                    uppercase: activeOv.uppercase,
                    letterSpacing: activeOv.letterSpacing,
                    lineHeight: activeOv.lineHeight,
                    y: activeOv.y,
                    animation: activeOv.animation,
                  })
                }
                className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg bg-white/10 text-xs font-medium text-white hover:bg-white/15"
              >
                <Check className="h-3.5 w-3.5 text-[#00C2B8]" />
                <span>Apply this style to all captions</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* TAB 4: ANIMATIONS & EDIT CAPTION LINES */}
      {tab === 'animate' && (
        <div className="space-y-3">
          {activeOv && (
            <div className="grid grid-cols-4 gap-1.5">
              {ANIMS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onUpdateText(activeOv.id, { animation: a.id }, true)}
                  className={`min-h-[34px] rounded-lg text-[11px] font-medium ${
                    activeOv.animation === a.id
                      ? 'bg-[#00C2B8] font-semibold text-[#041416]'
                      : 'bg-white/8 text-zinc-200'
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}

          {project.textOverlays.filter((t) => !t.isSticker).length > 0 ? (
            <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
              {project.textOverlays
                .filter((t) => !t.isSticker)
                .sort((a, b) => a.startTime - b.startTime)
                .map((ov) => (
                  <div
                    key={ov.id}
                    className={`flex items-center gap-2 rounded-lg p-1.5 ${
                      selectedText?.id === ov.id ? 'bg-white/12 ring-1 ring-[#00C2B8]' : 'bg-white/[0.04]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectAndSeek(ov)}
                      className="shrink-0 rounded bg-black/50 px-1.5 py-1 font-mono-tabular text-[10px] text-[#00C2B8]"
                    >
                      {formatTimecode(ov.startTime).slice(0, 5)}
                    </button>
                    <input
                      type="text"
                      dir="auto"
                      value={ov.text}
                      onChange={(e) => onUpdateText(ov.id, { text: e.target.value }, false)}
                      onBlur={() => onUpdateText(ov.id, {}, true)}
                      className="min-w-0 flex-1 rounded bg-transparent px-1 py-0.5 text-xs text-white focus:bg-black/40 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => onDeleteText(ov.id)}
                      className="shrink-0 p-1 text-zinc-500 hover:text-red-400"
                      aria-label="Delete caption"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
            </div>
          ) : (
            <p className="text-xs text-zinc-400">No captions yet. Tap AI Auto or Add Text.</p>
          )}
        </div>
      )}

      <input
        ref={srtInputRef}
        type="file"
        accept=".srt,.txt"
        className="hidden"
        onChange={(e) => {
          handleImportSrt(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
};
