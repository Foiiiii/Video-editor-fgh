import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { perfMonitor, type PerfSnapshot } from '../lib/perfMonitor';

interface PerfHudProps {
  onClose: () => void;
  previewMode: 'auto' | '360p' | '480p' | '720p';
  onChangePreviewMode: (mode: 'auto' | '360p' | '480p' | '720p') => void;
}

export const PerfHud: React.FC<PerfHudProps> = ({
  onClose,
  previewMode,
  onChangePreviewMode,
}) => {
  const [snap, setSnap] = useState<PerfSnapshot>(() => perfMonitor.getSnapshot());

  useEffect(() => {
    return perfMonitor.subscribe(setSnap);
  }, []);

  const fpsColor =
    snap.playbackFps === 0
      ? 'text-zinc-400'
      : snap.playbackFps >= 26
        ? 'text-emerald-400'
        : snap.playbackFps >= 18
          ? 'text-amber-400'
          : 'text-red-400';

  return (
    <div className="pointer-events-auto absolute top-2 right-2 z-40 w-[236px] rounded-xl border border-white/15 bg-[#0A0C12]/90 p-2.5 text-[10px] font-mono text-zinc-300 shadow-2xl backdrop-blur-md">
      <div className="flex items-center justify-between border-b border-white/10 pb-1.5 mb-2">
        <span className="font-semibold text-[#00E5D9]">PERF MONITOR</span>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          aria-label="Close performance monitor"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-x-2 gap-y-1 tabular-nums">
        <span className="text-zinc-500">Playback FPS</span>
        <span className={`text-right font-semibold ${fpsColor}`}>
          {snap.playbackFps} fps
        </span>

        <span className="text-zinc-500">Dropped / Total</span>
        <span className="text-right">
          {snap.droppedFrames} / {snap.totalFrames}
        </span>

        <span className="text-zinc-500">Frame Render</span>
        <span className="text-right">{snap.frameRenderMs.toFixed(1)} ms</span>

        <span className="text-zinc-500">Seek Latency</span>
        <span className="text-right">{snap.seekLatencyMs.toFixed(0)} ms</span>

        <span className="text-zinc-500">Timeline Drag</span>
        <span className="text-right">{snap.timelineLatencyMs.toFixed(2)} ms</span>

        <span className="text-zinc-500">Sync Clock</span>
        <span className="text-right uppercase text-[#00C2B8]">
          {snap.clockSource}
          {snap.usingProxy ? ' · proxy' : ''}
        </span>

        <span className="text-zinc-500">Decoders (V/A)</span>
        <span className="text-right">
          {snap.activeVideoDecoders} / {snap.activeAudioDecoders} ({snap.activeObjectUrls} URLs)
        </span>

        <span className="text-zinc-500">JS Heap</span>
        <span className="text-right">
          {snap.memoryUsedMB !== null ? `${snap.memoryUsedMB} MB` : 'N/A'}
        </span>

        {snap.aiAnalysisMs > 0 && (
          <>
            <span className="text-zinc-500">AI Analysis</span>
            <span className="text-right">{(snap.aiAnalysisMs / 1000).toFixed(1)} s</span>
          </>
        )}
        {snap.cloudRenderMs > 0 && (
          <>
            <span className="text-zinc-500">Cloud Render</span>
            <span className="text-right">{(snap.cloudRenderMs / 1000).toFixed(1)} s</span>
          </>
        )}
        {snap.uploadSpeedMBps > 0 && (
          <>
            <span className="text-zinc-500">Upload Speed</span>
            <span className="text-right">{snap.uploadSpeedMBps} MB/s</span>
          </>
        )}
      </div>

      <div className="mt-2 pt-1.5 border-t border-white/10">
        <div className="flex items-center justify-between mb-1">
          <span className="text-zinc-500">Preview Quality</span>
          <span className="text-[#00C2B8]">{snap.previewResolution}</span>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {(['auto', '360p', '480p', '720p'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onChangePreviewMode(m)}
              className={`rounded py-0.5 text-[9px] font-semibold uppercase transition-colors ${
                previewMode === m
                  ? 'bg-[#00C2B8] text-[#041416]'
                  : 'bg-white/5 text-zinc-400 hover:bg-white/10'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
