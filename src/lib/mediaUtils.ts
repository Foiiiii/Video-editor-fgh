import type { TextOverlay, VideoProject } from '../types/editor';
import { getMediaBlob } from './storage';

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const centis = Math.floor((safe % 1) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

export function formatDurationShort(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

export function getProjectDuration(project: VideoProject): number {
  let maxEnd = 0;
  for (const c of project.clips) {
    maxEnd = Math.max(maxEnd, c.startTime + c.duration);
  }
  for (const a of project.audioClips) {
    maxEnd = Math.max(maxEnd, a.startTime + a.duration);
  }
  for (const t of project.textOverlays) {
    maxEnd = Math.max(maxEnd, t.startTime + t.duration);
  }
  return maxEnd;
}

/**
 * Releases browser media decoder memory & network handles immediately.
 */
export function disposeMediaElement(el: HTMLVideoElement | HTMLAudioElement | HTMLImageElement | null | undefined): void {
  if (!el) return;
  try {
    if (el instanceof HTMLImageElement) {
      el.onload = null;
      el.onerror = null;
      el.src = '';
    } else {
      el.pause();
      el.onloadedmetadata = null;
      el.onloadeddata = null;
      el.oncanplay = null;
      el.onseeked = null;
      el.onerror = null;
      el.removeAttribute('src');
      el.load();
    }
  } catch {
    // ignore browser teardown errors
  }
}

// Lightweight bounded LRU thumbnail cache to prevent repeated decoding / memory bloat
const MAX_THUMB_CACHE = 120;
const thumbCache = new Map<string, string>();

export function getCachedThumb(key: string): string | undefined {
  const hit = thumbCache.get(key);
  if (hit !== undefined) {
    // Refresh recency
    thumbCache.delete(key);
    thumbCache.set(key, hit);
  }
  return hit;
}

export function setCachedThumb(key: string, dataUrl: string): void {
  if (thumbCache.has(key)) thumbCache.delete(key);
  thumbCache.set(key, dataUrl);
  while (thumbCache.size > MAX_THUMB_CACHE) {
    const oldest = thumbCache.keys().next().value;
    if (oldest !== undefined) thumbCache.delete(oldest);
    else break;
  }
}

export function clearThumbCache(): void {
  thumbCache.clear();
}

export async function probeVideoFile(file: Blob): Promise<{
  duration: number;
  width: number;
  height: number;
  thumbnailDataUrl: string;
}> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  try {
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.src = url;

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Video metadata probe timed out')), 8000);
      video.onloadedmetadata = () => {
        clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Could not decode video metadata'));
      };
    });

    let duration = video.duration;
    // Fix Chromium MediaRecorder WebM files reporting Infinity duration
    if (!Number.isFinite(duration) || duration <= 0) {
      duration = await new Promise<number>((resolve) => {
        const timer = setTimeout(() => resolve(5), 2500);
        const onTime = () => {
          if (Number.isFinite(video.duration) && video.duration > 0) {
            clearTimeout(timer);
            video.removeEventListener('durationchange', onTime);
            video.currentTime = 0;
            resolve(video.duration);
          }
        };
        video.addEventListener('durationchange', onTime);
        try {
          video.currentTime = 1e7;
        } catch {
          clearTimeout(timer);
          resolve(5);
        }
      });
    }
    duration = Number.isFinite(duration) && duration > 0 ? duration : 5;

    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    // Seek slightly in for a representative lightweight thumbnail frame
    await new Promise<void>((resolve) => {
      let doneFlag = false;
      const finish = () => {
        if (!doneFlag) {
          doneFlag = true;
          clearTimeout(timer);
          video.onseeked = null;
          video.onloadeddata = null;
          resolve();
        }
      };
      const timer = setTimeout(finish, 1500);
      video.onseeked = finish;
      video.onloadeddata = finish;
      try {
        video.currentTime = Math.min(0.4, duration * 0.2);
      } catch {
        finish();
      }
    });

    const canvas = document.createElement('canvas');
    const thumbW = 192;
    const thumbH = Math.max(108, Math.round((thumbW * height) / Math.max(1, width)));
    canvas.width = thumbW;
    canvas.height = thumbH;
    const ctx = canvas.getContext('2d');
    if (ctx && video.readyState >= 2) {
      ctx.drawImage(video, 0, 0, thumbW, thumbH);
    }
    const thumbnailDataUrl = video.readyState >= 2 ? canvas.toDataURL('image/jpeg', 0.68) : '';
    canvas.width = 1;
    canvas.height = 1;
    return { duration, width, height, thumbnailDataUrl };
  } finally {
    disposeMediaElement(video);
    URL.revokeObjectURL(url);
  }
}

export async function probeImageFile(file: Blob): Promise<{
  width: number;
  height: number;
  thumbnailDataUrl: string;
}> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = url;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Image decode timed out')), 6000);
      img.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Could not decode image'));
      };
    });
    const width = img.naturalWidth || 1080;
    const height = img.naturalHeight || 1080;
    const canvas = document.createElement('canvas');
    const thumbW = 192;
    const thumbH = Math.max(108, Math.round((thumbW * height) / Math.max(1, width)));
    canvas.width = thumbW;
    canvas.height = thumbH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, thumbW, thumbH);
    }
    const thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.7);
    canvas.width = 1;
    canvas.height = 1;
    return {
      width,
      height,
      thumbnailDataUrl,
    };
  } finally {
    disposeMediaElement(img);
    URL.revokeObjectURL(url);
  }
}

export async function probeAudioFile(file: Blob): Promise<{
  duration: number;
  waveform: number[];
}> {
  const buffer = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(buffer.slice(0));
    const channel = decoded.getChannelData(0);
    const barCount = 48;
    const step = Math.max(1, Math.floor(channel.length / barCount));
    const peaks: number[] = [];
    let maxPeak = 0.01;
    for (let i = 0; i < barCount; i++) {
      let peak = 0;
      const start = i * step;
      const end = Math.min(channel.length, start + step);
      for (let j = start; j < end; j += Math.max(1, Math.floor(step / 32))) {
        const v = Math.abs(channel[j]);
        if (v > peak) peak = v;
      }
      peaks.push(peak);
      if (peak > maxPeak) maxPeak = peak;
    }
    const normalized = peaks.map((p) => Number((p / maxPeak).toFixed(3)));
    return {
      duration: decoded.duration || 5,
      waveform: normalized,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export function encodeWavMono16k(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function extractTimelineAudioWavBase64(project: VideoProject): Promise<{
  audioBase64: string;
  mimeType: string;
  durationSec: number;
}> {
  const totalDuration = Math.min(480, Math.max(1, getProjectDuration(project)));
  const sampleRate = 16000;
  const offline = new OfflineAudioContext(1, Math.ceil(totalDuration * sampleRate), sampleRate);

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();

  try {
    let hasAnyAudio = false;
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

    for (const clip of project.clips) {
      if (clip.kind !== 'video' || clip.muted || clip.volume <= 0) continue;
      const decoded = await getDecoded(clip.mediaId);
      if (!decoded) continue;
      hasAnyAudio = true;
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.playbackRate.value = clip.speed;
      const gain = offline.createGain();
      gain.gain.value = Math.min(2, clip.volume);
      src.connect(gain);
      gain.connect(offline.destination);
      src.start(clip.startTime, clip.trimStart, clip.duration * clip.speed);
    }

    for (const aClip of project.audioClips) {
      if (aClip.muted || aClip.volume <= 0) continue;
      const decoded = await getDecoded(aClip.mediaId);
      if (!decoded) continue;
      hasAnyAudio = true;
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.playbackRate.value = aClip.speed;
      const gain = offline.createGain();
      gain.gain.value = Math.min(2, aClip.volume);
      src.connect(gain);
      gain.connect(offline.destination);
      src.start(aClip.startTime, aClip.trimStart, aClip.duration * aClip.speed);
    }

    if (!hasAnyAudio) {
      throw new Error('No audio track found in the current timeline. Add a video with audio or record/import audio first.');
    }

    const rendered = await offline.startRendering();
    const wavBlob = encodeWavMono16k(rendered.getChannelData(0), sampleRate);
    const audioBase64 = await blobToBase64(wavBlob);
    return { audioBase64, mimeType: 'audio/wav', durationSec: totalDuration };
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }
}

export async function extractSingleMediaWavBase64(blob: Blob): Promise<{
  audioBase64: string;
  mimeType: string;
  durationSec: number;
}> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();
  try {
    const decoded = await decodeCtx.decodeAudioData(await blob.arrayBuffer());
    const durationSec = Math.min(480, decoded.duration || 5);
    const sampleRate = 16000;
    const offline = new OfflineAudioContext(1, Math.ceil(durationSec * sampleRate), sampleRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0, 0, durationSec);
    const rendered = await offline.startRendering();
    const wavBlob = encodeWavMono16k(rendered.getChannelData(0), sampleRate);
    const audioBase64 = await blobToBase64(wavBlob);
    return { audioBase64, mimeType: 'audio/wav', durationSec };
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }
}

function formatSrtTime(sec: number): string {
  const safe = Math.max(0, sec);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.floor((safe % 1) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function generateSrtString(overlays: TextOverlay[]): string {
  const sorted = [...overlays].sort((a, b) => a.startTime - b.startTime);
  return sorted
    .map((ov, i) => {
      const start = formatSrtTime(ov.startTime);
      const end = formatSrtTime(ov.startTime + ov.duration);
      return `${i + 1}\n${start} --> ${end}\n${ov.text}`;
    })
    .join('\n\n');
}

function parseSrtTimestamp(raw: string): number {
  const match = raw.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
}

export function parseSrtString(srt: string): TextOverlay[] {
  const blocks = srt.replace(/\r/g, '').split(/\n{2,}/);
  const overlays: TextOverlay[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;
    const [startRaw, endRaw] = lines[timeLineIdx].split('-->');
    const startSec = parseSrtTimestamp(startRaw || '');
    const endSec = parseSrtTimestamp(endRaw || '');
    const text = lines.slice(timeLineIdx + 1).join('\n').trim();
    if (!text || endSec <= startSec) continue;
    overlays.push({
      id: `srt_${Date.now()}_${i}`,
      text,
      startTime: Number(startSec.toFixed(2)),
      duration: Number(Math.max(0.3, endSec - startSec).toFixed(2)),
      x: 0.5,
      y: 0.82,
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 46,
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
    });
  }
  return overlays;
}

/**
 * Computes source time progression for a clip supporting CapCut-style Speed Curve presets.
 */
export function getClipSourceTime(
  trimStart: number,
  localTime: number,
  duration: number,
  baseSpeed: number,
  curve: 'normal' | 'montage' | 'hero' | 'bullet'
): number {
  const safeDur = Math.max(0.05, duration);
  const u = Math.max(0, Math.min(1, localTime / safeDur));
  if (curve === 'normal') {
    return trimStart + localTime * baseSpeed;
  }
  // Smooth monotonically increasing remapped progress for curves
  let curvedU = u;
  if (curve === 'hero') {
    // Fast entry -> slow dramatic middle -> fast exit
    curvedU = u < 0.35
      ? u * 1.45
      : u < 0.65
        ? 0.5075 + (u - 0.35) * 0.25
        : 0.5825 + (u - 0.65) * 1.1928;
  } else if (curve === 'montage') {
    // Punchy wave speed ramp
    curvedU = u + 0.09 * Math.sin(u * Math.PI * 2);
  } else if (curve === 'bullet') {
    // Fast start -> very slow tail
    curvedU = Math.pow(u, 0.55);
  }
  return trimStart + curvedU * duration * baseSpeed;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Generates a real, playable 5-second animated studio sample video clip locally
 * so users can test timeline editing, transitions, color grading, and MP4 export immediately.
 */
export async function createSampleClipBlob(): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 1280;
  const ctx = canvas.getContext('2d')!;
  const stream = canvas.captureStream(30);

  // Add subtle synthesized ambient chord audio
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  const dest = audioCtx.createMediaStreamDestination();
  const osc1 = audioCtx.createOscillator();
  const osc2 = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc1.type = 'sine';
  osc2.type = 'triangle';
  osc1.frequency.value = 220;
  osc2.frequency.value = 329.63;
  gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.08, audioCtx.currentTime + 0.5);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 4.8);
  osc1.connect(gain);
  osc2.connect(gain);
  gain.connect(dest);
  osc1.start();
  osc2.start();

  const combined = new MediaStream([
    ...stream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
    ? 'video/webm;codecs=vp8,opus'
    : 'video/webm';

  const recorder = new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 2_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  recorder.start(100);
  const start = performance.now();
  const durationMs = 4500;

  await new Promise<void>((resolve) => {
    const draw = () => {
      const elapsed = performance.now() - start;
      const t = Math.min(1, elapsed / durationMs);

      const grad = ctx.createLinearGradient(0, 0, 720, 1280);
      grad.addColorStop(0, `hsl(${Math.round(185 + t * 35)}, 65%, 14%)`);
      grad.addColorStop(0.5, '#0F172A');
      grad.addColorStop(1, `hsl(${Math.round(210 - t * 20)}, 55%, 10%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 720, 1280);

      // Animated studio rings
      for (let i = 0; i < 4; i++) {
        const r = 110 + i * 75 + Math.sin(t * Math.PI * 4 + i) * 18;
        ctx.beginPath();
        ctx.arc(360, 560, r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(0, 194, 184, ${0.35 - i * 0.07})`;
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      ctx.fillStyle = '#F4F5F7';
      ctx.font = '700 44px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('KINETIX SAMPLE', 360, 550);
      ctx.fillStyle = '#00C2B8';
      ctx.font = '600 24px monospace';
      ctx.fillText(`FRAME ${(t * 135).toFixed(0).padStart(3, '0')}  ·  ${(t * 4.5).toFixed(2)}s`, 360, 610);

      if (elapsed < durationMs) {
        requestAnimationFrame(draw);
      } else {
        recorder.stop();
        osc1.stop();
        osc2.stop();
        audioCtx.close().catch(() => undefined);
        resolve();
      }
    };
    draw();
  });

  await new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  return new Blob(chunks, { type: mimeType });
}
