import {
  DEFAULT_COLOR_SETTINGS,
  type AspectRatio,
  type ClipAnimation,
  type ColorSettings,
  type FilterPreset,
  type MotionKeyframePreset,
  type SpeedCurvePreset,
  type TransitionType,
  type VideoEffectType,
} from '../types/editor';
import { analyzeFrameAutoGradeLocal } from './autoGrade';
import type { MotionBgStyle } from './motionSceneRenderer';
import { enforceConstraintsOnPlan, parsePromptConstraints } from './promptConstraints';

export interface OfflineClipMeta {
  index: number;
  name: string;
  kind: 'video' | 'image';
  duration: number;
  width: number;
  height: number;
}

export interface OfflineAutoEditPlan {
  projectTitle: string;
  aspectRatio: AspectRatio;
  bgMode: 'color' | 'blur';
  reasoningSummary: string;
  suggestedBeat: 'ambient' | 'lofi-beat' | 'pulse' | 'none';
  beatVolume: number;
  addWhooshOnCuts: boolean;
  autoCutSilence: boolean;
  generateAutoCaptions: boolean;
  clipEdits: Array<{
    clipIndex: number;
    trimStart: number;
    duration: number;
    speed: number;
    speedCurve: SpeedCurvePreset;
    cropScale: number;
    rotationDeg: number;
    flipH: boolean;
    transitionIn: TransitionType;
    transitionDuration: number;
    animIn: ClipAnimation;
    motionPreset: MotionKeyframePreset;
    effect: VideoEffectType;
    effectIntensity: number;
    muted?: boolean;
  } & Partial<ColorSettings>>;
  textOverlays: Array<{
    text: string;
    startTime: number;
    duration: number;
    y: number;
    templateId: string;
    animation: 'pop' | 'slide-up' | 'fade';
    fontSize: number;
  }>;
  source: 'offline';
}

export interface OfflinePhotoEditPlan {
  summary: string;
  aspectRatio: 'free' | '1:1' | '4:5' | '16:9' | '9:16';
  zoom: number;
  rotateDeg: number;
  flipH: boolean;
  overlayText: string;
  overlayColor: string;
  overlayFont: string;
  primaryLook: Partial<ColorSettings>;
  alternatives: Array<{ name: string; colorPatch: Partial<ColorSettings> }>;
  source: 'offline';
}

export interface OfflineTextToVideoPlan {
  projectTitle: string;
  summary: string;
  suggestedBeat: 'ambient' | 'lofi-beat' | 'pulse';
  beatVolume: number;
  addWhooshOnCuts: boolean;
  colorPreset: FilterPreset;
  scenes: Array<{
    headline: string;
    subtext: string;
    duration: number;
    bgStyle: MotionBgStyle;
    primaryColor: string;
    secondaryColor: string;
    accentColor: string;
    textColor: string;
    transitionIn: TransitionType;
    motionPreset: MotionKeyframePreset;
    effect: VideoEffectType;
    captionTemplateId: string;
  }>;
  source: 'offline';
}

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

function hasAny(text: string, words: string[]): boolean {
  const lower = text.toLowerCase();
  return words.some((w) => lower.includes(w.toLowerCase()));
}

function detectRequestedRatio(
  prompt: string,
  requested: 'auto' | AspectRatio,
  clips: OfflineClipMeta[]
): AspectRatio {
  if (requested !== 'auto') return requested;
  if (hasAny(prompt, ['16:9', 'youtube', 'landscape', 'wide', 'یوٹیوب'])) return '16:9';
  if (hasAny(prompt, ['1:1', 'square', 'مربع'])) return '1:1';
  if (hasAny(prompt, ['4:5', 'instagram', 'post', 'انسٹاگرام'])) return '4:5';
  if (hasAny(prompt, ['9:16', 'reel', 'tiktok', 'short', 'story', 'ٹک ٹاک', 'ریل', 'شارٹ'])) {
    return '9:16';
  }
  const first = clips[0];
  if (first && first.width > first.height) return '16:9';
  return '9:16';
}

function detectMoodColorPatch(
  prompt: string,
  basePatch: Partial<ColorSettings>
): { patch: Partial<ColorSettings>; label: string } {
  if (hasAny(prompt, ['noir', 'black and white', 'b&w', 'monochrome', 'بلیک اینڈ وائٹ'])) {
    return {
      label: 'B&W Noir',
      patch: { ...basePatch, preset: 'noir', intensity: 95, contrast: 20, grain: 16, vignette: 24 },
    };
  }
  if (hasAny(prompt, ['teal', 'orange', 'hollywood', 'blockbuster'])) {
    return {
      label: 'Teal & Orange',
      patch: {
        ...basePatch,
        preset: 'teal-orange',
        intensity: 85,
        liftR: -10,
        liftG: 4,
        liftB: 16,
        gainR: 16,
        gainG: 5,
        gainB: -10,
        contrast: 16,
        vignette: 18,
      },
    };
  }
  if (hasAny(prompt, ['golden', 'warm', 'sunset', 'سنہری', 'گرم', 'دھوپ'])) {
    return {
      label: 'Golden Warm',
      patch: {
        ...basePatch,
        preset: 'golden',
        intensity: 80,
        temperature: 18,
        highlights: -6,
        shadows: 10,
        gainR: 14,
        gainG: 6,
        gainB: -8,
        vibrance: 18,
      },
    };
  }
  if (hasAny(prompt, ['moody', 'dark', 'dramatic', 'night', 'ڈارک', 'موڈی', 'رات'])) {
    return {
      label: 'Moody Cinema',
      patch: {
        ...basePatch,
        preset: 'moody',
        intensity: 80,
        contrast: 18,
        exposure: -6,
        liftR: -8,
        liftG: 2,
        liftB: 12,
        vignette: 28,
        grain: 12,
      },
    };
  }
  if (hasAny(prompt, ['vintage', 'retro', 'film', 'old', 'ونٹیج', 'فلم', 'پرانا'])) {
    return {
      label: 'Vintage Kodak',
      patch: {
        ...basePatch,
        preset: 'kodak',
        intensity: 85,
        fade: 16,
        temperature: 12,
        grain: 22,
        vignette: 20,
      },
    };
  }
  if (hasAny(prompt, ['cyber', 'neon', 'tech', 'gaming', 'نیون', 'گیمنگ', 'ٹیک'])) {
    return {
      label: 'Neon Cyber',
      patch: {
        ...basePatch,
        preset: 'cyber',
        intensity: 80,
        contrast: 18,
        vibrance: 24,
        liftR: -6,
        liftG: 4,
        liftB: 16,
      },
    };
  }
  if (hasAny(prompt, ['vivid', 'bright', 'pop', 'vibrant', 'رنگین', 'روشن', 'پاپ'])) {
    return {
      label: 'Vibrant Pop',
      patch: {
        ...basePatch,
        preset: 'vivid',
        intensity: 78,
        vibrance: 28,
        saturation: 10,
        enhance: 38,
        sharpness: 24,
      },
    };
  }
  if (hasAny(prompt, ['enhance', '4k', 'hd', 'crisp', 'clear', 'clean', 'صاف', 'کوالٹی', 'انہانس'])) {
    return {
      label: 'HD Crisp Enhance',
      patch: {
        ...basePatch,
        preset: 'crisp',
        intensity: 75,
        enhance: 58,
        sharpness: 40,
        hdClarity: 32,
        denoise: 22,
      },
    };
  }
  return {
    label: 'Cinematic Balanced',
    patch: {
      ...basePatch,
      preset: 'cinematic',
      intensity: 72,
      enhance: 34,
      sharpness: 20,
      hdClarity: 16,
      vignette: 12,
    },
  };
}

/**
 * Generates a real offline Video Auto-Edit plan using local pixel histogram analysis
 * (via analyzeFrameAutoGradeLocal) and multilingual Urdu/Hindi/English prompt rules.
 */
export function buildOfflineVideoEditPlan(
  prompt: string,
  requestedRatio: 'auto' | AspectRatio,
  clips: OfflineClipMeta[],
  sampleImage?: HTMLImageElement | HTMLCanvasElement | null
): OfflineAutoEditPlan {
  const isUrdu = RTL_REGEX.test(prompt);
  const ratio = detectRequestedRatio(prompt, requestedRatio, clips);

  let baseColor: Partial<ColorSettings> = { ...DEFAULT_COLOR_SETTINGS };
  if (sampleImage) {
    try {
      const localGrade = analyzeFrameAutoGradeLocal(sampleImage);
      baseColor = { ...baseColor, ...(localGrade.recommendations[0]?.colorPatch || {}) };
    } catch {
      // keep safe default color settings
    }
  }

  const constraints = parsePromptConstraints(prompt);
  const mood = detectMoodColorPatch(prompt, baseColor);
  const isFast = hasAny(prompt, ['fast', 'viral', 'tiktok', 'energetic', 'hype', 'تیز', 'وائرل']) && !constraints.forceSpeed;
  const isSlow = hasAny(prompt, ['slow', 'calm', 'chill', 'emotional', 'poet', 'سلو', 'پرسکون', 'شاعری']);
  const cutSilence =
    constraints.forceAutoCutSilence ||
    (!constraints.forceNoSilenceCut && hasAny(prompt, ['silence', 'pause', 'dead', 'خاموشی']));
  const noMusic = constraints.forbidMusic || hasAny(prompt, ['silent']);
  const wantsBars = constraints.forceCinemaBars || (!constraints.forbidEffects && hasAny(prompt, ['cinema', 'movie', 'bars', 'سنیما', 'مووی']));
  const wantsGrain = constraints.forceGrain || (!constraints.forbidEffects && hasAny(prompt, ['grain', 'vintage', 'film', 'ونٹیج', 'فلم']));

  const speed = constraints.forceSpeed ?? (isFast ? 1.15 : isSlow ? 0.85 : 1);
  const speedCurve: SpeedCurvePreset = constraints.forceSpeed === 1 ? 'normal' : isFast ? 'montage' : isSlow ? 'hero' : 'normal';
  const transitions: TransitionType[] = constraints.forbidTransitions
    ? ['none']
    : isFast
      ? ['zoom-in', 'flash-white', 'slide-left', 'wipe-right']
      : ['fade', 'dissolve', 'zoom-in', 'zoom-out'];
  const motions: MotionKeyframePreset[] = constraints.forbidEffects
    ? ['none']
    : isFast
      ? ['zoom-in', 'pan-left', 'zoom-out', 'pan-right']
      : ['drift-up', 'zoom-in', 'zoom-out', 'pan-left'];

  const clipEdits = clips.map((clip, i) => {
    const maxDur =
      clip.kind === 'video' ? Math.max(0.8, clip.duration / speed) : isFast ? 2.6 : 4;
    const duration = isFast && clip.kind === 'video' && !constraints.forceNoSilenceCut ? Math.min(maxDur, 6) : maxDur;
    return {
      clipIndex: i,
      trimStart: 0,
      duration: Number(duration.toFixed(2)),
      speed,
      speedCurve,
      cropScale: 1,
      rotationDeg: 0,
      flipH: constraints.forceFlipH,
      transitionIn: constraints.forbidTransitions
        ? ('none' as TransitionType)
        : i === 0
          ? 'fade'
          : transitions[i % transitions.length],
      transitionDuration: constraints.forbidTransitions ? 0 : isFast ? 0.35 : 0.55,
      animIn: constraints.forbidEffects
        ? ('none' as ClipAnimation)
        : ((i === 0 ? (isFast ? 'pop' : 'fade-in') : 'none') as ClipAnimation),
      motionPreset: motions[i % motions.length],
      effect: (constraints.forbidEffects
        ? 'none'
        : wantsBars
          ? 'cinema-bars'
          : wantsGrain
            ? 'grain'
            : 'none') as VideoEffectType,
      effectIntensity: constraints.forbidEffects ? 0 : wantsBars ? 65 : wantsGrain ? 38 : 0,
      ...mood.patch,
    };
  });

  // Never add title/caption overlays if user explicitly forbade captions or text!
  const positiveTextAsk =
    hasAny(prompt, ['add title', 'add hook', 'add text', 'with title', 'ٹائٹل لگا', 'لکھیں', 'ہک ٹیکسٹ']);
  const wantsTitle =
    !constraints.forbidCaptions &&
    !constraints.forbidText &&
    (positiveTextAsk || prompt.trim().split(/\s+/).length <= 8);

  const textOverlays: OfflineAutoEditPlan['textOverlays'] = wantsTitle
    ? [
        {
          text: isUrdu ? 'پروفیشنل ایڈٹ' : 'WATCH THIS',
          startTime: 0.2,
          duration: Math.min(2.6, clipEdits[0]?.duration ?? 2.4),
          y: 0.26,
          templateId: isUrdu ? 'urdu-nastaliq' : 'bold-impact',
          animation: isFast ? 'pop' : 'slide-up',
          fontSize: ratio === '16:9' ? 62 : 56,
        },
      ]
    : [];

  const summary = isUrdu
    ? `آف لائن سمارٹ ایڈٹ مکمل: ${constraints.naturalColor ? 'اصل رنگ' : mood.label}${constraints.forbidCaptions ? '، کیپشن بند' : ''}${noMusic ? '، میوزک بند' : '، میوزک'}۔ تمام ہدایات پر عمل کر دیا گیا ہے۔`
    : `Offline Smart Edit applied: ${constraints.naturalColor ? 'Original Color' : mood.label}${constraints.forbidCaptions ? ', captions removed' : ''}${noMusic ? ', no music' : ', beat added'}${cutSilence ? ', silence cutting' : ''} — offline & instant.`;

  const basePlan: OfflineAutoEditPlan = {
    projectTitle: isUrdu ? 'آف لائن سمارٹ ایڈٹ' : `${constraints.naturalColor ? 'Clean' : mood.label} Edit`,
    aspectRatio: ratio,
    bgMode: ratio === '9:16' ? 'blur' : 'color',
    reasoningSummary: summary,
    suggestedBeat: noMusic ? 'none' : isFast ? 'pulse' : isSlow ? 'ambient' : 'lofi-beat',
    beatVolume: noMusic ? 0 : isFast ? 0.42 : 0.32,
    addWhooshOnCuts: !noMusic && !constraints.forbidWhoosh && clips.length > 1,
    autoCutSilence: cutSilence,
    generateAutoCaptions: constraints.forceCaptions,
    clipEdits,
    textOverlays,
    source: 'offline',
  };

  return enforceConstraintsOnPlan(
    basePlan as unknown as Record<string, unknown>,
    constraints
  ) as unknown as OfflineAutoEditPlan;
}

/**
 * Real on-device Offline Photo Edit plan using pixel histogram stats + prompt keywords.
 */
export function buildOfflinePhotoEditPlan(
  img: HTMLImageElement,
  prompt: string
): OfflinePhotoEditPlan {
  const isUrdu = RTL_REGEX.test(prompt);
  const analysis = analyzeFrameAutoGradeLocal(img);
  const basePatch = analysis.recommendations[0]?.colorPatch || {};
  const mood = detectMoodColorPatch(prompt, basePatch);

  let aspectRatio: OfflinePhotoEditPlan['aspectRatio'] = 'free';
  if (hasAny(prompt, ['4:5', 'instagram', 'insta', 'انسٹاگرام'])) aspectRatio = '4:5';
  else if (hasAny(prompt, ['9:16', 'reel', 'story', 'tiktok', 'ریل'])) aspectRatio = '9:16';
  else if (hasAny(prompt, ['1:1', 'square', 'dp', 'profile'])) aspectRatio = '1:1';
  else if (hasAny(prompt, ['16:9', 'youtube', 'thumbnail', 'تھمب نیل'])) aspectRatio = '16:9';

  const zoom = hasAny(prompt, ['zoom', 'close', 'portrait', 'زوم']) ? 1.18 : 1;
  const flipH = hasAny(prompt, ['flip', 'mirror', 'پلٹیں']);

  const alt1 = analysis.recommendations[1]?.colorPatch || {
    preset: 'teal-orange',
    intensity: 80,
    contrast: 16,
    enhance: 30,
    sharpness: 24,
  };
  const alt2 = analysis.recommendations[2]?.colorPatch || {
    preset: 'golden',
    intensity: 75,
    temperature: 14,
    vibrance: 20,
    enhance: 26,
    sharpness: 20,
  };

  return {
    summary: isUrdu
      ? `آف لائن فوٹو اینالائسس (${analysis.lightingLabel}): ${mood.label} کلر گریڈنگ اور HD انہانس لاگو کر دیا گیا ہے۔`
      : `Offline Photo Analysis (${analysis.lightingLabel}): Applied ${mood.label} grade, lighting balance & HD enhancement locally.`,
    aspectRatio,
    zoom,
    rotateDeg: 0,
    flipH,
    overlayText: '',
    overlayColor: '#FFFFFF',
    overlayFont: isUrdu ? 'Noto Nastaliq Urdu' : 'Plus Jakarta Sans',
    primaryLook: mood.patch,
    alternatives: [
      { name: analysis.recommendations[1]?.name || 'Cinema Alt', colorPatch: alt1 },
      { name: analysis.recommendations[2]?.name || 'Golden Pop', colorPatch: alt2 },
    ],
    source: 'offline',
  };
}

const STYLE_PALETTES: Record<
  string,
  {
    primary: string;
    secondary: string;
    accent: string;
    text: string;
    bgStyles: MotionBgStyle[];
    beat: 'ambient' | 'lofi-beat' | 'pulse';
    preset: FilterPreset;
  }
> = {
  cinema: {
    primary: '#081018',
    secondary: '#162938',
    accent: '#00C2B8',
    text: '#FFFFFF',
    bgStyles: ['aurora', 'rays', 'particles', 'waves'],
    beat: 'ambient',
    preset: 'cinematic',
  },
  sunset: {
    primary: '#1E0D14',
    secondary: '#5B2333',
    accent: '#FF9A44',
    text: '#FFF4E0',
    bgStyles: ['bokeh', 'rays', 'waves', 'particles'],
    beat: 'lofi-beat',
    preset: 'golden',
  },
  neon: {
    primary: '#07091A',
    secondary: '#1C1440',
    accent: '#00E5FF',
    text: '#FFFFFF',
    bgStyles: ['grid', 'particles', 'rays', 'aurora'],
    beat: 'pulse',
    preset: 'cyber',
  },
  editorial: {
    primary: '#111317',
    secondary: '#262A34',
    accent: '#E2E8F0',
    text: '#FFFFFF',
    bgStyles: ['waves', 'rays', 'aurora', 'bokeh'],
    beat: 'lofi-beat',
    preset: 'matte',
  },
  gold: {
    primary: '#120E06',
    secondary: '#30220A',
    accent: '#F5C451',
    text: '#FFF4CC',
    bgStyles: ['particles', 'bokeh', 'rays', 'aurora'],
    beat: 'ambient',
    preset: 'kodak',
  },
  vibrant: {
    primary: '#140B29',
    secondary: '#3D155F',
    accent: '#FF5D8F',
    text: '#FFFFFF',
    bgStyles: ['aurora', 'particles', 'waves', 'grid'],
    beat: 'pulse',
    preset: 'vivid',
  },
};

function splitPromptIntoScenes(prompt: string, targetCount: number): string[] {
  const cleaned = prompt
    .replace(/\r/g, '\n')
    .split(/[\n.!؟۔,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);

  if (cleaned.length >= 3) {
    return cleaned.slice(0, targetCount);
  }

  const words = prompt.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 4) {
    const isUrdu = RTL_REGEX.test(prompt);
    return isUrdu
      ? [prompt.trim(), 'ہر دن ایک نیا موقع', 'مسلسل محنت جاری رکھیں', 'کامیابی آپ کے قریب ہے']
      : [prompt.trim(), 'Stay Focused Every Day', 'Keep Moving Forward', 'Your Moment Starts Now'];
  }

  const chunkSize = Math.max(2, Math.ceil(words.length / targetCount));
  const chunks: string[] = [];
  for (let i = 0; i < words.length && chunks.length < targetCount; i += chunkSize) {
    chunks.push(words.slice(i, i + chunkSize).join(' '));
  }
  return chunks.length > 0 ? chunks : [prompt.trim()];
}

/**
 * Generates an animated multi-scene motion reel storyboard completely offline
 * (zero network required) in Urdu, Hindi, or English.
 */
export function buildOfflineTextToVideoPlan(
  prompt: string,
  totalDurationSec: number,
  visualStyle: string
): OfflineTextToVideoPlan {
  const isUrdu = RTL_REGEX.test(prompt);
  const pal = STYLE_PALETTES[visualStyle] || STYLE_PALETTES.cinema;
  const targetScenes = totalDurationSec <= 12 ? 3 : totalDurationSec <= 20 ? 4 : 5;
  const parts = splitPromptIntoScenes(prompt, targetScenes);
  const perSceneDur = Math.max(
    2.4,
    Math.min(6.5, Number((totalDurationSec / parts.length).toFixed(2)))
  );

  const transitions: TransitionType[] = ['fade', 'dissolve', 'zoom-in', 'slide-left', 'zoom-out'];
  const motions: MotionKeyframePreset[] = ['zoom-in', 'drift-up', 'pan-left', 'zoom-out', 'pan-right'];

  const scenes = parts.map((line, i) => {
    const words = line.split(/\s+/);
    const headline = words.slice(0, Math.min(4, words.length)).join(' ');
    const subtext = words.length > 4 ? words.slice(4, 11).join(' ') : '';
    return {
      headline,
      subtext,
      duration: perSceneDur,
      bgStyle: pal.bgStyles[i % pal.bgStyles.length],
      primaryColor: pal.primary,
      secondaryColor: pal.secondary,
      accentColor: pal.accent,
      textColor: pal.text,
      transitionIn: i === 0 ? 'fade' : transitions[i % transitions.length],
      motionPreset: motions[i % motions.length],
      effect: (i === 0 ? 'light-leak' : i % 2 === 1 ? 'grain' : 'none') as VideoEffectType,
      captionTemplateId: isUrdu ? 'urdu-nastaliq' : 'bold-impact',
    };
  });

  return {
    projectTitle: isUrdu ? 'آف لائن موشن ریل' : 'Offline Motion Reel',
    summary: isUrdu
      ? `آف لائن موشن گرافک ریل کے ${scenes.length} سینز تیار کر کے میوزک اور ٹرانزیشنز کے ساتھ ایڈیٹر میں کھولے جا رہے ہیں۔`
      : `Built ${scenes.length} animated motion scenes locally offline with transitions, typography, and beat.`,
    suggestedBeat: pal.beat,
    beatVolume: 0.36,
    addWhooshOnCuts: true,
    colorPreset: pal.preset,
    scenes,
    source: 'offline',
  };
}
