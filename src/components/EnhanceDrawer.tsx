import React from 'react';
import { Check, Download, RotateCcw, Sparkles } from 'lucide-react';
import type { ColorSettings, TimelineClip } from '../types/editor';

interface EnhanceDrawerProps {
  clip: TimelineClip;
  onUpdateClip: (id: string, patch: Partial<TimelineClip>, commit?: boolean) => void;
  onApplyColorToAll: (color: ColorSettings) => void;
  onOpenExport: () => void;
}

const ENHANCE_PRESETS: Array<{
  id: string;
  label: string;
  patch: Partial<ColorSettings>;
}> = [
  {
    id: 'hd-auto',
    label: 'HD Auto',
    patch: { enhance: 65, sharpness: 42, hdClarity: 38, denoise: 26, vibrance: 18 },
  },
  {
    id: '4k-crisp',
    label: '4K Crisp',
    patch: { enhance: 85, sharpness: 72, hdClarity: 60, denoise: 30, contrast: 8, vibrance: 22 },
  },
  {
    id: 'low-light',
    label: 'Low-Light Fix',
    patch: { enhance: 55, shadows: 28, exposure: 16, denoise: 62, sharpness: 34, hdClarity: 24 },
  },
  {
    id: 'portrait',
    label: 'Portrait Clean',
    patch: { enhance: 42, denoise: 52, sharpness: 24, hdClarity: 18, vibrance: 12, highlights: -8 },
  },
];

export const EnhanceDrawer: React.FC<EnhanceDrawerProps> = ({
  clip,
  onUpdateClip,
  onApplyColorToAll,
  onOpenExport,
}) => {
  const c = clip.color;
  const setPatch = (patch: Partial<ColorSettings>, commit = false) => {
    onUpdateClip(clip.id, { color: { ...c, ...patch } }, commit);
  };

  return (
    <div className="space-y-3">
      {/* One-tap Wink-style Quality Presets */}
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {ENHANCE_PRESETS.map((p) => {
          const isMatched =
            Math.abs((c.enhance ?? 0) - (p.patch.enhance ?? 0)) < 4 &&
            Math.abs((c.sharpness ?? 0) - (p.patch.sharpness ?? 0)) < 4;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setPatch(p.patch, true)}
              className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors ${
                isMatched
                  ? 'bg-[#00C2B8] font-semibold text-[#041416]'
                  : 'bg-white/8 text-zinc-200 hover:bg-white/15'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{p.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() =>
            setPatch(
              { enhance: 0, sharpness: 0, hdClarity: 0, denoise: 0 },
              true
            )
          }
          className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl bg-white/6 px-2.5 text-xs text-zinc-400 hover:text-white"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Off</span>
        </button>
      </div>

      {/* Real Pixel Processing Sliders */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        {(
          [
            { key: 'enhance', label: 'HD Enhance', min: 0, max: 100 },
            { key: 'sharpness', label: 'Sharpness', min: 0, max: 100 },
            { key: 'hdClarity', label: 'Detail Clarity', min: 0, max: 100 },
            { key: 'denoise', label: 'Denoise Smooth', min: 0, max: 100 },
          ] as const
        ).map((item) => (
          <div key={item.key}>
            <div className="flex justify-between text-[11px]">
              <span className="text-zinc-400">{item.label}</span>
              <span className="font-mono-tabular text-zinc-200">{c[item.key] ?? 0}</span>
            </div>
            <input
              type="range"
              min={item.min}
              max={item.max}
              value={c[item.key] ?? 0}
              onChange={(e) => setPatch({ [item.key]: Number(e.target.value) }, false)}
              onPointerUp={() => onUpdateClip(clip.id, {}, true)}
              className="studio-slider w-full"
            />
          </div>
        ))}
      </div>

      {/* Quick Apply & 2K/4K Upscale Export shortcut */}
      <div className="flex items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => onApplyColorToAll({ ...c })}
          className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/15"
        >
          <Check className="h-3.5 w-3.5 text-[#00C2B8]" />
          <span>Apply to all clips</span>
        </button>
        <button
          type="button"
          onClick={onOpenExport}
          className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl bg-[#00C2B8] px-3.5 text-xs font-semibold text-[#041416] hover:bg-[#1BD6CC]"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Export 2K/4K</span>
        </button>
      </div>
    </div>
  );
};
