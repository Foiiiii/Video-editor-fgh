import {
  DEFAULT_COLOR_SETTINGS,
  type AspectRatio,
  type ClipAnimation,
  type ColorSettings,
  type MotionKeyframePreset,
  type SpeedCurvePreset,
  type TransitionType,
  type VideoEffectType,
} from '../types/editor';
import type { OfflineAutoEditPlan, OfflineClipMeta } from './offlineAutoEdit';
import { enforceConstraintsOnPlan, parsePromptConstraints } from './promptConstraints';

export type CopyPartId = 'cuts' | 'color' | 'transitions' | 'motion' | 'music' | 'captions';

export const ALL_COPY_PARTS: Array<{ id: CopyPartId; label: string }> = [
  { id: 'cuts', label: 'Cuts & Speed' },
  { id: 'color', label: 'Color Grade' },
  { id: 'transitions', label: 'Transitions' },
  { id: 'motion', label: 'Motion & FX' },
  { id: 'music', label: 'Music & Beat' },
  { id: 'captions', label: 'Text & Captions' },
];

export interface StyleSampleMetrics {
  bpm?: number;
  detectedCuts?: number;
  lightingLabel?: string;
  duration?: number;
}

export interface StylePreset {
  id: string;
  name: string;
  description: string;
  category: 'saved' | 'trending';
  platform?: 'TikTok' | 'IG Reels' | 'FB Ad' | 'YouTube' | 'Universal';
  tags: string[];
  createdAt: number;
  thumbnailDataUrl?: string;
  sourceName?: string;
  aspectRatio: AspectRatio;
  bgMode: 'color' | 'blur';
  avgCutSec: number;
  speed: number;
  speedCurve: SpeedCurvePreset;
  transitions: TransitionType[];
  transitionDuration: number;
  animIn: ClipAnimation;
  motionPresets: MotionKeyframePreset[];
  effect: VideoEffectType;
  effectIntensity: number;
  color: ColorSettings;
  suggestedBeat: 'ambient' | 'lofi-beat' | 'pulse' | 'none';
  beatVolume: number;
  addWhooshOnCuts: boolean;
  autoCutSilence: boolean;
  captionTemplateId: string;
  generateAutoCaptions: boolean;
  copyParts?: CopyPartId[];
  sampleMetrics?: StyleSampleMetrics;
}

const STORAGE_KEY = 'kinetix_saved_styles_v1';

export function loadSavedStyles(): StylePreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StylePreset[]) : [];
  } catch {
    return [];
  }
}

function persistSavedStyles(list: StylePreset[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 40)));
  } catch {
    // Handle full localStorage gracefully by dropping thumbnails
    try {
      const lite = list.slice(0, 30).map((s) => ({ ...s, thumbnailDataUrl: undefined }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lite));
    } catch {
      // ignore storage quota failure
    }
  }
}

export function saveStylePreset(preset: StylePreset): StylePreset[] {
  const existing = loadSavedStyles().filter((item) => item.id !== preset.id);
  const next = [{ ...preset, category: 'saved' as const }, ...existing];
  persistSavedStyles(next);
  return next;
}

export function deleteStylePreset(id: string): StylePreset[] {
  const next = loadSavedStyles().filter((item) => item.id !== id);
  persistSavedStyles(next);
  return next;
}

export function renameStylePreset(id: string, newName: string): StylePreset[] {
  const clean = newName.trim().slice(0, 50);
  if (!clean) return loadSavedStyles();
  const next = loadSavedStyles().map((item) => (item.id === id ? { ...item, name: clean } : item));
  persistSavedStyles(next);
  return next;
}

export const TRENDING_STYLES: StylePreset[] = [
  {
    id: 'trend_viral_hook',
    name: 'Viral Hook Reel',
    description: 'Fast 1.8s punchy cuts, zoom/flash hits, teal-orange clarity & karaoke captions.',
    category: 'trending',
    platform: 'IG Reels',
    tags: ['Trending', 'Fast Cuts', '9:16'],
    createdAt: 0,
    aspectRatio: '9:16',
    bgMode: 'blur',
    avgCutSec: 1.8,
    speed: 1.12,
    speedCurve: 'montage',
    transitions: ['zoom-in', 'flash-white', 'slide-left'],
    transitionDuration: 0.3,
    animIn: 'pop',
    motionPresets: ['zoom-in', 'pan-left', 'zoom-out'],
    effect: 'zoom-pulse',
    effectIntensity: 35,
    color: {
      ...DEFAULT_COLOR_SETTINGS,
      preset: 'teal-orange',
      intensity: 78,
      contrast: 16,
      vibrance: 22,
      enhance: 44,
      sharpness: 30,
      hdClarity: 24,
      vignette: 14,
    },
    suggestedBeat: 'pulse',
    beatVolume: 0.4,
    addWhooshOnCuts: true,
    autoCutSilence: true,
    captionTemplateId: 'karaoke-teal',
    generateAutoCaptions: true,
  },
  {
    id: 'trend_fb_ad',
    name: 'FB/IG Ad Converter',
    description: 'High-retention ad structure: strong hook, HD product pop, upbeat pulse & bold CTA.',
    category: 'trending',
    platform: 'FB Ad',
    tags: ['Ads', 'High-CTR', 'Crisp HD'],
    createdAt: 0,
    aspectRatio: '9:16',
    bgMode: 'blur',
    avgCutSec: 2.1,
    speed: 1.08,
    speedCurve: 'normal',
    transitions: ['wipe-right', 'zoom-in', 'slide-left'],
    transitionDuration: 0.32,
    animIn: 'pop',
    motionPresets: ['zoom-in', 'pan-right', 'drift-up'],
    effect: 'none',
    effectIntensity: 0,
    color: {
      ...DEFAULT_COLOR_SETTINGS,
      preset: 'crisp',
      intensity: 82,
      exposure: 6,
      contrast: 14,
      vibrance: 20,
      enhance: 58,
      sharpness: 38,
      hdClarity: 32,
      denoise: 18,
    },
    suggestedBeat: 'pulse',
    beatVolume: 0.34,
    addWhooshOnCuts: true,
    autoCutSilence: true,
    captionTemplateId: 'bold-impact',
    generateAutoCaptions: true,
  },
  {
    id: 'trend_phonk_bike',
    name: 'Bike / Car Phonk Edit',
    description: 'Aggressive 1.3s beat-synced cuts, speed ramps, flash hits & moody cyber contrast.',
    category: 'trending',
    platform: 'TikTok',
    tags: ['Velocity', 'Auto/Bike', 'Viral'],
    createdAt: 0,
    aspectRatio: '9:16',
    bgMode: 'color',
    avgCutSec: 1.35,
    speed: 1.2,
    speedCurve: 'bullet',
    transitions: ['flash-white', 'zoom-in', 'spin'],
    transitionDuration: 0.25,
    animIn: 'zoom-in',
    motionPresets: ['zoom-in', 'zoom-out', 'pan-left'],
    effect: 'zoom-pulse',
    effectIntensity: 52,
    color: {
      ...DEFAULT_COLOR_SETTINGS,
      preset: 'moody',
      intensity: 88,
      contrast: 26,
      highlights: -8,
      shadows: 6,
      liftR: -8,
      liftG: 2,
      liftB: 16,
      gainR: 12,
      gainG: 2,
      gainB: -6,
      sharpness: 34,
      enhance: 40,
      vignette: 26,
    },
    suggestedBeat: 'pulse',
    beatVolume: 0.52,
    addWhooshOnCuts: true,
    autoCutSilence: false,
    captionTemplateId: 'fire-pop',
    generateAutoCaptions: false,
  },
  {
    id: 'trend_cinema_vlog',
    name: 'Aesthetic Cinematic Vlog',
    description: 'Soft Fuji film tones, smooth dissolves, gentle camera drift & cozy lofi beat.',
    category: 'trending',
    platform: 'YouTube',
    tags: ['Vlog', 'Film', 'Soft'],
    createdAt: 0,
    aspectRatio: '9:16',
    bgMode: 'blur',
    avgCutSec: 3.6,
    speed: 1,
    speedCurve: 'normal',
    transitions: ['dissolve', 'fade'],
    transitionDuration: 0.65,
    animIn: 'fade-in',
    motionPresets: ['drift-up', 'zoom-in', 'pan-left'],
    effect: 'grain',
    effectIntensity: 24,
    color: {
      ...DEFAULT_COLOR_SETTINGS,
      preset: 'fuji',
      intensity: 85,
      highlights: -10,
      shadows: 12,
      fade: 12,
      temperature: 6,
      vibrance: 14,
      grain: 14,
      enhance: 24,
      vignette: 12,
    },
    suggestedBeat: 'lofi-beat',
    beatVolume: 0.3,
    addWhooshOnCuts: false,
    autoCutSilence: false,
    captionTemplateId: 'minimal-shadow',
    generateAutoCaptions: false,
  },
  {
    id: 'trend_luxury_ad',
    name: 'Luxury Dark Product Ad',
    description: 'High-contrast moody black & gold grade, cinema bars, slow hero motion & ambient.',
    category: 'trending',
    platform: 'FB Ad',
    tags: ['Luxury', 'Product', 'Cinema'],
    createdAt: 0,
    aspectRatio: '9:16',
    bgMode: 'color',
    avgCutSec: 2.8,
    speed: 0.82,
    speedCurve: 'hero',
    transitions: ['fade', 'zoom-out', 'dissolve'],
    transitionDuration: 0.6,
    animIn: 'fade-in',
    motionPresets: ['zoom-in', 'drift-up', 'zoom-out'],
    effect: 'cinema-bars',
    effectIntensity: 72,
    color: {
      ...DEFAULT_COLOR_SETTINGS,
      preset: 'golden',
      intensity: 76,
      exposure: -6,
      contrast: 22,
      highlights: -4,
      gainR: 16,
      gainG: 10,
      gainB: -8,
      liftR: -4,
      liftG: -2,
      liftB: 4,
      sharpness: 30,
      enhance: 46,
      vignette: 32,
    },
    suggestedBeat: 'ambient',
    beatVolume: 0.34,
    addWhooshOnCuts: false,
    autoCutSilence: false,
    captionTemplateId: 'serif-doc',
    generateAutoCaptions: false,
  },
  {
    id: 'trend_urdu_poetry',
    name: 'Urdu Poetry & Quote Reel',
    description: 'Warm nostalgic film glow, soft grain, calm ambient music & Nastaliq RTL typography.',
    category: 'trending',
    platform: 'IG Reels',
    tags: ['Urdu', 'Poetry', 'RTL'],
    createdAt: 0,
    aspectRatio: '9:16',
    bgMode: 'blur',
    avgCutSec: 4.0,
    speed: 0.88,
    speedCurve: 'hero',
    transitions: ['fade', 'dissolve'],
    transitionDuration: 0.75,
    animIn: 'fade-in',
    motionPresets: ['drift-up', 'zoom-in'],
    effect: 'light-leak',
    effectIntensity: 32,
    color: {
      ...DEFAULT_COLOR_SETTINGS,
      preset: 'kodak',
      intensity: 82,
      temperature: 14,
      fade: 16,
      shadows: 8,
      grain: 18,
      vignette: 24,
      vibrance: 10,
    },
    suggestedBeat: 'ambient',
    beatVolume: 0.32,
    addWhooshOnCuts: false,
    autoCutSilence: false,
    captionTemplateId: 'urdu-nastaliq',
    generateAutoCaptions: true,
  },
  {
    id: 'trend_talking_head',
    name: 'Talking-Head Creator',
    description: 'Tight silence-cut pacing, natural crisp skin tones & punchy yellow/neon subtitles.',
    category: 'trending',
    platform: 'YouTube',
    tags: ['Creator', 'Podcast', 'Captions'],
    createdAt: 0,
    aspectRatio: '9:16',
    bgMode: 'blur',
    avgCutSec: 2.6,
    speed: 1.04,
    speedCurve: 'normal',
    transitions: ['none', 'zoom-in'],
    transitionDuration: 0.25,
    animIn: 'none',
    motionPresets: ['zoom-in', 'none'],
    effect: 'none',
    effectIntensity: 0,
    color: {
      ...DEFAULT_COLOR_SETTINGS,
      preset: 'original',
      intensity: 100,
      exposure: 4,
      contrast: 10,
      highlights: -6,
      shadows: 10,
      vibrance: 14,
      enhance: 38,
      sharpness: 24,
      denoise: 16,
    },
    suggestedBeat: 'lofi-beat',
    beatVolume: 0.16,
    addWhooshOnCuts: false,
    autoCutSilence: true,
    captionTemplateId: 'yellow-cinema',
    generateAutoCaptions: true,
  },
  {
    id: 'trend_ugc_story',
    name: 'UGC Review / Story',
    description: 'Authentic bright look, clean white-card captions & snappy social rhythm.',
    category: 'trending',
    platform: 'TikTok',
    tags: ['UGC', 'Clean', 'Bright'],
    createdAt: 0,
    aspectRatio: '9:16',
    bgMode: 'blur',
    avgCutSec: 2.4,
    speed: 1.05,
    speedCurve: 'normal',
    transitions: ['fade', 'slide-left'],
    transitionDuration: 0.3,
    animIn: 'pop',
    motionPresets: ['zoom-in', 'pan-right'],
    effect: 'none',
    effectIntensity: 0,
    color: {
      ...DEFAULT_COLOR_SETTINGS,
      preset: 'warm',
      intensity: 62,
      exposure: 8,
      contrast: 8,
      vibrance: 18,
      enhance: 36,
      sharpness: 22,
    },
    suggestedBeat: 'lofi-beat',
    beatVolume: 0.24,
    addWhooshOnCuts: false,
    autoCutSilence: true,
    captionTemplateId: 'white-card',
    generateAutoCaptions: true,
  },
];

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

/**
 * Turns any saved Reference Style or Trending Social Design into an executable
 * timeline edit plan — immediately (even offline!) and faithfully slicing clips
 * to match the exact reference cut pacing.
 */
export function buildStyleEditPlanFromPreset(
  preset: StylePreset,
  clips: OfflineClipMeta[],
  requestedRatio: 'auto' | AspectRatio,
  copyParts: CopyPartId[] = ['cuts', 'color', 'transitions', 'motion', 'music', 'captions'],
  customNote = ''
): OfflineAutoEditPlan {
  const has = (p: CopyPartId) => copyParts.includes(p);
  const isUrdu = RTL_REGEX.test(customNote) || preset.captionTemplateId.startsWith('urdu-');
  const ratio: AspectRatio = requestedRatio !== 'auto' ? requestedRatio : preset.aspectRatio || '9:16';

  const useCuts = has('cuts');
  const useColor = has('color');
  const useTrans = has('transitions');
  const useMotion = has('motion');
  const useMusic = has('music');
  const useCaps = has('captions');

  const speed = useCuts ? Math.max(0.5, Math.min(2.2, preset.speed || 1)) : 1;
  const targetCut = useCuts ? Math.max(1.0, Math.min(6.5, preset.avgCutSec || 2.8)) : 99;
  const transitions: TransitionType[] =
    useTrans && preset.transitions.length > 0 ? preset.transitions : ['none'];
  const motions: MotionKeyframePreset[] =
    useMotion && preset.motionPresets.length > 0 ? preset.motionPresets : ['none'];

  const clipEdits: OfflineAutoEditPlan['clipEdits'] = [];
  let editCounter = 0;

  clips.forEach((clip, clipIdx) => {
    const srcDur = clip.kind === 'video' ? Math.max(1, clip.duration) : Math.min(4.2, Math.max(2.0, targetCut));
    const maxSegments = clip.kind === 'video' && useCuts ? Math.min(4, Math.max(1, Math.round(srcDur / (targetCut * speed)))) : 1;

    if (maxSegments <= 1) {
      const dur = clip.kind === 'video' ? Math.max(0.8, srcDur / speed) : Math.max(1.8, Math.min(4.5, targetCut === 99 ? 3.5 : targetCut));
      clipEdits.push({
        clipIndex: clipIdx,
        trimStart: 0,
        duration: Number(dur.toFixed(2)),
        speed,
        speedCurve: useCuts ? preset.speedCurve : 'normal',
        cropScale: 1,
        rotationDeg: 0,
        flipH: false,
        transitionIn: editCounter === 0 ? (useTrans ? 'fade' : 'none') : transitions[editCounter % transitions.length],
        transitionDuration: useTrans ? preset.transitionDuration : 0.35,
        animIn: editCounter === 0 && useMotion ? preset.animIn : 'none',
        motionPreset: motions[editCounter % motions.length],
        effect: useMotion ? preset.effect : 'none',
        effectIntensity: useMotion ? preset.effectIntensity : 0,
        ...(useColor ? preset.color : DEFAULT_COLOR_SETTINGS),
      });
      editCounter++;
    } else {
      // Slice long clip into evenly distributed dynamic segments matching reference pacing
      const segSrcLen = Math.min(srcDur / maxSegments, targetCut * speed * 1.15);
      for (let s = 0; s < maxSegments; s++) {
        const trimStart = Math.max(
          0,
          Math.min(srcDur - 0.8, (s / maxSegments) * srcDur)
        );
        const dur = Math.max(0.9, segSrcLen / speed);
        clipEdits.push({
          clipIndex: clipIdx,
          trimStart: Number(trimStart.toFixed(2)),
          duration: Number(dur.toFixed(2)),
          speed,
          speedCurve: preset.speedCurve,
          cropScale: s % 2 === 1 && useMotion ? 1.08 : 1,
          rotationDeg: 0,
          flipH: false,
          transitionIn: editCounter === 0 ? 'fade' : transitions[editCounter % transitions.length],
          transitionDuration: useTrans ? preset.transitionDuration : 0.3,
          animIn: editCounter === 0 && useMotion ? preset.animIn : 'none',
          motionPreset: motions[editCounter % motions.length],
          effect: useMotion ? preset.effect : 'none',
          effectIntensity: useMotion ? preset.effectIntensity : 0,
          ...(useColor ? preset.color : DEFAULT_COLOR_SETTINGS),
        });
        editCounter++;
      }
    }
  });

  const firstDur = clipEdits[0]?.duration ?? 2.4;
  const textOverlays: OfflineAutoEditPlan['textOverlays'] = useCaps
    ? [
        {
          text: isUrdu ? preset.name : preset.platform === 'FB Ad' ? 'DON’T MISS THIS' : preset.name.toUpperCase(),
          startTime: 0.15,
          duration: Math.min(2.4, Math.max(1.2, firstDur)),
          y: 0.24,
          templateId: preset.captionTemplateId || (isUrdu ? 'urdu-nastaliq' : 'bold-impact'),
          animation: 'pop',
          fontSize: ratio === '16:9' ? 60 : 54,
        },
      ]
    : [];

  const copiedLabels = ALL_COPY_PARTS.filter((p) => copyParts.includes(p.id))
    .map((p) => p.label)
    .join(', ');

  const rawStylePlan: OfflineAutoEditPlan = {
    projectTitle: preset.name,
    aspectRatio: ratio,
    bgMode: preset.bgMode || 'blur',
    reasoningSummary: isUrdu
      ? `"${preset.name}" اسٹائل (${copiedLabels}) آپ کی ویڈیو پر کامیابی سے لاگو کر دیا گیا ہے۔`
      : `Applied "${preset.name}" style (${copiedLabels}) — ${preset.avgCutSec.toFixed(1)}s pacing, grade, transitions & beat ready to fine-tune.`,
    suggestedBeat: useMusic ? preset.suggestedBeat : 'none',
    beatVolume: useMusic ? preset.beatVolume : 0,
    addWhooshOnCuts: useMusic && preset.addWhooshOnCuts && clipEdits.length > 1,
    autoCutSilence: useCuts && preset.autoCutSilence,
    generateAutoCaptions: useCaps && preset.generateAutoCaptions,
    clipEdits,
    textOverlays,
    source: 'offline',
  };

  const constraints = parsePromptConstraints(customNote);
  return enforceConstraintsOnPlan(
    rawStylePlan as unknown as Record<string, unknown>,
    constraints
  ) as unknown as OfflineAutoEditPlan;
}
