export type CloudEditingPresetId =
  | 'cinematic'
  | 'motivational'
  | 'documentary'
  | 'podcast'
  | 'reels'
  | 'youtube'
  | 'travel'
  | 'commercial'
  | 'educational'
  | 'gaming';

export type CloudOutputRatio = 'auto' | '9:16' | '16:9' | '1:1' | '4:5';
export type CloudOutputResolution = '480p' | '720p' | '1080p';
export type CloudMusicMood = 'none' | 'cinematic' | 'motivational' | 'lofi' | 'ambient' | 'upbeat';
export type CloudTransitionStyle = 'none' | 'fade' | 'dissolve' | 'wipeleft' | 'zoomin' | 'flash';
export type CloudSubtitleStyleId =
  | 'bold-white'
  | 'yellow-cinema'
  | 'teal-pop'
  | 'clean-box'
  | 'minimal-doc'
  | 'neon-gaming'
  | 'urdu-nastaliq';

export interface CloudColorGrade {
  presetName: string;
  brightness: number; // -0.3 .. 0.3
  contrast: number; // 0.6 .. 1.6
  saturation: number; // 0.0 .. 1.8
  gamma: number; // 0.6 .. 1.6
  temperature: number; // -0.3 .. 0.3 (positive = warmer)
  shadowsTint: 'neutral' | 'cool' | 'warm' | 'teal';
  highlightsTint: 'neutral' | 'warm' | 'gold' | 'cool';
  vignette: number; // 0 .. 0.7
  sharpness: number; // 0 .. 1.5
  fade: number; // 0 .. 0.25
}

export interface CloudEditingPreset {
  id: CloudEditingPresetId;
  name: string;
  shortLabel: string;
  description: string;
  platformHint: string;
  defaultRatio: Exclude<CloudOutputRatio, 'auto'>;
  avgCutSec: number;
  hookDurationSec: number;
  removeSilence: boolean;
  dynamicZoom: boolean;
  zoomAmount: number; // 0 .. 0.14
  transition: CloudTransitionStyle;
  transitionDuration: number; // 0.15 .. 0.6
  musicMood: CloudMusicMood;
  musicVolume: number; // 0 .. 0.45
  sfxOnCuts: boolean;
  subtitleStyle: CloudSubtitleStyleId;
  enableCaptions: boolean;
  colorGrade: CloudColorGrade;
  introEnabled: boolean;
  outroEnabled: boolean;
  speedBase: number;
}

export const CLOUD_EDITING_PRESETS: CloudEditingPreset[] = [
  {
    id: 'cinematic',
    name: 'Cinematic',
    shortLabel: 'Cinema',
    description: 'Teal-orange film look, slow deliberate pacing, vignette, smooth dissolves & atmospheric score.',
    platformHint: 'YouTube / Film',
    defaultRatio: '16:9',
    avgCutSec: 3.4,
    hookDurationSec: 2.5,
    removeSilence: true,
    dynamicZoom: true,
    zoomAmount: 0.06,
    transition: 'dissolve',
    transitionDuration: 0.45,
    musicMood: 'cinematic',
    musicVolume: 0.22,
    sfxOnCuts: false,
    subtitleStyle: 'minimal-doc',
    enableCaptions: true,
    colorGrade: {
      presetName: 'Teal & Orange Film',
      brightness: -0.02,
      contrast: 1.18,
      saturation: 1.08,
      gamma: 0.96,
      temperature: 0.04,
      shadowsTint: 'teal',
      highlightsTint: 'warm',
      vignette: 0.38,
      sharpness: 0.55,
      fade: 0.04,
    },
    introEnabled: true,
    outroEnabled: true,
    speedBase: 1,
  },
  {
    id: 'motivational',
    name: 'Motivational',
    shortLabel: 'Motivation',
    description: 'Punchy rhythm cuts, dramatic contrast, rising inspirational beat, bold subtitles & hook opening.',
    platformHint: 'Reels / Shorts',
    defaultRatio: '9:16',
    avgCutSec: 2.0,
    hookDurationSec: 2.2,
    removeSilence: true,
    dynamicZoom: true,
    zoomAmount: 0.1,
    transition: 'zoomin',
    transitionDuration: 0.3,
    musicMood: 'motivational',
    musicVolume: 0.26,
    sfxOnCuts: true,
    subtitleStyle: 'yellow-cinema',
    enableCaptions: true,
    colorGrade: {
      presetName: 'Dramatic Gold',
      brightness: -0.03,
      contrast: 1.24,
      saturation: 1.12,
      gamma: 0.94,
      temperature: 0.06,
      shadowsTint: 'cool',
      highlightsTint: 'gold',
      vignette: 0.42,
      sharpness: 0.7,
      fade: 0.02,
    },
    introEnabled: true,
    outroEnabled: true,
    speedBase: 1.03,
  },
  {
    id: 'documentary',
    name: 'Documentary',
    shortLabel: 'Docu',
    description: 'Balanced natural tones, crisp voice clarity, thoughtful shot pacing & clean readable subtitles.',
    platformHint: 'YouTube / Story',
    defaultRatio: '16:9',
    avgCutSec: 4.2,
    hookDurationSec: 3.0,
    removeSilence: true,
    dynamicZoom: true,
    zoomAmount: 0.05,
    transition: 'fade',
    transitionDuration: 0.5,
    musicMood: 'ambient',
    musicVolume: 0.16,
    sfxOnCuts: false,
    subtitleStyle: 'minimal-doc',
    enableCaptions: true,
    colorGrade: {
      presetName: 'Editorial Natural',
      brightness: 0.0,
      contrast: 1.1,
      saturation: 0.9,
      gamma: 1.0,
      temperature: 0.01,
      shadowsTint: 'cool',
      highlightsTint: 'neutral',
      vignette: 0.22,
      sharpness: 0.5,
      fade: 0.05,
    },
    introEnabled: true,
    outroEnabled: false,
    speedBase: 1,
  },
  {
    id: 'podcast',
    name: 'Podcast',
    shortLabel: 'Podcast',
    description: 'Tight silence cutting, studio voice leveling, subtle punch-in zooms & high-contrast captions.',
    platformHint: 'Clips / Reels',
    defaultRatio: '9:16',
    avgCutSec: 3.2,
    hookDurationSec: 2.5,
    removeSilence: true,
    dynamicZoom: true,
    zoomAmount: 0.08,
    transition: 'none',
    transitionDuration: 0,
    musicMood: 'lofi',
    musicVolume: 0.08,
    sfxOnCuts: false,
    subtitleStyle: 'teal-pop',
    enableCaptions: true,
    colorGrade: {
      presetName: 'Studio Clean',
      brightness: 0.02,
      contrast: 1.08,
      saturation: 1.06,
      gamma: 1.02,
      temperature: 0.02,
      shadowsTint: 'neutral',
      highlightsTint: 'neutral',
      vignette: 0.12,
      sharpness: 0.45,
      fade: 0,
    },
    introEnabled: false,
    outroEnabled: false,
    speedBase: 1.02,
  },
  {
    id: 'reels',
    name: 'Social Media Reels',
    shortLabel: 'Reels',
    description: 'High-retention vertical 9:16 cuts, instant 3s hook, energetic beat, whooshes & bold pop captions.',
    platformHint: 'IG / TikTok',
    defaultRatio: '9:16',
    avgCutSec: 1.8,
    hookDurationSec: 1.8,
    removeSilence: true,
    dynamicZoom: true,
    zoomAmount: 0.11,
    transition: 'flash',
    transitionDuration: 0.25,
    musicMood: 'upbeat',
    musicVolume: 0.24,
    sfxOnCuts: true,
    subtitleStyle: 'bold-white',
    enableCaptions: true,
    colorGrade: {
      presetName: 'Vibrant Social',
      brightness: 0.03,
      contrast: 1.16,
      saturation: 1.24,
      gamma: 1.02,
      temperature: 0.03,
      shadowsTint: 'teal',
      highlightsTint: 'warm',
      vignette: 0.16,
      sharpness: 0.72,
      fade: 0,
    },
    introEnabled: true,
    outroEnabled: true,
    speedBase: 1.08,
  },
  {
    id: 'youtube',
    name: 'YouTube Professional',
    shortLabel: 'YouTube',
    description: 'Sharp 16:9 broadcast look, silence-trimmed pacing, smooth crossfades & balanced background bed.',
    platformHint: 'YouTube 16:9',
    defaultRatio: '16:9',
    avgCutSec: 3.5,
    hookDurationSec: 3.0,
    removeSilence: true,
    dynamicZoom: true,
    zoomAmount: 0.06,
    transition: 'dissolve',
    transitionDuration: 0.35,
    musicMood: 'lofi',
    musicVolume: 0.14,
    sfxOnCuts: true,
    subtitleStyle: 'clean-box',
    enableCaptions: true,
    colorGrade: {
      presetName: 'Crisp Broadcast',
      brightness: 0.02,
      contrast: 1.12,
      saturation: 1.12,
      gamma: 1.01,
      temperature: 0.01,
      shadowsTint: 'neutral',
      highlightsTint: 'warm',
      vignette: 0.1,
      sharpness: 0.65,
      fade: 0,
    },
    introEnabled: true,
    outroEnabled: true,
    speedBase: 1,
  },
  {
    id: 'travel',
    name: 'Travel Vlog',
    shortLabel: 'Travel',
    description: 'Warm sunlit Kodak tones, flowing cross-dissolves, gentle motion zoom & cozy lofi soundtrack.',
    platformHint: 'Vlog / IG',
    defaultRatio: '16:9',
    avgCutSec: 2.8,
    hookDurationSec: 2.2,
    removeSilence: false,
    dynamicZoom: true,
    zoomAmount: 0.07,
    transition: 'dissolve',
    transitionDuration: 0.45,
    musicMood: 'lofi',
    musicVolume: 0.25,
    sfxOnCuts: false,
    subtitleStyle: 'minimal-doc',
    enableCaptions: false,
    colorGrade: {
      presetName: 'Golden Travel Film',
      brightness: 0.03,
      contrast: 1.12,
      saturation: 1.22,
      gamma: 1.04,
      temperature: 0.12,
      shadowsTint: 'warm',
      highlightsTint: 'gold',
      vignette: 0.2,
      sharpness: 0.55,
      fade: 0.06,
    },
    introEnabled: true,
    outroEnabled: true,
    speedBase: 1,
  },
  {
    id: 'commercial',
    name: 'Commercial Advertisement',
    shortLabel: 'Ad / Promo',
    description: 'High-converting hook -> value -> CTA pacing, ultra-crisp product color pop, upbeat bed & punchy titles.',
    platformHint: 'FB / IG Ads',
    defaultRatio: '9:16',
    avgCutSec: 1.9,
    hookDurationSec: 2.0,
    removeSilence: true,
    dynamicZoom: true,
    zoomAmount: 0.09,
    transition: 'wipeleft',
    transitionDuration: 0.28,
    musicMood: 'upbeat',
    musicVolume: 0.24,
    sfxOnCuts: true,
    subtitleStyle: 'bold-white',
    enableCaptions: true,
    colorGrade: {
      presetName: 'Commercial Crisp',
      brightness: 0.04,
      contrast: 1.18,
      saturation: 1.25,
      gamma: 1.02,
      temperature: 0.02,
      shadowsTint: 'neutral',
      highlightsTint: 'neutral',
      vignette: 0.08,
      sharpness: 0.85,
      fade: 0,
    },
    introEnabled: true,
    outroEnabled: true,
    speedBase: 1.06,
  },
  {
    id: 'educational',
    name: 'Educational Video',
    shortLabel: 'Edu',
    description: 'Clear distraction-free editing, speech pause removal, bright neutral look & ultra-legible boxed captions.',
    platformHint: 'Course / YT',
    defaultRatio: '16:9',
    avgCutSec: 4.0,
    hookDurationSec: 2.5,
    removeSilence: true,
    dynamicZoom: false,
    zoomAmount: 0.0,
    transition: 'fade',
    transitionDuration: 0.28,
    musicMood: 'ambient',
    musicVolume: 0.1,
    sfxOnCuts: false,
    subtitleStyle: 'clean-box',
    enableCaptions: true,
    colorGrade: {
      presetName: 'Clean Studio',
      brightness: 0.03,
      contrast: 1.06,
      saturation: 1.04,
      gamma: 1.03,
      temperature: 0.0,
      shadowsTint: 'neutral',
      highlightsTint: 'neutral',
      vignette: 0.0,
      sharpness: 0.55,
      fade: 0,
    },
    introEnabled: true,
    outroEnabled: true,
    speedBase: 1.03,
  },
  {
    id: 'gaming',
    name: 'Gaming Highlights',
    shortLabel: 'Gaming',
    description: 'Fast highlight cuts, high-contrast cyber color grade, punchy zoom impacts & energetic music.',
    platformHint: 'TikTok / YT',
    defaultRatio: '9:16',
    avgCutSec: 1.5,
    hookDurationSec: 1.6,
    removeSilence: true,
    dynamicZoom: true,
    zoomAmount: 0.12,
    transition: 'flash',
    transitionDuration: 0.2,
    musicMood: 'upbeat',
    musicVolume: 0.3,
    sfxOnCuts: true,
    subtitleStyle: 'neon-gaming',
    enableCaptions: true,
    colorGrade: {
      presetName: 'Cyber Neon',
      brightness: 0.0,
      contrast: 1.24,
      saturation: 1.38,
      gamma: 0.98,
      temperature: -0.08,
      shadowsTint: 'teal',
      highlightsTint: 'cool',
      vignette: 0.24,
      sharpness: 0.9,
      fade: 0,
    },
    introEnabled: true,
    outroEnabled: true,
    speedBase: 1.12,
  },
];

export interface CloudVideoMeta {
  assetId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  codec: string;
  orientation: 'portrait' | 'landscape' | 'square';
  thumbnailDataUrl?: string;
  isVfr?: boolean;
  rFps?: number;
  avgFps?: number;
  proxyUrl?: string;
}

export interface CloudSilenceInterval {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface CloudSubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
  speaker?: string;
}

export interface CloudVideoAnalysis {
  summary: string;
  emotionalTone: string;
  qualityAssessment: string;
  sceneChangesSec: number[];
  silences: CloudSilenceInterval[];
  keyMoments: Array<{ timeSec: number; label: string; score: number }>;
  transcript: CloudSubtitleCue[];
  detectedLanguage: string;
  recommendedStyle: CloudEditingPresetId;
  aiModel: string;
}

export interface CloudEDLSegment {
  id: string;
  sourceStartSec: number;
  sourceEndSec: number;
  speed: number;
  zoomMode: 'none' | 'in' | 'out' | 'punch';
  zoomAmount: number; // 0 .. 0.16
  transitionIn: CloudTransitionStyle;
  transitionDuration: number;
  reason?: string;
}

export interface CloudEDL {
  version: number;
  title: string;
  summary: string;
  aspectRatio: Exclude<CloudOutputRatio, 'auto'>;
  resolution: CloudOutputResolution;
  bgBlurPad: boolean;
  segments: CloudEDLSegment[];
  colorGrade: CloudColorGrade;
  musicMood: CloudMusicMood;
  musicVolume: number;
  sfxOnCuts: boolean;
  muteOriginalAudio: boolean;
  enhanceAudio: boolean;
  enableCaptions: boolean;
  subtitleStyle: CloudSubtitleStyleId;
  subtitles: CloudSubtitleCue[];
  introTitle: string;
  introDurationSec: number;
  outroText: string;
  outroDurationSec: number;
  appliedRules: string[];
  qualityPreset?: 'fast' | 'balanced' | 'high';
}

export type CloudJobStatus =
  | 'queued'
  | 'probing'
  | 'analyzing'
  | 'transcribing'
  | 'planning'
  | 'rendering'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface CloudJobLogEntry {
  at: number;
  stage: CloudJobStatus;
  message: string;
}

export interface CloudJobSnapshot {
  jobId: string;
  assetId: string;
  version: number;
  status: CloudJobStatus;
  progress: number; // 0 .. 100
  stageMessage: string;
  prompt: string;
  presetId: CloudEditingPresetId;
  aspectRatio: CloudOutputRatio;
  resolution: CloudOutputResolution;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
  processingMs?: number;
  analysisMs?: number;
  renderMs?: number;
  cacheHit?: boolean;
  singlePassRender?: boolean;
  renderSpeed?: string;
  error?: string;
  originalMeta: CloudVideoMeta;
  outputMeta?: {
    durationSec: number;
    width: number;
    height: number;
    fps: number;
    sizeBytes: number;
    codec: string;
  };
  analysis?: CloudVideoAnalysis;
  edl?: CloudEDL;
  history: Array<{ version: number; instruction: string; summary: string; at: number }>;
  originalUrl: string;
  outputUrl?: string;
  downloadUrl?: string;
  logs: CloudJobLogEntry[];
}

export interface CloudCapabilities {
  ffmpegAvailable: boolean;
  ffmpegVersion: string;
  ffprobeAvailable: boolean;
  libassAvailable: boolean;
  urduFontAvailable: boolean;
  hwAccelEncoder?: string | null;
  geminiConfigured: boolean;
  storageProvider: 'local-persistent' | 'gcs';
  gcsConfigured: boolean;
  gcsBucket?: string;
  maxUploadBytes: number;
  chunkSizeBytes: number;
  activeJobs: number;
}
