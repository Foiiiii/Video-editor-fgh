import type { ColorSettings, FilterPreset } from '../types/editor';

export interface FrameStats {
  p5: number;
  p50: number;
  p95: number;
  meanR: number;
  meanG: number;
  meanB: number;
  avgSat: number;
  dynamicRange: number;
}

export interface GradeRecommendation {
  name: string;
  reason: string;
  colorPatch: Partial<ColorSettings>;
}

export interface AutoGradeResult {
  lightingLabel: string;
  sceneAnalysis: string;
  stats?: FrameStats;
  recommendations: GradeRecommendation[];
  source: 'local' | 'ai';
}

const VALID_PRESETS = new Set<FilterPreset>([
  'original',
  'cinematic',
  'warm',
  'cool',
  'vintage',
  'noir',
  'vivid',
  'faded',
  'moody',
  'golden',
  'cyber',
  'matte',
  'teal-orange',
  'kodak',
  'fuji',
  'crisp',
]);

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function sanitizeColorPatch(raw: Record<string, unknown>): Partial<ColorSettings> {
  const out: Partial<ColorSettings> = {};
  if (typeof raw.preset === 'string' && VALID_PRESETS.has(raw.preset as FilterPreset)) {
    out.preset = raw.preset as FilterPreset;
  } else {
    out.preset = 'original';
  }
  const num = (key: string, min: number, max: number) => {
    const v = Number(raw[key]);
    if (Number.isFinite(v)) {
      (out as Record<string, number>)[key] = clamp(v, min, max);
    }
  };
  num('intensity', 0, 100);
  num('brightness', -50, 50);
  num('contrast', -50, 50);
  num('saturation', -100, 100);
  num('vibrance', -100, 100);
  num('exposure', -50, 50);
  num('highlights', -50, 50);
  num('shadows', -50, 50);
  num('whites', -50, 50);
  num('blacks', -50, 50);
  num('temperature', -50, 50);
  num('tint', -50, 50);
  num('fade', 0, 100);
  num('vignette', 0, 100);
  num('grain', 0, 100);
  num('liftR', -40, 40);
  num('liftG', -40, 40);
  num('liftB', -40, 40);
  num('gammaR', -40, 40);
  num('gammaG', -40, 40);
  num('gammaB', -40, 40);
  num('gainR', -40, 40);
  num('gainG', -40, 40);
  num('gainB', -40, 40);
  num('enhance', 0, 100);
  num('sharpness', 0, 100);
  num('hdClarity', 0, 100);
  num('denoise', 0, 100);
  return out;
}

export function computeFrameStats(
  source: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement
): FrameStats {
  const w = 128;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const hist = new Uint32Array(256);
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumSat = 0;
  const pxCount = w * h;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
    hist[lum]++;
    sumR += r;
    sumG += g;
    sumB += b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    sumSat += maxC > 0 ? (maxC - minC) / maxC : 0;
  }

  const pct = (frac: number) => {
    const target = pxCount * frac;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= target) return i;
    }
    return 255;
  };

  const p5 = pct(0.05);
  const p50 = pct(0.5);
  const p95 = pct(0.95);
  return {
    p5,
    p50,
    p95,
    meanR: sumR / pxCount,
    meanG: sumG / pxCount,
    meanB: sumB / pxCount,
    avgSat: sumSat / pxCount,
    dynamicRange: p95 - p5,
  };
}

export function analyzeFrameAutoGradeLocal(
  source: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement
): AutoGradeResult {
  const s = computeFrameStats(source);

  const isDark = s.p50 < 92;
  const isBright = s.p50 > 168;
  const isFlat = s.dynamicRange < 125;
  const isWarm = s.meanR - s.meanB > 20;
  const isCool = s.meanB - s.meanR > 18;
  const isMuted = s.avgSat < 0.24;

  // Compute balanced automatic exposure/contrast/white-balance correction
  const autoExposure = clamp((122 - s.p50) * 0.28, -22, 26);
  const autoShadows = isDark ? clamp((98 - s.p50) * 0.45 + 10, 8, 32) : isFlat ? 6 : 0;
  const autoHighlights = isBright ? clamp(-(s.p50 - 150) * 0.45, -28, -8) : s.p95 > 240 ? -12 : 4;
  const autoContrast = isFlat ? clamp((155 - s.dynamicRange) * 0.28 + 8, 10, 26) : 8;
  const autoBlacks = s.p5 > 28 ? clamp(-(s.p5 - 20) * 0.45, -22, -4) : 0;
  const autoWhites = s.p95 < 215 ? clamp((230 - s.p95) * 0.3, 4, 20) : 0;
  const autoTemp = clamp((s.meanB - s.meanR) * 0.24, -18, 18);
  const autoTint = clamp((s.meanG - (s.meanR + s.meanB) * 0.5) * 0.35, -14, 14);
  const autoVibrance = isMuted ? clamp((0.36 - s.avgSat) * 95, 12, 34) : 12;

  const tags: string[] = [];
  if (isDark) tags.push('Low-Light');
  else if (isBright) tags.push('Bright');
  else tags.push('Balanced');
  if (isFlat) tags.push('Flat');
  if (isWarm) tags.push('Warm Cast');
  else if (isCool) tags.push('Cool Cast');
  if (isMuted) tags.push('Muted');

  const lightingLabel = tags.join(' · ');
  const sceneAnalysis = isDark
    ? 'Frame is underexposed with deep shadows. Lifting exposure, shadows, and clarity brings out crisp detail.'
    : isBright
      ? 'Highlights are bright. Pulling highlights down and adding rich contrast restores depth and color.'
      : isFlat
        ? 'Low contrast / log-like dynamic range detected. Expanding blacks, whites, and vibrance adds punch.'
        : 'Well-exposed scene. Balanced white-balance, subtle clarity, and filmic contrast elevate the look.';

  const balancedPatch: Partial<ColorSettings> = {
    preset: 'original',
    intensity: 100,
    exposure: autoExposure,
    brightness: 0,
    contrast: autoContrast,
    highlights: autoHighlights,
    shadows: autoShadows,
    whites: autoWhites,
    blacks: autoBlacks,
    temperature: autoTemp,
    tint: autoTint,
    saturation: isMuted ? 10 : 4,
    vibrance: autoVibrance,
    enhance: isDark || isFlat ? 36 : 22,
    sharpness: 18,
    hdClarity: 16,
    denoise: isDark ? 28 : 8,
    vignette: 0,
    grain: 0,
    liftR: 0, liftG: 0, liftB: 0,
    gammaR: 0, gammaG: 0, gammaB: 0,
    gainR: 0, gainG: 0, gainB: 0,
  };

  const cinematicLook: GradeRecommendation = isDark
    ? {
        name: 'Moody Night',
        reason: 'Teal shadows & clean lifted mids for night scenes',
        colorPatch: {
          ...balancedPatch,
          preset: 'moody',
          intensity: 75,
          contrast: clamp(autoContrast + 8, 8, 28),
          liftR: -8, liftG: 4, liftB: 14,
          gainR: 12, gainG: 4, gainB: -6,
          vignette: 26,
          grain: 12,
        },
      }
    : isWarm
      ? {
          name: 'Golden Kodak',
          reason: 'Rich warm film highlights & soft nostalgic depth',
          colorPatch: {
            ...balancedPatch,
            preset: 'kodak',
            intensity: 80,
            temperature: clamp(autoTemp + 8, -20, 22),
            liftR: -4, liftG: 0, liftB: 6,
            gainR: 14, gainG: 6, gainB: -8,
            fade: 10,
            vignette: 20,
            grain: 14,
          },
        }
      : {
          name: 'Teal & Orange',
          reason: 'Hollywood blockbuster separation for skin & sky',
          colorPatch: {
            ...balancedPatch,
            preset: 'teal-orange',
            intensity: 78,
            contrast: clamp(autoContrast + 8, 10, 28),
            vibrance: clamp(autoVibrance + 8, 12, 36),
            vignette: 22,
          },
        };

  const creatorLook: GradeRecommendation = isMuted || isFlat
    ? {
        name: 'Crisp Viral HD',
        reason: 'Ultra-sharp vibrant creator look for Reels & TikTok',
        colorPatch: {
          ...balancedPatch,
          preset: 'crisp',
          intensity: 82,
          vibrance: 28,
          saturation: 12,
          enhance: 48,
          sharpness: 32,
          hdClarity: 28,
        },
      }
    : {
        name: 'Fuji Soft Film',
        reason: 'Airy pastel tones with smooth skin & gentle fade',
        colorPatch: {
          ...balancedPatch,
          preset: 'fuji',
          intensity: 85,
          highlights: -10,
          shadows: clamp(autoShadows + 8, 4, 28),
          fade: 14,
          saturation: -6,
          vibrance: 18,
          grain: 10,
        },
      };

  return {
    lightingLabel,
    sceneAnalysis,
    stats: s,
    source: 'local',
    recommendations: [
      {
        name: 'Auto Balance',
        reason: 'Natural exposure, white-balance & clarity fix',
        colorPatch: balancedPatch,
      },
      cinematicLook,
      creatorLook,
    ],
  };
}

export function captureCompactJpeg(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  maxEdge = 480,
  quality = 0.72
): { dataUrl: string; base64: string; mimeType: string } {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;

  const w0 = Math.max(1, srcW || 480);
  const h0 = Math.max(1, srcH || 480);
  const scale = Math.min(1, maxEdge / Math.max(w0, h0));
  const w = Math.max(2, Math.round(w0 * scale));
  const h = Math.max(2, Math.round(h0 * scale));

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(source, 0, 0, w, h);
  const dataUrl = c.toDataURL('image/jpeg', quality);
  const base64 = dataUrl.split(',')[1] || '';
  return { dataUrl, base64, mimeType: 'image/jpeg' };
}

export async function extractVideoKeyframes(
  blob: Blob,
  kind: 'video' | 'image',
  count = 2
): Promise<string[]> {
  const url = URL.createObjectURL(blob);
  try {
    if (kind === 'image') {
      const img = new Image();
      img.src = url;
      await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error('Image load failed'));
      });
      return [captureCompactJpeg(img, 360, 0.62).base64];
    }

    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.src = url;
    await new Promise<void>((res, rej) => {
      const failTimer = setTimeout(() => rej(new Error('Video load timed out')), 3000);
      video.onloadedmetadata = () => {
        clearTimeout(failTimer);
        res();
      };
      video.onerror = () => {
        clearTimeout(failTimer);
        rej(new Error('Video load failed'));
      };
    });

    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 3;
    const frames: string[] = [];
    for (let i = 0; i < count; i++) {
      const frac = count === 1 ? 0.3 : 0.15 + (i / Math.max(1, count - 1)) * 0.65;
      video.currentTime = Math.min(dur - 0.05, Math.max(0, dur * frac));
      await new Promise<void>((res) => {
        const timer = setTimeout(res, 350);
        video.onseeked = () => {
          clearTimeout(timer);
          res();
        };
      });
      frames.push(captureCompactJpeg(video, 360, 0.62).base64);
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
  }
}
