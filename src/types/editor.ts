export type AspectRatio = '9:16' | '16:9' | '1:1' | '4:5' | '3:4' | '21:9';

export type FilterPreset =
  | 'original'
  | 'cinematic'
  | 'warm'
  | 'cool'
  | 'vintage'
  | 'noir'
  | 'vivid'
  | 'faded'
  | 'moody'
  | 'golden'
  | 'cyber'
  | 'matte'
  | 'teal-orange'
  | 'kodak'
  | 'fuji'
  | 'crisp';

export type TransitionType =
  | 'none'
  | 'fade'
  | 'dissolve'
  | 'slide-left'
  | 'slide-right'
  | 'zoom-in'
  | 'zoom-out'
  | 'wipe-right'
  | 'spin'
  | 'flash-white';

export type VideoEffectType =
  | 'none'
  | 'blur'
  | 'glitch'
  | 'vhs'
  | 'shake'
  | 'grain'
  | 'light-leak'
  | 'flash'
  | 'zoom-pulse'
  | 'cinema-bars';

export type MaskType =
  | 'none'
  | 'circle'
  | 'rounded'
  | 'split-h'
  | 'split-v'
  | 'diamond';

export type BlendModeType =
  | 'source-over'
  | 'screen'
  | 'multiply'
  | 'overlay'
  | 'lighten'
  | 'darken';

export type ClipAnimation =
  | 'none'
  | 'fade-in'
  | 'zoom-in'
  | 'slide-up'
  | 'slide-left'
  | 'spin-in'
  | 'pop';

export type TextAnimation =
  | 'none'
  | 'fade'
  | 'pop'
  | 'slide-up'
  | 'typewriter'
  | 'bounce'
  | 'karaoke'
  | 'word-pop';

export type SpeedCurvePreset = 'normal' | 'montage' | 'hero' | 'bullet';

export type MotionKeyframePreset =
  | 'none'
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-left'
  | 'pan-right'
  | 'drift-up';

export interface ColorSettings {
  preset: FilterPreset;
  intensity: number; // 0 to 100
  brightness: number; // -50 to 50
  contrast: number; // -50 to 50
  saturation: number; // -100 to 100
  vibrance: number; // -100 to 100
  exposure: number; // -50 to 50
  highlights: number; // -50 to 50
  shadows: number; // -50 to 50
  whites: number; // -50 to 50
  blacks: number; // -50 to 50
  temperature: number; // -50 to 50
  tint: number; // -50 to 50
  fade: number; // 0 to 100
  blur: number; // 0 to 15
  vignette: number; // 0 to 100
  grain: number; // 0 to 100
  // Pro 3-way Color Grading Wheels (Lift = Shadows, Gamma = Midtones, Gain = Highlights)
  liftR: number; // -40 to 40
  liftG: number; // -40 to 40
  liftB: number; // -40 to 40
  gammaR: number; // -40 to 40
  gammaG: number; // -40 to 40
  gammaB: number; // -40 to 40
  gainR: number; // -40 to 40
  gainG: number; // -40 to 40
  gainB: number; // -40 to 40
  // Wink-style Video Quality Enhancer
  enhance: number; // 0 to 100 (auto contrast + rich color + crispness)
  sharpness: number; // 0 to 100 (3x3 unsharp mask convolution)
  hdClarity: number; // 0 to 100 (local micro-contrast detail)
  denoise: number; // 0 to 100 (soft edge-preserving smoothing)
}

export interface MediaAsset {
  id: string;
  name: string;
  kind: 'video' | 'image' | 'audio';
  mimeType: string;
  duration: number;
  width?: number;
  height?: number;
  thumbnailDataUrl?: string;
  waveform?: number[];
  createdAt: number;
}

export interface TimelineClip {
  id: string;
  mediaId: string;
  kind: 'video' | 'image';
  trackIndex: number; // 0 = Main V1, 1 = Overlay V2 (PIP)
  name: string;
  startTime: number;
  duration: number;
  trimStart: number;
  sourceDuration: number;
  speed: number; // 0.25 to 4
  speedCurve: SpeedCurvePreset;
  volume: number; // 0 to 2
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
  opacity: number; // 0 to 1
  cropScale: number; // 1 to 3
  panX: number; // -0.6 to 0.6
  panY: number; // -0.6 to 0.6
  rotationDeg: number; // -180 to 180
  flipH: boolean;
  flipV: boolean;
  color: ColorSettings;
  effect: VideoEffectType;
  effectIntensity: number; // 0 to 100
  transitionIn: TransitionType;
  transitionDuration: number; // 0.2 to 1.5
  animIn: ClipAnimation;
  animDuration: number; // 0.2 to 1.5
  motionPreset?: MotionKeyframePreset;
  mask: MaskType;
  blendMode: BlendModeType;
  chromaKey: boolean;
  chromaColor: string;
  chromaThreshold: number; // 10 to 120
}

export interface AudioTrackClip {
  id: string;
  mediaId: string;
  trackIndex: number; // 0 = Music/SFX A1, 1 = Voiceover A2
  name: string;
  startTime: number;
  duration: number;
  trimStart: number;
  sourceDuration: number;
  speed: number;
  volume: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
  waveform?: number[];
}

export interface TextOverlay {
  id: string;
  text: string;
  startTime: number;
  duration: number;
  x: number;
  y: number;
  fontFamily: string;
  fontSize: number;
  color: string;
  bgColor: string;
  bgOpacity: number;
  bgRadius?: number;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  outline: boolean;
  strokeColor?: string;
  strokeWidth?: number;
  shadow: boolean;
  glowColor?: string;
  glowBlur?: number;
  highlightColor?: string;
  uppercase?: boolean;
  letterSpacing: number;
  lineHeight?: number;
  rotationDeg: number;
  animation: TextAnimation;
  templateId?: string;
  isCaption?: boolean;
  isSticker?: boolean;
}

export interface TrackStates {
  videoLocked: boolean;
  videoHidden: boolean;
  overlayLocked: boolean;
  overlayHidden: boolean;
  textLocked: boolean;
  textHidden: boolean;
  audio1Muted: boolean;
  audio1Locked: boolean;
  audio2Muted: boolean;
  audio2Locked: boolean;
}

export interface VideoProject {
  id: string;
  title: string;
  aspectRatio: AspectRatio;
  bgMode: 'color' | 'blur';
  bgColor: string;
  bgBlurAmount: number;
  thumbnailDataUrl?: string;
  updatedAt: number;
  createdAt: number;
  mediaAssets: MediaAsset[];
  clips: TimelineClip[];
  audioClips: AudioTrackClip[];
  textOverlays: TextOverlay[];
  trackStates: TrackStates;
}

export const DEFAULT_COLOR_SETTINGS: ColorSettings = {
  preset: 'original',
  intensity: 100,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  vibrance: 0,
  exposure: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  fade: 0,
  blur: 0,
  vignette: 0,
  grain: 0,
  liftR: 0,
  liftG: 0,
  liftB: 0,
  gammaR: 0,
  gammaG: 0,
  gammaB: 0,
  gainR: 0,
  gainG: 0,
  gainB: 0,
  enhance: 0,
  sharpness: 0,
  hdClarity: 0,
  denoise: 0,
};

export const DEFAULT_TRACK_STATES: TrackStates = {
  videoLocked: false,
  videoHidden: false,
  overlayLocked: false,
  overlayHidden: false,
  textLocked: false,
  textHidden: false,
  audio1Muted: false,
  audio1Locked: false,
  audio2Muted: false,
  audio2Locked: false,
};

export function createDefaultClip(params: {
  id: string;
  mediaId: string;
  kind: 'video' | 'image';
  trackIndex: number;
  name: string;
  startTime: number;
  duration: number;
  sourceDuration: number;
}): TimelineClip {
  return {
    id: params.id,
    mediaId: params.mediaId,
    kind: params.kind,
    trackIndex: params.trackIndex,
    name: params.name,
    startTime: params.startTime,
    duration: params.duration,
    trimStart: 0,
    sourceDuration: params.sourceDuration,
    speed: 1,
    speedCurve: 'normal',
    volume: 1,
    muted: params.kind === 'image',
    fadeIn: 0,
    fadeOut: 0,
    opacity: 1,
    cropScale: 1,
    panX: 0,
    panY: 0,
    rotationDeg: 0,
    flipH: false,
    flipV: false,
    color: { ...DEFAULT_COLOR_SETTINGS },
    effect: 'none',
    effectIntensity: 75,
    transitionIn: 'none',
    transitionDuration: 0.5,
    animIn: 'none',
    animDuration: 0.5,
    motionPreset: 'none',
    mask: 'none',
    blendMode: 'source-over',
    chromaKey: false,
    chromaColor: '#00c853',
    chromaThreshold: 60,
  };
}

export function createDefaultTextOverlay(params: {
  id: string;
  text: string;
  startTime: number;
  duration?: number;
  isCaption?: boolean;
  isSticker?: boolean;
  fontSize?: number;
  y?: number;
}): TextOverlay {
  return {
    id: params.id,
    text: params.text,
    startTime: params.startTime,
    duration: params.duration ?? 3,
    x: 0.5,
    y: params.y ?? (params.isCaption ? 0.82 : params.isSticker ? 0.45 : 0.72),
    fontFamily: 'Plus Jakarta Sans',
    fontSize: params.fontSize ?? (params.isSticker ? 110 : params.isCaption ? 48 : 56),
    color: '#FFFFFF',
    bgColor: '#000000',
    bgOpacity: params.isSticker ? 0 : params.isCaption ? 0.72 : 0.45,
    bgRadius: 14,
    bold: !params.isSticker,
    italic: false,
    align: 'center',
    outline: !params.isSticker,
    strokeColor: '#000000',
    strokeWidth: params.isCaption ? 6 : 5,
    shadow: !params.isSticker,
    glowColor: '#00C2B8',
    glowBlur: 0,
    highlightColor: '#FFE54C',
    uppercase: false,
    letterSpacing: 0,
    lineHeight: 1.28,
    rotationDeg: 0,
    animation: params.isCaption ? 'karaoke' : 'pop',
    templateId: params.isCaption ? 'classic-sub' : undefined,
    isCaption: params.isCaption,
    isSticker: params.isSticker,
  };
}

export function createEmptyProject(title = 'Untitled Project', aspectRatio: AspectRatio = '9:16'): VideoProject {
  const now = Date.now();
  return {
    id: `proj_${now}_${Math.random().toString(36).slice(2, 7)}`,
    title,
    aspectRatio,
    bgMode: 'color',
    bgColor: '#000000',
    bgBlurAmount: 18,
    createdAt: now,
    updatedAt: now,
    mediaAssets: [],
    clips: [],
    audioClips: [],
    textOverlays: [],
    trackStates: { ...DEFAULT_TRACK_STATES },
  };
}

/**
 * Ensures older saved IndexedDB projects have all newly added CapCut/Pro properties.
 */
export function normalizeProject(raw: VideoProject): VideoProject {
  return {
    ...raw,
    bgMode: raw.bgMode ?? 'color',
    bgColor: raw.bgColor ?? '#000000',
    bgBlurAmount: raw.bgBlurAmount ?? 18,
    trackStates: { ...DEFAULT_TRACK_STATES, ...(raw.trackStates ?? {}) },
    clips: (raw.clips ?? []).map((c) => ({
      ...c,
      speedCurve: c.speedCurve ?? 'normal',
      color: { ...DEFAULT_COLOR_SETTINGS, ...(c.color ?? {}) },
      effect: c.effect ?? 'none',
      effectIntensity: c.effectIntensity ?? 75,
      transitionIn: c.transitionIn ?? 'none',
      transitionDuration: c.transitionDuration ?? 0.5,
      animIn: c.animIn ?? 'none',
      animDuration: c.animDuration ?? 0.5,
      motionPreset: c.motionPreset ?? 'none',
      mask: c.mask ?? 'none',
      blendMode: c.blendMode ?? 'source-over',
      chromaKey: c.chromaKey ?? false,
      chromaColor: c.chromaColor ?? '#00c853',
      chromaThreshold: c.chromaThreshold ?? 60,
    })),
    textOverlays: (raw.textOverlays ?? []).map((t) => ({
      ...t,
      shadow: t.shadow ?? true,
      bgRadius: t.bgRadius ?? 14,
      strokeColor: t.strokeColor ?? '#000000',
      strokeWidth: t.strokeWidth ?? (t.outline ? 6 : 0),
      glowColor: t.glowColor ?? '#00C2B8',
      glowBlur: t.glowBlur ?? 0,
      highlightColor: t.highlightColor ?? '#FFE54C',
      uppercase: t.uppercase ?? false,
      letterSpacing: t.letterSpacing ?? 0,
      lineHeight: t.lineHeight ?? 1.28,
      rotationDeg: t.rotationDeg ?? 0,
      isSticker: t.isSticker ?? false,
    })),
    audioClips: raw.audioClips ?? [],
    mediaAssets: raw.mediaAssets ?? [],
  };
}
