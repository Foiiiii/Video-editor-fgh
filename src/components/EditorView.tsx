import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronLeft,
  Download,
  Minus,
  Pause,
  Play,
  Plus,
  Redo2,
  Undo2,
} from 'lucide-react';
import {
  createDefaultClip,
  createDefaultTextOverlay,
  type AudioTrackClip,
  type ColorSettings,
  type FilterPreset,
  type MediaAsset,
  type TextOverlay,
  type TimelineClip,
  type TransitionType,
  type VideoProject,
} from '../types/editor';
import {
  disposeMediaElement,
  formatTimecode,
  getClipSourceTime,
  getProjectDuration,
  probeAudioFile,
  probeImageFile,
  probeVideoFile,
} from '../lib/mediaUtils';
import { generateSoundPresetBlob } from '../lib/audioPresets';
import {
  detectAudioBeats,
  detectSpeechSegments,
  processAudioWithEffect,
  type BeatAnalysisResult,
  type VoiceEffectId,
} from '../lib/audioFx';
import { captureCompactJpeg } from '../lib/autoGrade';
import {
  disposeRenderScratchCanvases,
  getAspectDimensions,
  renderTimelineFrame,
  type ExportResolution,
  type MediaSourceElementMap,
} from '../lib/renderFrame';
import { perfMonitor } from '../lib/perfMonitor';
import { filmstripEngine } from '../lib/filmstripEngine';
import { getMediaBlob, saveMediaBlob } from '../lib/storage';
import { CapCutTimeline, type CapCutTimelineHandle, type SelectionTarget } from './CapCutTimeline';
import { CapCutBottomBar, type DrawerTool } from './CapCutBottomBar';
import { type CapturedFrameData } from './ColorGradeDrawer';
import { VideoTransformOverlay } from './VideoTransformOverlay';
import { ExportModal } from './ExportModal';
import { PerfHud } from './PerfHud';

interface EditorViewProps {
  initialProject: VideoProject;
  onSaveProject: (project: VideoProject) => Promise<void>;
  onBack: () => void;
}

export const EditorView: React.FC<EditorViewProps> = ({ initialProject, onSaveProject, onBack }) => {
  const [project, setProject] = useState<VideoProject>(initialProject);
  const [history, setHistory] = useState<VideoProject[]>([initialProject]);
  const [historyIdx, setHistoryIdx] = useState(0);

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [zoomPxPerSec, setZoomPxPerSec] = useState(56);
  const [selection, setSelection] = useState<SelectionTarget>(null);
  const [activeDrawer, setActiveDrawer] = useState<DrawerTool>(null);
  const [showExport, setShowExport] = useState(false);
  const [showPerfHud, setShowPerfHud] = useState(false);
  const [previewMode, setPreviewMode] = useState<'auto' | '360p' | '480p' | '720p'>('auto');
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const timelineRef = useRef<CapCutTimelineHandle>(null);
  const timecodeRef = useRef<HTMLSpanElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const overlayInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceClipIdRef = useRef<string | null>(null);

  const sourcesRef = useRef<MediaSourceElementMap>({ videos: new Map(), images: new Map() });
  const audioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const objectUrlsRef = useRef<Map<string, string>>(new Map());
  const playingRef = useRef(false);
  const timeRef = useRef(0);
  const projectRef = useRef(project);
  const draggingTextIdRef = useRef<string | null>(null);
  const pinchRef = useRef<{ clipId: string; startDist: number; startScale: number } | null>(null);
  const lastVideoSeekRef = useRef<Map<string, number>>(new Map());
  const lastAudioSeekRef = useRef<Map<string, number>>(new Map());
  const pendingSeekTargetRef = useRef<Map<string, number>>(new Map());
  const mutedFallbackIdsRef = useRef<Set<string>>(new Set());
  const lastUiSyncRef = useRef(0);
  const activeClipIdsRef = useRef<Map<string, string>>(new Map());
  const preloadedClipIdsRef = useRef<Set<string>>(new Set());
  const previewModeRef = useRef<'auto' | '360p' | '480p' | '720p'>('auto');
  const adaptiveResRef = useRef<ExportResolution>('480p');
  const lowFpsCountRef = useRef(0);
  const highFpsCountRef = useRef(0);

  previewModeRef.current = previewMode;

  useEffect(() => {
    projectRef.current = project;
  }, [project]);

  useEffect(() => {
    timeRef.current = currentTime;
  }, [currentTime]);

  useEffect(() => {
    playingRef.current = isPlaying;
    filmstripEngine.setPlaybackPaused(isPlaying);
  }, [isPlaying]);

  const disposeAllMediaResources = useCallback(() => {
    for (const v of sourcesRef.current.videos.values()) disposeMediaElement(v);
    for (const img of sourcesRef.current.images.values()) disposeMediaElement(img);
    for (const a of audioElsRef.current.values()) disposeMediaElement(a);
    for (const url of objectUrlsRef.current.values()) URL.revokeObjectURL(url);
    objectUrlsRef.current.clear();
    sourcesRef.current.videos.clear();
    sourcesRef.current.images.clear();
    audioElsRef.current.clear();
    lastVideoSeekRef.current.clear();
    lastAudioSeekRef.current.clear();
    pendingSeekTargetRef.current.clear();
    mutedFallbackIdsRef.current.clear();
    activeClipIdsRef.current.clear();
    preloadedClipIdsRef.current.clear();
    filmstripEngine.disposeAllDecoders();
    perfMonitor.updateResources({
      activeVideoDecoders: 0,
      activeAudioDecoders: 0,
      activeObjectUrls: 0,
    });
  }, []);

  useEffect(() => {
    disposeAllMediaResources();
    setProject(initialProject);
    setHistory([initialProject]);
    setHistoryIdx(0);
    setCurrentTime(0);
    timeRef.current = 0;
    setIsPlaying(false);
    setSelection(null);
    setActiveDrawer(null);
  }, [initialProject.id, disposeAllMediaResources]);

  // Debounced auto-save to IndexedDB
  useEffect(() => {
    setSaveState('saving');
    const timer = window.setTimeout(async () => {
      let updated = projectRef.current;
      if (canvasRef.current && (updated.clips.length > 0 || updated.textOverlays.length > 0)) {
        try {
          const thumb = canvasRef.current.toDataURL('image/jpeg', 0.65);
          if (thumb && thumb.length > 100) {
            updated = { ...updated, thumbnailDataUrl: thumb };
          }
        } catch {
          // ignore canvas read error
        }
      }
      await onSaveProject(updated);
      setSaveState('saved');
    }, 800);
    return () => window.clearTimeout(timer);
  }, [project, onSaveProject]);

  const drawPreviewAt = useCallback((t: number, fastPreview = false) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const t0 = performance.now();
    const p = projectRef.current;
    const mode = previewModeRef.current;
    const res: ExportResolution =
      mode === 'auto' ? adaptiveResRef.current : mode;
    const dims = getAspectDimensions(p.aspectRatio, res);
    if (canvas.width !== dims.width || canvas.height !== dims.height) {
      canvas.width = dims.width;
      canvas.height = dims.height;
    }
    renderTimelineFrame(ctx, p, sourcesRef.current, t, dims.width, dims.height, {
      isPreview: true,
      fastPreview,
    });
    perfMonitor.recordFrameRenderMs(performance.now() - t0);
    perfMonitor.updateResources({ previewResolution: res });
  }, []);

  // Load media blobs into DOM elements & dispose removed/unreferenced assets immediately
  useEffect(() => {
    let cancelled = false;

    const liveAssetIds = new Set(project.mediaAssets.map((a) => a.id));
    for (const [id, url] of objectUrlsRef.current.entries()) {
      if (!liveAssetIds.has(id)) {
        const v = sourcesRef.current.videos.get(id);
        if (v) {
          disposeMediaElement(v);
          sourcesRef.current.videos.delete(id);
        }
        const img = sourcesRef.current.images.get(id);
        if (img) {
          disposeMediaElement(img);
          sourcesRef.current.images.delete(id);
        }
        const aud = audioElsRef.current.get(id);
        if (aud) {
          disposeMediaElement(aud);
          audioElsRef.current.delete(id);
        }
        URL.revokeObjectURL(url);
        objectUrlsRef.current.delete(id);
        lastVideoSeekRef.current.delete(id);
        lastAudioSeekRef.current.delete(id);
        pendingSeekTargetRef.current.delete(id);
        activeClipIdsRef.current.delete(id);
        mutedFallbackIdsRef.current.delete(id);
        filmstripEngine.clearMedia(id).catch(() => undefined);
      }
    }

    const reportCounts = () => {
      perfMonitor.updateResources({
        activeVideoDecoders: sourcesRef.current.videos.size,
        activeAudioDecoders: audioElsRef.current.size,
        activeObjectUrls: objectUrlsRef.current.size,
      });
    };

    const syncElements = async () => {
      for (const asset of project.mediaAssets) {
        if (cancelled) return;
        if (objectUrlsRef.current.has(asset.id)) continue;
        const blob = await getMediaBlob(asset.id);
        if (!blob || cancelled) continue;
        const url = URL.createObjectURL(blob);
        objectUrlsRef.current.set(asset.id, url);

        if (asset.kind === 'video') {
          filmstripEngine.registerMediaBlob(asset.id, blob);
          const vid = document.createElement('video');
          vid.playsInline = true;
          vid.setAttribute('playsinline', '');
          vid.setAttribute('webkit-playsinline', '');
          vid.preload = 'auto';
          vid.src = url;
          const redrawPaused = () => {
            if (!playingRef.current) drawPreviewAt(timeRef.current, false);
          };
          vid.onloadedmetadata = redrawPaused;
          vid.onloadeddata = redrawPaused;
          vid.oncanplay = redrawPaused;
          vid.load();
          sourcesRef.current.videos.set(asset.id, vid);
        } else if (asset.kind === 'image') {
          const img = new Image();
          img.onload = () => {
            if (!playingRef.current) drawPreviewAt(timeRef.current);
          };
          img.src = url;
          sourcesRef.current.images.set(asset.id, img);
        } else if (asset.kind === 'audio') {
          const aud = document.createElement('audio');
          aud.preload = 'auto';
          aud.src = url;
          audioElsRef.current.set(asset.id, aud);
        }
        reportCounts();
      }
      reportCounts();
    };

    syncElements();
    return () => {
      cancelled = true;
    };
  }, [project.mediaAssets, drawPreviewAt]);

  // Cleanup all object URLs, decoders & scratch GPU canvases on unmount
  useEffect(() => {
    return () => {
      disposeAllMediaResources();
      disposeRenderScratchCanvases();
    };
  }, [disposeAllMediaResources]);

  const commitProject = useCallback(
    (updater: (prev: VideoProject) => VideoProject, pushHistory = true) => {
      setProject((prev) => {
        const next = updater(prev);
        if (pushHistory) {
          setHistory((h) => {
            const sliced = h.slice(0, historyIdx + 1);
            const appended = [...sliced, next].slice(-40);
            setHistoryIdx(appended.length - 1);
            return appended;
          });
        }
        return next;
      });
    },
    [historyIdx]
  );

  const handleUndo = () => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    setProject(history[nextIdx]);
  };

  const handleRedo = () => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setProject(history[nextIdx]);
  };

  // Paused seek with coalescing so rapid scrubbing never drops the final target frame
  useEffect(() => {
    if (isPlaying) return;

    for (const v of sourcesRef.current.videos.values()) {
      if (!v.paused) v.pause();
    }
    for (const a of audioElsRef.current.values()) {
      if (!a.paused) a.pause();
    }

    const activeVideos = project.clips.filter(
      (c) => c.kind === 'video' && currentTime >= c.startTime && currentTime < c.startTime + c.duration
    );

    const performSeek = (mediaId: string, vid: HTMLVideoElement, targetSrc: number) => {
      const seekStarted = performance.now();
      vid.onseeked = () => {
        perfMonitor.recordSeekLatencyMs(performance.now() - seekStarted);
        const queued = pendingSeekTargetRef.current.get(mediaId);
        if (queued !== undefined && Math.abs(queued - vid.currentTime) > 0.04) {
          pendingSeekTargetRef.current.delete(mediaId);
          performSeek(mediaId, vid, queued);
          return;
        }
        pendingSeekTargetRef.current.delete(mediaId);
        if (!playingRef.current) drawPreviewAt(timeRef.current, false);
      };
      try {
        vid.currentTime = targetSrc;
      } catch {
        // ignore transient seek before decoder ready
      }
    };

    for (const clip of activeVideos) {
      const vid = sourcesRef.current.videos.get(clip.mediaId);
      if (!vid || vid.readyState < 1) continue;
      const localT = currentTime - clip.startTime;
      const rawSrc = getClipSourceTime(clip.trimStart, localT, clip.duration, clip.speed, clip.speedCurve);
      const maxDur = Number.isFinite(vid.duration) && vid.duration > 0 ? Math.max(0, vid.duration - 0.03) : 999;
      const targetSrc = Math.max(0, Math.min(maxDur, rawSrc));
      if (vid.seeking) {
        pendingSeekTargetRef.current.set(clip.mediaId, targetSrc);
      } else if (Math.abs(vid.currentTime - targetSrc) > 0.04) {
        performSeek(clip.mediaId, vid, targetSrc);
      }
    }

    drawPreviewAt(currentTime, false);
    if (timecodeRef.current) {
      timecodeRef.current.textContent = formatTimecode(currentTime);
    }
  }, [currentTime, project, isPlaying, drawPreviewAt]);

  // High-precision playback loop: video-clock master sync, rVFC redraw gating, clip preloading & adaptive res
  useEffect(() => {
    if (!isPlaying) {
      perfMonitor.resetPlaybackWindow();
      return;
    }
    let rafId = 0;
    let lastPerf = performance.now();
    let lastQualitySample = lastPerf;
    let lastDrawnVideoTime = -1;
    let lastDrawnClipId = '';
    lastUiSyncRef.current = lastPerf;
    preloadedClipIdsRef.current.clear();

    const activeRvfcCleanups = new Map<string, () => void>();
    const hasNewVideoFrameSet = new Set<string>();

    const attachRvfc = (mediaId: string, vid: HTMLVideoElement) => {
      if (activeRvfcCleanups.has(mediaId)) return;
      const rvfc = (
        vid as HTMLVideoElement & {
          requestVideoFrameCallback?: (cb: () => void) => number;
          cancelVideoFrameCallback?: (id: number) => void;
        }
      ).requestVideoFrameCallback;
      if (typeof rvfc !== 'function') return;

      let alive = true;
      let handle = 0;
      const onFrame = () => {
        if (!alive) return;
        hasNewVideoFrameSet.add(mediaId);
        handle = rvfc.call(vid, onFrame);
      };
      handle = rvfc.call(vid, onFrame);
      activeRvfcCleanups.set(mediaId, () => {
        alive = false;
        const cancel = (
          vid as HTMLVideoElement & { cancelVideoFrameCallback?: (id: number) => void }
        ).cancelVideoFrameCallback;
        if (typeof cancel === 'function') {
          try {
            cancel.call(vid, handle);
          } catch {
            // ignore
          }
        }
      });
    };

    const tryPlayVideo = (mediaId: string, vid: HTMLVideoElement, wantMuted: boolean) => {
      if (!vid.paused) return;
      vid.muted = wantMuted || mutedFallbackIdsRef.current.has(mediaId);
      const playPromise = vid.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: unknown) => {
          const name = err instanceof Error ? err.name : '';
          if (name === 'NotAllowedError' && !vid.muted) {
            mutedFallbackIdsRef.current.add(mediaId);
            vid.muted = true;
            vid.play().catch(() => undefined);
          }
        });
      }
    };

    const step = (now: number) => {
      const dt = Math.min(0.08, Math.max(0, (now - lastPerf) / 1000));
      lastPerf = now;

      const p = projectRef.current;
      const totalDur = Math.max(0.1, getProjectDuration(p));

      // Candidate primary video clip at current playhead (drives master clock for zero A/V drift!)
      const primaryVideoClip = !p.trackStates.videoHidden
        ? p.clips.find(
            (c) =>
              c.kind === 'video' &&
              c.trackIndex === 0 &&
              timeRef.current >= c.startTime &&
              timeRef.current < c.startTime + c.duration
          )
        : undefined;

      let nextTime = timeRef.current + dt;
      let clockSource: 'video' | 'raf' = 'raf';

      if (primaryVideoClip && primaryVideoClip.speedCurve === 'normal') {
        const primaryVid = sourcesRef.current.videos.get(primaryVideoClip.mediaId);
        const sameClip = activeClipIdsRef.current.get(primaryVideoClip.mediaId) === primaryVideoClip.id;
        if (
          primaryVid &&
          sameClip &&
          !primaryVid.paused &&
          !primaryVid.seeking &&
          primaryVid.readyState >= 3
        ) {
          const mappedTimeline =
            primaryVideoClip.startTime +
            (primaryVid.currentTime - primaryVideoClip.trimStart) /
              Math.max(0.25, primaryVideoClip.speed);
          if (
            Number.isFinite(mappedTimeline) &&
            mappedTimeline >= primaryVideoClip.startTime - 0.05 &&
            mappedTimeline <= primaryVideoClip.startTime + primaryVideoClip.duration + 0.08 &&
            Math.abs(mappedTimeline - timeRef.current) < 0.65
          ) {
            nextTime = Math.max(primaryVideoClip.startTime, mappedTimeline);
            clockSource = 'video';
          }
        }
      }

      if (nextTime >= totalDur) {
        timeRef.current = 0;
        timelineRef.current?.setPlayheadTime(0);
        if (timecodeRef.current) timecodeRef.current.textContent = formatTimecode(0);
        setCurrentTime(0);
        setIsPlaying(false);
        return;
      }

      timeRef.current = nextTime;

      // Drive smooth 60fps playhead auto-scroll & timecode text DIRECTLY (zero React re-renders!)
      timelineRef.current?.setPlayheadTime(nextTime);
      if (timecodeRef.current && now - lastUiSyncRef.current >= 48) {
        timecodeRef.current.textContent = formatTimecode(nextTime);
      }
      // Keep React state loosely synced (~6Hz) for bottom bars/inspectors only
      if (now - lastUiSyncRef.current >= 165) {
        lastUiSyncRef.current = now;
        setCurrentTime(nextTime);
      }

      // Sync active videos
      const activeVideoMediaIds = new Set<string>();
      let needsRedraw = false;
      const hasAnimatedText =
        !p.trackStates.textHidden &&
        p.textOverlays.some((t) => nextTime >= t.startTime && nextTime < t.startTime + t.duration);

      for (const clip of p.clips) {
        if (clip.kind !== 'video') continue;
        const isActive = nextTime >= clip.startTime && nextTime < clip.startTime + clip.duration;
        const vid = sourcesRef.current.videos.get(clip.mediaId);
        if (!vid) continue;

        if (isActive) {
          activeVideoMediaIds.add(clip.mediaId);
          attachRvfc(clip.mediaId, vid);

          const localT = nextTime - clip.startTime;
          const expectedSrc = getClipSourceTime(
            clip.trimStart,
            localT,
            clip.duration,
            clip.speed,
            clip.speedCurve
          );
          const maxDur = Number.isFinite(vid.duration) && vid.duration > 0 ? Math.max(0, vid.duration - 0.03) : 999;
          const clampedSrc = Math.max(0, Math.min(maxDur, expectedSrc));

          const dtProbe = 0.06;
          const nextProbeSrc = getClipSourceTime(
            clip.trimStart,
            Math.min(clip.duration, localT + dtProbe),
            clip.duration,
            clip.speed,
            clip.speedCurve
          );
          const rawRate =
            clip.speedCurve === 'normal' ? clip.speed : (nextProbeSrc - expectedSrc) / dtProbe;
          const instantRate = Number.isFinite(rawRate) ? Math.max(0.5, Math.min(4, rawRate)) : 1;
          if (Math.abs(vid.playbackRate - instantRate) > 0.04) {
            try {
              vid.playbackRate = instantRate;
            } catch {
              // ignore unsupported playback rate
            }
          }

          const hiddenTrack =
            (clip.trackIndex === 0 && p.trackStates.videoHidden) ||
            (clip.trackIndex === 1 && p.trackStates.overlayHidden);
          const wantMuted = clip.muted || hiddenTrack;
          vid.volume = Math.max(0, Math.min(1, clip.volume));

          const prevClipId = activeClipIdsRef.current.get(clip.mediaId);
          const switchedSegment = prevClipId !== clip.id;
          activeClipIdsRef.current.set(clip.mediaId, clip.id);

          const lastSeek = lastVideoSeekRef.current.get(clip.mediaId) ?? 0;
          const drift = Math.abs(vid.currentTime - clampedSrc);
          const needsSeek =
            vid.readyState >= 1 &&
            !vid.seeking &&
            ((switchedSegment && drift > 0.1) ||
              (clockSource === 'raf' && drift > 0.45 && now - lastSeek > 500));

          if (needsSeek) {
            lastVideoSeekRef.current.set(clip.mediaId, now);
            const tSeek = performance.now();
            vid.onseeked = () => perfMonitor.recordSeekLatencyMs(performance.now() - tSeek);
            try {
              vid.currentTime = clampedSrc;
            } catch {
              // ignore transient seek error
            }
          }

          tryPlayVideo(clip.mediaId, vid, wantMuted);

          const hasTransition =
            (clip.transitionIn !== 'none' && localT < clip.transitionDuration + 0.1) ||
            (clip.animIn !== 'none' && localT < (clip.animDuration || 0.5) + 0.1) ||
            clip.effect !== 'none' ||
            (clip.motionPreset ?? 'none') !== 'none';

          if (
            hasNewVideoFrameSet.delete(clip.mediaId) ||
            hasTransition ||
            hasAnimatedText ||
            switchedSegment ||
            lastDrawnClipId !== clip.id ||
            Math.abs(vid.currentTime - lastDrawnVideoTime) > 0.005
          ) {
            needsRedraw = true;
            lastDrawnVideoTime = vid.currentTime;
            lastDrawnClipId = clip.id;
          }
        } else if (
          clip.startTime > nextTime &&
          clip.startTime - nextTime <= 1.5 &&
          !preloadedClipIdsRef.current.has(clip.id) &&
          !activeVideoMediaIds.has(clip.mediaId) &&
          vid.readyState >= 1 &&
          !vid.seeking
        ) {
          // Preload upcoming clip to its trimStart for instant cut playback!
          preloadedClipIdsRef.current.add(clip.id);
          if (Math.abs(vid.currentTime - clip.trimStart) > 0.15) {
            try {
              vid.currentTime = Math.max(0, Math.min(vid.duration || clip.trimStart, clip.trimStart));
            } catch {
              // ignore preload seek failure
            }
          }
        }
      }

      if (activeVideoMediaIds.size === 0) {
        needsRedraw = true;
      }

      for (const [mId, vid] of sourcesRef.current.videos.entries()) {
        if (!activeVideoMediaIds.has(mId)) {
          activeClipIdsRef.current.delete(mId);
          if (!vid.paused) vid.pause();
        }
      }

      // Sync active audio clips cleanly against master clock
      const activeAudioIds = new Set<string>();
      for (const aClip of p.audioClips) {
        if (nextTime >= aClip.startTime && nextTime < aClip.startTime + aClip.duration) {
          const aud = audioElsRef.current.get(aClip.mediaId);
          if (!aud) continue;
          activeAudioIds.add(aClip.mediaId);
          const localT = nextTime - aClip.startTime;
          const expectedSrc = aClip.trimStart + localT * aClip.speed;
          const trackMuted =
            (aClip.trackIndex === 0 && p.trackStates.audio1Muted) ||
            (aClip.trackIndex === 1 && p.trackStates.audio2Muted);
          let gain = aClip.muted || trackMuted ? 0 : aClip.volume;
          if (aClip.fadeIn > 0 && localT < aClip.fadeIn) gain *= localT / aClip.fadeIn;
          if (aClip.fadeOut > 0 && aClip.duration - localT < aClip.fadeOut) {
            gain *= Math.max(0, (aClip.duration - localT) / aClip.fadeOut);
          }
          aud.volume = Math.max(0, Math.min(1, gain));
          if (Math.abs(aud.playbackRate - aClip.speed) > 0.04) {
            aud.playbackRate = Math.max(0.5, Math.min(4, aClip.speed));
          }
          const lastAudSeek = lastAudioSeekRef.current.get(aClip.mediaId) ?? 0;
          if (
            aud.readyState >= 1 &&
            !aud.seeking &&
            Math.abs(aud.currentTime - expectedSrc) > 0.35 &&
            now - lastAudSeek > 450
          ) {
            lastAudioSeekRef.current.set(aClip.mediaId, now);
            try {
              const maxAudDur = Number.isFinite(aud.duration) && aud.duration > 0 ? Math.max(0, aud.duration - 0.04) : 999;
              aud.currentTime = Math.max(0, Math.min(maxAudDur, expectedSrc));
            } catch {
              // ignore transient seek
            }
          }
          if (aud.paused) aud.play().catch(() => undefined);
        }
      }
      for (const [mId, aud] of audioElsRef.current.entries()) {
        if (!activeAudioIds.has(mId) && !aud.paused) aud.pause();
      }

      if (needsRedraw) {
        drawPreviewAt(nextTime, true);
        perfMonitor.recordPresentedFrame(now);
      }

      // Periodically sample dropped frames & auto-adapt preview resolution in Auto mode
      if (now - lastQualitySample >= 900) {
        lastQualitySample = now;
        perfMonitor.updateResources({ clockSource });
        if (primaryVideoClip) {
          const pv = sourcesRef.current.videos.get(primaryVideoClip.mediaId);
          if (pv) perfMonitor.recordVideoQuality(pv);
        }
        if (previewModeRef.current === 'auto') {
          const fps = perfMonitor.getSnapshot().playbackFps;
          if (fps > 0 && fps < 20) {
            lowFpsCountRef.current++;
            highFpsCountRef.current = 0;
            if (lowFpsCountRef.current >= 2 && adaptiveResRef.current !== '360p') {
              adaptiveResRef.current = '360p';
              perfMonitor.updateResources({ previewResolution: '360p' });
            }
          } else if (fps >= 28) {
            highFpsCountRef.current++;
            lowFpsCountRef.current = 0;
            if (highFpsCountRef.current >= 4 && adaptiveResRef.current === '360p') {
              adaptiveResRef.current = '480p';
              perfMonitor.updateResources({ previewResolution: '480p' });
            }
          }
        }
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      for (const cleanup of activeRvfcCleanups.values()) cleanup();
      activeRvfcCleanups.clear();
    };
  }, [isPlaying, drawPreviewAt]);

  const importFiles = async (files: FileList, opts?: { preferredAudio?: boolean; asOverlay?: boolean }) => {
    const newAssets: MediaAsset[] = [];
    const newClips: TimelineClip[] = [];
    const newAudio: AudioTrackClip[] = [];
    const trackIndex = opts?.asOverlay ? 1 : 0;

    let vCursor = opts?.asOverlay
      ? currentTime
      : projectRef.current.clips
          .filter((c) => c.trackIndex === 0)
          .reduce((max, c) => Math.max(max, c.startTime + c.duration), 0);
    let aCursor = projectRef.current.audioClips
      .filter((a) => a.trackIndex === 0)
      .reduce((max, a) => Math.max(max, a.startTime + a.duration), 0);

    for (const file of Array.from(files)) {
      const id = `med_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await saveMediaBlob(id, file);

      if (file.type.startsWith('video/')) {
        const meta = await probeVideoFile(file);
        newAssets.push({
          id,
          name: file.name,
          kind: 'video',
          mimeType: file.type,
          duration: meta.duration,
          width: meta.width,
          height: meta.height,
          thumbnailDataUrl: meta.thumbnailDataUrl,
          createdAt: Date.now(),
        });
        const clip = createDefaultClip({
          id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          mediaId: id,
          kind: 'video',
          trackIndex,
          name: file.name.replace(/\.[^/.]+$/, ''),
          startTime: Number(vCursor.toFixed(2)),
          duration: Number(meta.duration.toFixed(2)),
          sourceDuration: meta.duration,
        });
        if (opts?.asOverlay) {
          clip.cropScale = 1;
          clip.mask = 'rounded';
        }
        newClips.push(clip);
        if (!opts?.asOverlay) vCursor += meta.duration;
      } else if (file.type.startsWith('image/')) {
        const meta = await probeImageFile(file);
        newAssets.push({
          id,
          name: file.name,
          kind: 'image',
          mimeType: file.type,
          duration: 4,
          width: meta.width,
          height: meta.height,
          thumbnailDataUrl: meta.thumbnailDataUrl,
          createdAt: Date.now(),
        });
        newClips.push(
          createDefaultClip({
            id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            mediaId: id,
            kind: 'image',
            trackIndex,
            name: file.name.replace(/\.[^/.]+$/, ''),
            startTime: Number(vCursor.toFixed(2)),
            duration: 4,
            sourceDuration: 120,
          })
        );
        if (!opts?.asOverlay) vCursor += 4;
      } else if (file.type.startsWith('audio/') || opts?.preferredAudio) {
        const meta = await probeAudioFile(file);
        newAssets.push({
          id,
          name: file.name,
          kind: 'audio',
          mimeType: file.type || 'audio/webm',
          duration: meta.duration,
          waveform: meta.waveform,
          createdAt: Date.now(),
        });
        newAudio.push({
          id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          mediaId: id,
          trackIndex: 0,
          name: file.name.replace(/\.[^/.]+$/, ''),
          startTime: Number(aCursor.toFixed(2)),
          duration: Number(meta.duration.toFixed(2)),
          trimStart: 0,
          sourceDuration: meta.duration,
          speed: 1,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
          waveform: meta.waveform,
        });
        aCursor += meta.duration;
      }
    }

    if (newAssets.length > 0) {
      commitProject((prev) => ({
        ...prev,
        mediaAssets: [...prev.mediaAssets, ...newAssets],
        clips: [...prev.clips, ...newClips],
        audioClips: [...prev.audioClips, ...newAudio],
      }));
      if (newClips[0]) {
        setSelection({ kind: 'clip', id: newClips[0].id });
      } else if (newAudio[0]) {
        setSelection({ kind: 'audio', id: newAudio[0].id });
      }
    }
  };

  const handleReplaceClipFile = async (file: File) => {
    const targetId = replaceClipIdRef.current;
    replaceClipIdRef.current = null;
    if (!targetId) return;

    const id = `med_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await saveMediaBlob(id, file);
    const cleanName = file.name.replace(/\.[^/.]+$/, '');

    if (file.type.startsWith('video/')) {
      const meta = await probeVideoFile(file);
      const asset: MediaAsset = {
        id,
        name: file.name,
        kind: 'video',
        mimeType: file.type,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        thumbnailDataUrl: meta.thumbnailDataUrl,
        createdAt: Date.now(),
      };
      commitProject((prev) => ({
        ...prev,
        mediaAssets: [...prev.mediaAssets, asset],
        clips: prev.clips.map((c) =>
          c.id === targetId
            ? {
                ...c,
                mediaId: id,
                kind: 'video',
                name: cleanName,
                trimStart: 0,
                sourceDuration: meta.duration,
                duration: Number(meta.duration.toFixed(2)),
                muted: false,
              }
            : c
        ),
      }));
    } else if (file.type.startsWith('image/')) {
      const meta = await probeImageFile(file);
      const asset: MediaAsset = {
        id,
        name: file.name,
        kind: 'image',
        mimeType: file.type,
        duration: 4,
        width: meta.width,
        height: meta.height,
        thumbnailDataUrl: meta.thumbnailDataUrl,
        createdAt: Date.now(),
      };
      commitProject((prev) => ({
        ...prev,
        mediaAssets: [...prev.mediaAssets, asset],
        clips: prev.clips.map((c) =>
          c.id === targetId
            ? {
                ...c,
                mediaId: id,
                kind: 'image',
                name: cleanName,
                trimStart: 0,
                sourceDuration: 120,
                duration: Math.max(1, c.duration),
                muted: true,
              }
            : c
        ),
      }));
    }
  };

  const handleUpdateProject = (patch: Partial<VideoProject>, commit = true) => {
    commitProject((prev) => ({ ...prev, ...patch }), commit);
  };

  const handleUpdateClip = (id: string, patch: Partial<TimelineClip>, commit = true) => {
    commitProject(
      (prev) => ({
        ...prev,
        clips: prev.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      }),
      commit
    );
  };

  const handleUpdateAudio = (id: string, patch: Partial<AudioTrackClip>, commit = true) => {
    commitProject(
      (prev) => ({
        ...prev,
        audioClips: prev.audioClips.map((a) => (a.id === id ? { ...a, ...patch } : a)),
      }),
      commit
    );
  };

  const handleUpdateText = (id: string, patch: Partial<TextOverlay>, commit = true) => {
    commitProject(
      (prev) => ({
        ...prev,
        textOverlays: prev.textOverlays.map((t) => (t.id === id ? { ...t, ...patch } : t)),
      }),
      commit
    );
  };

  const handleApplyFilterToAll = (preset: FilterPreset, intensity: number) => {
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => ({
        ...c,
        color: { ...c.color, preset, intensity },
      })),
    }));
  };

  const handleApplyColorToAll = (color: ColorSettings) => {
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => ({
        ...c,
        color: { ...color },
      })),
    }));
  };

  const handleApplyCaptionStyleToAll = (patch: Partial<TextOverlay>) => {
    commitProject((prev) => ({
      ...prev,
      textOverlays: prev.textOverlays.map((t) => (t.isSticker ? t : { ...t, ...patch })),
    }));
  };

  const handleDeleteTextById = (id: string) => {
    commitProject((prev) => ({
      ...prev,
      textOverlays: prev.textOverlays.filter((t) => t.id !== id),
    }));
    if (selection?.kind === 'text' && selection.id === id) setSelection(null);
  };

  const handleSelectAndSeek = (ov: TextOverlay) => {
    setIsPlaying(false);
    setCurrentTime(Math.max(0, ov.startTime + 0.05));
    setSelection({ kind: 'text', id: ov.id });
  };

  const handleApplyTransitionToAll = (transitionIn: TransitionType, transitionDuration: number) => {
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) =>
        c.trackIndex === 0 ? { ...c, transitionIn, transitionDuration } : c
      ),
    }));
  };

  const handleReorderClip = (clip: TimelineClip, dir: -1 | 1) => {
    commitProject((prev) => {
      const sameTrack = prev.clips
        .filter((c) => c.trackIndex === clip.trackIndex)
        .sort((a, b) => a.startTime - b.startTime);
      if (sameTrack.length < 2) return prev;
      const idx = sameTrack.findIndex((c) => c.id === clip.id);
      if (idx === -1) return prev;
      const targetIdx = idx + dir;
      const swapWith = targetIdx >= sameTrack.length ? 0 : targetIdx < 0 ? sameTrack.length - 1 : targetIdx;
      const reordered = [...sameTrack];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(swapWith, 0, moved);

      let cursor = 0;
      const updatedMap = new Map<string, number>();
      for (const item of reordered) {
        updatedMap.set(item.id, Number(cursor.toFixed(2)));
        cursor += item.duration;
      }

      return {
        ...prev,
        clips: prev.clips.map((c) =>
          updatedMap.has(c.id) ? { ...c, startTime: updatedMap.get(c.id)! } : c
        ),
      };
    });
  };

  const handleToggleMainMute = () => {
    commitProject((prev) => {
      const mainClips = prev.clips.filter((c) => c.trackIndex === 0);
      const allMuted = mainClips.length > 0 && mainClips.every((c) => c.muted);
      return {
        ...prev,
        clips: prev.clips.map((c) => (c.trackIndex === 0 ? { ...c, muted: !allMuted } : c)),
      };
    });
  };

  const handleSplitAtPlayhead = () => {
    if (!selection) return;
    const t = currentTime;

    if (selection.kind === 'clip') {
      const target = project.clips.find((c) => c.id === selection.id);
      if (!target || t <= target.startTime + 0.15 || t >= target.startTime + target.duration - 0.15) return;
      const firstDur = Number((t - target.startTime).toFixed(2));
      const secondDur = Number((target.duration - firstDur).toFixed(2));
      const splitSrc = getClipSourceTime(
        target.trimStart,
        firstDur,
        target.duration,
        target.speed,
        target.speedCurve
      );
      const secondClip: TimelineClip = {
        ...structuredClone(target),
        id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        startTime: Number(t.toFixed(2)),
        duration: secondDur,
        trimStart: Number(splitSrc.toFixed(2)),
        speedCurve: 'normal',
      };
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.flatMap((c) =>
          c.id === target.id ? [{ ...c, duration: firstDur, speedCurve: 'normal' as const }, secondClip] : [c]
        ),
      }));
      setSelection({ kind: 'clip', id: secondClip.id });
    } else if (selection.kind === 'audio') {
      const target = project.audioClips.find((a) => a.id === selection.id);
      if (!target || t <= target.startTime + 0.15 || t >= target.startTime + target.duration - 0.15) return;
      const firstDur = Number((t - target.startTime).toFixed(2));
      const secondDur = Number((target.duration - firstDur).toFixed(2));
      const secondAudio: AudioTrackClip = {
        ...structuredClone(target),
        id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        startTime: Number(t.toFixed(2)),
        duration: secondDur,
        trimStart: Number((target.trimStart + firstDur * target.speed).toFixed(2)),
      };
      commitProject((prev) => ({
        ...prev,
        audioClips: prev.audioClips.flatMap((a) =>
          a.id === target.id ? [{ ...a, duration: firstDur }, secondAudio] : [a]
        ),
      }));
      setSelection({ kind: 'audio', id: secondAudio.id });
    } else if (selection.kind === 'text') {
      const target = project.textOverlays.find((x) => x.id === selection.id);
      if (!target || t <= target.startTime + 0.15 || t >= target.startTime + target.duration - 0.15) return;
      const firstDur = Number((t - target.startTime).toFixed(2));
      const secondDur = Number((target.duration - firstDur).toFixed(2));
      const secondText: TextOverlay = {
        ...structuredClone(target),
        id: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        startTime: Number(t.toFixed(2)),
        duration: secondDur,
      };
      commitProject((prev) => ({
        ...prev,
        textOverlays: prev.textOverlays.flatMap((x) =>
          x.id === target.id ? [{ ...x, duration: firstDur }, secondText] : [x]
        ),
      }));
      setSelection({ kind: 'text', id: secondText.id });
    }
  };

  const handleDuplicateSelected = () => {
    if (!selection) return;
    if (selection.kind === 'clip') {
      const target = project.clips.find((c) => c.id === selection.id);
      if (!target) return;
      const copy: TimelineClip = {
        ...structuredClone(target),
        id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        startTime: Number((target.startTime + target.duration).toFixed(2)),
      };
      commitProject((prev) => ({ ...prev, clips: [...prev.clips, copy] }));
      setSelection({ kind: 'clip', id: copy.id });
    } else if (selection.kind === 'audio') {
      const target = project.audioClips.find((a) => a.id === selection.id);
      if (!target) return;
      const copy: AudioTrackClip = {
        ...structuredClone(target),
        id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        startTime: Number((target.startTime + target.duration).toFixed(2)),
      };
      commitProject((prev) => ({ ...prev, audioClips: [...prev.audioClips, copy] }));
      setSelection({ kind: 'audio', id: copy.id });
    } else if (selection.kind === 'text') {
      const target = project.textOverlays.find((x) => x.id === selection.id);
      if (!target) return;
      const copy: TextOverlay = {
        ...structuredClone(target),
        id: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        startTime: Number((target.startTime + target.duration).toFixed(2)),
      };
      commitProject((prev) => ({ ...prev, textOverlays: [...prev.textOverlays, copy] }));
      setSelection({ kind: 'text', id: copy.id });
    }
  };

  const handleDeleteSelected = () => {
    if (!selection) return;
    if (selection.kind === 'clip') {
      commitProject((prev) => ({ ...prev, clips: prev.clips.filter((c) => c.id !== selection.id) }));
    } else if (selection.kind === 'audio') {
      commitProject((prev) => ({ ...prev, audioClips: prev.audioClips.filter((a) => a.id !== selection.id) }));
    } else if (selection.kind === 'text') {
      commitProject((prev) => ({ ...prev, textOverlays: prev.textOverlays.filter((x) => x.id !== selection.id) }));
    }
    setSelection(null);
    setActiveDrawer(null);
  };

  const handleAddText = () => {
    const ov = createDefaultTextOverlay({
      id: `txt_${Date.now()}`,
      text: 'Your Title',
      startTime: Number(currentTime.toFixed(2)),
      duration: 3,
      y: 0.72,
    });
    commitProject((prev) => ({ ...prev, textOverlays: [...prev.textOverlays, ov] }));
    setSelection({ kind: 'text', id: ov.id });
    setActiveDrawer('text-edit');
  };

  const handleAddSticker = (emoji: string) => {
    const ov = createDefaultTextOverlay({
      id: `stk_${Date.now()}`,
      text: emoji,
      startTime: Number(currentTime.toFixed(2)),
      duration: 3,
      isSticker: true,
    });
    commitProject((prev) => ({ ...prev, textOverlays: [...prev.textOverlays, ov] }));
    setSelection({ kind: 'text', id: ov.id });
  };

  const handleAddSoundPreset = async (presetId: string) => {
    const { blob, durationSec, name } = generateSoundPresetBlob(presetId);
    const id = `med_sfx_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    await saveMediaBlob(id, blob);
    const meta = await probeAudioFile(blob).catch(() => ({
      duration: durationSec,
      waveform: [0.3, 0.8, 0.5, 0.9, 0.4, 0.7, 0.6, 0.3],
    }));
    const asset: MediaAsset = {
      id,
      name,
      kind: 'audio',
      mimeType: 'audio/wav',
      duration: meta.duration,
      waveform: meta.waveform,
      createdAt: Date.now(),
    };
    const aClip: AudioTrackClip = {
      id: `aud_sfx_${Date.now()}`,
      mediaId: id,
      trackIndex: 0,
      name,
      startTime: Number(currentTime.toFixed(2)),
      duration: Number(meta.duration.toFixed(2)),
      trimStart: 0,
      sourceDuration: meta.duration,
      speed: 1,
      volume: 0.9,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      waveform: meta.waveform,
    };
    commitProject((prev) => ({
      ...prev,
      mediaAssets: [...prev.mediaAssets, asset],
      audioClips: [...prev.audioClips, aClip],
    }));
    setSelection({ kind: 'audio', id: aClip.id });
  };

  const handleFreezeFrame = async () => {
    if (!canvasRef.current) return;
    const blob = await new Promise<Blob | null>((resolve) => canvasRef.current?.toBlob(resolve, 'image/png'));
    if (!blob) return;
    const id = `med_freeze_${Date.now()}`;
    await saveMediaBlob(id, blob);
    const meta = await probeImageFile(blob);
    const asset: MediaAsset = {
      id,
      name: `Freeze ${formatTimecode(currentTime)}`,
      kind: 'image',
      mimeType: 'image/png',
      duration: 3,
      width: meta.width,
      height: meta.height,
      thumbnailDataUrl: meta.thumbnailDataUrl,
      createdAt: Date.now(),
    };
    const newClip = createDefaultClip({
      id: `clip_${Date.now()}`,
      mediaId: id,
      kind: 'image',
      trackIndex: 0,
      name: asset.name,
      startTime: Number(currentTime.toFixed(2)),
      duration: 3,
      sourceDuration: 120,
    });
    commitProject((prev) => ({
      ...prev,
      mediaAssets: [...prev.mediaAssets, asset],
      clips: [...prev.clips, newClip],
    }));
    setSelection({ kind: 'clip', id: newClip.id });
  };

  const handleExtractAudio = async (clip: TimelineClip) => {
    const blob = await getMediaBlob(clip.mediaId);
    if (!blob) return;
    const meta = await probeAudioFile(blob).catch(() => ({
      duration: clip.sourceDuration,
      waveform: [0.4, 0.7, 0.5, 0.8],
    }));
    const aClip: AudioTrackClip = {
      id: `aud_ext_${Date.now()}`,
      mediaId: clip.mediaId,
      trackIndex: 0,
      name: `${clip.name} Audio`,
      startTime: clip.startTime,
      duration: clip.duration,
      trimStart: clip.trimStart,
      sourceDuration: clip.sourceDuration,
      speed: clip.speed,
      volume: clip.volume,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      waveform: meta.waveform,
    };
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.id === clip.id ? { ...c, muted: true } : c)),
      audioClips: [...prev.audioClips, aClip],
    }));
    setSelection({ kind: 'audio', id: aClip.id });
    setActiveDrawer(null);
  };

  const handleSaveVoiceover = async (blob: Blob, durationSec: number) => {
    const id = `med_vo_${Date.now()}`;
    await saveMediaBlob(id, blob);
    const meta = await probeAudioFile(blob).catch(() => ({
      duration: durationSec,
      waveform: [0.3, 0.6, 0.8, 0.4],
    }));
    const asset: MediaAsset = {
      id,
      name: `Voiceover ${formatTimecode(currentTime)}`,
      kind: 'audio',
      mimeType: blob.type || 'audio/webm',
      duration: meta.duration,
      waveform: meta.waveform,
      createdAt: Date.now(),
    };
    const aClip: AudioTrackClip = {
      id: `aud_vo_${Date.now()}`,
      mediaId: id,
      trackIndex: 1,
      name: asset.name,
      startTime: Number(currentTime.toFixed(2)),
      duration: Number(meta.duration.toFixed(2)),
      trimStart: 0,
      sourceDuration: meta.duration,
      speed: 1,
      volume: 1.2,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      waveform: meta.waveform,
    };
    commitProject((prev) => ({
      ...prev,
      mediaAssets: [...prev.mediaAssets, asset],
      audioClips: [...prev.audioClips, aClip],
    }));
    setSelection({ kind: 'audio', id: aClip.id });
  };

  const handleCaptureCurrentFrame = useCallback((): CapturedFrameData | null => {
    const canvas = canvasRef.current;
    if (!canvas || canvas.width < 4 || canvas.height < 4) return null;
    const snap = captureCompactJpeg(canvas, 480, 0.72);
    return {
      dataUrl: snap.dataUrl,
      base64: snap.base64,
      mimeType: snap.mimeType,
      canvas,
    };
  }, []);

  const handleApplyAudioFx = async (audioId: string, fx: VoiceEffectId) => {
    const target = projectRef.current.audioClips.find((a) => a.id === audioId);
    if (!target) throw new Error('Select an audio clip first.');
    const blob = await getMediaBlob(target.mediaId);
    if (!blob) throw new Error('Audio media not found.');
    const result = await processAudioWithEffect(blob, fx);
    const newMediaId = `med_fx_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    await saveMediaBlob(newMediaId, result.blob);
    const newAsset: MediaAsset = {
      id: newMediaId,
      name: `${target.name} (${fx})`,
      kind: 'audio',
      mimeType: 'audio/wav',
      duration: result.duration,
      waveform: result.waveform,
      createdAt: Date.now(),
    };
    commitProject((prev) => ({
      ...prev,
      mediaAssets: [...prev.mediaAssets, newAsset],
      audioClips: prev.audioClips.map((a) =>
        a.id === audioId
          ? {
              ...a,
              mediaId: newMediaId,
              name: `${a.name.replace(/\s+\([a-z]+\)$/i, '')} (${fx})`,
              trimStart: 0,
              sourceDuration: result.duration,
              duration: Number(result.duration.toFixed(2)),
              speed: 1,
              waveform: result.waveform,
            }
          : a
      ),
    }));
  };

  const handleDetectAudioBeats = async (audioId: string): Promise<BeatAnalysisResult | null> => {
    const target = projectRef.current.audioClips.find((a) => a.id === audioId);
    if (!target) return null;
    const blob = await getMediaBlob(target.mediaId);
    if (!blob) return null;
    return detectAudioBeats(blob);
  };

  const handleLoopAudioToProject = (audioId: string) => {
    const p = projectRef.current;
    const target = p.audioClips.find((a) => a.id === audioId);
    if (!target) return;
    const videoDur = p.clips
      .filter((c) => c.trackIndex === 0)
      .reduce((max, c) => Math.max(max, c.startTime + c.duration), 0);
    if (videoDur <= target.startTime + target.duration + 0.2) return;

    const copies: AudioTrackClip[] = [];
    let cursor = target.startTime + target.duration;
    let guard = 0;
    while (cursor < videoDur - 0.1 && guard < 24) {
      const dur = Math.min(target.duration, videoDur - cursor);
      copies.push({
        ...structuredClone(target),
        id: `aud_loop_${Date.now()}_${guard}`,
        startTime: Number(cursor.toFixed(2)),
        duration: Number(dur.toFixed(2)),
      });
      cursor += dur;
      guard++;
    }
    if (copies.length > 0) {
      commitProject((prev) => ({
        ...prev,
        audioClips: [...prev.audioClips, ...copies],
      }));
    }
  };

  const handleAutoCutSilence = async (clipId: string): Promise<string> => {
    const p = projectRef.current;
    const target = p.clips.find((c) => c.id === clipId);
    if (!target || target.kind !== 'video') return 'Select a video clip with speech.';
    const blob = await getMediaBlob(target.mediaId);
    if (!blob) return 'Video file not found.';

    try {
      const trimEnd = Math.min(
        target.sourceDuration,
        target.trimStart + target.duration * target.speed
      );
      const speechSegs = await detectSpeechSegments(blob, target.trimStart, trimEnd, 0.45);
      if (speechSegs.length === 0) {
        return 'No clear speech pauses found to cut.';
      }
      if (
        speechSegs.length === 1 &&
        speechSegs[0].endSec - speechSegs[0].startSec >= target.duration * target.speed - 0.35
      ) {
        return 'Clip is already tight with no long silences.';
      }

      let cursor = target.startTime;
      const newClips: TimelineClip[] = speechSegs.map((seg, i) => {
        const dur = Math.max(0.25, Number(((seg.endSec - seg.startSec) / target.speed).toFixed(2)));
        const part: TimelineClip = {
          ...structuredClone(target),
          id: i === 0 ? target.id : `clip_cut_${Date.now()}_${i}`,
          startTime: Number(cursor.toFixed(2)),
          duration: dur,
          trimStart: Number(seg.startSec.toFixed(2)),
          speedCurve: 'normal',
        };
        cursor += dur;
        return part;
      });

      const oldEnd = target.startTime + target.duration;
      const shift = cursor - oldEnd;
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.flatMap((c) => {
          if (c.id === target.id) return newClips;
          if (c.trackIndex === target.trackIndex && c.startTime >= oldEnd - 0.05) {
            return [{ ...c, startTime: Math.max(0, Number((c.startTime + shift).toFixed(2))) }];
          }
          return [c];
        }),
      }));
      return `Removed silence — kept ${newClips.length} tight clips.`;
    } catch {
      return 'Could not analyze audio for silence cutting.';
    }
  };

  const selectedClip = selection?.kind === 'clip' ? project.clips.find((c) => c.id === selection.id) ?? null : null;
  const selectedAudio = selection?.kind === 'audio' ? project.audioClips.find((a) => a.id === selection.id) ?? null : null;
  const selectedText = selection?.kind === 'text' ? project.textOverlays.find((t) => t.id === selection.id) ?? null : null;
  const totalDur = getProjectDuration(project);

  const getTopActiveClipAtTime = (t: number): TimelineClip | null => {
    const active = projectRef.current.clips.filter(
      (c) => t >= c.startTime && t < c.startTime + c.duration
    );
    if (active.length === 0) return null;
    const overlay = active.find((c) => c.trackIndex === 1);
    return overlay ?? active[0];
  };

  const activeSelectedClip =
    selectedClip &&
    currentTime >= selectedClip.startTime &&
    currentTime < selectedClip.startTime + selectedClip.duration
      ? selectedClip
      : null;

  const activeSelectedAsset = activeSelectedClip
    ? project.mediaAssets.find((a) => a.id === activeSelectedClip.mediaId)
    : undefined;

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;

    const activeTexts = project.textOverlays.filter(
      (t) => currentTime >= t.startTime && currentTime < t.startTime + t.duration
    );
    if (activeTexts.length > 0) {
      let closest = activeTexts[0];
      let minDist = Infinity;
      for (const t of activeTexts) {
        const d = Math.hypot(t.x - nx, t.y - ny);
        if (d < minDist) {
          minDist = d;
          closest = t;
        }
      }
      if (minDist < 0.28) {
        draggingTextIdRef.current = closest.id;
        setSelection({ kind: 'text', id: closest.id });
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    const activeClip = getTopActiveClipAtTime(currentTime);
    if (activeClip) {
      setSelection({ kind: 'clip', id: activeClip.id });
    }
  };

  const handlePreviewTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length !== 2) return;
    const targetClip = activeSelectedClip ?? getTopActiveClipAtTime(timeRef.current);
    if (!targetClip) return;
    const dist = Math.hypot(
      e.touches[1].clientX - e.touches[0].clientX,
      e.touches[1].clientY - e.touches[0].clientY
    );
    if (dist < 10) return;
    pinchRef.current = {
      clipId: targetClip.id,
      startDist: dist,
      startScale: targetClip.cropScale,
    };
    if (selection?.kind !== 'clip' || selection.id !== targetClip.id) {
      setSelection({ kind: 'clip', id: targetClip.id });
    }
  };

  const handlePreviewTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    const p = pinchRef.current;
    if (!p || e.touches.length !== 2) return;
    const dist = Math.hypot(
      e.touches[1].clientX - e.touches[0].clientX,
      e.touches[1].clientY - e.touches[0].clientY
    );
    const nextScale = Math.max(0.3, Math.min(3.5, p.startScale * (dist / p.startDist)));
    handleUpdateClip(p.clipId, { cropScale: Number(nextScale.toFixed(3)) }, false);
  };

  const handlePreviewTouchEnd = () => {
    if (!pinchRef.current) return;
    const id = pinchRef.current.clipId;
    pinchRef.current = null;
    handleUpdateClip(id, {}, true);
  };

  const handlePreviewWheel = (e: React.WheelEvent<HTMLElement>) => {
    const targetClip = activeSelectedClip ?? getTopActiveClipAtTime(timeRef.current);
    if (!targetClip) return;
    const factor = e.deltaY < 0 ? 1.07 : 0.93;
    const nextScale = Math.max(0.3, Math.min(3.5, targetClip.cropScale * factor));
    if (selection?.kind !== 'clip' || selection.id !== targetClip.id) {
      setSelection({ kind: 'clip', id: targetClip.id });
    }
    handleUpdateClip(targetClip.id, { cropScale: Number(nextScale.toFixed(3)) }, true);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingTextIdRef.current || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const nx = Math.max(0.08, Math.min(0.92, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0.08, Math.min(0.92, (e.clientY - rect.top) / rect.height));
    handleUpdateText(draggingTextIdRef.current, { x: nx, y: ny }, false);
  };

  const handleCanvasPointerUp = () => {
    if (draggingTextIdRef.current) {
      handleUpdateText(draggingTextIdRef.current, {}, true);
      draggingTextIdRef.current = null;
    }
  };

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-black safe-top">
      {/* Band 1: Minimal CapCut Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 bg-[#050507] px-2.5 border-b border-white/[0.06]">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              onBack();
            }}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-200 hover:bg-white/10"
            aria-label="Back to home"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <input
            type="text"
            value={project.title}
            onChange={(e) => commitProject((p) => ({ ...p, title: e.target.value }), false)}
            onBlur={() => commitProject((p) => p, true)}
            className="w-32 truncate rounded-lg bg-transparent px-1.5 py-1 text-sm font-medium text-white hover:bg-white/5 focus:bg-[#141720] focus:outline-none sm:w-52"
            aria-label="Project title"
          />

          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              saveState === 'saving' ? 'bg-amber-400 animate-pulse' : 'bg-emerald-500/70'
            }`}
            title={saveState === 'saving' ? 'Saving locally...' : 'Saved'}
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowPerfHud((v) => !v)}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
              showPerfHud
                ? 'border-[#00C2B8]/60 bg-[#00C2B8]/15 text-[#00C2B8]'
                : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:bg-white/10 hover:text-white'
            }`}
            title="Toggle Performance Monitor"
            aria-label="Toggle Performance Monitor"
          >
            <Activity className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setShowExport(true);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#00C2B8] px-3.5 text-xs font-semibold text-[#041416] hover:bg-[#1BD6CC] whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export</span>
          </button>
        </div>
      </header>

      {/* Band 2: Pure Black Unobstructed Video Preview Canvas */}
      <main
        className="relative flex min-h-0 flex-1 items-center justify-center bg-black px-2 py-2 overflow-hidden touch-none"
        onClick={() => {
          if (activeDrawer) setActiveDrawer(null);
        }}
        onTouchStart={handlePreviewTouchStart}
        onTouchMove={handlePreviewTouchMove}
        onTouchEnd={handlePreviewTouchEnd}
        onTouchCancel={handlePreviewTouchEnd}
        onWheel={handlePreviewWheel}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full max-w-full rounded-md bg-black shadow-2xl touch-none"
        />

        {activeSelectedClip && (
          <VideoTransformOverlay
            canvasRef={canvasRef}
            clip={activeSelectedClip}
            asset={activeSelectedAsset}
            visible={Boolean(!isPlaying && selection?.kind === 'clip')}
            onUpdateTransform={handleUpdateClip}
          />
        )}

        {showPerfHud && (
          <PerfHud
            onClose={() => setShowPerfHud(false)}
            previewMode={previewMode}
            onChangePreviewMode={(m) => {
              setPreviewMode(m);
              if (m !== 'auto') adaptiveResRef.current = m;
              drawPreviewAt(timeRef.current, false);
            }}
          />
        )}

        {project.clips.length === 0 && project.textOverlays.length === 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              mediaInputRef.current?.click();
            }}
            className="absolute inline-flex min-h-[46px] items-center gap-2 rounded-2xl bg-[#00C2B8] px-5 text-sm font-semibold text-[#041416] shadow-xl hover:bg-[#1BD6CC]"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
            <span>Add video or photo</span>
          </button>
        )}
      </main>

      {/* Band 3: Thin Transport Strip + Filmstrip Timeline */}
      <div className="shrink-0 bg-[#0A0A0D]">
        <div className="flex h-10 items-center justify-between border-t border-white/[0.06] px-3">
          <div className="font-mono-tabular text-[11px] text-zinc-300 w-28">
            <span ref={timecodeRef}>{formatTimecode(currentTime)}</span>{' '}
            <span className="text-zinc-500">/ {formatTimecode(totalDur)}</span>
          </div>

          <button
            type="button"
            onClick={() => {
              if (!isPlaying) {
                let startT = timeRef.current;
                if (totalDur > 0 && startT >= totalDur - 0.05) {
                  startT = 0;
                  timeRef.current = 0;
                  setCurrentTime(0);
                }
                // Clear muted fallback on fresh user gesture & kick off playback synchronously
                mutedFallbackIdsRef.current.clear();
                activeClipIdsRef.current.clear();
                const p = projectRef.current;
                for (const clip of p.clips) {
                  if (clip.kind !== 'video') continue;
                  if (startT >= clip.startTime && startT < clip.startTime + clip.duration) {
                    const vid = sourcesRef.current.videos.get(clip.mediaId);
                    if (vid) {
                      const hiddenTrack =
                        (clip.trackIndex === 0 && p.trackStates.videoHidden) ||
                        (clip.trackIndex === 1 && p.trackStates.overlayHidden);
                      vid.muted = clip.muted || hiddenTrack;
                      vid.volume = Math.max(0, Math.min(1, clip.volume));
                      vid.play().catch(() => undefined);
                    }
                  }
                }
                for (const aClip of p.audioClips) {
                  if (startT >= aClip.startTime && startT < aClip.startTime + aClip.duration) {
                    const aud = audioElsRef.current.get(aClip.mediaId);
                    if (aud) aud.play().catch(() => undefined);
                  }
                }
                setIsPlaying(true);
              } else {
                setIsPlaying(false);
              }
            }}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-black hover:bg-zinc-200 transition-colors"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current ml-0.5" />}
          </button>

          <div className="flex w-28 items-center justify-end gap-0.5">
            <button
              type="button"
              disabled={historyIdx <= 0}
              onClick={handleUndo}
              className="flex h-8 w-7 items-center justify-center rounded-lg text-zinc-300 hover:bg-white/10 disabled:opacity-30"
              aria-label="Undo"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={historyIdx >= history.length - 1}
              onClick={handleRedo}
              className="flex h-8 w-7 items-center justify-center rounded-lg text-zinc-300 hover:bg-white/10 disabled:opacity-30"
              aria-label="Redo"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoomPxPerSec((z) => Math.max(14, z - 14))}
              className="flex h-8 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
              aria-label="Zoom out timeline"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoomPxPerSec((z) => Math.min(180, z + 14))}
              className="flex h-8 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
              aria-label="Zoom in timeline"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className={activeDrawer ? 'hidden' : 'h-[188px] overflow-hidden'}>
          <CapCutTimeline
            ref={timelineRef}
            project={project}
            currentTime={currentTime}
            isPlaying={isPlaying}
            selection={selection}
            zoomPxPerSec={zoomPxPerSec}
            onZoomChange={setZoomPxPerSec}
            onSeek={(t) => {
              if (isPlaying) setIsPlaying(false);
              setCurrentTime(t);
            }}
            onSelect={(sel) => {
              setSelection(sel);
              if (!sel) setActiveDrawer(null);
            }}
            onAddMediaClick={() => mediaInputRef.current?.click()}
            onAddAudioQuick={() => {
              setSelection(null);
              setActiveDrawer('audio');
            }}
            onAddTextQuick={handleAddText}
            onToggleMainMute={handleToggleMainMute}
            onUpdateClip={handleUpdateClip}
            onUpdateAudio={handleUpdateAudio}
            onUpdateText={handleUpdateText}
          />
        </div>
      </div>

      {/* Band 4: CapCut Bottom Icon Toolbar + Slide-Up Contextual Sheet */}
      <CapCutBottomBar
        project={project}
        selection={selection}
        selectedClip={selectedClip}
        selectedAudio={selectedAudio}
        selectedText={selectedText}
        activeDrawer={activeDrawer}
        onOpenDrawer={setActiveDrawer}
        onSelect={setSelection}
        onUpdateProject={handleUpdateProject}
        onUpdateClip={handleUpdateClip}
        onUpdateAudio={handleUpdateAudio}
        onUpdateText={handleUpdateText}
        onApplyFilterToAll={handleApplyFilterToAll}
        onApplyColorToAll={handleApplyColorToAll}
        onApplyTransitionToAll={handleApplyTransitionToAll}
        onApplyCaptionStyleToAll={handleApplyCaptionStyleToAll}
        onSplit={handleSplitAtPlayhead}
        onDuplicate={handleDuplicateSelected}
        onDelete={handleDeleteSelected}
        onDeleteTextById={handleDeleteTextById}
        onSelectAndSeek={handleSelectAndSeek}
        onFreezeFrame={handleFreezeFrame}
        onExtractAudio={handleExtractAudio}
        onReorderClip={handleReorderClip}
        onReplaceClipClick={(clipId) => {
          replaceClipIdRef.current = clipId;
          replaceInputRef.current?.click();
        }}
        onAddOverlayClick={() => overlayInputRef.current?.click()}
        onAddText={handleAddText}
        onAddSticker={handleAddSticker}
        onImportAudioFiles={(files) => importFiles(files, { preferredAudio: true })}
        onAddSoundPreset={handleAddSoundPreset}
        onSaveVoiceover={handleSaveVoiceover}
        onAddCaptions={(caps) => {
          commitProject((prev) => ({
            ...prev,
            textOverlays: [...prev.textOverlays.filter((t) => !t.isCaption), ...caps],
          }));
        }}
        onImportMediaClick={() => mediaInputRef.current?.click()}
        onOpenExport={() => {
          setIsPlaying(false);
          setShowExport(true);
        }}
        onCaptureCurrentFrame={handleCaptureCurrentFrame}
        onApplyAudioFx={handleApplyAudioFx}
        onDetectAudioBeats={handleDetectAudioBeats}
        onLoopAudioToProject={handleLoopAudioToProject}
        onAutoCutSilence={handleAutoCutSilence}
      />

      {/* Hidden File Inputs */}
      <input
        ref={mediaInputRef}
        type="file"
        accept="video/*,image/*,audio/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) importFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={overlayInputRef}
        type="file"
        accept="video/*,image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) importFiles(e.target.files, { asOverlay: true });
          e.target.value = '';
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept="video/*,image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleReplaceClipFile(f);
          e.target.value = '';
        }}
      />

      {showExport && <ExportModal project={project} onClose={() => setShowExport(false)} />}
    </div>
  );
};
