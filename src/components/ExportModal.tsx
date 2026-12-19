import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Loader2, X } from 'lucide-react';
import type { VideoProject } from '../types/editor';
import { downloadBlob } from '../lib/mediaUtils';
import { exportProjectToMp4, type ExportOptions, type ExportProgress } from '../lib/exporter';

interface ExportModalProps {
  project: VideoProject;
  onClose: () => void;
}

const RES_OPTIONS: Array<{ id: ExportOptions['resolution']; label: string; sub: string }> = [
  { id: '480p', label: '480p', sub: 'Fast' },
  { id: '720p', label: '720p', sub: 'HD' },
  { id: '1080p', label: '1080p', sub: 'Full HD' },
  { id: '1440p', label: '2K', sub: '1440p' },
  { id: '2160p', label: '4K', sub: 'Ultra HD' },
];

export const ExportModal: React.FC<ExportModalProps> = ({ project, onClose }) => {
  const [resolution, setResolution] = useState<ExportOptions['resolution']>('1080p');
  const [fps, setFps] = useState<ExportOptions['fps']>(30);
  const [quality, setQuality] = useState<ExportOptions['quality']>('high');
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [doneExt, setDoneExt] = useState<'mp4' | 'webm' | null>(null);
  const [exportedBlob, setExportedBlob] = useState<Blob | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleStartExport = async () => {
    setErrorMsg(null);
    setDoneExt(null);
    setExportedBlob(null);
    setExporting(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await exportProjectToMp4(
        project,
        { resolution, fps, quality },
        (p) => setProgress(p),
        controller.signal
      );
      setExportedBlob(result.blob);
      setDoneExt(result.extension);
      const safeName = (project.title || 'kinetix-video').replace(/[^a-z0-9-_]+/gi, '_').toLowerCase();
      downloadBlob(result.blob, `${safeName}-${resolution}.${result.extension}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to export video.';
      if (msg !== 'Export cancelled') {
        setErrorMsg(msg);
      }
    } finally {
      setExporting(false);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    setExporting(false);
    setProgress(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl border border-white/10 bg-[#12141A] p-6 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-white">Export Video</h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              {project.aspectRatio} · Rendered locally without watermark
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (exporting) handleCancel();
              onClose();
            }}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white"
            aria-label="Close export dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-400">Resolution (Upscale up to 4K)</label>
            <div className="mt-2 grid grid-cols-5 gap-1.5">
              {RES_OPTIONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  disabled={exporting}
                  onClick={() => setResolution(r.id)}
                  className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl border text-center transition-colors ${
                    resolution === r.id
                      ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                      : 'border-white/10 bg-[#181B23] text-zinc-300 hover:border-white/20'
                  }`}
                >
                  <span className="text-xs font-semibold leading-none">{r.label}</span>
                  <span className="mt-0.5 text-[9px] text-zinc-500">{r.sub}</span>
                </button>
              ))}
            </div>
            {(resolution === '1440p' || resolution === '2160p') && (
              <p className="mt-1.5 text-[11px] text-zinc-400">
                High-resolution export renders full sharpening &amp; color grading and may take longer on mobile devices.
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400">Frame Rate</label>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {([24, 30, 60] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  disabled={exporting}
                  onClick={() => setFps(f)}
                  className={`min-h-[44px] rounded-xl border text-sm font-medium tabular-nums transition-colors ${
                    fps === f
                      ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                      : 'border-white/10 bg-[#181B23] text-zinc-300 hover:border-white/20'
                  }`}
                >
                  {f} FPS
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400">Bitrate Quality</label>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(['standard', 'high', 'ultra'] as const).map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={exporting}
                  onClick={() => setQuality(q)}
                  className={`min-h-[44px] rounded-xl border text-sm font-medium capitalize transition-colors ${
                    quality === q
                      ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                      : 'border-white/10 bg-[#181B23] text-zinc-300 hover:border-white/20'
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {exporting && progress && (
            <div className="rounded-xl border border-white/10 bg-[#181B23] p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 font-medium text-white">
                  <Loader2 className="h-4 w-4 animate-spin text-[#00C2B8]" />
                  {progress.detail}
                </span>
                <span className="font-mono-tabular text-[#00C2B8]">{progress.percent}%</span>
              </div>
              <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-[#00C2B8] transition-all duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3.5 text-xs text-red-200">
              {errorMsg}
            </div>
          )}

          {doneExt && exportedBlob && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-200">
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <span>
                  Export complete ({(exportedBlob.size / (1024 * 1024)).toFixed(2)} MB · .{doneExt.toUpperCase()})
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const safeName = (project.title || 'kinetix-video').replace(/[^a-z0-9-_]+/gi, '_').toLowerCase();
                  downloadBlob(exportedBlob, `${safeName}-${resolution}.${doneExt}`);
                }}
                className="mt-2.5 inline-flex items-center gap-1.5 font-semibold text-emerald-300 underline"
              >
                <Download className="h-3.5 w-3.5" />
                Download again
              </button>
            </div>
          )}
        </div>

        <div className="mt-6 flex gap-3">
          {exporting ? (
            <button
              type="button"
              onClick={handleCancel}
              className="w-full min-h-[48px] rounded-xl border border-red-500/40 bg-red-500/15 text-sm font-semibold text-red-200 hover:bg-red-500/25"
            >
              Cancel Export
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartExport}
              className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#00C2B8] text-sm font-semibold text-[#061214] transition-colors hover:bg-[#19D4CA]"
            >
              <Download className="h-4 w-4" />
              <span>Export {resolution === '1440p' ? '2K' : resolution === '2160p' ? '4K' : resolution} MP4</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
