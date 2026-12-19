import type { ColorSettings, FilterPreset } from '../types/editor';
import { DEFAULT_COLOR_SETTINGS } from '../types/editor';
import { analyzeFrameAutoGradeLocal } from './autoGrade';
import { detectAudioBeats } from './audioFx';
import type { CopyPartId, StylePreset } from './stylePresets';

export interface ReferenceVideoAnalysis {
  duration: number;
  width: number;
  height: number;
  thumbnailDataUrl: string;
  aiFramesBase64: string[];
  detectedCuts: number;
  avgCutSec: number;
  bpm?: number;
  suggestedBeat: 'ambient' | 'lofi-beat' | 'pulse' | 'none';
  lightingLabel: string;
  localColorPatch: Partial<ColorSettings>;
  localPreset: FilterPreset;
}

function getFrameLumaVector(canvas: HTMLCanvasElement): Float32Array {
  const sw = 32;
  const sh = 18;
  const tiny = document.createElement('canvas');
  tiny.width = sw;
  tiny.height = sh;
  const ctx = tiny.getContext('2d')!;
  ctx.drawImage(canvas, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  const vec = new Float32Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) {
    const o = i * 4;
    vec[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }
  return vec;
}

function meanAbsDiff(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / a.length;
}

/**
 * Fast on-device analyzer for a Reference Video:
 * - Samples evenly spaced frames to detect real scene cuts (avgCutSec)
 * - Measures lighting, dynamic range, contrast, color cast & saturation
 * - Extracts audio BPM / tempo energy (via WebAudio beat detector)
 * - Captures up to 4 crisp JPEG frames for optional fast AI style cloning
 */
export async function analyzeReferenceVideoLocal(file: File): Promise<ReferenceVideoAnalysis> {
  const url = URL.createObjectURL(file);
  const isImage = file.type.startsWith('image/');

  try {
    if (isImage) {
      const img = new Image();
      img.src = url;
      await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error('Could not load reference image.'));
      });
      const c = document.createElement('canvas');
      const s = Math.min(1, 380 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      c.width = Math.max(16, Math.round((img.naturalWidth || 380) * s));
      c.height = Math.max(16, Math.round((img.naturalHeight || 380) * s));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      const dataUrl = c.toDataURL('image/jpeg', 0.65);
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const grade = analyzeFrameAutoGradeLocal(c);
      const colorPatch = grade.recommendations[1]?.colorPatch || grade.recommendations[0]?.colorPatch || {};

      return {
        duration: 4,
        width: img.naturalWidth || 1080,
        height: img.naturalHeight || 1920,
        thumbnailDataUrl: dataUrl,
        aiFramesBase64: [base64],
        detectedCuts: 0,
        avgCutSec: 3.0,
        suggestedBeat: 'lofi-beat',
        lightingLabel: grade.lightingLabel,
        localColorPatch: colorPatch,
        localPreset: (colorPatch.preset as FilterPreset) || 'cinematic',
      };
    }

    // Run audio beat analysis in parallel with video frame scanning
    const beatPromise = Promise.race([
      detectAudioBeats(file).catch(() => null),
      new Promise<null>((res) => setTimeout(() => res(null), 4000)),
    ]);

    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.src = url;

    await new Promise<void>((res, rej) => {
      const failTimer = setTimeout(() => rej(new Error('Reference video load timed out.')), 4500);
      video.onloadedmetadata = () => {
        clearTimeout(failTimer);
        res();
      };
      video.onerror = () => {
        clearTimeout(failTimer);
        rej(new Error('Could not decode reference video. Try MP4 or WebM.'));
      };
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 6;
    const width = video.videoWidth || 1080;
    const height = video.videoHeight || 1920;

    // Sample 10–14 evenly spaced moments for fast real cut detection
    const sampleCount = Math.max(6, Math.min(14, Math.round(duration / 1.1)));
    const aiPickIndices = new Set<number>([
      Math.floor(sampleCount * 0.1),
      Math.floor(sampleCount * 0.35),
      Math.floor(sampleCount * 0.65),
      Math.floor(sampleCount * 0.88),
    ]);

    const snap = document.createElement('canvas');
    const s = Math.min(1, 360 / Math.max(width, height));
    snap.width = Math.max(16, Math.round(width * s));
    snap.height = Math.max(16, Math.round(height * s));
    const ctx = snap.getContext('2d')!;

    let prevVec: Float32Array | null = null;
    let detectedCuts = 0;
    let thumbnailDataUrl = '';
    const aiFramesBase64: string[] = [];
    let midGradeCanvas: HTMLCanvasElement | null = null;

    for (let i = 0; i < sampleCount; i++) {
      const t = Math.min(Math.max(0, duration - 0.05), (i / Math.max(1, sampleCount - 1)) * duration);
      video.currentTime = t;
      await new Promise<void>((res) => {
        const timer = setTimeout(res, 320);
        video.onseeked = () => {
          clearTimeout(timer);
          res();
        };
      });
      ctx.drawImage(video, 0, 0, snap.width, snap.height);

      const vec = getFrameLumaVector(snap);
      if (prevVec) {
        const diff = meanAbsDiff(prevVec, vec);
        if (diff > 32) {
          detectedCuts++;
        }
      }
      prevVec = vec;

      if (i === 0 || (i === Math.floor(sampleCount * 0.35) && !midGradeCanvas)) {
        const dataUrl = snap.toDataURL('image/jpeg', 0.62);
        if (i === 0) thumbnailDataUrl = dataUrl;
        if (i === Math.floor(sampleCount * 0.35)) {
          midGradeCanvas = document.createElement('canvas');
          midGradeCanvas.width = snap.width;
          midGradeCanvas.height = snap.height;
          midGradeCanvas.getContext('2d')!.drawImage(snap, 0, 0);
        }
      }

      if (aiPickIndices.has(i) && aiFramesBase64.length < 4) {
        const dataUrl = snap.toDataURL('image/jpeg', 0.62);
        aiFramesBase64.push(dataUrl.slice(dataUrl.indexOf(',') + 1));
      }
    }

    const gradeSource = midGradeCanvas || snap;
    const grade = analyzeFrameAutoGradeLocal(gradeSource);
    const chosenRec = grade.recommendations[1] || grade.recommendations[0];
    const localColorPatch = chosenRec?.colorPatch || {};

    const stepSec = duration / Math.max(1, sampleCount - 1);
    const estCutSec =
      detectedCuts > 0
        ? Math.max(1.0, Math.min(6.0, duration / (detectedCuts + 1)))
        : Math.max(1.8, Math.min(4.2, stepSec * 2.1));

    const beatInfo = await beatPromise;
    const bpm = beatInfo && beatInfo.bpm > 40 ? Math.round(beatInfo.bpm) : undefined;
    const suggestedBeat: 'ambient' | 'lofi-beat' | 'pulse' | 'none' =
      bpm === undefined
        ? estCutSec <= 2.1
          ? 'pulse'
          : estCutSec <= 3.3
            ? 'lofi-beat'
            : 'ambient'
        : bpm >= 108
          ? 'pulse'
          : bpm >= 78
            ? 'lofi-beat'
            : 'ambient';

    return {
      duration: Number(duration.toFixed(2)),
      width,
      height,
      thumbnailDataUrl: thumbnailDataUrl || snap.toDataURL('image/jpeg', 0.62),
      aiFramesBase64,
      detectedCuts,
      avgCutSec: Number(estCutSec.toFixed(2)),
      bpm,
      suggestedBeat,
      lightingLabel: grade.lightingLabel,
      localColorPatch,
      localPreset: (localColorPatch.preset as FilterPreset) || 'cinematic',
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Creates a real, immediately usable StylePreset purely from on-device reference video analysis
 * (zero internet needed).
 */
export function buildOfflineStylePreset(
  analysis: ReferenceVideoAnalysis,
  name: string,
  sourceName: string,
  copyParts: CopyPartId[]
): StylePreset {
  const isFast = analysis.avgCutSec <= 2.1;
  const isSlow = analysis.avgCutSec >= 3.5;

  return {
    id: `style_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || `${sourceName.replace(/\.[^/.]+$/, '').slice(0, 22)} Style`,
    description: `Cloned from reference (${analysis.avgCutSec.toFixed(1)}s cuts${analysis.bpm ? `, ${analysis.bpm} BPM` : ''}, ${analysis.lightingLabel}).`,
    category: 'saved',
    platform: analysis.width < analysis.height ? 'IG Reels' : 'YouTube',
    tags: [
      `${analysis.avgCutSec.toFixed(1)}s cuts`,
      analysis.bpm ? `${analysis.bpm} BPM` : analysis.suggestedBeat,
      analysis.localPreset,
    ],
    createdAt: Date.now(),
    thumbnailDataUrl: analysis.thumbnailDataUrl,
    sourceName,
    aspectRatio: analysis.width > analysis.height ? '16:9' : '9:16',
    bgMode: analysis.width < analysis.height ? 'blur' : 'color',
    avgCutSec: analysis.avgCutSec,
    speed: isFast ? 1.12 : isSlow ? 0.9 : 1,
    speedCurve: isFast ? 'montage' : isSlow ? 'hero' : 'normal',
    transitions: isFast ? ['zoom-in', 'flash-white', 'slide-left'] : ['dissolve', 'fade'],
    transitionDuration: isFast ? 0.3 : 0.6,
    animIn: isFast ? 'pop' : 'fade-in',
    motionPresets: isFast ? ['zoom-in', 'pan-left', 'zoom-out'] : ['drift-up', 'zoom-in'],
    effect: isFast ? 'zoom-pulse' : isSlow ? 'grain' : 'none',
    effectIntensity: isFast ? 32 : isSlow ? 22 : 0,
    color: {
      ...DEFAULT_COLOR_SETTINGS,
      ...analysis.localColorPatch,
    },
    suggestedBeat: analysis.suggestedBeat,
    beatVolume: isFast ? 0.42 : 0.3,
    addWhooshOnCuts: isFast,
    autoCutSilence: isFast,
    captionTemplateId: isFast ? 'karaoke-teal' : 'minimal-shadow',
    generateAutoCaptions: false,
    copyParts,
    sampleMetrics: {
      bpm: analysis.bpm,
      detectedCuts: analysis.detectedCuts,
      lightingLabel: analysis.lightingLabel,
      duration: analysis.duration,
    },
  };
}
