import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import type { VideoProject } from '../types/editor';
import { disposeMediaElement, getClipSourceTime, getProjectDuration } from './mediaUtils';
import { getAspectDimensions, renderTimelineFrame, type ExportResolution, type MediaSourceElementMap } from './renderFrame';
import { getMediaBlob } from './storage';

export interface ExportOptions {
  resolution: ExportResolution;
  fps: 24 | 30 | 60;
  quality: 'standard' | 'high' | 'ultra';
}

export interface ExportProgress {
  phase: 'preparing' | 'audio' | 'video' | 'finalizing';
  percent: number;
  detail: string;
}

async function loadProjectSources(project: VideoProject): Promise<{
  sources: MediaSourceElementMap;
  cleanup: () => void;
}> {
  const videos = new Map<string, HTMLVideoElement>();
  const images = new Map<string, HTMLImageElement>();
  const urls: string[] = [];

  for (const asset of project.mediaAssets) {
    if (asset.kind === 'audio') continue;
    const blob = await getMediaBlob(asset.id);
    if (!blob) continue;
    const url = URL.createObjectURL(blob);
    urls.push(url);

    if (asset.kind === 'video') {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.preload = 'auto';
      v.src = url;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 6000);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        v.onloadeddata = done;
        v.onerror = done;
      });
      videos.set(asset.id, v);
    } else if (asset.kind === 'image') {
      const img = new Image();
      img.src = url;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 4000);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        img.onload = done;
        img.onerror = done;
      });
      images.set(asset.id, img);
    }
  }

  return {
    sources: { videos, images },
    cleanup: () => {
      for (const v of videos.values()) disposeMediaElement(v);
      for (const img of images.values()) disposeMediaElement(img);
      videos.clear();
      images.clear();
      for (const url of urls) URL.revokeObjectURL(url);
    },
  };
}

async function seekVideo(video: HTMLVideoElement, targetSec: number, timeoutMs = 1200): Promise<void> {
  const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? Math.max(0, video.duration - 0.02) : targetSec;
  const clamped = Math.max(0, Math.min(maxDur, targetSec));
  if (Math.abs(video.currentTime - clamped) < 0.012 && video.readyState >= 2 && !video.seeking) {
    return;
  }
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        video.removeEventListener('seeked', finish);
        resolve();
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    video.addEventListener('seeked', finish, { once: true });
    try {
      video.currentTime = clamped;
    } catch {
      finish();
    }
  });
}

async function mixProjectAudio(project: VideoProject, totalDuration: number): Promise<AudioBuffer | null> {
  const sampleRate = 48000;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();
  const decodeCache = new Map<string, AudioBuffer | null>();

  const getDecoded = async (mediaId: string): Promise<AudioBuffer | null> => {
    if (decodeCache.has(mediaId)) return decodeCache.get(mediaId) ?? null;
    const blob = await getMediaBlob(mediaId);
    if (!blob) {
      decodeCache.set(mediaId, null);
      return null;
    }
    try {
      const buf = await decodeCtx.decodeAudioData(await blob.arrayBuffer());
      decodeCache.set(mediaId, buf);
      return buf;
    } catch {
      decodeCache.set(mediaId, null);
      return null;
    }
  };

  try {
    const offline = new OfflineAudioContext(2, Math.max(1, Math.ceil(totalDuration * sampleRate)), sampleRate);
    let hasAudio = false;

    for (const clip of project.clips) {
      if (clip.kind !== 'video' || clip.muted || clip.volume <= 0) continue;
      if ((clip.trackIndex === 0 && project.trackStates.videoHidden) || (clip.trackIndex === 1 && project.trackStates.overlayHidden)) {
        continue;
      }
      const decoded = await getDecoded(clip.mediaId);
      if (!decoded) continue;
      hasAudio = true;
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.playbackRate.value = clip.speed;
      const gain = offline.createGain();
      const baseVol = Math.min(2, clip.volume);
      gain.gain.setValueAtTime(clip.fadeIn > 0 ? 0.001 : baseVol, clip.startTime);
      if (clip.fadeIn > 0) {
        gain.gain.linearRampToValueAtTime(baseVol, clip.startTime + Math.min(clip.fadeIn, clip.duration * 0.5));
      }
      if (clip.fadeOut > 0) {
        const fadeStart = clip.startTime + Math.max(0, clip.duration - clip.fadeOut);
        gain.gain.setValueAtTime(baseVol, fadeStart);
        gain.gain.linearRampToValueAtTime(0.001, clip.startTime + clip.duration);
      }
      src.connect(gain);
      gain.connect(offline.destination);
      src.start(clip.startTime, clip.trimStart, clip.duration * clip.speed);
    }

    for (const aClip of project.audioClips) {
      if (aClip.muted || aClip.volume <= 0) continue;
      if ((aClip.trackIndex === 0 && project.trackStates.audio1Muted) || (aClip.trackIndex === 1 && project.trackStates.audio2Muted)) {
        continue;
      }
      const decoded = await getDecoded(aClip.mediaId);
      if (!decoded) continue;
      hasAudio = true;
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.playbackRate.value = aClip.speed;
      const gain = offline.createGain();
      const baseVol = Math.min(2, aClip.volume);
      gain.gain.setValueAtTime(aClip.fadeIn > 0 ? 0.001 : baseVol, aClip.startTime);
      if (aClip.fadeIn > 0) {
        gain.gain.linearRampToValueAtTime(baseVol, aClip.startTime + Math.min(aClip.fadeIn, aClip.duration * 0.5));
      }
      if (aClip.fadeOut > 0) {
        const fadeStart = aClip.startTime + Math.max(0, aClip.duration - aClip.fadeOut);
        gain.gain.setValueAtTime(baseVol, fadeStart);
        gain.gain.linearRampToValueAtTime(0.001, aClip.startTime + aClip.duration);
      }
      src.connect(gain);
      gain.connect(offline.destination);
      src.start(aClip.startTime, aClip.trimStart, aClip.duration * aClip.speed);
    }

    if (!hasAudio) return null;
    return await offline.startRendering();
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }
}

export async function exportProjectToMp4(
  project: VideoProject,
  options: ExportOptions,
  onProgress: (p: ExportProgress) => void,
  signal: AbortSignal
): Promise<{ blob: Blob; extension: 'mp4' | 'webm' }> {
  const totalDuration = getProjectDuration(project);
  if (totalDuration <= 0.05) {
    throw new Error('Timeline is empty. Add at least one video, image, or text clip before exporting.');
  }

  // Ensure even dimensions for H.264 encoder
  const rawDims = getAspectDimensions(project.aspectRatio, options.resolution);
  const width = rawDims.width % 2 === 0 ? rawDims.width : rawDims.width + 1;
  const height = rawDims.height % 2 === 0 ? rawDims.height : rawDims.height + 1;

  onProgress({ phase: 'preparing', percent: 4, detail: 'Loading project media...' });
  const { sources, cleanup } = await loadProjectSources(project);

  try {
    if (signal.aborted) throw new Error('Export cancelled');

    onProgress({ phase: 'audio', percent: 10, detail: 'Mixing audio tracks...' });
    const mixedAudio = await mixProjectAudio(project, totalDuration);

    if (signal.aborted) throw new Error('Export cancelled');

    // Check WebCodecs support for true MP4 export
    const canWebCodecs = typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
    if (canWebCodecs) {
      const codecCandidates =
        options.resolution === '2160p'
          ? ['avc1.640034', 'avc1.640033', 'avc1.4d0033', 'avc1.64002a', 'avc1.4d002a']
          : options.resolution === '1440p'
            ? ['avc1.640033', 'avc1.4d0032', 'avc1.64002a', 'avc1.4d002a']
            : ['avc1.64002a', 'avc1.4d002a', 'avc1.42001f', 'avc1.42E01E'];
      const resMult =
        options.resolution === '2160p'
          ? 3.4
          : options.resolution === '1440p'
            ? 2.1
            : options.resolution === '1080p'
              ? 1.25
              : 0.75;
      const baseBitrate =
        options.quality === 'ultra'
          ? 12_000_000
          : options.quality === 'high'
            ? 6_500_000
            : 3_200_000;
      const bitrate = Math.round(baseBitrate * resMult);

      let chosenCodec: string | null = null;
      for (const c of codecCandidates) {
        const support = await VideoEncoder.isConfigSupported({
          codec: c,
          width,
          height,
          bitrate,
          framerate: options.fps,
        }).catch(() => ({ supported: false }));
        if (support.supported) {
          chosenCodec = c;
          break;
        }
      }

      if (chosenCodec) {
        let useAudioEncoder = false;
        if (mixedAudio && typeof AudioEncoder !== 'undefined') {
          const aSup = await AudioEncoder.isConfigSupported({
            codec: 'mp4a.40.2',
            sampleRate: mixedAudio.sampleRate,
            numberOfChannels: 2,
            bitrate: 192_000,
          }).catch(() => ({ supported: false }));
          useAudioEncoder = Boolean(aSup.supported);
        }

        const muxer = new Muxer({
          target: new ArrayBufferTarget(),
          video: {
            codec: 'avc',
            width,
            height,
          },
          audio: useAudioEncoder && mixedAudio
            ? {
                codec: 'aac',
                sampleRate: mixedAudio.sampleRate,
                numberOfChannels: 2,
              }
            : undefined,
          fastStart: 'in-memory',
        });

        let encoderError: Error | null = null;

        const videoEncoder = new VideoEncoder({
          output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
          error: (e) => {
            encoderError = e;
          },
        });

        videoEncoder.configure({
          codec: chosenCodec,
          width,
          height,
          bitrate,
          framerate: options.fps,
        });

        let audioEncoder: AudioEncoder | null = null;
        if (useAudioEncoder && mixedAudio) {
          audioEncoder = new AudioEncoder({
            output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
            error: (e) => {
              encoderError = e;
            },
          });
          audioEncoder.configure({
            codec: 'mp4a.40.2',
            sampleRate: mixedAudio.sampleRate,
            numberOfChannels: 2,
            bitrate: 192_000,
          });

          // Feed audio frames in 1024-sample chunks
          const totalSamples = mixedAudio.length;
          const ch0 = mixedAudio.getChannelData(0);
          const ch1 = mixedAudio.numberOfChannels > 1 ? mixedAudio.getChannelData(1) : ch0;
          const chunkLen = 1024;
          for (let offset = 0; offset < totalSamples; offset += chunkLen) {
            if (signal.aborted) throw new Error('Export cancelled');
            const frames = Math.min(chunkLen, totalSamples - offset);
            const planar = new Float32Array(frames * 2);
            planar.set(ch0.subarray(offset, offset + frames), 0);
            planar.set(ch1.subarray(offset, offset + frames), frames);
            const audioData = new AudioData({
              format: 'f32-planar',
              sampleRate: mixedAudio.sampleRate,
              numberOfFrames: frames,
              numberOfChannels: 2,
              timestamp: Math.round((offset / mixedAudio.sampleRate) * 1_000_000),
              data: planar,
            });
            audioEncoder.encode(audioData);
            audioData.close();
          }
          await audioEncoder.flush();
          audioEncoder.close();
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d')!;

        const totalFrames = Math.max(1, Math.ceil(totalDuration * options.fps));
        const frameDurationUs = Math.round(1_000_000 / options.fps);

        for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
          if (signal.aborted) throw new Error('Export cancelled');
          if (encoderError) throw encoderError;

          const currentTime = frameIdx / options.fps;

          // Seek active video clips to exact source timestamp
          const activeVideos = project.clips.filter(
            (c) => c.kind === 'video' && currentTime >= c.startTime && currentTime < c.startTime + c.duration
          );
          for (const clip of activeVideos) {
            const vidEl = sources.videos.get(clip.mediaId);
            if (vidEl) {
              const sourceTime = getClipSourceTime(
                clip.trimStart,
                currentTime - clip.startTime,
                clip.duration,
                clip.speed,
                clip.speedCurve
              );
              await seekVideo(vidEl, sourceTime);
            }
          }

          renderTimelineFrame(ctx, project, sources, currentTime, width, height, { isPreview: false });

          const videoFrame = new VideoFrame(canvas, {
            timestamp: frameIdx * frameDurationUs,
            duration: frameDurationUs,
          });
          videoEncoder.encode(videoFrame, { keyFrame: frameIdx % options.fps === 0 });
          videoFrame.close();

          // Backpressure & UI yield
          if (videoEncoder.encodeQueueSize > 8) {
            await new Promise((r) => setTimeout(r, 8));
          } else if (frameIdx % 4 === 0) {
            await new Promise((r) => setTimeout(r, 0));
          }

          const pct = 15 + Math.round(((frameIdx + 1) / totalFrames) * 80);
          onProgress({
            phase: 'video',
            percent: pct,
            detail: `Rendering frame ${frameIdx + 1} of ${totalFrames}`,
          });
        }

        onProgress({ phase: 'finalizing', percent: 97, detail: 'Packaging MP4 file...' });
        await videoEncoder.flush();
        videoEncoder.close();
        if (encoderError) throw encoderError;

        muxer.finalize();
        const { buffer } = muxer.target;
        return {
          blob: new Blob([buffer], { type: 'video/mp4' }),
          extension: 'mp4',
        };
      }
    }

    // Graceful MediaRecorder fallback (real-time capture) if WebCodecs H.264 is unavailable
    onProgress({ phase: 'video', percent: 20, detail: 'Recording timeline (compat mode)...' });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const stream = canvas.captureStream(options.fps);

    const isMp4Supported = MediaRecorder.isTypeSupported('video/mp4');
    const mimeType = isMp4Supported
      ? 'video/mp4'
      : MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';

    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.start(100);

    const startPerf = performance.now();
    await new Promise<void>((resolve, reject) => {
      const tick = async () => {
        if (signal.aborted) {
          recorder.stop();
          reject(new Error('Export cancelled'));
          return;
        }
        const elapsedSec = (performance.now() - startPerf) / 1000;
        if (elapsedSec >= totalDuration) {
          recorder.stop();
          resolve();
          return;
        }
        const activeVideos = project.clips.filter(
          (c) => c.kind === 'video' && elapsedSec >= c.startTime && elapsedSec < c.startTime + c.duration
        );
        for (const clip of activeVideos) {
          const vidEl = sources.videos.get(clip.mediaId);
          if (vidEl) {
            const sourceTime = getClipSourceTime(
              clip.trimStart,
              elapsedSec - clip.startTime,
              clip.duration,
              clip.speed,
              clip.speedCurve
            );
            await seekVideo(vidEl, sourceTime);
          }
        }
        renderTimelineFrame(ctx, project, sources, elapsedSec, width, height, { isPreview: false });
        onProgress({
          phase: 'video',
          percent: 20 + Math.round((elapsedSec / totalDuration) * 75),
          detail: `Capturing ${elapsedSec.toFixed(1)}s / ${totalDuration.toFixed(1)}s`,
        });
        requestAnimationFrame(tick);
      };
      tick();
    });

    await new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });

    return {
      blob: new Blob(chunks, { type: mimeType }),
      extension: isMp4Supported ? 'mp4' : 'webm',
    };
  } finally {
    cleanup();
  }
}
