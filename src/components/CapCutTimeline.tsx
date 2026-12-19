import React, { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Music,
  Plus,
  Type,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AudioTrackClip,
  TextOverlay,
  TimelineClip,
  VideoProject,
} from '../types/editor';
import { getProjectDuration } from '../lib/mediaUtils';
import { perfMonitor } from '../lib/perfMonitor';
import { FilmstripCanvas } from './FilmstripCanvas';
import { FilmstripCanvas } from './FilmstripCanvas';

export type SelectionTarget =
  | { kind: 'clip'; id: string }
  | { kind: 'audio'; id: string }
  | { kind: 'text'; id: string }
  | null;

export interface CapCutTimelineHandle {
  setPlayheadTime: (timeSec: number) => void;
}

interface CapCutTimelineProps {
  project: VideoProject;
  currentTime: number;
  isPlaying: boolean;
  selection: SelectionTarget;
  zoomPxPerSec: number;
  onZoomChange?: (nextZoom: number) => void;
  onSeek: (time: number) => void;
  onSelect: (sel: SelectionTarget) => void;
  onAddMediaClick: () => void;
  onAddAudioQuick: () => void;
  onAddTextQuick: () => void;
  onToggleMainMute: () => void;
  onUpdateClip: (clipId: string, patch: Partial<TimelineClip>, commitHistory?: boolean) => void;
  onUpdateAudio: (audioId: string, patch: Partial<AudioTrackClip>, commitHistory?: boolean) => void;
  onUpdateText: (textId: string, patch: Partial<TextOverlay>, commitHistory?: boolean) => void;
}

const OVERSCAN_PX = 280;
const MIN_ZOOM_PX = 14;
const MAX_ZOOM_PX = 180;
const MAIN_TRACK_HEIGHT_PX = 52;
const PIP_TRACK_HEIGHT_PX = 32;

function formatClipDuration(sec: number): string {
  const safe = Math.max(0, sec);
  if (safe < 60) return `${safe.toFixed(1)}s`;
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Lightweight cached canvas waveform renderer (1 DOM node per audio clip instead of 48+ divs).
 */
const WaveformCanvas = memo<{ peaks: number[]; widthPx: number; heightPx?: number }>(
  ({ peaks, widthPx, heightPx = 30 }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const drawW = Math.max(16, Math.min(2048, Math.round(widthPx)));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(drawW * dpr)) canvas.width = Math.round(drawW * dpr);
      if (canvas.height !== Math.round(heightPx * dpr)) canvas.height = Math.round(heightPx * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, drawW, heightPx);
      ctx.fillStyle = 'rgba(255,255,255,0.42)';

      const count = peaks.length || 1;
      const barStep = drawW / count;
      const barW = Math.max(1.5, Math.min(3.5, barStep * 0.58));
      const midY = heightPx / 2;

      for (let i = 0; i < count; i++) {
        const amp = Math.max(0.14, Math.min(1, peaks[i] || 0));
        const barH = amp * (heightPx * 0.82);
        const x = i * barStep + (barStep - barW) * 0.5;
        ctx.fillRect(x, midY - barH / 2, barW, barH);
      }
    }, [peaks, widthPx, heightPx]);

    return (
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute inset-0 h-full w-full"
      />
    );
  }
);
WaveformCanvas.displayName = 'WaveformCanvas';

export const CapCutTimeline = memo(
  forwardRef<CapCutTimelineHandle, CapCutTimelineProps>(
    (
      {
        project,
        currentTime,
        isPlaying,
        selection,
        zoomPxPerSec,
        onZoomChange,
        onSeek,
        onSelect,
        onAddMediaClick,
        onAddAudioQuick,
        onAddTextQuick,
        onToggleMainMute,
        onUpdateClip,
        onUpdateAudio,
        onUpdateText,
      },
      ref
    ) => {
      const scrollContainerRef = useRef<HTMLDivElement>(null);
      const [viewportWidth, setViewportWidth] = useState(360);
      const [scrollLeftState, setScrollLeftState] = useState(0);

      const isProgrammaticScrollRef = useRef(false);
      const ignoreScrollUntilRef = useRef(0);
      const userScrollingTimerRef = useRef<number | null>(null);
      const isUserScrollingRef = useRef(false);
      const scrollRafRef = useRef<number | null>(null);
      const latestScrollLeftRef = useRef(0);
      const zoomRef = useRef(zoomPxPerSec);
      const isPlayingRef = useRef(isPlaying);
      const dragActiveRef = useRef(false);
      const pinchZoomRef = useRef<{ startDist: number; startZoom: number } | null>(null);

      zoomRef.current = zoomPxPerSec;
      isPlayingRef.current = isPlaying;

      const [dragState, setDragState] = useState<{
        kind: 'clip' | 'audio' | 'text';
        id: string;
        edge: 'left' | 'right' | 'move';
        startX: number;
        origStart: number;
        origDur: number;
        origTrimStart: number;
        maxSourceDur: number;
        speed: number;
      } | null>(null);

      dragActiveRef.current = Boolean(dragState);

      // Expose zero-re-render imperative scroll handle driven directly from EditorView rAF loop
      useImperativeHandle(
        ref,
        () => ({
          setPlayheadTime: (timeSec: number) => {
            const el = scrollContainerRef.current;
            if (!el || dragActiveRef.current) return;
            const target = Math.max(0, timeSec * zoomRef.current);
            if (Math.abs(el.scrollLeft - target) > 0.5) {
              isProgrammaticScrollRef.current = true;
              ignoreScrollUntilRef.current = performance.now() + 90;
              el.scrollLeft = target;
              latestScrollLeftRef.current = target;
              isProgrammaticScrollRef.current = false;
            }
          },
        }),
        []
      );

      // Track viewport width so fixed center playhead aligns with 00:00 at scrollLeft = 0
      useEffect(() => {
        const el = scrollContainerRef.current;
        if (!el) return;
        const update = () => {
          setViewportWidth(Math.max(200, el.clientWidth));
        };
        update();
        const ro = new ResizeObserver(update);
        ro.observe(el);
        return () => ro.disconnect();
      }, []);

      // Native non-passive pinch-to-zoom listener for smooth Android/iPhone timeline zooming
      useEffect(() => {
        const el = scrollContainerRef.current;
        if (!el || !onZoomChange) return;
        const onTouchMoveNative = (e: TouchEvent) => {
          if (e.touches.length === 2 && pinchZoomRef.current) {
            e.preventDefault();
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.max(20, Math.hypot(dx, dy));
            const ratio = dist / pinchZoomRef.current.startDist;
            const nextZoom = Math.max(
              MIN_ZOOM_PX,
              Math.min(MAX_ZOOM_PX, Math.round(pinchZoomRef.current.startZoom * ratio))
            );
            if (nextZoom !== zoomRef.current) {
              onZoomChange(nextZoom);
            }
          }
        };
        el.addEventListener('touchmove', onTouchMoveNative, { passive: false });
        return () => {
          el.removeEventListener('touchmove', onTouchMoveNative);
        };
      }, [onZoomChange]);

      // Native non-passive pinch-to-zoom listener for smooth Android/iPhone timeline zooming
      useEffect(() => {
        const el = scrollContainerRef.current;
        if (!el || !onZoomChange) return;
        const onTouchMoveNative = (e: TouchEvent) => {
          if (e.touches.length === 2 && pinchZoomRef.current) {
            e.preventDefault();
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.max(20, Math.hypot(dx, dy));
            const ratio = dist / pinchZoomRef.current.startDist;
            const nextZoom = Math.max(
              MIN_ZOOM_PX,
              Math.min(MAX_ZOOM_PX, Math.round(pinchZoomRef.current.startZoom * ratio))
            );
            if (nextZoom !== zoomRef.current) {
              onZoomChange(nextZoom);
            }
          }
        };
        el.addEventListener('touchmove', onTouchMoveNative, { passive: false });
        return () => {
          el.removeEventListener('touchmove', onTouchMoveNative);
        };
      }, [onZoomChange]);

      // Cleanup pending timers / rAF
      useEffect(() => {
        return () => {
          if (userScrollingTimerRef.current) window.clearTimeout(userScrollingTimerRef.current);
          if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
        };
      }, []);

      // Sync scrollLeft when paused currentTime changes externally (e.g. jump to caption, undo, zoom change)
      useEffect(() => {
        const el = scrollContainerRef.current;
        if (!el || dragState || isPlaying) return;
        if (isUserScrollingRef.current) return;

        const targetScrollLeft = Math.max(0, currentTime * zoomPxPerSec);
        if (Math.abs(el.scrollLeft - targetScrollLeft) > 0.75) {
          isProgrammaticScrollRef.current = true;
          ignoreScrollUntilRef.current = performance.now() + 120;
          el.scrollLeft = targetScrollLeft;
          latestScrollLeftRef.current = targetScrollLeft;
          setScrollLeftState(targetScrollLeft);
          requestAnimationFrame(() => {
            isProgrammaticScrollRef.current = false;
          });
        }
      }, [currentTime, isPlaying, zoomPxPerSec, dragState]);

      // Keep virtual window synced periodically during playback (low frequency 6Hz)
      useEffect(() => {
        if (!isPlaying) return;
        const id = window.setInterval(() => {
          const el = scrollContainerRef.current;
          if (el) setScrollLeftState(el.scrollLeft);
        }, 160);
        return () => window.clearInterval(id);
      }, [isPlaying]);

      const projectDur = useMemo(() => getProjectDuration(project), [project]);
      const assetMap = useMemo(() => {
        const map = new Map<string, (typeof project.mediaAssets)[number]>();
        for (const a of project.mediaAssets) map.set(a.id, a);
        return map;
      }, [project.mediaAssets]);

      const mainClips = useMemo(
        () => project.clips.filter((c) => c.trackIndex === 0),
        [project.clips]
      );
      const overlayClips = useMemo(
        () => project.clips.filter((c) => c.trackIndex === 1),
        [project.clips]
      );

      const handleScroll = useCallback(() => {
        const t0 = performance.now();
        const el = scrollContainerRef.current;
        if (!el) return;
        latestScrollLeftRef.current = el.scrollLeft;

        if (isPlayingRef.current || isProgrammaticScrollRef.current || dragActiveRef.current) return;
        if (performance.now() < ignoreScrollUntilRef.current) return;

        isUserScrollingRef.current = true;
        if (userScrollingTimerRef.current) window.clearTimeout(userScrollingTimerRef.current);
        userScrollingTimerRef.current = window.setTimeout(() => {
          isUserScrollingRef.current = false;
        }, 140);

        if (scrollRafRef.current === null) {
          scrollRafRef.current = requestAnimationFrame(() => {
            scrollRafRef.current = null;
            const sLeft = latestScrollLeftRef.current;
            setScrollLeftState(sLeft);
            const newTime = Math.max(0, Math.min(projectDur, sLeft / zoomRef.current));
            onSeek(Number(newTime.toFixed(3)));
            perfMonitor.recordTimelineLatencyMs(performance.now() - t0);
          });
        }
      }, [onSeek, projectDur]);

      const halfViewport = Math.floor(viewportWidth / 2);
      const totalDur = Math.max(8, projectDur + 2);
      const trackSpanPx = Math.max(320, Math.ceil(totalDur * zoomPxPerSec));
      const mainEndPx = useMemo(
        () => mainClips.reduce((max, c) => Math.max(max, (c.startTime + c.duration) * zoomPxPerSec), 0),
        [mainClips, zoomPxPerSec]
      );
      const allMainMuted = mainClips.length > 0 && mainClips.every((c) => c.muted);

      // Virtualized visible window in track coordinates (0 = start of timeline)
      const viewStartPx = Math.max(0, scrollLeftState - halfViewport - OVERSCAN_PX);
      const viewEndPx = scrollLeftState + halfViewport + OVERSCAN_PX;

      // Virtualized ruler ticks
      const rulerStep = zoomPxPerSec >= 75 ? 1 : zoomPxPerSec >= 38 ? 2 : zoomPxPerSec >= 20 ? 5 : 10;
      const visibleTicks = useMemo(() => {
        const startTick = Math.max(0, Math.floor(viewStartPx / zoomPxPerSec / rulerStep) * rulerStep);
        const endTick = Math.min(totalDur, Math.ceil(viewEndPx / zoomPxPerSec / rulerStep) * rulerStep);
        const arr: number[] = [];
        for (let t = startTick; t <= endTick; t += rulerStep) arr.push(t);
        return arr;
      }, [viewStartPx, viewEndPx, zoomPxPerSec, rulerStep, totalDur]);

      const isRangeVisible = (leftPx: number, widthPx: number) =>
        leftPx + widthPx >= viewStartPx && leftPx <= viewEndPx;

      const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        const xInTrack = e.clientX - rect.left;
        const targetTime = Math.max(0, Math.min(projectDur, xInTrack / zoomPxPerSec));
        onSeek(Number(targetTime.toFixed(3)));
      };

      const startDrag = (
        e: React.PointerEvent<HTMLDivElement>,
        state: NonNullable<typeof dragState>
      ) => {
        e.stopPropagation();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore unsupported capture
        }
        setDragState(state);
      };

      const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (!dragState) return;
        const t0 = performance.now();
        const dx = e.clientX - dragState.startX;
        const dt = dx / zoomPxPerSec;

        if (dragState.kind === 'clip') {
          if (dragState.edge === 'move') {
            onUpdateClip(
              dragState.id,
              { startTime: Math.max(0, Number((dragState.origStart + dt).toFixed(2))) },
              false
            );
          } else if (dragState.edge === 'left') {
            const clamped = Math.max(-dragState.origStart, Math.min(dragState.origDur - 0.3, dt));
            onUpdateClip(
              dragState.id,
              {
                startTime: Number((dragState.origStart + clamped).toFixed(2)),
                duration: Number((dragState.origDur - clamped).toFixed(2)),
                trimStart: Math.max(0, Number((dragState.origTrimStart + clamped * dragState.speed).toFixed(2))),
              },
              false
            );
          } else {
            const maxDur = (dragState.maxSourceDur - dragState.origTrimStart) / dragState.speed;
            onUpdateClip(
              dragState.id,
              {
                duration: Math.max(0.3, Math.min(maxDur, Number((dragState.origDur + dt).toFixed(2)))),
              },
              false
            );
          }
        } else if (dragState.kind === 'audio') {
          if (dragState.edge === 'move') {
            onUpdateAudio(
              dragState.id,
              { startTime: Math.max(0, Number((dragState.origStart + dt).toFixed(2))) },
              false
            );
          } else if (dragState.edge === 'left') {
            const clamped = Math.max(-dragState.origStart, Math.min(dragState.origDur - 0.3, dt));
            onUpdateAudio(
              dragState.id,
              {
                startTime: Number((dragState.origStart + clamped).toFixed(2)),
                duration: Number((dragState.origDur - clamped).toFixed(2)),
                trimStart: Math.max(0, Number((dragState.origTrimStart + clamped * dragState.speed).toFixed(2))),
              },
              false
            );
          } else {
            const maxDur = (dragState.maxSourceDur - dragState.origTrimStart) / dragState.speed;
            onUpdateAudio(
              dragState.id,
              {
                duration: Math.max(0.3, Math.min(maxDur, Number((dragState.origDur + dt).toFixed(2)))),
              },
              false
            );
          }
        } else {
          if (dragState.edge === 'move') {
            onUpdateText(
              dragState.id,
              { startTime: Math.max(0, Number((dragState.origStart + dt).toFixed(2))) },
              false
            );
          } else if (dragState.edge === 'left') {
            const clamped = Math.max(-dragState.origStart, Math.min(dragState.origDur - 0.3, dt));
            onUpdateText(
              dragState.id,
              {
                startTime: Number((dragState.origStart + clamped).toFixed(2)),
                duration: Number((dragState.origDur - clamped).toFixed(2)),
              },
              false
            );
          } else {
            onUpdateText(
              dragState.id,
              { duration: Math.max(0.3, Number((dragState.origDur + dt).toFixed(2))) },
              false
            );
          }
        }
        perfMonitor.recordTimelineLatencyMs(performance.now() - t0);
      };

      const handlePointerUp = () => {
        if (!dragState) return;
        if (dragState.kind === 'clip') onUpdateClip(dragState.id, {}, true);
        if (dragState.kind === 'audio') onUpdateAudio(dragState.id, {}, true);
        if (dragState.kind === 'text') onUpdateText(dragState.id, {}, true);
        setDragState(null);
      };

      const formatRuler = (sec: number) => {
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      };

      const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
        if (e.touches.length === 2 && onZoomChange) {
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          pinchZoomRef.current = {
            startDist: Math.max(20, Math.hypot(dx, dy)),
            startZoom: zoomRef.current,
          };
          return;
        }
        if (isPlaying) onSeek(latestScrollLeftRef.current / zoomRef.current);
      };

      const handleTouchEnd = () => {
        if (pinchZoomRef.current) {
          pinchZoomRef.current = null;
        }
      };

      return (
        <div
          className="relative flex select-none bg-[#0A0A0D] border-t border-white/[0.06]"
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onClick={() => onSelect(null)}
        >
          {/* Left Minimal Mute Icon Gutter */}
          <div className="flex w-11 shrink-0 flex-col items-center bg-[#0A0A0D] pt-7 pb-2 z-20 border-r border-white/[0.05]">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleMainMute();
              }}
              className="flex h-12 w-9 flex-col items-center justify-center gap-0.5 rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
              title={allMainMuted ? 'Unmute clip audio' : 'Mute clip audio'}
            >
              {allMainMuted ? (
                <VolumeX className="h-4 w-4 text-zinc-300" />
              ) : (
                <Volume2 className="h-4 w-4 text-zinc-300" />
              )}
              <span className="text-[9px] leading-none text-zinc-500">
                {allMainMuted ? 'Off' : 'Audio'}
              </span>
            </button>
          </div>

          {/* Relative wrapper holding BOTH scrollable tracks AND the fixed CapCut center playhead */}
          <div className="relative flex-1 min-w-0 overflow-hidden">
            <div
              ref={scrollContainerRef}
              onScroll={handleScroll}
              onWheel={() => {
                if (isPlaying) onSeek(latestScrollLeftRef.current / zoomRef.current);
              }}
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
              onTouchCancel={handleTouchEnd}
              className="relative w-full overflow-x-auto overflow-y-auto no-scrollbar pb-2"
              style={{ maxHeight: 186, overscrollBehaviorX: 'contain', touchAction: 'pan-x pan-y' }}
            >
              <div
                style={{
                  width: Math.max(trackSpanPx, mainEndPx + 120) + halfViewport * 2,
                  paddingLeft: halfViewport,
                  paddingRight: halfViewport,
                }}
                className="relative min-h-[150px]"
              >
                {/* Virtualized Click-to-Seek Timecode Ruler */}
                <div
                  onPointerDown={handleRulerPointerDown}
                  className="relative h-6 cursor-ew-resize"
                >
                  {visibleTicks.map((t) => (
                    <div
                      key={t}
                      style={{ left: t * zoomPxPerSec }}
                      className="pointer-events-none absolute top-0 bottom-0 flex items-center"
                    >
                      <div className="h-1.5 w-px bg-zinc-700 mr-1" />
                      <span className="font-mono-tabular text-[10px] text-zinc-500">
                        {formatRuler(t)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Main Video Filmstrip Track (real timestamp-accurate virtualized video frames) */}
                <div className="relative h-14 mt-0.5">
                  {mainClips.map((clip) => {
                    const left = clip.startTime * zoomPxPerSec;
                    const width = Math.max(36, clip.duration * zoomPxPerSec);
                    if (!isRangeVisible(left, width)) return null;

                    const isSel = selection?.kind === 'clip' && selection.id === clip.id;
                    const asset = assetMap.get(clip.mediaId);
                    const isEnhanced = (clip.color.enhance ?? 0) > 0 || (clip.color.sharpness ?? 0) > 0;

                    return (
                      <div
                        key={clip.id}
                        style={{ left, width }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect({ kind: 'clip', id: clip.id });
                        }}
                        className={`absolute top-0.5 bottom-0.5 overflow-hidden rounded-lg cursor-pointer bg-[#181B22] ${
                          isSel
                            ? 'z-20 ring-2 ring-white shadow-lg'
                            : 'z-10 ring-1 ring-white/20 hover:ring-white/40'
                        }`}
                      >
                        <FilmstripCanvas
                          clip={clip}
                          asset={asset}
                          clipLeftPx={left}
                          clipWidthPx={width}
                          viewStartPx={viewStartPx}
                          viewEndPx={viewEndPx}
                          zoomPxPerSec={zoomPxPerSec}
                          heightPx={MAIN_TRACK_HEIGHT_PX}
                        />

                        {/* Subtle Clip Duration Badge (top-left) */}
                        {width >= 48 && (
                          <div className="pointer-events-none absolute top-1 left-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[9px] font-mono-tabular leading-none text-white/95">
                            {formatClipDuration(clip.duration)}
                          </div>
                        )}

                        {/* Subtle Speed / Enhance / Effect tag */}
                        {(clip.speed !== 1 || clip.effect !== 'none' || isEnhanced || clip.flipH) && (
                          <div className="pointer-events-none absolute bottom-1 left-1.5 flex items-center gap-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-mono-tabular leading-none text-white">
                            {clip.speed !== 1 && <span>{clip.speed.toFixed(1)}x</span>}
                            {isEnhanced && <span className="text-[#00E5D9]">HD</span>}
                            {clip.flipH && <span>Flip</span>}
                            {clip.effect !== 'none' && <span className="capitalize">{clip.effect}</span>}
                          </div>
                        )}

                        {isSel && (
                          <>
                            {/* Top edge drag-to-move bar avoids conflicts with horizontal timeline touch scroll */}
                            {width >= 60 && (
                              <div
                                onPointerDown={(e) =>
                                  startDrag(e, {
                                    kind: 'clip',
                                    id: clip.id,
                                    edge: 'move',
                                    startX: e.clientX,
                                    origStart: clip.startTime,
                                    origDur: clip.duration,
                                    origTrimStart: clip.trimStart,
                                    maxSourceDur: clip.kind === 'image' ? 120 : clip.sourceDuration,
                                    speed: clip.speed,
                                  })
                                }
                                title="Drag to reposition clip"
                                className="absolute left-4 right-4 top-0 z-20 flex h-3 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
                              >
                                <div className="h-0.5 w-6 rounded-full bg-white/75" />
                              </div>
                            )}
                            <div
                              onPointerDown={(e) =>
                                startDrag(e, {
                                  kind: 'clip',
                                  id: clip.id,
                                  edge: 'left',
                                  startX: e.clientX,
                                  origStart: clip.startTime,
                                  origDur: clip.duration,
                                  origTrimStart: clip.trimStart,
                                  maxSourceDur: clip.kind === 'image' ? 120 : clip.sourceDuration,
                                  speed: clip.speed,
                                })
                              }
                              className="absolute left-0 top-0 bottom-0 z-30 flex w-3.5 cursor-ew-resize touch-none items-center justify-center bg-white"
                            >
                              <div className="h-5 w-0.5 rounded-full bg-zinc-700" />
                            </div>
                            <div
                              onPointerDown={(e) =>
                                startDrag(e, {
                                  kind: 'clip',
                                  id: clip.id,
                                  edge: 'right',
                                  startX: e.clientX,
                                  origStart: clip.startTime,
                                  origDur: clip.duration,
                                  origTrimStart: clip.trimStart,
                                  maxSourceDur: clip.kind === 'image' ? 120 : clip.sourceDuration,
                                  speed: clip.speed,
                                })
                              }
                              className="absolute right-0 top-0 bottom-0 z-30 flex w-3.5 cursor-ew-resize touch-none items-center justify-center bg-white"
                            >
                              <div className="h-5 w-0.5 rounded-full bg-zinc-700" />
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}

                  {/* Append + Button right after last clip */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddMediaClick();
                    }}
                    style={{ left: mainEndPx + 10 }}
                    className="absolute top-3.5 flex h-7 w-7 items-center justify-center rounded-md bg-white text-black shadow hover:bg-zinc-200 transition-colors"
                    aria-label="Add video or photo"
                    title="Add media"
                  >
                    <Plus className="h-4 w-4 stroke-[2.5]" />
                  </button>
                </div>

                {/* Overlay PIP Video Track (real filmstrip thumbnails instead of solid purple strip) */}
                {overlayClips.length > 0 && (
                  <div className="relative mt-1.5 h-8">
                    {overlayClips.map((clip) => {
                      const left = clip.startTime * zoomPxPerSec;
                      const width = Math.max(30, clip.duration * zoomPxPerSec);
                      if (!isRangeVisible(left, width)) return null;
                      const isSel = selection?.kind === 'clip' && selection.id === clip.id;
                      const asset = assetMap.get(clip.mediaId);
                      return (
                        <div
                          key={clip.id}
                          style={{ left, width }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelect({ kind: 'clip', id: clip.id });
                          }}
                          className={`absolute top-0 bottom-0 flex items-center overflow-hidden rounded-md bg-[#181B22] cursor-pointer ${
                            isSel
                              ? 'z-20 ring-2 ring-white shadow-md'
                              : 'z-10 ring-1 ring-[#00C2B8]/70 hover:ring-white/70'
                          }`}
                        >
                          <FilmstripCanvas
                            clip={clip}
                            asset={asset}
                            clipLeftPx={left}
                            clipWidthPx={width}
                            viewStartPx={viewStartPx}
                            viewEndPx={viewEndPx}
                            zoomPxPerSec={zoomPxPerSec}
                            heightPx={PIP_TRACK_HEIGHT_PX}
                            compact
                          />
                          {width >= 44 && (
                            <span className="pointer-events-none relative z-10 ml-1.5 rounded bg-black/65 px-1 py-0.5 text-[9px] font-mono-tabular leading-none text-white/95">
                              {formatClipDuration(clip.duration)}
                            </span>
                          )}
                          {isSel && (
                            <>
                              {width >= 52 && (
                                <div
                                  onPointerDown={(e) =>
                                    startDrag(e, {
                                      kind: 'clip',
                                      id: clip.id,
                                      edge: 'move',
                                      startX: e.clientX,
                                      origStart: clip.startTime,
                                      origDur: clip.duration,
                                      origTrimStart: clip.trimStart,
                                      maxSourceDur: clip.kind === 'image' ? 120 : clip.sourceDuration,
                                      speed: clip.speed,
                                    })
                                  }
                                  className="absolute left-3 right-3 top-0 z-20 flex h-2.5 cursor-grab touch-none items-center justify-center"
                                >
                                  <div className="h-0.5 w-4 rounded-full bg-white/80" />
                                </div>
                              )}
                              <div
                                onPointerDown={(e) =>
                                  startDrag(e, {
                                    kind: 'clip',
                                    id: clip.id,
                                    edge: 'left',
                                    startX: e.clientX,
                                    origStart: clip.startTime,
                                    origDur: clip.duration,
                                    origTrimStart: clip.trimStart,
                                    maxSourceDur: clip.kind === 'image' ? 120 : clip.sourceDuration,
                                    speed: clip.speed,
                                  })
                                }
                                className="absolute left-0 top-0 bottom-0 z-30 w-3 cursor-ew-resize touch-none bg-white"
                              />
                              <div
                                onPointerDown={(e) =>
                                  startDrag(e, {
                                    kind: 'clip',
                                    id: clip.id,
                                    edge: 'right',
                                    startX: e.clientX,
                                    origStart: clip.startTime,
                                    origDur: clip.duration,
                                    origTrimStart: clip.trimStart,
                                    maxSourceDur: clip.kind === 'image' ? 120 : clip.sourceDuration,
                                    speed: clip.speed,
                                  })
                                }
                                className="absolute right-0 top-0 bottom-0 z-30 w-3 cursor-ew-resize touch-none bg-white"
                              />
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Text / Captions / Stickers Track (virtualized) */}
                {project.textOverlays.length > 0 ? (
                  <div className="relative mt-1.5 h-7">
                    {project.textOverlays.map((ov) => {
                      const left = ov.startTime * zoomPxPerSec;
                      const width = Math.max(30, ov.duration * zoomPxPerSec);
                      if (!isRangeVisible(left, width)) return null;
                      const isSel = selection?.kind === 'text' && selection.id === ov.id;
                      return (
                        <div
                          key={ov.id}
                          style={{ left, width }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelect({ kind: 'text', id: ov.id });
                          }}
                          className={`absolute top-0 bottom-0 flex items-center overflow-hidden rounded-md px-2 text-[10px] font-medium ${
                            isSel
                              ? 'z-20 bg-amber-500 text-black ring-2 ring-white'
                              : ov.isCaption
                                ? 'bg-amber-600/80 text-white'
                                : 'bg-amber-700/70 text-amber-50'
                          }`}
                        >
                          <span dir="auto" className="truncate">{ov.text}</span>
                          {isSel && (
                            <>
                              <div
                                onPointerDown={(e) =>
                                  startDrag(e, {
                                    kind: 'text',
                                    id: ov.id,
                                    edge: 'left',
                                    startX: e.clientX,
                                    origStart: ov.startTime,
                                    origDur: ov.duration,
                                    origTrimStart: 0,
                                    maxSourceDur: 600,
                                    speed: 1,
                                  })
                                }
                                className="absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize touch-none bg-white"
                              />
                              <div
                                onPointerDown={(e) =>
                                  startDrag(e, {
                                    kind: 'text',
                                    id: ov.id,
                                    edge: 'right',
                                    startX: e.clientX,
                                    origStart: ov.startTime,
                                    origDur: ov.duration,
                                    origTrimStart: 0,
                                    maxSourceDur: 600,
                                    speed: 1,
                                  })
                                }
                                className="absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize touch-none bg-white"
                              />
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mt-1.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddTextQuick();
                      }}
                      className="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/[0.05] px-2.5 text-[11px] font-medium text-zinc-400 hover:bg-white/[0.1] hover:text-white"
                    >
                      <Type className="h-3 w-3" />
                      <span>Add text</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddAudioQuick();
                      }}
                      className="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/[0.05] px-2.5 text-[11px] font-medium text-zinc-400 hover:bg-white/[0.1] hover:text-white"
                    >
                      <Music className="h-3 w-3" />
                      <span>Add audio</span>
                    </button>
                  </div>
                )}

                {/* Audio Track (virtualized + cached Canvas waveform) */}
                {project.audioClips.length > 0 && (
                  <div className="relative mt-1.5 h-8">
                    {project.audioClips.map((aClip) => {
                      const left = aClip.startTime * zoomPxPerSec;
                      const width = Math.max(32, aClip.duration * zoomPxPerSec);
                      if (!isRangeVisible(left, width)) return null;
                      const isSel = selection?.kind === 'audio' && selection.id === aClip.id;
                      const peaks = aClip.waveform || [0.3, 0.7, 0.5, 0.85, 0.4, 0.6];

                      return (
                        <div
                          key={aClip.id}
                          style={{ left, width }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelect({ kind: 'audio', id: aClip.id });
                          }}
                          className={`absolute top-0 bottom-0 flex items-center overflow-hidden rounded-md px-2 text-[10px] font-medium ${
                            isSel
                              ? 'z-20 bg-[#007C77] text-white ring-2 ring-white'
                              : 'bg-[#0C4648] text-teal-100'
                          }`}
                        >
                          <WaveformCanvas peaks={peaks} widthPx={width} />
                          <span className="relative z-10 truncate">{aClip.name}</span>
                          {isSel && (
                            <>
                              <div
                                onPointerDown={(e) =>
                                  startDrag(e, {
                                    kind: 'audio',
                                    id: aClip.id,
                                    edge: 'left',
                                    startX: e.clientX,
                                    origStart: aClip.startTime,
                                    origDur: aClip.duration,
                                    origTrimStart: aClip.trimStart,
                                    maxSourceDur: aClip.sourceDuration,
                                    speed: aClip.speed,
                                  })
                                }
                                className="absolute left-0 top-0 bottom-0 z-20 w-2.5 cursor-ew-resize touch-none bg-white"
                              />
                              <div
                                onPointerDown={(e) =>
                                  startDrag(e, {
                                    kind: 'audio',
                                    id: aClip.id,
                                    edge: 'right',
                                    startX: e.clientX,
                                    origStart: aClip.startTime,
                                    origDur: aClip.duration,
                                    origTrimStart: aClip.trimStart,
                                    maxSourceDur: aClip.sourceDuration,
                                    speed: aClip.speed,
                                  })
                                }
                                className="absolute right-0 top-0 bottom-0 z-20 w-2.5 cursor-ew-resize touch-none bg-white"
                              />
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Fixed Centered White CapCut Playhead */}
            <div className="pointer-events-none absolute top-0 bottom-0 left-1/2 z-40 -translate-x-1/2 flex flex-col items-center">
              <div className="h-2.5 w-2.5 rounded-full bg-white shadow" />
              <div className="w-[2px] flex-1 bg-white shadow-[0_0_8px_rgba(255,255,255,0.65)]" />
            </div>
          </div>
        </div>
      );
    }
  )
);
CapCutTimeline.displayName = 'CapCutTimeline';
