import type { AspectRatio } from '../types/editor';

export type MotionBgStyle = 'aurora' | 'bokeh' | 'rays' | 'waves' | 'grid' | 'particles';

export interface MotionSceneSpec {
  headline: string;
  subtext: string;
  duration: number;
  bgStyle: MotionBgStyle;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  textColor: string;
  transitionIn?: string;
  motionPreset?: string;
  effect?: string;
  captionTemplateId?: string;
}

export interface RenderedSceneResult {
  blob: Blob;
  kind: 'video' | 'image';
  mimeType: string;
  width: number;
  height: number;
  duration: number;
  thumbnailDataUrl: string;
}

const VALID_BG_STYLES = new Set<MotionBgStyle>([
  'aurora',
  'bokeh',
  'rays',
  'waves',
  'grid',
  'particles',
]);

function hexToRgb(hex: string, fallback: [number, number, number]): [number, number, number] {
  if (typeof hex !== 'string') return fallback;
  const clean = hex.trim().replace('#', '');
  if (!/^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(clean)) return fallback;
  const full = clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgba(rgb: [number, number, number], alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function getSceneSize(aspectRatio: AspectRatio): { width: number; height: number } {
  switch (aspectRatio) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '1:1':
      return { width: 720, height: 720 };
    case '4:5':
      return { width: 720, height: 900 };
    case '3:4':
      return { width: 720, height: 960 };
    case '21:9':
      return { width: 1280, height: 548 };
    case '9:16':
    default:
      return { width: 720, height: 1280 };
  }
}

function pickVideoMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const m of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      // continue
    }
  }
  return '';
}

interface SeedOrb {
  x: number;
  y: number;
  r: number;
  speedX: number;
  speedY: number;
  phase: number;
  colorPick: 0 | 1;
}

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function drawMotionFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  duration: number,
  scene: MotionSceneSpec,
  orbs: SeedOrb[]
) {
  const progress = Math.max(0, Math.min(1, t / Math.max(0.1, duration)));
  const bgStyle: MotionBgStyle = VALID_BG_STYLES.has(scene.bgStyle) ? scene.bgStyle : 'aurora';
  const c1 = hexToRgb(scene.primaryColor, [9, 19, 28]);
  const c2 = hexToRgb(scene.secondaryColor, [22, 54, 66]);
  const ca = hexToRgb(scene.accentColor, [0, 194, 184]);

  // Base animated diagonal gradient
  const angleShift = Math.sin(progress * Math.PI * 1.5) * 0.16;
  const grad = ctx.createLinearGradient(
    w * (0.1 + angleShift),
    0,
    w * (0.9 - angleShift),
    h
  );
  grad.addColorStop(0, rgba(c1, 1));
  grad.addColorStop(0.55, rgba(c2, 1));
  grad.addColorStop(1, rgba(c1, 1));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  if (bgStyle === 'aurora') {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 4; i++) {
      const phase = t * (0.55 + i * 0.12) + i * 1.6;
      const cx = w * (0.5 + Math.sin(phase * 0.8) * 0.32);
      const cy = h * (0.28 + i * 0.15 + Math.cos(phase * 0.65) * 0.08);
      const rx = Math.max(w, h) * (0.42 + i * 0.06);
      const rg = ctx.createRadialGradient(cx, cy, 10, cx, cy, rx);
      const col = i % 2 === 0 ? ca : c2;
      rg.addColorStop(0, rgba(col, i === 0 ? 0.55 : 0.38));
      rg.addColorStop(0.48, rgba(col, 0.14));
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  } else if (bgStyle === 'bokeh') {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (const orb of orbs) {
      const x = ((orb.x + t * orb.speedX * 0.04) % 1.2 + 1.2) % 1.2 - 0.1;
      const y = ((orb.y + t * orb.speedY * 0.035) % 1.2 + 1.2) % 1.2 - 0.1;
      const pulse = 0.85 + 0.15 * Math.sin(t * 2 + orb.phase);
      const rad = orb.r * Math.min(w, h) * pulse;
      const col = orb.colorPick === 0 ? ca : c2;
      const rg = ctx.createRadialGradient(x * w, y * h, rad * 0.08, x * w, y * h, rad);
      rg.addColorStop(0, rgba(col, 0.5));
      rg.addColorStop(0.6, rgba(col, 0.16));
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(x * w, y * h, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (bgStyle === 'rays') {
    ctx.save();
    ctx.translate(w * 0.5, h * 0.36);
    ctx.rotate(t * 0.14);
    ctx.globalCompositeOperation = 'screen';
    const maxR = Math.hypot(w, h);
    const numRays = 12;
    for (let i = 0; i < numRays; i++) {
      const a0 = (i / numRays) * Math.PI * 2;
      const spread = (Math.PI / numRays) * (0.36 + 0.14 * Math.sin(t * 1.4 + i));
      const rg = ctx.createRadialGradient(0, 0, 10, 0, 0, maxR * 0.9);
      rg.addColorStop(0, rgba(ca, 0.28));
      rg.addColorStop(0.65, rgba(ca, 0.06));
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, maxR, a0, a0 + spread);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    // Bright origin glow
    const glow = ctx.createRadialGradient(w * 0.5, h * 0.36, 0, w * 0.5, h * 0.36, Math.min(w, h) * 0.48);
    glow.addColorStop(0, rgba(ca, 0.35));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  } else if (bgStyle === 'waves') {
    ctx.save();
    for (let layer = 0; layer < 4; layer++) {
      const baseY = h * (0.48 + layer * 0.12);
      const amp = h * (0.04 + layer * 0.014);
      const freq = 0.0045 + layer * 0.0012;
      const phase = t * (0.9 + layer * 0.28) + layer * 1.1;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 18) {
        const y =
          baseY +
          Math.sin(x * freq + phase) * amp +
          Math.cos(x * freq * 1.8 - phase * 0.7) * (amp * 0.35);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      const waveGrad = ctx.createLinearGradient(0, baseY - amp, 0, h);
      waveGrad.addColorStop(0, rgba(layer % 2 === 0 ? ca : c2, 0.24 - layer * 0.03));
      waveGrad.addColorStop(1, rgba(c1, 0.65));
      ctx.fillStyle = waveGrad;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = rgba(ca, 0.38 - layer * 0.06);
      ctx.stroke();
    }
    ctx.restore();
  } else if (bgStyle === 'grid') {
    const horizonY = h * 0.54;
    // Glowing horizon orb
    const sunR = Math.min(w, h) * 0.24;
    const sunGrad = ctx.createRadialGradient(w * 0.5, horizonY - sunR * 0.25, sunR * 0.1, w * 0.5, horizonY - sunR * 0.25, sunR * 1.8);
    sunGrad.addColorStop(0, rgba(ca, 0.55));
    sunGrad.addColorStop(0.5, rgba(c2, 0.22));
    sunGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.strokeStyle = rgba(ca, 0.38);
    ctx.lineWidth = 1.5;
    // Perspective vertical lines
    for (let i = -8; i <= 8; i++) {
      ctx.beginPath();
      ctx.moveTo(w * 0.5 + i * w * 0.03, horizonY);
      ctx.lineTo(w * 0.5 + i * w * 0.22, h);
      ctx.stroke();
    }
    // Scrolling horizontal perspective lines
    const rows = 14;
    const offset = (t * 0.85) % 1;
    for (let r = 0; r < rows; r++) {
      const p = (r + offset) / rows;
      const y = horizonY + p * p * (h - horizonY);
      ctx.globalAlpha = 0.15 + p * 0.55;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();
    // Horizon line glow
    ctx.fillStyle = rgba(ca, 0.6);
    ctx.fillRect(0, horizonY - 1.5, w, 3);
  } else {
    // particles
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const ambient = ctx.createRadialGradient(w * 0.5, h * 0.5, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.65);
    ambient.addColorStop(0, rgba(ca, 0.24));
    ambient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = ambient;
    ctx.fillRect(0, 0, w, h);

    for (const p of orbs) {
      const x = ((p.x + Math.sin(t * 0.7 + p.phase) * 0.03) % 1 + 1) % 1;
      const y = ((p.y - t * (0.04 + p.speedY * 0.03)) % 1 + 1) % 1;
      const twinkle = 0.45 + 0.55 * Math.sin(t * 3.2 + p.phase * 2);
      const radius = Math.max(1.8, p.r * Math.min(w, h) * 0.085);
      ctx.fillStyle = rgba(p.colorPick === 0 ? ca : [255, 255, 255], 0.85 * twinkle);
      ctx.beginPath();
      ctx.arc(x * w, y * h, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Subtle decorative framing accent lines
  ctx.save();
  ctx.strokeStyle = rgba(ca, 0.2);
  ctx.lineWidth = Math.max(2, Math.round(Math.min(w, h) * 0.004));
  const barW = w * (0.14 + 0.08 * Math.sin(progress * Math.PI));
  ctx.beginPath();
  ctx.moveTo(w * 0.5 - barW / 2, h * 0.14);
  ctx.lineTo(w * 0.5 + barW / 2, h * 0.14);
  ctx.stroke();
  ctx.restore();

  // Gentle vignette so overlay text pops cleanly
  const vig = ctx.createRadialGradient(
    w / 2,
    h / 2,
    Math.min(w, h) * 0.24,
    w / 2,
    h / 2,
    Math.max(w, h) * 0.78
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.52)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
}

/**
 * Renders a real animated HD motion-graphic scene clip locally on Canvas 2D
 * using MediaRecorder (WebM), with automatic PNG fallback for unsupported browsers.
 */
export async function renderMotionSceneBlob(
  scene: MotionSceneSpec,
  aspectRatio: AspectRatio,
  seed = 1
): Promise<RenderedSceneResult> {
  const { width, height } = getSceneSize(aspectRatio);
  const duration = Math.max(2, Math.min(8, Number(scene.duration) || 3.5));

  const rand = seededRandom(seed * 97 + scene.headline.length * 13);
  const orbCount = scene.bgStyle === 'particles' ? 54 : 18;
  const orbs: SeedOrb[] = Array.from({ length: orbCount }, () => ({
    x: rand(),
    y: rand(),
    r: scene.bgStyle === 'particles' ? 0.12 + rand() * 0.35 : 0.14 + rand() * 0.26,
    speedX: (rand() - 0.5) * 1.4,
    speedY: 0.4 + rand() * 1.2,
    phase: rand() * Math.PI * 2,
    colorPick: rand() > 0.35 ? 0 : 1,
  }));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Capture crisp thumbnail from mid-scene frame
  drawMotionFrame(ctx, width, height, duration * 0.4, duration, scene, orbs);
  const thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.78);

  const mimeType = pickVideoMime();
  const canRecord =
    typeof MediaRecorder !== 'undefined' &&
    typeof canvas.captureStream === 'function' &&
    Boolean(mimeType);

  if (!canRecord) {
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Could not generate scene image.'))),
        'image/png'
      );
    });
    return {
      blob: pngBlob,
      kind: 'image',
      mimeType: 'image/png',
      width,
      height,
      duration,
      thumbnailDataUrl,
    };
  }

  return new Promise<RenderedSceneResult>((resolve, reject) => {
    const fps = 24;
    const stream = canvas.captureStream(fps);
    const chunks: Blob[] = [];
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 4_000_000,
      });
    } catch {
      recorder = new MediaRecorder(stream);
    }

    let rafId = 0;
    let finished = false;
    const startMs = performance.now();

    const finish = () => {
      if (finished) return;
      finished = true;
      if (rafId) cancelAnimationFrame(rafId);
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // ignore
      }
      stream.getTracks().forEach((tr) => tr.stop());
    };

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    recorder.onerror = () => {
      finish();
      reject(new Error('Failed to render animated scene video.'));
    };

    recorder.onstop = () => {
      const actualMime = recorder.mimeType || mimeType || 'video/webm';
      const blob = new Blob(chunks, { type: actualMime });
      if (blob.size < 200) {
        canvas.toBlob((fallbackBlob) => {
          if (fallbackBlob) {
            resolve({
              blob: fallbackBlob,
              kind: 'image',
              mimeType: 'image/png',
              width,
              height,
              duration,
              thumbnailDataUrl,
            });
          } else {
            reject(new Error('Scene rendering produced an empty file.'));
          }
        }, 'image/png');
        return;
      }
      resolve({
        blob,
        kind: 'video',
        mimeType: actualMime,
        width,
        height,
        duration,
        thumbnailDataUrl,
      });
    };

    // Draw initial frame before starting recorder
    drawMotionFrame(ctx, width, height, 0, duration, scene, orbs);
    recorder.start(200);

    const step = (now: number) => {
      const elapsed = (now - startMs) / 1000;
      drawMotionFrame(ctx, width, height, Math.min(elapsed, duration), duration, scene, orbs);
      if (elapsed >= duration) {
        finish();
        return;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  });
}
