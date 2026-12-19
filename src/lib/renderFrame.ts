import type {
  AspectRatio,
  ColorSettings,
  FilterPreset,
  MaskType,
  TextOverlay,
  TimelineClip,
  VideoProject,
} from '../types/editor';

export type ExportResolution = '360p' | '480p' | '720p' | '1080p' | '1440p' | '2160p';

export function getAspectDimensions(
  ratio: AspectRatio,
  resolution: ExportResolution = '720p'
): { width: number; height: number } {
  const base =
    resolution === '2160p'
      ? 2160
      : resolution === '1440p'
        ? 1440
        : resolution === '1080p'
          ? 1080
          : resolution === '720p'
            ? 720
            : resolution === '480p'
              ? 480
              : 360;
  switch (ratio) {
    case '9:16':
      return { width: base, height: Math.round((base * 16) / 9) };
    case '16:9':
      return { width: Math.round((base * 16) / 9), height: base };
    case '1:1':
      return { width: base, height: base };
    case '4:5':
      return { width: base, height: Math.round((base * 5) / 4) };
    case '3:4':
      return { width: base, height: Math.round((base * 4) / 3) };
    case '21:9':
      return { width: Math.round((base * 21) / 9), height: base };
  }
}

export function getFilterPresetCss(preset: FilterPreset): string {
  switch (preset) {
    case 'cinematic':
      return 'contrast(116%) saturate(90%) brightness(95%) sepia(10%)';
    case 'warm':
      return 'sepia(24%) saturate(118%) brightness(103%)';
    case 'cool':
      return 'hue-rotate(-14deg) saturate(112%) contrast(106%)';
    case 'vintage':
      return 'contrast(92%) saturate(76%) sepia(36%) brightness(104%)';
    case 'noir':
      return 'saturate(0%) contrast(130%) brightness(94%)';
    case 'vivid':
      return 'saturate(142%) contrast(114%) brightness(104%)';
    case 'faded':
      return 'contrast(80%) brightness(112%) saturate(84%)';
    case 'moody':
      return 'contrast(122%) brightness(86%) saturate(72%) sepia(8%)';
    case 'golden':
      return 'sepia(32%) saturate(135%) brightness(106%) contrast(108%)';
    case 'cyber':
      return 'hue-rotate(-26deg) saturate(148%) contrast(118%) brightness(102%)';
    case 'matte':
      return 'contrast(86%) brightness(107%) saturate(80%) sepia(6%)';
    case 'teal-orange':
      return 'contrast(120%) saturate(126%) hue-rotate(-12deg) sepia(14%)';
    case 'kodak':
      return 'contrast(112%) saturate(108%) sepia(22%) brightness(102%)';
    case 'fuji':
      return 'contrast(104%) saturate(92%) hue-rotate(8deg) brightness(103%)';
    case 'crisp':
      return 'contrast(118%) saturate(116%) brightness(104%)';
    case 'original':
    default:
      return 'none';
  }
}

export function buildCanvasFilterString(color: ColorSettings): string {
  const amt = Math.max(0, Math.min(1, (color.intensity ?? 100) / 100));

  let brightness = 100 + color.brightness + (color.exposure ?? 0) * 0.9;
  let contrast = 100 + color.contrast - (color.fade ?? 0) * 0.35;
  let saturate = 100 + color.saturation;
  let sepia = color.temperature > 0 ? color.temperature * 0.75 : 0;
  let hueRotate = (color.temperature < 0 ? color.temperature * 0.45 : 0) + (color.tint ?? 0) * 0.7;

  const p = color.preset;
  if (p === 'cinematic') {
    contrast += 15 * amt;
    saturate -= 12 * amt;
    brightness -= 5 * amt;
    sepia += 10 * amt;
  } else if (p === 'warm') {
    sepia += 24 * amt;
    saturate += 18 * amt;
    brightness += 3 * amt;
  } else if (p === 'cool') {
    hueRotate -= 14 * amt;
    saturate += 12 * amt;
    contrast += 6 * amt;
  } else if (p === 'vintage') {
    contrast -= 8 * amt;
    saturate -= 24 * amt;
    sepia += 38 * amt;
    brightness += 4 * amt;
  } else if (p === 'noir') {
    saturate *= 1 - amt;
    contrast += 28 * amt;
    brightness -= 6 * amt;
  } else if (p === 'vivid') {
    saturate += 42 * amt;
    contrast += 14 * amt;
    brightness += 4 * amt;
  } else if (p === 'faded') {
    contrast -= 20 * amt;
    brightness += 11 * amt;
    saturate -= 16 * amt;
  } else if (p === 'moody') {
    contrast += 22 * amt;
    brightness -= 14 * amt;
    saturate -= 28 * amt;
    sepia += 8 * amt;
  } else if (p === 'golden') {
    sepia += 32 * amt;
    saturate += 35 * amt;
    brightness += 6 * amt;
    contrast += 8 * amt;
  } else if (p === 'cyber') {
    hueRotate -= 26 * amt;
    saturate += 48 * amt;
    contrast += 18 * amt;
  } else if (p === 'matte') {
    contrast -= 14 * amt;
    brightness += 7 * amt;
    saturate -= 20 * amt;
    sepia += 6 * amt;
  } else if (p === 'teal-orange') {
    contrast += 18 * amt;
    saturate += 24 * amt;
    hueRotate -= 10 * amt;
    sepia += 14 * amt;
  } else if (p === 'kodak') {
    contrast += 12 * amt;
    saturate += 10 * amt;
    sepia += 20 * amt;
    brightness += 2 * amt;
  } else if (p === 'fuji') {
    contrast += 5 * amt;
    saturate -= 6 * amt;
    hueRotate += 8 * amt;
    brightness += 3 * amt;
  } else if (p === 'crisp') {
    contrast += 18 * amt;
    saturate += 16 * amt;
    brightness += 4 * amt;
  }

  const parts = [
    `brightness(${Math.max(20, brightness)}%)`,
    `contrast(${Math.max(20, contrast)}%)`,
    `saturate(${Math.max(0, saturate)}%)`,
  ];
  if (sepia > 0.5) parts.push(`sepia(${Math.min(100, sepia)}%)`);
  if (Math.abs(hueRotate) > 0.5) parts.push(`hue-rotate(${hueRotate}deg)`);
  if ((color.blur ?? 0) > 0.2) parts.push(`blur(${color.blur}px)`);
  return parts.join(' ');
}

export interface MediaSourceElementMap {
  videos: Map<string, HTMLVideoElement>;
  images: Map<string, HTMLImageElement>;
}

function applyMaskPath(
  ctx: CanvasRenderingContext2D,
  mask: MaskType,
  w: number,
  h: number
) {
  ctx.beginPath();
  if (mask === 'circle') {
    const r = Math.min(w, h) * 0.45;
    ctx.arc(0, 0, r, 0, Math.PI * 2);
  } else if (mask === 'rounded') {
    const rw = w * 0.9;
    const rh = h * 0.9;
    ctx.roundRect(-rw / 2, -rh / 2, rw, rh, Math.min(rw, rh) * 0.14);
  } else if (mask === 'split-h') {
    ctx.rect(-w / 2, -h / 2, w, h / 2);
  } else if (mask === 'split-v') {
    ctx.rect(-w / 2, -h / 2, w / 2, h);
  } else if (mask === 'diamond') {
    const rw = w * 0.48;
    const rh = h * 0.48;
    ctx.moveTo(0, -rh);
    ctx.lineTo(rw, 0);
    ctx.lineTo(0, rh);
    ctx.lineTo(-rw, 0);
    ctx.closePath();
  }
  ctx.clip();
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hasPixelGradingOrEnhance(color: ColorSettings): boolean {
  return (
    Math.abs(color.highlights || 0) > 0.5 ||
    Math.abs(color.shadows || 0) > 0.5 ||
    Math.abs(color.whites || 0) > 0.5 ||
    Math.abs(color.blacks || 0) > 0.5 ||
    Math.abs(color.vibrance || 0) > 0.5 ||
    Math.abs(color.liftR || 0) > 0.5 ||
    Math.abs(color.liftG || 0) > 0.5 ||
    Math.abs(color.liftB || 0) > 0.5 ||
    Math.abs(color.gammaR || 0) > 0.5 ||
    Math.abs(color.gammaG || 0) > 0.5 ||
    Math.abs(color.gammaB || 0) > 0.5 ||
    Math.abs(color.gainR || 0) > 0.5 ||
    Math.abs(color.gainG || 0) > 0.5 ||
    Math.abs(color.gainB || 0) > 0.5 ||
    (color.enhance || 0) > 0.5 ||
    (color.sharpness || 0) > 0.5 ||
    (color.hdClarity || 0) > 0.5 ||
    (color.denoise || 0) > 0.5 ||
    (color.grain || 0) > 0.5 ||
    color.preset === 'teal-orange'
  );
}

let chromaCanvas: HTMLCanvasElement | null = null;
let gradeCanvas: HTMLCanvasElement | null = null;
let blurBgCanvas: HTMLCanvasElement | null = null;
let lastGradeKey = '';

/**
 * Releases offscreen scratch canvases when closing the editor to keep RAM/VRAM low.
 */
export function disposeRenderScratchCanvases(): void {
  for (const c of [chromaCanvas, gradeCanvas, blurBgCanvas]) {
    if (c) {
      c.width = 1;
      c.height = 1;
    }
  }
  chromaCanvas = null;
  gradeCanvas = null;
  blurBgCanvas = null;
  lastGradeKey = '';
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Real pixel-level Pro Color Grading (Lift/Gamma/Gain wheels, tonal curves, Vibrance)
 * and Wink-style Video Quality Enhancer (edge-preserving Denoise + 3x3 Unsharp Mask Clarity).
 */
export function applyProGradeAndEnhance(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  srcW: number,
  srcH: number,
  color: ColorSettings,
  isPreview: boolean,
  timeInClip: number,
  fastPreview = false,
  cacheKey?: string
): HTMLCanvasElement {
  const maxEdge = isPreview
    ? fastPreview
      ? 220
      : 340
    : Math.min(2560, Math.max(srcW, srcH));
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  const w = Math.max(4, Math.round(srcW * scale));
  const h = Math.max(4, Math.round(srcH * scale));

  // Fast cache hit for paused or repeated frames with identical color settings
  if (isPreview && cacheKey && gradeCanvas && cacheKey === lastGradeKey && gradeCanvas.width === w && gradeCanvas.height === h) {
    return gradeCanvas;
  }

  if (!gradeCanvas) gradeCanvas = document.createElement('canvas');
  if (gradeCanvas.width !== w) gradeCanvas.width = w;
  if (gradeCanvas.height !== h) gradeCanvas.height = h;
  const gctx = gradeCanvas.getContext('2d', { willReadFrequently: true })!;
  gctx.clearRect(0, 0, w, h);
  gctx.drawImage(source, 0, 0, w, h);

  const imgData = gctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const len = data.length;

  const enhanceAmt = (color.enhance || 0) / 100;
  const presetTealOrange = color.preset === 'teal-orange' ? (color.intensity ?? 100) / 100 : 0;

  // Lift / Gamma / Gain RGB shifts
  const liftR = (color.liftR || 0) * 1.65 - presetTealOrange * 14;
  const liftG = (color.liftG || 0) * 1.65 + presetTealOrange * 8;
  const liftB = (color.liftB || 0) * 1.65 + presetTealOrange * 18;
  const gammaR = (color.gammaR || 0) * 1.35;
  const gammaG = (color.gammaG || 0) * 1.35;
  const gammaB = (color.gammaB || 0) * 1.35;
  const gainR = (color.gainR || 0) * 1.65 + presetTealOrange * 20;
  const gainG = (color.gainG || 0) * 1.65 + presetTealOrange * 6;
  const gainB = (color.gainB || 0) * 1.65 - presetTealOrange * 16;

  // Tonal sliders (-50..50)
  const highlights = (color.highlights || 0) * 1.2 + enhanceAmt * 10;
  const shadows = (color.shadows || 0) * 1.35 + enhanceAmt * 14;
  const whites = (color.whites || 0) * 0.9;
  const blacks = (color.blacks || 0) * 0.9 - enhanceAmt * 6;
  const vibrance = (color.vibrance || 0) / 100 + enhanceAmt * 0.24;
  const grainAmt = (color.grain || 0) / 100;

  // Fast edge-preserving denoise (3x3 cross bilateral-lite) before sharpening (skipped during active playback for smooth 60fps)
  const denoiseAmt = Math.min(1, (color.denoise || 0) / 100 + enhanceAmt * 0.22);
  if (denoiseAmt > 0.04 && !fastPreview) {
    const srcCopy = new Uint8ClampedArray(data);
    const stride = w * 4;
    const edgeThreshold = 26 + denoiseAmt * 32;
    const blend = denoiseAmt * 0.62;
    for (let y = 1; y < h - 1; y++) {
      let rowIdx = y * stride + 4;
      for (let x = 1; x < w - 1; x++, rowIdx += 4) {
        const r0 = srcCopy[rowIdx];
        const g0 = srcCopy[rowIdx + 1];
        const b0 = srcCopy[rowIdx + 2];

        const neighbors = [rowIdx - 4, rowIdx + 4, rowIdx - stride, rowIdx + stride];
        let sumR = r0;
        let sumG = g0;
        let sumB = b0;
        let weightSum = 1;

        for (let k = 0; k < 4; k++) {
          const ni = neighbors[k];
          const dr = Math.abs(srcCopy[ni] - r0);
          const dg = Math.abs(srcCopy[ni + 1] - g0);
          const db = Math.abs(srcCopy[ni + 2] - b0);
          const diff = dr + dg + db;
          if (diff < edgeThreshold * 2.2) {
            const wt = 1 - diff / (edgeThreshold * 2.5);
            sumR += srcCopy[ni] * wt;
            sumG += srcCopy[ni + 1] * wt;
            sumB += srcCopy[ni + 2] * wt;
            weightSum += wt;
          }
        }
        data[rowIdx] = r0 + (sumR / weightSum - r0) * blend;
        data[rowIdx + 1] = g0 + (sumG / weightSum - g0) * blend;
        data[rowIdx + 2] = b0 + (sumB / weightSum - b0) * blend;
      }
    }
  }

  // Pass 1: Tonal curve + 3-Way Color Wheels + Vibrance + Auto Enhance S-curve + Grain
  let seed = (Math.floor(timeInClip * 24) * 1664525 + 1013904223) >>> 0;
  for (let i = 0; i < len; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const invL = 1 - lum;
    const shadowW = invL * invL;
    const midW = 4 * lum * invL;
    const hiW = lum * lum;

    // 3-Way Color Wheels (Lift / Gamma / Gain)
    r += liftR * shadowW + gammaR * midW + gainR * hiW;
    g += liftG * shadowW + gammaG * midW + gainG * hiW;
    b += liftB * shadowW + gammaB * midW + gainB * hiW;

    // Highlights / Shadows / Whites / Blacks
    const whiteW = hiW * hiW;
    const blackW = shadowW * shadowW;
    const toneShift = highlights * hiW + shadows * shadowW + whites * whiteW + blacks * blackW;
    r += toneShift;
    g += toneShift;
    b += toneShift;

    // Gentle S-curve clarity lift for Wink-style Enhance
    if (enhanceAmt > 0.01) {
      const sCurve = (lum - 0.5) * 32 * enhanceAmt * (1 - Math.abs(lum - 0.5));
      r += sCurve;
      g += sCurve;
      b += sCurve;
    }

    // Vibrance (protects already saturated pixels & skin tones)
    if (Math.abs(vibrance) > 0.01) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = (maxC - minC) / 255;
      const avg = (r + g + b) / 3;
      const boost = vibrance * (1 - sat * 0.72);
      r += (r - avg) * boost;
      g += (g - avg) * boost;
      b += (b - avg) * boost;
    }

    // Subtle film grain
    if (grainAmt > 0.01) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const noise = (((seed & 255) / 255) - 0.5) * 38 * grainAmt;
      r += noise;
      g += noise;
      b += noise;
    }

    data[i] = clamp255(r);
    data[i + 1] = clamp255(g);
    data[i + 2] = clamp255(b);
  }

  // Pass 2: Real 3x3 Unsharp Mask Convolution (Sharpness + HD Clarity + Wink Enhance)
  const sharpStrength =
    ((color.sharpness || 0) / 100) * 1.15 +
    ((color.hdClarity || 0) / 100) * 0.78 +
    enhanceAmt * 0.65;

  if (sharpStrength > 0.04 && !fastPreview) {
    const srcCopy = new Uint8ClampedArray(data);
    const stride = w * 4;
    for (let y = 1; y < h - 1; y++) {
      let rowIdx = y * stride + 4;
      for (let x = 1; x < w - 1; x++, rowIdx += 4) {
        for (let c = 0; c < 3; c++) {
          const i = rowIdx + c;
          const center = srcCopy[i];
          const avgNbr =
            (srcCopy[i - 4] +
              srcCopy[i + 4] +
              srcCopy[i - stride] +
              srcCopy[i + stride]) *
            0.25;
          let detail = (center - avgNbr) * sharpStrength;
          // Halo suppression clamp for crisp HD look without harsh ringing
          if (detail > 42) detail = 42;
          else if (detail < -42) detail = -42;
          data[i] = clamp255(center + detail);
        }
      }
    }
  }

  gctx.putImageData(imgData, 0, 0);
  if (isPreview && cacheKey) lastGradeKey = cacheKey;
  return gradeCanvas;
}

function getChromaKeyedSource(
  source: HTMLVideoElement | HTMLImageElement,
  srcW: number,
  srcH: number,
  hexColor: string,
  threshold: number
): HTMLCanvasElement {
  const scale = Math.min(1, 640 / Math.max(srcW, srcH));
  const w = Math.max(2, Math.round(srcW * scale));
  const h = Math.max(2, Math.round(srcH * scale));
  if (!chromaCanvas) chromaCanvas = document.createElement('canvas');
  if (chromaCanvas.width !== w) chromaCanvas.width = w;
  if (chromaCanvas.height !== h) chromaCanvas.height = h;
  const cctx = chromaCanvas.getContext('2d', { willReadFrequently: true })!;
  cctx.clearRect(0, 0, w, h);
  cctx.drawImage(source, 0, 0, w, h);

  const img = cctx.getImageData(0, 0, w, h);
  const data = img.data;
  const [kr, kg, kb] = hexToRgb(hexColor || '#00c853');
  const thr = Math.max(15, Math.min(150, threshold));
  const feather = 28;

  for (let i = 0; i < data.length; i += 4) {
    const dr = data[i] - kr;
    const dg = data[i + 1] - kg;
    const db = data[i + 2] - kb;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    if (dist < thr) {
      data[i + 3] = 0;
    } else if (dist < thr + feather) {
      const a = (dist - thr) / feather;
      data[i + 3] = Math.round(data[i + 3] * a);
    }
  }
  cctx.putImageData(img, 0, 0);
  return chromaCanvas;
}

function drawClipTransformed(
  ctx: CanvasRenderingContext2D,
  source: HTMLVideoElement | HTMLImageElement,
  srcWidth: number,
  srcHeight: number,
  canvasW: number,
  canvasH: number,
  clip: TimelineClip,
  timeInClip: number,
  isOverlay: boolean,
  isPreview: boolean,
  fastPreview = false
) {
  ctx.save();

  // Transition progress (0..1)
  const tDur = clip.transitionIn !== 'none' ? Math.min(clip.transitionDuration, clip.duration * 0.7) : 0;
  const tProg = tDur > 0 && timeInClip < tDur ? Math.max(0, Math.min(1, timeInClip / tDur)) : 1;
  const tEase = 1 - Math.pow(1 - tProg, 2.2);

  // Clip Entry Animation progress (0..1)
  const aDur = clip.animIn !== 'none' ? Math.min(clip.animDuration || 0.5, clip.duration * 0.7) : 0;
  const aProg = aDur > 0 && timeInClip < aDur ? Math.max(0, Math.min(1, timeInClip / aDur)) : 1;
  const aEase = 1 - Math.pow(1 - aProg, 2.5);

  let alpha = clip.opacity;
  let transScale = 1;
  let transOffsetX = 0;
  let transOffsetY = 0;
  let extraRotDeg = 0;
  let flashWhiteAlpha = 0;

  if (clip.transitionIn === 'fade' || clip.transitionIn === 'dissolve') {
    alpha *= tEase;
  } else if (clip.transitionIn === 'slide-left') {
    transOffsetX += (1 - tEase) * canvasW;
  } else if (clip.transitionIn === 'slide-right') {
    transOffsetX -= (1 - tEase) * canvasW;
  } else if (clip.transitionIn === 'zoom-in') {
    transScale *= 0.72 + 0.28 * tEase;
    alpha *= tEase;
  } else if (clip.transitionIn === 'zoom-out') {
    transScale *= 1.38 - 0.38 * tEase;
    alpha *= tEase;
  } else if (clip.transitionIn === 'spin') {
    extraRotDeg += (1 - tEase) * 180;
    transScale *= 0.5 + 0.5 * tEase;
    alpha *= tEase;
  } else if (clip.transitionIn === 'flash-white') {
    flashWhiteAlpha = Math.max(0, 1 - tProg);
  } else if (clip.transitionIn === 'wipe-right' && tProg < 1) {
    ctx.beginPath();
    ctx.rect(0, 0, canvasW * tEase, canvasH);
    ctx.clip();
  }

  // Entry Animation modifiers
  if (clip.animIn === 'fade-in') {
    alpha *= aEase;
  } else if (clip.animIn === 'zoom-in') {
    transScale *= 0.7 + 0.3 * aEase;
  } else if (clip.animIn === 'slide-up') {
    transOffsetY += (1 - aEase) * canvasH * 0.16;
    alpha *= aEase;
  } else if (clip.animIn === 'slide-left') {
    transOffsetX += (1 - aEase) * canvasW * 0.28;
    alpha *= aEase;
  } else if (clip.animIn === 'spin-in') {
    extraRotDeg += (1 - aEase) * -45;
    transScale *= 0.65 + 0.35 * aEase;
    alpha *= aEase;
  } else if (clip.animIn === 'pop') {
    const bounce = aProg < 1 ? 0.65 + 0.45 * Math.sin(aProg * Math.PI * 0.85) : 1;
    transScale *= bounce;
    alpha *= Math.min(1, aProg * 2);
  }

  // Smooth Motion Keyframe camera presets (Ken Burns / Pan / Drift)
  const motion = clip.motionPreset ?? 'none';
  if (motion !== 'none') {
    const mProg = Math.max(0, Math.min(1, timeInClip / Math.max(0.1, clip.duration)));
    const mEase = mProg * mProg * (3 - 2 * mProg); // smoothstep
    if (motion === 'zoom-in') {
      transScale *= 1 + 0.16 * mEase;
    } else if (motion === 'zoom-out') {
      transScale *= 1.18 - 0.18 * mEase;
    } else if (motion === 'pan-left') {
      transScale *= 1.14;
      transOffsetX += (0.055 - 0.11 * mEase) * canvasW;
    } else if (motion === 'pan-right') {
      transScale *= 1.14;
      transOffsetX += (-0.055 + 0.11 * mEase) * canvasW;
    } else if (motion === 'drift-up') {
      transScale *= 1.14;
      transOffsetY += (0.05 - 0.1 * mEase) * canvasH;
    }
  }

  // Dynamic effect motion transforms
  const effAmt = Math.max(0, Math.min(1, (clip.effectIntensity ?? 75) / 100));
  if (clip.effect === 'shake') {
    transOffsetX += Math.sin(timeInClip * 42) * 10 * effAmt;
    transOffsetY += Math.cos(timeInClip * 36) * 8 * effAmt;
  } else if (clip.effect === 'zoom-pulse') {
    transScale *= 1 + Math.abs(Math.sin(timeInClip * 3.8)) * 0.12 * effAmt;
  }

  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.globalCompositeOperation = clip.blendMode || 'source-over';

  let filterStr = buildCanvasFilterString(clip.color);
  if (clip.effect === 'blur') {
    filterStr += ` blur(${Math.max(1, Math.round(effAmt * 8))}px)`;
  }
  ctx.filter = filterStr;

  let drawable: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement = clip.chromaKey
    ? getChromaKeyedSource(source, srcWidth, srcHeight, clip.chromaColor, clip.chromaThreshold)
    : source;

  // Apply real pixel-level Pro Color Grading & Wink-style Video Enhancer (cached per source frame + color hash)
  if (hasPixelGradingOrEnhance(clip.color)) {
    const srcTimeKey =
      source instanceof HTMLVideoElement ? Math.round(source.currentTime * 30) : 'img';
    const cacheKey = isPreview
      ? `${clip.id}|${srcTimeKey}|${fastPreview ? 1 : 0}|${JSON.stringify(clip.color)}`
      : undefined;
    drawable = applyProGradeAndEnhance(
      drawable,
      srcWidth,
      srcHeight,
      clip.color,
      isPreview,
      timeInClip,
      fastPreview,
      cacheKey
    );
  }

  const scaleFit = isOverlay
    ? Math.min((canvasW * 0.58) / srcWidth, (canvasH * 0.58) / srcHeight)
    : Math.min(canvasW / srcWidth, canvasH / srcHeight);

  const finalScale = scaleFit * clip.cropScale * transScale;
  const drawW = srcWidth * finalScale;
  const drawH = srcHeight * finalScale;

  const cx = canvasW / 2 + clip.panX * canvasW + transOffsetX;
  const cy = canvasH / 2 + clip.panY * canvasH + transOffsetY;

  ctx.translate(cx, cy);
  ctx.rotate(((clip.rotationDeg + extraRotDeg) * Math.PI) / 180);
  ctx.scale(clip.flipH ? -1 : 1, clip.flipV ? -1 : 1);

  if (clip.mask && clip.mask !== 'none') {
    applyMaskPath(ctx, clip.mask, drawW, drawH);
  }

  ctx.drawImage(drawable, -drawW / 2, -drawH / 2, drawW, drawH);

  // Glitch RGB Split overlay effect
  if (clip.effect === 'glitch') {
    const shift = Math.max(3, 14 * effAmt) * (Math.sin(timeInClip * 31) > 0 ? 1 : -1);
    ctx.globalAlpha = 0.35 * effAmt;
    ctx.globalCompositeOperation = 'screen';
    ctx.drawImage(drawable, -drawW / 2 + shift, -drawH / 2, drawW, drawH);
    ctx.drawImage(drawable, -drawW / 2 - shift, -drawH / 2 + 2, drawW, drawH);
  }

  ctx.restore();

  // Flash transition overlay
  if (flashWhiteAlpha > 0.02) {
    ctx.save();
    ctx.fillStyle = `rgba(255,255,255,${flashWhiteAlpha * 0.9})`;
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.restore();
  }

  // Post-clip screen-space Video Effects
  if (clip.effect === 'vhs') {
    ctx.save();
    ctx.fillStyle = `rgba(0,0,0,${0.18 * effAmt})`;
    for (let y = 0; y < canvasH; y += 6) {
      ctx.fillRect(0, y, canvasW, 2);
    }
    const bandY = ((timeInClip * 160) % (canvasH + 80)) - 40;
    ctx.fillStyle = `rgba(255,255,255,${0.09 * effAmt})`;
    ctx.fillRect(0, bandY, canvasW, 28);
    ctx.restore();
  } else if (clip.effect === 'grain') {
    ctx.save();
    const count = Math.round(900 * effAmt);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    let seed = Math.floor(timeInClip * 24) * 1664525 + 1013904223;
    for (let i = 0; i < count; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const rx = seed % canvasW;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const ry = seed % canvasH;
      ctx.fillRect(rx, ry, 2, 2);
    }
    ctx.restore();
  } else if (clip.effect === 'light-leak') {
    ctx.save();
    const lx = canvasW * (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(timeInClip * 1.8)));
    const grad = ctx.createRadialGradient(lx, canvasH * 0.25, 10, lx, canvasH * 0.25, canvasW * 0.7);
    grad.addColorStop(0, `rgba(255,145,60,${0.48 * effAmt})`);
    grad.addColorStop(0.5, `rgba(255,60,120,${0.18 * effAmt})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.restore();
  } else if (clip.effect === 'flash') {
    const pulse = Math.pow(Math.max(0, Math.sin(timeInClip * 7.5)), 6);
    if (pulse > 0.05) {
      ctx.save();
      ctx.fillStyle = `rgba(255,255,255,${pulse * 0.65 * effAmt})`;
      ctx.fillRect(0, 0, canvasW, canvasH);
      ctx.restore();
    }
  } else if (clip.effect === 'cinema-bars') {
    const barH = canvasH * (0.12 * effAmt);
    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvasW, barH);
    ctx.fillRect(0, canvasH - barH, canvasW, barH);
    ctx.restore();
  }

  // Fade lift overlay (cinematic lifted blacks)
  if ((clip.color.fade ?? 0) > 1 && !isOverlay) {
    ctx.save();
    ctx.fillStyle = `rgba(225,225,230,${(clip.color.fade / 100) * 0.26})`;
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.restore();
  }

  // Vignette overlay
  if (clip.color.vignette > 0 && !isOverlay) {
    ctx.save();
    const grad = ctx.createRadialGradient(
      canvasW / 2,
      canvasH / 2,
      Math.min(canvasW, canvasH) * 0.24,
      canvasW / 2,
      canvasH / 2,
      Math.max(canvasW, canvasH) * 0.72
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${(clip.color.vignette / 100) * 0.88})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.restore();
  }
}

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

function drawTextOverlay(
  ctx: CanvasRenderingContext2D,
  ov: TextOverlay,
  canvasW: number,
  canvasH: number,
  currentTime: number
) {
  const localT = currentTime - ov.startTime;
  const animDur = Math.min(0.45, ov.duration * 0.45);
  const p = animDur > 0 ? Math.min(1, Math.max(0, localT / animDur)) : 1;

  let alpha = 1;
  let scale = 1;
  let offsetY = 0;
  const baseText = ov.uppercase && !ov.isSticker ? ov.text.toUpperCase() : ov.text;
  let visibleText = baseText;

  if (ov.animation === 'fade') {
    alpha = p;
  } else if (ov.animation === 'pop') {
    scale = p < 1 ? 0.65 + 0.42 * Math.sin(p * Math.PI * 0.8) : 1;
    alpha = Math.min(1, p * 1.6);
  } else if (ov.animation === 'slide-up') {
    offsetY = (1 - Math.pow(1 - p, 2)) * (canvasH * 0.05);
    alpha = p;
  } else if (ov.animation === 'bounce') {
    offsetY = -Math.abs(Math.sin(p * Math.PI * 2.5)) * (1 - p) * (canvasH * 0.045);
    alpha = Math.min(1, p * 2.5);
  } else if (ov.animation === 'typewriter') {
    const chars = Math.max(1, Math.ceil(baseText.length * Math.min(1, localT / Math.max(0.4, ov.duration * 0.65))));
    visibleText = baseText.slice(0, chars);
  }

  const isRtl = RTL_REGEX.test(visibleText);
  ctx.save();
  ctx.globalAlpha = alpha;
  if ('direction' in ctx) {
    (ctx as CanvasRenderingContext2D & { direction: string }).direction = isRtl ? 'rtl' : 'ltr';
  }

  const scaleFactor = canvasW / 1080;
  const fontSizePx = Math.max(14, Math.round(ov.fontSize * scaleFactor));
  const stylePrefix = `${ov.italic ? 'italic ' : ''}${ov.bold ? '800 ' : '500 '}`;
  ctx.font = `${stylePrefix}${fontSizePx}px "${ov.fontFamily}", "Plus Jakarta Sans", sans-serif`;
  if ('letterSpacing' in ctx && !isRtl) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${((ov.letterSpacing ?? 0) * scaleFactor).toFixed(1)}px`;
  }
  ctx.textAlign = ov.align;
  ctx.textBaseline = 'middle';

  const lines = visibleText.split('\n');
  const lineHeight = fontSizePx * (ov.lineHeight ?? 1.28);
  const maxWidth = canvasW * 0.88;

  const wrappedLines: string[] = [];
  for (const rawLine of lines) {
    const words = rawLine.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let current = '';
    for (const w of words) {
      const test = current ? `${current} ${w}` : w;
      if (ctx.measureText(test).width > maxWidth && current) {
        wrappedLines.push(current);
        current = w;
      } else {
        current = test;
      }
    }
    if (current) wrappedLines.push(current);
  }
  if (wrappedLines.length === 0) wrappedLines.push(visibleText);

  let widest = 0;
  for (const l of wrappedLines) {
    widest = Math.max(widest, ctx.measureText(l).width);
  }

  const totalH = wrappedLines.length * lineHeight;
  const padX = fontSizePx * 0.52;
  const padY = fontSizePx * 0.28;

  const anchorX = ov.x * canvasW;
  const anchorY = ov.y * canvasH + offsetY;

  ctx.translate(anchorX, anchorY);
  ctx.rotate(((ov.rotationDeg ?? 0) * Math.PI) / 180);
  ctx.scale(scale, scale);

  const boxX =
    ov.align === 'center'
      ? -widest / 2 - padX
      : ov.align === 'left'
        ? -padX
        : -widest - padX;
  const boxY = -totalH / 2 - padY;

  if (!ov.isSticker && ov.bgOpacity > 0.01) {
    ctx.save();
    ctx.globalAlpha = alpha * ov.bgOpacity;
    ctx.fillStyle = ov.bgColor;
    const r = Math.min(36, (ov.bgRadius ?? 14) * scaleFactor);
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, widest + padX * 2, totalH + padY * 2, r);
    ctx.fill();
    ctx.restore();
  }

  const strokeW = ov.outline ? Math.max(2, (ov.strokeWidth ?? 7) * scaleFactor) : 0;
  const strokeColor = ov.strokeColor || 'rgba(0,0,0,0.9)';
  const glowBlur = (ov.glowBlur ?? 0) * scaleFactor;
  const highlightColor = ov.highlightColor || '#FFE54C';
  const isKaraoke = !ov.isSticker && (ov.animation === 'karaoke' || ov.animation === 'word-pop');

  const allWordsFlat = wrappedLines.flatMap((l) => l.split(/\s+/).filter(Boolean));
  const totalWords = Math.max(1, allWordsFlat.length);
  const progress = Math.max(0, Math.min(0.999, localT / Math.max(0.25, ov.duration)));
  const activeGlobalWordIdx = Math.floor(progress * totalWords);

  const renderGlyph = (text: string, x: number, y: number, color: string, isHighlighted: boolean) => {
    ctx.save();
    if (isHighlighted && ov.animation === 'word-pop') {
      ctx.translate(x, y);
      ctx.scale(1.12, 1.12);
      x = 0;
      y = 0;
    }

    if (glowBlur > 0.5 && !ov.isSticker) {
      ctx.save();
      ctx.shadowColor = isHighlighted ? highlightColor : ov.glowColor || '#00C2B8';
      ctx.shadowBlur = glowBlur * (isHighlighted ? 1.35 : 1);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
      ctx.restore();
    } else if (ov.shadow && !ov.isSticker) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = Math.max(4, fontSizePx * 0.24);
      ctx.shadowOffsetY = Math.max(2, fontSizePx * 0.08);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
      ctx.restore();
    }

    if (strokeW > 0 && !ov.isSticker) {
      ctx.lineWidth = strokeW;
      ctx.strokeStyle = strokeColor;
      ctx.lineJoin = 'round';
      ctx.strokeText(text, x, y);
    }

    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  };

  let wordCounter = 0;
  wrappedLines.forEach((line, idx) => {
    const yPos = -totalH / 2 + lineHeight * (idx + 0.5);

    if (!isKaraoke || isRtl) {
      // Standard full-line render (RTL Urdu/Arabic preserves connected cursive shaping!)
      const useHighlightColor = isKaraoke && isRtl && Math.floor(progress * wrappedLines.length) === idx;
      renderGlyph(line, 0, yPos, useHighlightColor ? highlightColor : ov.color, useHighlightColor);
      return;
    }

    // Word-by-word Karaoke / Word-Pop rendering (CapCut Pro / Hormozi style)
    const words = line.split(/\s+/).filter(Boolean);
    const spaceW = ctx.measureText(' ').width;
    const widths = words.map((w) => ctx.measureText(w).width);
    const totalLineW = widths.reduce((sum, w) => sum + w, 0) + spaceW * Math.max(0, words.length - 1);

    let cursorX =
      ov.align === 'center'
        ? -totalLineW / 2
        : ov.align === 'left'
          ? 0
          : -totalLineW;

    ctx.textAlign = 'center';
    for (let wi = 0; wi < words.length; wi++) {
      const wText = words[wi];
      const wWidth = widths[wi];
      const wordCenterX = cursorX + wWidth / 2;
      const isActive = wordCounter === activeGlobalWordIdx;
      renderGlyph(wText, wordCenterX, yPos, isActive ? highlightColor : ov.color, isActive);
      cursorX += wWidth + spaceW;
      wordCounter++;
    }
    ctx.textAlign = ov.align;
  });

  ctx.restore();
}

export function renderTimelineFrame(
  ctx: CanvasRenderingContext2D,
  project: VideoProject,
  sources: MediaSourceElementMap,
  currentTime: number,
  canvasW: number,
  canvasH: number,
  options?: { isPreview?: boolean; fastPreview?: boolean }
): void {
  const isPreview = options?.isPreview ?? true;
  const fastPreview = options?.fastPreview ?? false;
  ctx.save();
  ctx.fillStyle = project.bgColor || '#000000';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Active Main Video/Image clips
  const activeMain = !project.trackStates.videoHidden
    ? project.clips.filter(
        (c) => c.trackIndex === 0 && currentTime >= c.startTime && currentTime < c.startTime + c.duration
      )
    : [];

  // Signature CapCut Blur Background mode (downscaled offscreen blur for smooth real-time playback)
  if (project.bgMode === 'blur' && activeMain.length > 0) {
    const bgClip = activeMain[0];
    const el = bgClip.kind === 'video' ? sources.videos.get(bgClip.mediaId) : sources.images.get(bgClip.mediaId);
    if (el) {
      const w = bgClip.kind === 'video' ? (el as HTMLVideoElement).videoWidth : (el as HTMLImageElement).naturalWidth;
      const h = bgClip.kind === 'video' ? (el as HTMLVideoElement).videoHeight : (el as HTMLImageElement).naturalHeight;
      if (w > 0 && h > 0) {
        ctx.save();
        const coverScale = Math.max(canvasW / w, canvasH / h) * 1.15;
        const dw = w * coverScale;
        const dh = h * coverScale;
        if (isPreview) {
          if (!blurBgCanvas) blurBgCanvas = document.createElement('canvas');
          const bw = 48;
          const bh = Math.max(27, Math.round((48 * canvasH) / Math.max(1, canvasW)));
          if (blurBgCanvas.width !== bw) blurBgCanvas.width = bw;
          if (blurBgCanvas.height !== bh) blurBgCanvas.height = bh;
          const bctx = blurBgCanvas.getContext('2d');
          if (bctx) {
            bctx.save();
            bctx.filter = 'brightness(72%)';
            const bCover = Math.max(bw / w, bh / h) * 1.15;
            const bdw = w * bCover;
            const bdh = h * bCover;
            bctx.drawImage(el, (bw - bdw) / 2, (bh - bdh) / 2, bdw, bdh);
            bctx.restore();
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(blurBgCanvas, 0, 0, canvasW, canvasH);
          }
        } else {
          ctx.filter = `blur(${Math.max(8, project.bgBlurAmount || 18)}px) brightness(72%)`;
          ctx.drawImage(el, (canvasW - dw) / 2, (canvasH - dh) / 2, dw, dh);
        }
        ctx.restore();
      }
    }
  }

  for (const clip of activeMain) {
    const el = clip.kind === 'video' ? sources.videos.get(clip.mediaId) : sources.images.get(clip.mediaId);
    if (!el) continue;
    const w = clip.kind === 'video' ? (el as HTMLVideoElement).videoWidth : (el as HTMLImageElement).naturalWidth;
    const h = clip.kind === 'video' ? (el as HTMLVideoElement).videoHeight : (el as HTMLImageElement).naturalHeight;
    if (w > 0 && h > 0) {
      drawClipTransformed(ctx, el, w, h, canvasW, canvasH, clip, currentTime - clip.startTime, false, isPreview, fastPreview);
    }
  }

  // Track 1: PIP / Overlay clips
  if (!project.trackStates.overlayHidden) {
    const activeOverlays = project.clips.filter(
      (c) => c.trackIndex === 1 && currentTime >= c.startTime && currentTime < c.startTime + c.duration
    );
    for (const clip of activeOverlays) {
      const el = clip.kind === 'video' ? sources.videos.get(clip.mediaId) : sources.images.get(clip.mediaId);
      if (!el) continue;
      const w = clip.kind === 'video' ? (el as HTMLVideoElement).videoWidth : (el as HTMLImageElement).naturalWidth;
      const h = clip.kind === 'video' ? (el as HTMLVideoElement).videoHeight : (el as HTMLImageElement).naturalHeight;
      if (w > 0 && h > 0) {
        drawClipTransformed(ctx, el, w, h, canvasW, canvasH, clip, currentTime - clip.startTime, true, isPreview, fastPreview);
      }
    }
  }

  // Text, Captions & Stickers
  if (!project.trackStates.textHidden) {
    const activeTexts = project.textOverlays.filter(
      (t) => currentTime >= t.startTime && currentTime < t.startTime + t.duration
    );
    for (const ov of activeTexts) {
      drawTextOverlay(ctx, ov, canvasW, canvasH, currentTime);
    }
  }

  ctx.restore();
}
