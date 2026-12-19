import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  Cloud,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Video,
  Wand2,
  WifiOff,
} from 'lucide-react';
import { enforceConstraintsOnPlan, parsePromptConstraints } from '../lib/promptConstraints';
import {
  DEFAULT_COLOR_SETTINGS,
  createDefaultClip,
  createDefaultTextOverlay,
  createEmptyProject,
  type AspectRatio,
  type AudioTrackClip,
  type ClipAnimation,
  type ColorSettings,
  type FilterPreset,
  type MediaAsset,
  type MotionKeyframePreset,
  type SpeedCurvePreset,
  type TextAnimation,
  type TextOverlay,
  type TimelineClip,
  type TransitionType,
  type VideoEffectType,
  type VideoProject,
} from '../types/editor';
import {
  downloadBlob,
  extractTimelineAudioWavBase64,
  formatDurationShort,
  probeAudioFile,
  probeImageFile,
  probeVideoFile,
} from '../lib/mediaUtils';
import { generateSoundPresetBlob } from '../lib/audioPresets';
import { detectSpeechSegments } from '../lib/audioFx';
import { CAPTION_TEMPLATES, applyCaptionTemplatePatch } from '../lib/captionTemplates';
import { extractVideoKeyframes, sanitizeColorPatch } from '../lib/autoGrade';
import {
  applyProGradeAndEnhance,
  buildCanvasFilterString,
} from '../lib/renderFrame';
import {
  renderMotionSceneBlob,
  type MotionBgStyle,
  type MotionSceneSpec,
} from '../lib/motionSceneRenderer';
import {
  buildOfflinePhotoEditPlan,
  buildOfflineTextToVideoPlan,
  buildOfflineVideoEditPlan,
} from '../lib/offlineAutoEdit';
import {
  TRENDING_STYLES,
  buildStyleEditPlanFromPreset,
  deleteStylePreset,
  loadSavedStyles,
  renameStylePreset,
  saveStylePreset,
  type CopyPartId,
  type StylePreset,
} from '../lib/stylePresets';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { saveMediaBlob } from '../lib/storage';
import { VoiceMicButton } from './VoiceMicButton';
import { CopyStyleStudio, type TargetClipItem } from './CopyStyleStudio';
import { CloudVideoStudio } from './CloudVideoStudio';

type StudioMode = 'cloud' | 'video' | 'copy-style' | 'photo' | 'text-to-video';
type PhotoAspect = 'free' | '1:1' | '4:5' | '16:9' | '9:16';

interface AIAutoEditViewProps {
  existingProjects: VideoProject[];
  onProjectCreated: (project: VideoProject) => Promise<void>;
  onSendImageToVideo?: (blob: Blob, name: string) => void;
  onBack: () => void;
}

interface PendingMediaItem {
  id: string;
  file: File;
  kind: 'video' | 'image';
  duration: number;
  width: number;
  height: number;
  thumbnailDataUrl: string;
}

interface PhotoLookOption {
  name: string;
  color: ColorSettings;
}

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

const VALID_RATIOS = new Set<AspectRatio>(['9:16', '16:9', '1:1', '4:5', '3:4', '21:9']);
const VALID_PHOTO_ASPECTS = new Set<PhotoAspect>(['free', '1:1', '4:5', '16:9', '9:16']);
const VALID_TRANSITIONS = new Set<TransitionType>([
  'none', 'fade', 'dissolve', 'slide-left', 'slide-right', 'zoom-in', 'zoom-out', 'wipe-right', 'spin', 'flash-white',
]);
const VALID_ANIMS = new Set<ClipAnimation>(['none', 'fade-in', 'zoom-in', 'slide-up', 'slide-left', 'spin-in', 'pop']);
const VALID_MOTIONS = new Set<MotionKeyframePreset>(['none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'drift-up']);
const VALID_EFFECTS = new Set<VideoEffectType>([
  'none', 'blur', 'glitch', 'vhs', 'shake', 'grain', 'light-leak', 'flash', 'zoom-pulse', 'cinema-bars',
]);
const VALID_CURVES = new Set<SpeedCurvePreset>(['normal', 'montage', 'hero', 'bullet']);
const VALID_TEXT_ANIMS = new Set<TextAnimation>([
  'none', 'fade', 'pop', 'slide-up', 'typewriter', 'bounce', 'karaoke', 'word-pop',
]);
const VALID_BEATS = new Set(['ambient', 'lofi-beat', 'pulse']);
const VALID_BG_STYLES = new Set<MotionBgStyle>([
  'aurora', 'bokeh', 'rays', 'waves', 'grid', 'particles',
]);

const VIDEO_PROMPT_CHIPS = [
  'Cinematic travel reel with warm color grade, smooth zooms & chill beat',
  'Fast viral TikTok hook with bold captions, cut silences & punchy look',
  'اردو وی لاگ کی طرح ایڈٹ کریں، آٹو کیپشنز اور پروفیشنل کلر گریڈنگ کے ساتھ',
  'Clean product promo with crisp HD enhance, slow motion & upbeat beat',
  'Moody dramatic edit with cinema bars, film grain & ambient music',
];

const PHOTO_PROMPT_CHIPS = [
  'Enhance portrait lighting, clear skin & crisp HD sharpness',
  'Warm golden hour cinematic Lightroom look with rich shadows',
  'Moody teal & orange movie grade with subtle vignette',
  'اس تصویر کو صاف اور فور کے ایچ ڈی کوالٹی میں بنائیں اور ہلکا سنیماٹک کلر دیں',
  'Crop for 4:5 Instagram post with vibrant editorial colors',
];

const T2V_PROMPT_CHIPS = [
  'Motivational morning reel about consistency, dark cinema vibe with punchy quotes',
  'سفر اور خوابوں پر خوبصورت اردو شاعری ریل، سنہری روشنی اور پرسکون میوزک کے ساتھ',
  'Modern tech product launch teaser with neon grid & crisp headlines',
  '3 simple fitness habits for busy creators, high energy reel',
  'Luxury perfume brand story with warm gold glow & elegant typography',
];

const T2V_STYLES = [
  { id: 'cinema', label: 'Cinema Dark' },
  { id: 'sunset', label: 'Warm Sunset' },
  { id: 'neon', label: 'Neon Tech' },
  { id: 'editorial', label: 'Editorial' },
  { id: 'gold', label: 'Royal Gold' },
  { id: 'vibrant', label: 'Vibrant Pop' },
];

function imageToCompactBase64(img: HTMLImageElement, maxDim = 768, quality = 0.8): string {
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const c = document.createElement('canvas');
  c.width = Math.max(16, Math.round((img.naturalWidth || 768) * scale));
  c.height = Math.max(16, Math.round((img.naturalHeight || 768) * scale));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  const dataUrl = c.toDataURL('image/jpeg', quality);
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

function hasPixelGrade(color: ColorSettings): boolean {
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

function appendTranscript(prev: string, text: string): string {
  const clean = text.trim();
  if (!clean) return prev;
  return prev.trim() ? `${prev.trim()} ${clean}` : clean;
}

export const AIAutoEditView: React.FC<AIAutoEditViewProps> = ({
  existingProjects,
  onProjectCreated,
  onSendImageToVideo,
  onBack,
}) => {
  const [mode, setMode] = useState<StudioMode>(typeof navigator !== 'undefined' && navigator.onLine ? 'cloud' : 'video');
  const isOnline = useOnlineStatus();
  const [preferOffline, setPreferOffline] = useState(false);
  const useOfflineEngine = !isOnline || preferOffline;

  // Shared status
  const [running, setRunning] = useState(false);
  const [statusStep, setStatusStep] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [summaryNote, setSummaryNote] = useState<string | null>(null);

  // Mode 1: Edit Video state
  const videoInputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<PendingMediaItem[]>([]);
  const [videoPrompt, setVideoPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'auto' | AspectRatio>('auto');
  const [probing, setProbing] = useState(false);

  // Saved reference styles & trending social designs
  const [savedStyles, setSavedStyles] = useState<StylePreset[]>(() => loadSavedStyles());
  const [selectedStyle, setSelectedStyle] = useState<StylePreset | null>(null);

  // Mode 2: Edit Photo state
  const photoInputRef = useRef<HTMLInputElement>(null);
  const photoCanvasRef = useRef<HTMLCanvasElement>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoImg, setPhotoImg] = useState<HTMLImageElement | null>(null);
  const [photoName, setPhotoName] = useState('ai-photo');
  const [photoPrompt, setPhotoPrompt] = useState('');
  const [photoLooks, setPhotoLooks] = useState<PhotoLookOption[]>([]);
  const [selectedLookIdx, setSelectedLookIdx] = useState(0);
  const [photoAspect, setPhotoAspect] = useState<PhotoAspect>('free');
  const [photoZoom, setPhotoZoom] = useState(1);
  const [photoRotate, setPhotoRotate] = useState(0);
  const [photoFlipH, setPhotoFlipH] = useState(false);
  const [photoOverlayText, setPhotoOverlayText] = useState('');
  const [photoOverlayColor, setPhotoOverlayColor] = useState('#FFFFFF');
  const [photoOverlayFont, setPhotoOverlayFont] = useState('Plus Jakarta Sans');
  const [showOriginalPhoto, setShowOriginalPhoto] = useState(false);

  // Mode 3: Text-to-Video state
  const [t2vPrompt, setT2vPrompt] = useState('');
  const [t2vFormat, setT2vFormat] = useState<'9:16' | '16:9' | '1:1' | '4:5'>('9:16');
  const [t2vDuration, setT2vDuration] = useState<10 | 16 | 25 | 30>(16);
  const [t2vStyle, setT2vStyle] = useState('cinema');

  // Render Photo Mode live before/after canvas
  useEffect(() => {
    const canvas = photoCanvasRef.current;
    if (!canvas || !photoImg) return;
    const activeLook = photoLooks[selectedLookIdx]?.color ?? DEFAULT_COLOR_SETTINGS;

    const maxEdge = 1440;
    let w = photoImg.naturalWidth;
    let h = photoImg.naturalHeight;
    if (!showOriginalPhoto) {
      if (photoAspect === '1:1') {
        w = 1080;
        h = 1080;
      } else if (photoAspect === '4:5') {
        w = 1080;
        h = 1350;
      } else if (photoAspect === '16:9') {
        w = 1280;
        h = 720;
      } else if (photoAspect === '9:16') {
        w = 720;
        h = 1280;
      } else {
        const s = Math.min(1, maxEdge / Math.max(w, h));
        w = Math.round(w * s);
        h = Math.round(h * s);
      }
    } else {
      const s = Math.min(1, maxEdge / Math.max(w, h));
      w = Math.round(w * s);
      h = Math.round(h * s);
    }

    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    if (showOriginalPhoto) {
      ctx.drawImage(photoImg, 0, 0, w, h);
      return;
    }

    ctx.save();
    ctx.filter = buildCanvasFilterString(activeLook);
    const scaleFit =
      photoAspect === 'free'
        ? Math.min(w / photoImg.naturalWidth, h / photoImg.naturalHeight)
        : Math.max(w / photoImg.naturalWidth, h / photoImg.naturalHeight);
    const drawW = photoImg.naturalWidth * scaleFit * photoZoom;
    const drawH = photoImg.naturalHeight * scaleFit * photoZoom;
    ctx.translate(w / 2, h / 2);
    ctx.rotate((photoRotate * Math.PI) / 180);
    ctx.scale(photoFlipH ? -1 : 1, 1);
    ctx.drawImage(photoImg, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (hasPixelGrade(activeLook)) {
      const graded = applyProGradeAndEnhance(canvas, w, h, activeLook, false, 0);
      ctx.drawImage(graded, 0, 0, w, h);
    }

    if ((activeLook.vignette || 0) > 0) {
      const vig = ctx.createRadialGradient(
        w / 2,
        h / 2,
        Math.min(w, h) * 0.28,
        w / 2,
        h / 2,
        Math.max(w, h) * 0.72
      );
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, `rgba(0,0,0,${(activeLook.vignette / 100) * 0.85})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
    }

    if (photoOverlayText.trim()) {
      ctx.save();
      const px = Math.round((56 * w) / 1080);
      const isRtl = RTL_REGEX.test(photoOverlayText);
      ctx.direction = isRtl ? 'rtl' : 'ltr';
      ctx.font = `700 ${px}px "${photoOverlayFont}", "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(2, px * 0.1);
      ctx.strokeStyle = 'rgba(0,0,0,0.82)';
      ctx.strokeText(photoOverlayText.trim(), w / 2, h * 0.8);
      ctx.fillStyle = photoOverlayColor;
      ctx.fillText(photoOverlayText.trim(), w / 2, h * 0.8);
      ctx.restore();
    }
  }, [
    photoImg,
    photoLooks,
    selectedLookIdx,
    photoAspect,
    photoZoom,
    photoRotate,
    photoFlipH,
    photoOverlayText,
    photoOverlayColor,
    photoOverlayFont,
    showOriginalPhoto,
  ]);

  const handleVideoFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setProbing(true);
    try {
      const added: PendingMediaItem[] = [];
      for (const file of Array.from(fileList)) {
        if (file.type.startsWith('video/')) {
          const meta = await probeVideoFile(file);
          added.push({
            id: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            file,
            kind: 'video',
            duration: meta.duration,
            width: meta.width,
            height: meta.height,
            thumbnailDataUrl: meta.thumbnailDataUrl,
          });
        } else if (file.type.startsWith('image/')) {
          const meta = await probeImageFile(file);
          added.push({
            id: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            file,
            kind: 'image',
            duration: 4,
            width: meta.width,
            height: meta.height,
            thumbnailDataUrl: meta.thumbnailDataUrl,
          });
        }
      }
      setItems((prev) => [...prev, ...added]);
    } catch {
      setError('Could not read one of the selected files. Try MP4, WebM, JPG, or PNG.');
    } finally {
      setProbing(false);
    }
  };

  const handlePhotoUpload = (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setSummaryNote(null);
    setPhotoFile(file);
    setPhotoName(file.name.replace(/\.[^/.]+$/, ''));
    setPhotoLooks([]);
    setSelectedLookIdx(0);
    setPhotoAspect('free');
    setPhotoZoom(1);
    setPhotoRotate(0);
    setPhotoFlipH(false);
    setPhotoOverlayText('');
    setShowOriginalPhoto(false);

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setPhotoImg(img);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setError('Could not load this image. Please try JPG, PNG, or WebP.');
    };
    img.src = url;
  };

  const attachAudioAndWhooshes = async (
    project: VideoProject,
    totalVideoDur: number,
    suggestedBeat: unknown,
    beatVolume: unknown,
    addWhooshOnCuts: unknown,
    cutTimes: number[]
  ) => {
    const audioClips: AudioTrackClip[] = [];
    if (typeof suggestedBeat === 'string' && VALID_BEATS.has(suggestedBeat)) {
      const beat = generateSoundPresetBlob(suggestedBeat);
      const beatMediaId = `med_beat_${Date.now()}`;
      await saveMediaBlob(beatMediaId, beat.blob);
      const meta = await probeAudioFile(beat.blob).catch(() => ({
        duration: beat.durationSec,
        waveform: [0.3, 0.7, 0.5, 0.9, 0.4, 0.8],
      }));
      project.mediaAssets.push({
        id: beatMediaId,
        name: beat.name,
        kind: 'audio',
        mimeType: 'audio/wav',
        duration: meta.duration,
        waveform: meta.waveform,
        createdAt: Date.now(),
      });

      const beatVol = Math.max(0.15, Math.min(0.85, Number(beatVolume) || 0.34));
      let aCursor = 0;
      let loopIdx = 0;
      while (aCursor < totalVideoDur - 0.1 && loopIdx < 16) {
        const segDur = Math.min(meta.duration, totalVideoDur - aCursor);
        audioClips.push({
          id: `aud_ai_beat_${Date.now()}_${loopIdx}`,
          mediaId: beatMediaId,
          trackIndex: 0,
          name: beat.name,
          startTime: Number(aCursor.toFixed(2)),
          duration: Number(segDur.toFixed(2)),
          trimStart: 0,
          sourceDuration: meta.duration,
          speed: 1,
          volume: beatVol,
          muted: false,
          fadeIn: loopIdx === 0 ? 0.5 : 0,
          fadeOut: aCursor + segDur >= totalVideoDur - 0.2 ? 0.8 : 0,
          waveform: meta.waveform,
        });
        aCursor += segDur;
        loopIdx++;
      }
    }

    if (addWhooshOnCuts && cutTimes.length > 0) {
      const whoosh = generateSoundPresetBlob('whoosh');
      const wId = `med_whoosh_${Date.now()}`;
      await saveMediaBlob(wId, whoosh.blob);
      const meta = await probeAudioFile(whoosh.blob).catch(() => ({
        duration: whoosh.durationSec,
        waveform: [0.2, 0.9, 0.4, 0.1],
      }));
      project.mediaAssets.push({
        id: wId,
        name: whoosh.name,
        kind: 'audio',
        mimeType: 'audio/wav',
        duration: meta.duration,
        waveform: meta.waveform,
        createdAt: Date.now(),
      });
      cutTimes.slice(0, 6).forEach((ct, i) => {
        audioClips.push({
          id: `aud_whoosh_${Date.now()}_${i}`,
          mediaId: wId,
          trackIndex: 1,
          name: 'Whoosh',
          startTime: Math.max(0, Number((ct - 0.25).toFixed(2))),
          duration: Number(meta.duration.toFixed(2)),
          trimStart: 0,
          sourceDuration: meta.duration,
          speed: 1,
          volume: 0.42,
          muted: false,
          fadeIn: 0,
          fadeOut: 0.1,
          waveform: meta.waveform,
        });
      });
    }
    project.audioClips = audioClips;
  };

  // MODE 1: Fast, high-accuracy AI Video Edit
  const handleRunAutoEdit = async (forceOffline = false) => {
    setError(null);
    setSummaryNote(null);
    if (items.length === 0) {
      setError('Please upload at least one video or photo first.');
      return;
    }
    if (!videoPrompt.trim() && !selectedStyle) {
      setError('Write or speak a command, or select a Saved/Trending style.');
      return;
    }

    const effectivePrompt =
      videoPrompt.trim() ||
      (selectedStyle
        ? `Apply the "${selectedStyle.name}" editing style faithfully: ${selectedStyle.description}`
        : '');

    const shouldUseOffline = forceOffline || useOfflineEngine;
    setRunning(true);
    try {
      const clipsMeta = items.map((it, index) => ({
        index,
        name: it.file.name,
        kind: it.kind,
        duration: Number(it.duration.toFixed(2)),
        width: it.width,
        height: it.height,
      }));

      let plan: Record<string, unknown>;
      if (shouldUseOffline) {
        setStatusStep(
          selectedStyle
            ? `Applying "${selectedStyle.name}" style locally...`
            : 'Analyzing video lighting & building instant edit...'
        );
        if (selectedStyle) {
          plan = buildStyleEditPlanFromPreset(
            selectedStyle,
            clipsMeta,
            aspectRatio,
            selectedStyle.copyParts || ['cuts', 'color', 'transitions', 'motion', 'music', 'captions'],
            effectivePrompt
          ) as unknown as Record<string, unknown>;
        } else {
          const thumbImg = await new Promise<HTMLImageElement | null>((resolve) => {
            const im = new Image();
            im.onload = () => resolve(im);
            im.onerror = () => resolve(null);
            im.src = items[0].thumbnailDataUrl;
          });
          plan = buildOfflineVideoEditPlan(
            effectivePrompt,
            aspectRatio,
            clipsMeta,
            thumbImg
          ) as unknown as Record<string, unknown>;
        }
      } else {
        setStatusStep('Scanning keyframes quickly in parallel...');
        const cappedItems = items.slice(0, 6);
        const perClipFrames = cappedItems.length <= 2 ? 2 : 1;
        const extractedLists = await Promise.all(
          cappedItems.map((it, clipIndex) =>
            extractVideoKeyframes(it.file, it.kind, perClipFrames)
              .then((frames) =>
                frames
                  .filter(Boolean)
                  .map((imageBase64) => ({ clipIndex, imageBase64 }))
              )
              .catch(() => [])
          )
        );
        const keyframes = extractedLists.flat().slice(0, 6);

        const compactStylePayload = selectedStyle
          ? {
              name: selectedStyle.name,
              platform: selectedStyle.platform,
              avgCutSec: selectedStyle.avgCutSec,
              speed: selectedStyle.speed,
              speedCurve: selectedStyle.speedCurve,
              transitions: selectedStyle.transitions,
              motionPresets: selectedStyle.motionPresets,
              effect: selectedStyle.effect,
              suggestedBeat: selectedStyle.suggestedBeat,
              captionTemplateId: selectedStyle.captionTemplateId,
              autoCutSilence: selectedStyle.autoCutSilence,
              color: selectedStyle.color,
            }
          : undefined;

        setStatusStep('Fast AI designing cuts, color grade & titles...');
        try {
          const res = await fetch('/api/ai/auto-edit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(38000),
            body: JSON.stringify({
              prompt: effectivePrompt,
              aspectRatio,
              clipsMeta,
              keyframes,
              selectedStyle: compactStylePayload,
            }),
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || 'AI Auto Edit failed.');
          }
          plan = data as Record<string, unknown>;
        } catch (netErr) {
          // Only auto-fallback when truly offline / network unreachable
          if (netErr instanceof TypeError && !navigator.onLine) {
            setStatusStep('No internet — switching to Offline Smart Edit...');
            if (selectedStyle) {
              plan = buildStyleEditPlanFromPreset(
                selectedStyle,
                clipsMeta,
                aspectRatio,
                selectedStyle.copyParts || ['cuts', 'color', 'transitions', 'motion', 'music', 'captions'],
                effectivePrompt
              ) as unknown as Record<string, unknown>;
            } else {
              const thumbImg = await new Promise<HTMLImageElement | null>((resolve) => {
                const im = new Image();
                im.onload = () => resolve(im);
                im.onerror = () => resolve(null);
                im.src = items[0].thumbnailDataUrl;
              });
              plan = buildOfflineVideoEditPlan(
                effectivePrompt,
                aspectRatio,
                clipsMeta,
                thumbImg
              ) as unknown as Record<string, unknown>;
            }
          } else if (netErr instanceof DOMException && netErr.name === 'TimeoutError') {
            throw new Error(
              'AI request took too long. Tap Retry or use Instant Offline Edit for 1-second results.'
            );
          } else {
            throw netErr;
          }
        }
      }

      const activeConstraints = parsePromptConstraints(effectivePrompt);
      plan = enforceConstraintsOnPlan(plan, activeConstraints);
      const appliedRules = Array.isArray(plan.appliedRules) ? (plan.appliedRules as string[]) : [];

      if (typeof plan.reasoningSummary === 'string' && plan.reasoningSummary.trim()) {
        const suffix = appliedRules.length > 0 ? ` [${appliedRules.join(' · ')}]` : '';
        setSummaryNote(`${plan.reasoningSummary.trim()}${suffix}`);
      } else if (appliedRules.length > 0) {
        setSummaryNote(appliedRules.join(' · '));
      }

      setStatusStep('Building timeline, 3-way wheels, framing & beat...');
      const chosenRatio: AspectRatio =
        aspectRatio !== 'auto'
          ? aspectRatio
          : VALID_RATIOS.has(plan.aspectRatio as AspectRatio)
            ? (plan.aspectRatio as AspectRatio)
            : items[0].width > items[0].height
              ? '16:9'
              : '9:16';

      const title =
        typeof plan.projectTitle === 'string' && plan.projectTitle.trim()
          ? plan.projectTitle.trim().slice(0, 60)
          : `AI Edit ${existingProjects.length + 1}`;

      const project = createEmptyProject(title, chosenRatio);
      project.bgMode = plan.bgMode === 'blur' ? 'blur' : 'color';
      project.thumbnailDataUrl = items[0].thumbnailDataUrl;

      const assets: MediaAsset[] = [];
      for (const it of items) {
        const mediaId = `med_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await saveMediaBlob(mediaId, it.file);
        assets.push({
          id: mediaId,
          name: it.file.name,
          kind: it.kind,
          mimeType: it.file.type || (it.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
          duration: it.duration,
          width: it.width,
          height: it.height,
          thumbnailDataUrl: it.thumbnailDataUrl,
          createdAt: Date.now(),
        });
      }
      project.mediaAssets = assets;

      const rawEdits = Array.isArray(plan.clipEdits) ? plan.clipEdits : [];
      const fallbackEdits = items.map((_, i) => ({
        clipIndex: i,
        trimStart: 0,
        duration: items[i].duration,
        speed: 1,
        preset: 'cinematic' as FilterPreset,
        transitionIn: (i === 0 ? 'fade' : 'dissolve') as TransitionType,
        motionPreset: 'zoom-in' as MotionKeyframePreset,
      }));
      const editsToApply = rawEdits.length > 0 ? rawEdits : fallbackEdits;

      let cursor = 0;
      const builtClips: TimelineClip[] = [];
      const cutTimes: number[] = [];

      const shouldCutSilence = Boolean(plan.autoCutSilence);
      if (shouldCutSilence) {
        setStatusStep('Trimming silent pauses automatically...');
      }

      for (let i = 0; i < editsToApply.length; i++) {
        const ed = editsToApply[i] as Record<string, unknown>;
        const idx = Math.max(0, Math.min(items.length - 1, Math.floor(Number(ed.clipIndex) || 0)));
        const item = items[idx];
        const asset = assets[idx];

        const speed = Math.max(0.5, Math.min(2.5, Number(ed.speed) || 1));
        const trimStart =
          item.kind === 'video'
            ? Math.max(0, Math.min(Math.max(0, item.duration - 0.5), Number(ed.trimStart) || 0))
            : 0;
        const maxAvailable =
          item.kind === 'video' ? Math.max(0.6, (item.duration - trimStart) / speed) : 12;
        const duration = Math.max(
          0.6,
          Math.min(maxAvailable, Number(ed.duration) || (item.kind === 'video' ? maxAvailable : 3.5))
        );

        const buildStyledClip = (
          segStart: number,
          segTrimStart: number,
          segDuration: number,
          segIdx: number
        ): TimelineClip => {
          const c = createDefaultClip({
            id: `clip_ai_${Date.now()}_${i}_${segIdx}`,
            mediaId: asset.id,
            kind: item.kind,
            trackIndex: 0,
            name: item.file.name.replace(/\.[^/.]+$/, ''),
            startTime: Number(segStart.toFixed(2)),
            duration: Number(segDuration.toFixed(2)),
            sourceDuration: item.kind === 'video' ? item.duration : 120,
          });
          c.trimStart = Number(segTrimStart.toFixed(2));
          c.speed = Number(speed.toFixed(2));
          c.speedCurve = VALID_CURVES.has(ed.speedCurve as SpeedCurvePreset)
            ? (ed.speedCurve as SpeedCurvePreset)
            : 'normal';
          if (Number.isFinite(Number(ed.cropScale))) {
            c.cropScale = Math.max(1, Math.min(2.2, Number(ed.cropScale)));
          }
          if (Number.isFinite(Number(ed.rotationDeg))) {
            c.rotationDeg = Math.max(-180, Math.min(180, Number(ed.rotationDeg)));
          }
          if (typeof ed.flipH === 'boolean') c.flipH = ed.flipH;
          c.transitionIn =
            segIdx === 0
              ? VALID_TRANSITIONS.has(ed.transitionIn as TransitionType)
                ? (ed.transitionIn as TransitionType)
                : i === 0
                  ? 'fade'
                  : 'dissolve'
              : 'none';
          c.transitionDuration =
            c.transitionIn === 'none' ? 0 : Math.max(0.25, Math.min(1.2, Number(ed.transitionDuration) || 0.45));
          c.animIn =
            segIdx === 0 && VALID_ANIMS.has(ed.animIn as ClipAnimation)
              ? (ed.animIn as ClipAnimation)
              : 'none';
          c.motionPreset = VALID_MOTIONS.has(ed.motionPreset as MotionKeyframePreset)
            ? (ed.motionPreset as MotionKeyframePreset)
            : 'none';
          c.effect = VALID_EFFECTS.has(ed.effect as VideoEffectType)
            ? (ed.effect as VideoEffectType)
            : 'none';
          c.effectIntensity = c.effect === 'none' ? 0 : Math.max(15, Math.min(100, Number(ed.effectIntensity) || 65));
          if (typeof ed.muted === 'boolean') c.muted = ed.muted;

          c.color = {
            ...c.color,
            ...sanitizeColorPatch(ed),
          };
          return c;
        };

        let appliedSilenceSegments = false;
        if (shouldCutSilence && item.kind === 'video') {
          try {
            const trimEnd = Math.min(item.duration, trimStart + duration * speed);
            const active = await detectSpeechSegments(item.file, trimStart, trimEnd, 0.48);
            if (active.length > 0 && active.length <= 12) {
              active.forEach((seg, segIdx) => {
                const segDur = Math.max(0.35, (seg.endSec - seg.startSec) / speed);
                if (builtClips.length > 0) cutTimes.push(Number(cursor.toFixed(2)));
                builtClips.push(buildStyledClip(cursor, seg.startSec, segDur, segIdx));
                cursor += segDur;
              });
              appliedSilenceSegments = true;
            }
          } catch {
            // Fall back to full segment cleanly
          }
        }

        if (!appliedSilenceSegments) {
          if (builtClips.length > 0) cutTimes.push(Number(cursor.toFixed(2)));
          builtClips.push(buildStyledClip(cursor, trimStart, duration, 0));
          cursor += duration;
        }
      }
      project.clips = builtClips;

      const totalVideoDur = Math.max(1, cursor);
      await attachAudioAndWhooshes(
        project,
        totalVideoDur,
        plan.suggestedBeat,
        plan.beatVolume,
        plan.addWhooshOnCuts,
        cutTimes
      );

      // Styled text / hook overlays (strictly skipped if user forbade captions/text)
      const rawTexts =
        !activeConstraints.forbidCaptions && !activeConstraints.forbidText && Array.isArray(plan.textOverlays)
          ? plan.textOverlays
          : [];
      const builtTexts: TextOverlay[] = rawTexts
        .slice(0, 6)
        .map((t: Record<string, unknown>, i: number) => {
          const text = String(t.text || '').trim();
          if (!text) return null;
          const startTime = Math.max(0, Math.min(totalVideoDur - 0.4, Number(t.startTime) || 0));
          const duration = Math.max(0.8, Math.min(totalVideoDur - startTime, Number(t.duration) || 2.8));
          const base = createDefaultTextOverlay({
            id: `txt_ai_${Date.now()}_${i}`,
            text,
            startTime: Number(startTime.toFixed(2)),
            duration: Number(duration.toFixed(2)),
            y: Number.isFinite(Number(t.y)) ? Math.max(0.14, Math.min(0.86, Number(t.y))) : 0.26,
            fontSize: Number.isFinite(Number(t.fontSize))
              ? Math.max(36, Math.min(92, Number(t.fontSize)))
              : 58,
          });
          const tpl = CAPTION_TEMPLATES.find((ct) => ct.id === t.templateId);
          const styled = tpl ? { ...base, ...applyCaptionTemplatePatch(tpl) } : base;
          if (typeof t.animation === 'string' && VALID_TEXT_ANIMS.has(t.animation as TextAnimation)) {
            styled.animation = t.animation as TextAnimation;
          }
          if (Number.isFinite(Number(t.y))) {
            styled.y = Math.max(0.14, Math.min(0.86, Number(t.y)));
          }
          return styled;
        })
        .filter((x: TextOverlay | null): x is TextOverlay => x !== null);
      project.textOverlays = builtTexts;

      // Optional Auto Captions (strictly blocked when user forbade captions)
      if (!activeConstraints.forbidCaptions && plan.generateAutoCaptions && items.some((it) => it.kind === 'video')) {
        setStatusStep('Generating synced Auto Captions...');
        try {
          const audioPayload = await extractTimelineAudioWavBase64(project);
          const lang =
            plan.captionLanguage === 'ur' || plan.captionLanguage === 'hi' || plan.captionLanguage === 'en'
              ? plan.captionLanguage
              : 'auto';
          const capRes = await fetch('/api/ai/auto-captions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(22000),
            body: JSON.stringify({ ...audioPayload, language: lang }),
          });
          if (capRes.ok) {
            const capData = await capRes.json();
            const tpl =
              CAPTION_TEMPLATES.find((ct) => ct.id === plan.captionTemplateId) ||
              CAPTION_TEMPLATES.find(
                (ct) => ct.id === (lang === 'ur' ? 'urdu-nastaliq' : 'karaoke-teal')
              );
            const segs = Array.isArray(capData.segments) ? capData.segments : [];
            const capOverlays: TextOverlay[] = segs.map(
              (s: { startSec: number; endSec: number; text: string }, idx: number) => {
                const ov = createDefaultTextOverlay({
                  id: `cap_ai_${Date.now()}_${idx}`,
                  text: s.text,
                  startTime: s.startSec,
                  duration: Math.max(0.4, s.endSec - s.startSec),
                  isCaption: true,
                });
                return tpl ? { ...ov, ...applyCaptionTemplatePatch(tpl), isCaption: true } : ov;
              }
            );
            project.textOverlays = [...project.textOverlays, ...capOverlays];
          }
        } catch {
          // Video may have no speech
        }
      }

      setStatusStep('Opening in Editor...');
      await onProjectCreated(project);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Auto Edit failed. Please try again.');
    } finally {
      setRunning(false);
      setStatusStep('');
    }
  };

  // MODE 2: Fast AI Photo Edit
  const handleRunPhotoEdit = async (forceOffline = false) => {
    setError(null);
    setSummaryNote(null);
    if (!photoFile || !photoImg) {
      setError('Please upload a photo first.');
      return;
    }

    const shouldUseOffline = forceOffline || useOfflineEngine;
    setRunning(true);
    setStatusStep(
      shouldUseOffline
        ? 'Analyzing photo colors & enhancing offline...'
        : 'Fast AI retoucher analyzing photo...'
    );
    try {
      let data: Record<string, unknown>;
      if (shouldUseOffline) {
        data = buildOfflinePhotoEditPlan(photoImg, photoPrompt.trim()) as unknown as Record<
          string,
          unknown
        >;
      } else {
        try {
          const imageBase64 = imageToCompactBase64(photoImg, 768, 0.8);
          const res = await fetch('/api/ai/auto-photo-edit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(25000),
            body: JSON.stringify({
              imageBase64,
              mimeType: 'image/jpeg',
              prompt: photoPrompt.trim(),
            }),
          });
          const parsed = await res.json();
          if (!res.ok) {
            throw new Error(parsed.error || 'AI Photo Edit failed.');
          }
          data = parsed as Record<string, unknown>;
        } catch (netErr) {
          if (netErr instanceof TypeError && !navigator.onLine) {
            setStatusStep('No internet — applying Offline Smart Photo Edit...');
            data = buildOfflinePhotoEditPlan(photoImg, photoPrompt.trim()) as unknown as Record<
              string,
              unknown
            >;
          } else if (netErr instanceof DOMException && netErr.name === 'TimeoutError') {
            throw new Error(
              'AI request took too long. Tap Retry or use Instant Offline Edit.'
            );
          } else {
            throw netErr;
          }
        }
      }

      const primaryColor: ColorSettings = {
        ...DEFAULT_COLOR_SETTINGS,
        ...sanitizeColorPatch((data.primaryLook || {}) as Record<string, unknown>),
      };

      const looks: PhotoLookOption[] = [{ name: 'AI Primary', color: primaryColor }];
      if (Array.isArray(data.alternatives)) {
        data.alternatives.slice(0, 2).forEach((alt: { name?: string; colorPatch?: Record<string, unknown> }, i: number) => {
          looks.push({
            name: typeof alt.name === 'string' && alt.name.trim() ? alt.name.trim() : `Alt Look ${i + 1}`,
            color: {
              ...DEFAULT_COLOR_SETTINGS,
              ...sanitizeColorPatch((alt.colorPatch || {}) as Record<string, unknown>),
            },
          });
        });
      }

      setPhotoLooks(looks);
      setSelectedLookIdx(0);
      setShowOriginalPhoto(false);

      if (typeof data.aspectRatio === 'string' && VALID_PHOTO_ASPECTS.has(data.aspectRatio as PhotoAspect)) {
        setPhotoAspect(data.aspectRatio as PhotoAspect);
      }
      if (Number.isFinite(Number(data.zoom))) {
        setPhotoZoom(Math.max(1, Math.min(1.6, Number(data.zoom))));
      }
      if (Number.isFinite(Number(data.rotateDeg))) {
        setPhotoRotate(Math.max(-180, Math.min(180, Number(data.rotateDeg))));
      }
      if (typeof data.flipH === 'boolean') {
        setPhotoFlipH(data.flipH);
      }
      if (typeof data.overlayText === 'string') {
        setPhotoOverlayText(data.overlayText.trim());
      }
      if (typeof data.overlayColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(data.overlayColor)) {
        setPhotoOverlayColor(data.overlayColor);
      }
      if (typeof data.overlayFont === 'string' && data.overlayFont.trim()) {
        setPhotoOverlayFont(data.overlayFont.trim());
      }
      if (typeof data.summary === 'string' && data.summary.trim()) {
        setSummaryNote(data.summary.trim());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Photo Edit failed.');
    } finally {
      setRunning(false);
      setStatusStep('');
    }
  };

  const handleDownloadPhoto = (format: 'image/png' | 'image/jpeg') => {
    const canvas = photoCanvasRef.current;
    if (!canvas || !photoImg) return;
    canvas.toBlob(
      (blob) => {
        if (blob) {
          downloadBlob(blob, `${photoName}-ai-edit.${format === 'image/png' ? 'png' : 'jpg'}`);
        }
      },
      format,
      0.95
    );
  };

  const handleSendPhotoToEditor = () => {
    const canvas = photoCanvasRef.current;
    if (!canvas || !photoImg || !onSendImageToVideo) return;
    canvas.toBlob(
      (blob) => {
        if (blob) {
          onSendImageToVideo(blob, `${photoName}-ai.png`);
        }
      },
      'image/png'
    );
  };

  // MODE 3: Local Text-to-Video Motion Reel Builder
  const handleRunTextToVideo = async (forceOffline = false) => {
    setError(null);
    setSummaryNote(null);
    if (!t2vPrompt.trim()) {
      setError('Describe or speak the video you want to create.');
      return;
    }

    const shouldUseOffline = forceOffline || useOfflineEngine;
    setRunning(true);
    try {
      let plan: Record<string, unknown>;
      if (shouldUseOffline) {
        setStatusStep('Building animated reel scenes offline...');
        plan = buildOfflineTextToVideoPlan(
          t2vPrompt.trim(),
          t2vDuration,
          t2vStyle
        ) as unknown as Record<string, unknown>;
      } else {
        setStatusStep('Writing fast storyboard & Urdu/English copy...');
        try {
          const res = await fetch('/api/ai/text-to-video', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(25000),
            body: JSON.stringify({
              prompt: t2vPrompt.trim(),
              aspectRatio: t2vFormat,
              totalDurationSec: t2vDuration,
              visualStyle: t2vStyle,
            }),
          });
          const parsed = await res.json();
          if (!res.ok) {
            throw new Error(parsed.error || 'Could not generate video storyboard.');
          }
          plan = parsed as Record<string, unknown>;
        } catch (netErr) {
          if (netErr instanceof TypeError && !navigator.onLine) {
            setStatusStep('No internet — building animated reel offline...');
            plan = buildOfflineTextToVideoPlan(
              t2vPrompt.trim(),
              t2vDuration,
              t2vStyle
            ) as unknown as Record<string, unknown>;
          } else if (netErr instanceof DOMException && netErr.name === 'TimeoutError') {
            throw new Error(
              'AI request took too long. Tap Retry or use Instant Offline Reel.'
            );
          } else {
            throw netErr;
          }
        }
      }

      const scenesRaw = Array.isArray(plan.scenes) ? plan.scenes : [];
      if (scenesRaw.length === 0) {
        throw new Error('No scenes were generated. Please try a more detailed prompt.');
      }

      if (typeof plan.summary === 'string' && plan.summary.trim()) {
        setSummaryNote(plan.summary.trim());
      }

      const title =
        typeof plan.projectTitle === 'string' && plan.projectTitle.trim()
          ? plan.projectTitle.trim().slice(0, 60)
          : `AI Reel ${existingProjects.length + 1}`;
      const project = createEmptyProject(title, t2vFormat);

      let cursor = 0;
      const cutTimes: number[] = [];

      for (let i = 0; i < Math.min(scenesRaw.length, 6); i++) {
        const raw = scenesRaw[i] as Record<string, unknown>;
        const scene: MotionSceneSpec = {
          headline: String(raw.headline || `Scene ${i + 1}`).trim(),
          subtext: String(raw.subtext || '').trim(),
          duration: Math.max(2.2, Math.min(7, Number(raw.duration) || 3.2)),
          bgStyle: VALID_BG_STYLES.has(raw.bgStyle as MotionBgStyle)
            ? (raw.bgStyle as MotionBgStyle)
            : 'aurora',
          primaryColor: String(raw.primaryColor || '#0A1622'),
          secondaryColor: String(raw.secondaryColor || '#153A4A'),
          accentColor: String(raw.accentColor || '#00C2B8'),
          textColor: String(raw.textColor || '#FFFFFF'),
          transitionIn: typeof raw.transitionIn === 'string' ? raw.transitionIn : undefined,
          motionPreset: typeof raw.motionPreset === 'string' ? raw.motionPreset : undefined,
          effect: typeof raw.effect === 'string' ? raw.effect : undefined,
          captionTemplateId:
            typeof raw.captionTemplateId === 'string' ? raw.captionTemplateId : undefined,
        };

        setStatusStep(`Rendering animated scene ${i + 1} of ${Math.min(scenesRaw.length, 6)}...`);
        const rendered = await renderMotionSceneBlob(scene, t2vFormat, i + 1);
        const mediaId = `med_t2v_${Date.now()}_${i}`;
        await saveMediaBlob(mediaId, rendered.blob);

        if (i === 0) project.thumbnailDataUrl = rendered.thumbnailDataUrl;

        project.mediaAssets.push({
          id: mediaId,
          name: `Scene ${i + 1} - ${scene.bgStyle}`,
          kind: rendered.kind,
          mimeType: rendered.mimeType,
          duration: rendered.duration,
          width: rendered.width,
          height: rendered.height,
          thumbnailDataUrl: rendered.thumbnailDataUrl,
          createdAt: Date.now(),
        });

        const clip = createDefaultClip({
          id: `clip_t2v_${Date.now()}_${i}`,
          mediaId,
          kind: rendered.kind,
          trackIndex: 0,
          name: `Scene ${i + 1}`,
          startTime: Number(cursor.toFixed(2)),
          duration: Number(rendered.duration.toFixed(2)),
          sourceDuration: rendered.kind === 'video' ? rendered.duration : 120,
        });
        clip.transitionIn = VALID_TRANSITIONS.has(scene.transitionIn as TransitionType)
          ? (scene.transitionIn as TransitionType)
          : i === 0
            ? 'fade'
            : 'dissolve';
        clip.transitionDuration = 0.5;
        clip.motionPreset = VALID_MOTIONS.has(scene.motionPreset as MotionKeyframePreset)
          ? (scene.motionPreset as MotionKeyframePreset)
          : 'zoom-in';
        clip.effect = VALID_EFFECTS.has(scene.effect as VideoEffectType)
          ? (scene.effect as VideoEffectType)
          : 'none';
        clip.effectIntensity = 40;
        if (typeof plan.colorPreset === 'string') {
          clip.color = { ...clip.color, ...sanitizeColorPatch({ preset: plan.colorPreset }) };
        }

        if (i > 0) cutTimes.push(Number(cursor.toFixed(2)));
        project.clips.push(clip);

        // Editable headline + subtext overlays
        const isUrdu = RTL_REGEX.test(scene.headline) || RTL_REGEX.test(scene.subtext);
        const tpl =
          CAPTION_TEMPLATES.find((ct) => ct.id === scene.captionTemplateId) ||
          CAPTION_TEMPLATES.find((ct) => ct.id === (isUrdu ? 'urdu-nastaliq' : 'bold-impact'));

        const headlineBase = createDefaultTextOverlay({
          id: `txt_t2v_h_${Date.now()}_${i}`,
          text: scene.headline,
          startTime: Number(cursor.toFixed(2)),
          duration: Number(rendered.duration.toFixed(2)),
          y: scene.subtext ? 0.44 : 0.5,
          fontSize: t2vFormat === '16:9' ? 68 : 60,
        });
        const headlineStyled = tpl
          ? { ...headlineBase, ...applyCaptionTemplatePatch(tpl) }
          : headlineBase;
        headlineStyled.color = scene.textColor;
        headlineStyled.bgOpacity = isUrdu ? 0.25 : 0;
        headlineStyled.y = scene.subtext ? 0.44 : 0.5;
        headlineStyled.animation = i === 0 ? 'pop' : 'slide-up';
        project.textOverlays.push(headlineStyled);

        if (scene.subtext) {
          const subOverlay = createDefaultTextOverlay({
            id: `txt_t2v_s_${Date.now()}_${i}`,
            text: scene.subtext,
            startTime: Number((cursor + 0.22).toFixed(2)),
            duration: Number(Math.max(1.2, rendered.duration - 0.22).toFixed(2)),
            y: 0.58,
            fontSize: t2vFormat === '16:9' ? 38 : 34,
          });
          subOverlay.fontFamily = isUrdu ? 'Noto Sans Arabic' : 'Plus Jakarta Sans';
          subOverlay.color = scene.textColor;
          subOverlay.bgOpacity = 0.32;
          subOverlay.bgColor = '#000000';
          subOverlay.bold = false;
          subOverlay.outline = false;
          subOverlay.strokeWidth = 0;
          subOverlay.animation = 'fade';
          project.textOverlays.push(subOverlay);
        }

        cursor += rendered.duration;
      }

      setStatusStep('Adding soundtrack & cut transitions...');
      await attachAudioAndWhooshes(
        project,
        Math.max(1, cursor),
        plan.suggestedBeat || 'lofi-beat',
        plan.beatVolume ?? 0.38,
        plan.addWhooshOnCuts ?? true,
        cutTimes
      );

      setStatusStep('Opening generated reel in Editor...');
      await onProjectCreated(project);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Text-to-Video generation failed.');
    } finally {
      setRunning(false);
      setStatusStep('');
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-28 lg:pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/8 text-zinc-200 hover:bg-white/15"
            aria-label="Back to home"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">AI Edit Studio</h1>
            <p className="text-xs text-zinc-400">
              Works online with AI and offline on your device — edit videos, photos, or generate reels anytime.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => isOnline && setPreferOffline((v) => !v)}
          className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 text-[11px] font-semibold transition-colors ${
            useOfflineEngine
              ? 'border-amber-400/40 bg-amber-400/15 text-amber-200'
              : 'border-white/12 bg-white/6 text-zinc-300 hover:bg-white/12'
          }`}
          title={!isOnline ? 'No internet — using local Offline Smart Engine' : 'Toggle local Offline Smart Engine'}
        >
          <WifiOff className="h-3.5 w-3.5" />
          <span>{!isOnline ? 'Offline Mode' : preferOffline ? 'Offline Engine ON' : 'Online AI'}</span>
        </button>
      </div>

      {/* 5-Mode Switcher */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-white/10 bg-[#12141A] p-1.5 sm:grid-cols-5">
        {(
          [
            { id: 'cloud', label: 'Cloud AI', icon: Cloud },
            { id: 'video', label: 'Quick Edit', icon: Film },
            { id: 'copy-style', label: 'Copy Style', icon: Copy },
            { id: 'photo', label: 'Edit Photo', icon: ImageIcon },
            { id: 'text-to-video', label: 'Text to Video', icon: Video },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = mode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setMode(tab.id);
                setError(null);
                setSummaryNote(null);
              }}
              className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#00C2B8] text-[#041416]'
                  : 'text-zinc-400 hover:bg-white/6 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* MODE: REAL CLOUD AI VIDEO ENGINE (FFmpeg + Gemini Multimodal) */}
      {mode === 'cloud' && (
        <CloudVideoStudio
          onOpenRenderedInEditor={async (videoUrl, title, ratio) => {
            const res = await fetch(videoUrl);
            if (!res.ok) throw new Error('Could not download rendered MP4 into editor.');
            const blob = await res.blob();
            const file = new File([blob], `${title.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'cloud_edit'}.mp4`, {
              type: 'video/mp4',
            });
            const meta = await probeVideoFile(file);
            const mediaId = `med_cloud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            await saveMediaBlob(mediaId, file);
            const chosenRatio: AspectRatio =
              ratio === '16:9' || ratio === '1:1' || ratio === '4:5' ? ratio : '9:16';
            const proj = createEmptyProject(title.slice(0, 56), chosenRatio);
            proj.thumbnailDataUrl = meta.thumbnailDataUrl;
            proj.mediaAssets = [
              {
                id: mediaId,
                name: file.name,
                kind: 'video',
                mimeType: 'video/mp4',
                duration: meta.duration,
                width: meta.width,
                height: meta.height,
                thumbnailDataUrl: meta.thumbnailDataUrl,
                createdAt: Date.now(),
              },
            ];
            proj.clips = [
              createDefaultClip({
                id: `clip_cloud_${Date.now()}`,
                mediaId,
                kind: 'video',
                trackIndex: 0,
                name: title.slice(0, 40),
                startTime: 0,
                duration: Number(meta.duration.toFixed(2)),
                sourceDuration: meta.duration,
              }),
            ];
            await onProjectCreated(proj);
          }}
        />
      )}

      {/* MODE: COPY REFERENCE VIDEO STYLE & SAVED STYLES LIBRARY */}
      {mode === 'copy-style' && (
        <CopyStyleStudio
          savedStyles={savedStyles}
          useOfflineEngine={useOfflineEngine}
          onSaveStyle={(preset) => setSavedStyles(saveStylePreset(preset))}
          onDeleteStyle={(id) => {
            setSavedStyles(deleteStylePreset(id));
            if (selectedStyle?.id === id) setSelectedStyle(null);
          }}
          onRenameStyle={(id, name) => setSavedStyles(renameStylePreset(id, name))}
          onSelectStyleForEditTab={(preset) => {
            setSelectedStyle(preset);
            setMode('video');
            setError(null);
            setSummaryNote(`Style "${preset.name}" selected — add your clips & tap AI Auto Edit!`);
          }}
          onApplyPresetToTargets={async (preset, targetClips, parts, customNote) => {
            const clipsMeta = targetClips.map((it, index) => ({
              index,
              name: it.file.name,
              kind: it.kind,
              duration: Number(it.duration.toFixed(2)),
              width: it.width,
              height: it.height,
            }));
            const plan = buildStyleEditPlanFromPreset(
              preset,
              clipsMeta,
              'auto',
              parts,
              customNote
            );

            const project = createEmptyProject(preset.name.slice(0, 56), plan.aspectRatio);
            project.bgMode = plan.bgMode;
            project.thumbnailDataUrl = targetClips[0].thumbnailDataUrl;

            const assets: MediaAsset[] = [];
            for (const it of targetClips) {
              const mediaId = `med_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
              await saveMediaBlob(mediaId, it.file);
              assets.push({
                id: mediaId,
                name: it.file.name,
                kind: it.kind,
                mimeType: it.file.type || (it.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
                duration: it.duration,
                width: it.width,
                height: it.height,
                thumbnailDataUrl: it.thumbnailDataUrl,
                createdAt: Date.now(),
              });
            }
            project.mediaAssets = assets;

            let cursor = 0;
            const cutTimes: number[] = [];
            project.clips = plan.clipEdits.map((ed, idx) => {
              const item = targetClips[Math.max(0, Math.min(targetClips.length - 1, ed.clipIndex))];
              const asset = assets[Math.max(0, Math.min(assets.length - 1, ed.clipIndex))];
              if (idx > 0) cutTimes.push(Number(cursor.toFixed(2)));
              const safeSpeed = Math.max(0.5, Math.min(2.5, ed.speed || 1));
              const safeTrim =
                item.kind === 'video'
                  ? Math.max(0, Math.min(Math.max(0, item.duration - 0.5), ed.trimStart || 0))
                  : 0;
              const maxAvail =
                item.kind === 'video'
                  ? Math.max(0.5, (item.duration - safeTrim) / safeSpeed)
                  : 12;
              const safeDur = Math.max(0.5, Math.min(maxAvail, ed.duration || maxAvail));
              const c = createDefaultClip({
                id: `clip_clone_${Date.now()}_${idx}`,
                mediaId: asset.id,
                kind: item.kind,
                trackIndex: 0,
                name: item.file.name.replace(/\.[^/.]+$/, ''),
                startTime: Number(cursor.toFixed(2)),
                duration: Number(safeDur.toFixed(2)),
                sourceDuration: item.kind === 'video' ? item.duration : 120,
              });
              c.trimStart = Number(safeTrim.toFixed(2));
              c.speed = Number(safeSpeed.toFixed(2));
              c.speedCurve = ed.speedCurve;
              c.cropScale = ed.cropScale;
              c.transitionIn = ed.transitionIn;
              c.transitionDuration = ed.transitionIn === 'none' ? 0 : ed.transitionDuration;
              c.animIn = ed.animIn;
              c.motionPreset = ed.motionPreset;
              c.effect = ed.effect;
              c.effectIntensity = ed.effect === 'none' ? 0 : ed.effectIntensity;
              if (typeof ed.muted === 'boolean') c.muted = ed.muted;
              c.color = { ...c.color, ...sanitizeColorPatch(ed as unknown as Record<string, unknown>) };
              cursor += safeDur;
              return c;
            });

            await attachAudioAndWhooshes(
              project,
              Math.max(1, cursor),
              plan.suggestedBeat,
              plan.beatVolume,
              plan.addWhooshOnCuts,
              cutTimes
            );

            project.textOverlays = plan.textOverlays.map((ov, i) => {
              const base = createDefaultTextOverlay({
                id: `txt_clone_${Date.now()}_${i}`,
                text: ov.text,
                startTime: ov.startTime,
                duration: ov.duration,
                y: ov.y,
                fontSize: ov.fontSize,
              });
              const tpl = CAPTION_TEMPLATES.find((ct) => ct.id === ov.templateId);
              const styled = tpl ? { ...base, ...applyCaptionTemplatePatch(tpl) } : base;
              styled.animation = ov.animation;
              return styled;
            });

            await onProjectCreated(project);
          }}
        />
      )}

      {/* MODE 1: EDIT VIDEO */}
      {mode === 'video' && (
        <>
          <section className="space-y-3 rounded-2xl border border-white/10 bg-[#12141A] p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">1. Add Videos or Photos</span>
              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/15"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Clips</span>
              </button>
            </div>

            <input
              ref={videoInputRef}
              type="file"
              accept="video/*,image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                handleVideoFiles(e.target.files);
                e.target.value = '';
              }}
            />

            {items.length === 0 ? (
              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                disabled={probing}
                className="flex min-h-[120px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/18 bg-black/25 px-4 py-6 text-center hover:border-[#00C2B8]/60 hover:bg-[#00C2B8]/[0.04]"
              >
                {probing ? (
                  <Loader2 className="h-7 w-7 animate-spin text-[#00C2B8]" />
                ) : (
                  <Upload className="h-7 w-7 text-[#00C2B8]" />
                )}
                <span className="text-sm font-medium text-zinc-200">
                  {probing ? 'Reading media...' : 'Tap to upload videos or photos'}
                </span>
                <span className="text-[11px] text-zinc-500">MP4, WebM, MOV, JPG, PNG</span>
              </button>
            ) : (
              <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
                {items.map((it, idx) => (
                  <div
                    key={it.id}
                    className="relative h-24 w-20 shrink-0 overflow-hidden rounded-xl border border-white/12 bg-black"
                  >
                    <img
                      src={it.thumbnailDataUrl}
                      alt={it.file.name}
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent px-1.5 py-1">
                      <span className="font-mono-tabular text-[9px] text-white">
                        #{idx + 1} · {formatDurationShort(it.duration)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setItems((prev) => prev.filter((x) => x.id !== it.id))}
                      className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-zinc-200 hover:bg-red-500 hover:text-white"
                      aria-label="Remove clip"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="flex h-24 w-20 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/20 text-zinc-400 hover:border-[#00C2B8] hover:text-white"
                >
                  <Plus className="h-5 w-5" />
                  <span className="text-[10px]">More</span>
                </button>
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-2xl border border-white/10 bg-[#12141A] p-4">
            {/* Trending Social Designs & Saved Styles Strip */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-zinc-300">
                  Trending &amp; Saved Styles (Optional)
                </span>
                {selectedStyle && (
                  <button
                    type="button"
                    onClick={() => setSelectedStyle(null)}
                    className="text-[10px] font-medium text-[#00C2B8] hover:underline"
                  >
                    Clear style
                  </button>
                )}
              </div>
              <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {[...savedStyles, ...TRENDING_STYLES].map((st) => {
                  const active = selectedStyle?.id === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setSelectedStyle(active ? null : st)}
                      className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-[#00C2B8] bg-[#00C2B8]/18 text-[#00C2B8]'
                          : st.category === 'saved'
                            ? 'border-amber-400/25 bg-amber-400/8 text-amber-100 hover:border-amber-400/50'
                            : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09] hover:text-white'
                      }`}
                    >
                      <span>{st.name}</span>
                      {st.category === 'saved' && (
                        <span className="ml-1 text-[9px] opacity-80">★</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <label htmlFor="ai-auto-edit-prompt" className="text-xs font-semibold text-white">
                2. Tell or Speak How to Edit
              </label>
              <VoiceMicButton
                label="Speak"
                disabled={running}
                onTranscript={(txt) => setVideoPrompt((prev) => appendTranscript(prev, txt))}
                onError={(msg) => setError(msg)}
              />
            </div>

            <textarea
              id="ai-auto-edit-prompt"
              rows={4}
              dir="auto"
              value={videoPrompt}
              onChange={(e) => setVideoPrompt(e.target.value)}
              placeholder={
                selectedStyle
                  ? `Optional tweaks on top of "${selectedStyle.name}" (e.g. add Urdu captions, remove pauses, make it warmer)...`
                  : 'Example: Edit like a viral Instagram/TikTok Reel, fast cuts, warm grade, Urdu captions & upbeat beat...'
              }
              className="w-full rounded-xl border border-white/10 bg-black/40 p-3 text-sm text-white placeholder:text-zinc-500 focus:border-[#00C2B8] focus:outline-none"
            />

            <div className="flex flex-wrap gap-1.5">
              {VIDEO_PROMPT_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  dir="auto"
                  onClick={() => setVideoPrompt(chip)}
                  className="rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-left text-[11px] text-zinc-300 hover:bg-white/[0.12] hover:text-white"
                >
                  {chip}
                </button>
              ))}
            </div>

            <div className="pt-1">
              <div className="mb-1.5 text-[11px] text-zinc-400">Format</div>
              <div className="grid grid-cols-5 gap-1.5">
                {(['auto', '9:16', '16:9', '1:1', '4:5'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setAspectRatio(r)}
                    className={`min-h-[36px] rounded-lg text-xs font-medium uppercase ${
                      aspectRatio === r
                        ? 'bg-white text-black'
                        : 'bg-white/8 text-zinc-300 hover:bg-white/14'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {summaryNote && (
            <div className="rounded-xl border border-[#00C2B8]/30 bg-[#00C2B8]/10 px-4 py-3 text-xs text-zinc-100" dir="auto">
              {summaryNote}
            </div>
          )}

          {error && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-red-500/30 bg-red-500/12 px-4 py-3 text-xs text-red-200">
              <span>{error}</span>
              {items.length > 0 && videoPrompt.trim() && (
                <button
                  type="button"
                  onClick={() => handleRunAutoEdit(true)}
                  className="shrink-0 rounded-lg bg-white/15 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-white/25"
                >
                  Instant Offline Edit (1s)
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={running || probing}
            onClick={() => handleRunAutoEdit(false)}
            className="flex min-h-[54px] w-full items-center justify-center gap-2.5 rounded-2xl bg-[#00C2B8] px-6 text-sm font-bold text-[#041416] transition-transform hover:bg-[#19D4CA] active:scale-[0.99] disabled:opacity-60"
          >
            {running ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>{statusStep || 'Editing your video...'}</span>
              </>
            ) : (
              <>
                <Wand2 className="h-5 w-5" />
                <span>Auto Edit Video</span>
              </>
            )}
          </button>
        </>
      )}

      {/* MODE 2: EDIT PHOTO */}
      {mode === 'photo' && (
        <>
          <section className="space-y-3 rounded-2xl border border-white/10 bg-[#12141A] p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">1. Upload Photo</span>
              <div className="flex items-center gap-2">
                {photoImg && photoLooks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowOriginalPhoto((v) => !v)}
                    className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-medium ${
                      showOriginalPhoto
                        ? 'bg-white text-black'
                        : 'bg-white/10 text-zinc-200 hover:bg-white/15'
                    }`}
                  >
                    {showOriginalPhoto ? 'Showing Original' : 'Compare Before'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/15"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{photoImg ? 'Change' : 'Choose'}</span>
                </button>
              </div>
            </div>

            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                handlePhotoUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />

            {!photoImg ? (
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="flex min-h-[160px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/18 bg-black/25 px-4 py-8 text-center hover:border-[#00C2B8]/60 hover:bg-[#00C2B8]/[0.04]"
              >
                <ImageIcon className="h-8 w-8 text-[#00C2B8]" />
                <span className="text-sm font-medium text-zinc-200">Tap to upload a photo</span>
                <span className="text-[11px] text-zinc-500">JPG, PNG, WebP · Full HD color wheels &amp; enhance</span>
              </button>
            ) : (
              <div className="flex items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black p-2">
                <canvas
                  ref={photoCanvasRef}
                  className="max-h-[44vh] max-w-full rounded-lg object-contain"
                />
              </div>
            )}

            {photoLooks.length > 0 && (
              <div className="grid grid-cols-3 gap-1.5 pt-1">
                {photoLooks.map((look, i) => (
                  <button
                    key={`${look.name}_${i}`}
                    type="button"
                    onClick={() => {
                      setSelectedLookIdx(i);
                      setShowOriginalPhoto(false);
                    }}
                    className={`min-h-[38px] rounded-xl border px-2 text-[11px] font-medium transition-colors ${
                      selectedLookIdx === i && !showOriginalPhoto
                        ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                        : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    {look.name}
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-2xl border border-white/10 bg-[#12141A] p-4">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="ai-photo-edit-prompt" className="text-xs font-semibold text-white">
                2. Tell or Speak Photo Edit
              </label>
              <VoiceMicButton
                label="Speak"
                disabled={running}
                onTranscript={(txt) => setPhotoPrompt((prev) => appendTranscript(prev, txt))}
                onError={(msg) => setError(msg)}
              />
            </div>

            <textarea
              id="ai-photo-edit-prompt"
              rows={3}
              dir="auto"
              value={photoPrompt}
              onChange={(e) => setPhotoPrompt(e.target.value)}
              placeholder="Example: Make it look like golden hour DSLR portrait, sharpen details, crop 4:5 for Instagram..."
              className="w-full rounded-xl border border-white/10 bg-black/40 p-3 text-sm text-white placeholder:text-zinc-500 focus:border-[#00C2B8] focus:outline-none"
            />

            <div className="flex flex-wrap gap-1.5">
              {PHOTO_PROMPT_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  dir="auto"
                  onClick={() => setPhotoPrompt(chip)}
                  className="rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-left text-[11px] text-zinc-300 hover:bg-white/[0.12] hover:text-white"
                >
                  {chip}
                </button>
              ))}
            </div>
          </section>

          {summaryNote && (
            <div className="rounded-xl border border-[#00C2B8]/30 bg-[#00C2B8]/10 px-4 py-3 text-xs text-zinc-100" dir="auto">
              {summaryNote}
            </div>
          )}

          {error && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-red-500/30 bg-red-500/12 px-4 py-3 text-xs text-red-200">
              <span>{error}</span>
              {photoImg && (
                <button
                  type="button"
                  onClick={() => handleRunPhotoEdit(true)}
                  className="shrink-0 rounded-lg bg-white/15 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-white/25"
                >
                  Instant Offline Edit (1s)
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={running}
            onClick={() => handleRunPhotoEdit(false)}
            className="flex min-h-[54px] w-full items-center justify-center gap-2.5 rounded-2xl bg-[#00C2B8] px-6 text-sm font-bold text-[#041416] transition-transform hover:bg-[#19D4CA] active:scale-[0.99] disabled:opacity-60"
          >
            {running ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>{statusStep || 'Retouching photo...'}</span>
              </>
            ) : (
              <>
                <Sparkles className="h-5 w-5" />
                <span>AI Edit Photo</span>
              </>
            )}
          </button>

          {photoImg && photoLooks.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleDownloadPhoto('image/png')}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#181B23] px-3 text-xs font-medium text-white hover:bg-white/10"
              >
                <Download className="h-3.5 w-3.5" />
                <span>PNG</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadPhoto('image/jpeg')}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#181B23] px-3 text-xs font-medium text-white hover:bg-white/10"
              >
                <Download className="h-3.5 w-3.5" />
                <span>JPG</span>
              </button>
              {onSendImageToVideo && (
                <button
                  type="button"
                  onClick={handleSendPhotoToEditor}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#00C2B8]/40 bg-[#00C2B8]/15 px-3 text-xs font-semibold text-[#00C2B8] hover:bg-[#00C2B8]/25"
                >
                  <Film className="h-3.5 w-3.5" />
                  <span>Use in Video</span>
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* MODE 3: TEXT TO VIDEO */}
      {mode === 'text-to-video' && (
        <>
          <div className="rounded-xl border border-amber-400/25 bg-amber-400/10 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-100">
            Because no paid cloud video key was enabled, Text to Video generates animated motion-graphic reels locally with AI storyboarding, Urdu/Hindi/English typography, transitions, and music — free and editable inside the timeline.
          </div>

          <section className="space-y-4 rounded-2xl border border-white/10 bg-[#12141A] p-4">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="ai-t2v-prompt" className="text-xs font-semibold text-white">
                Describe or Speak Your Video Idea
              </label>
              <VoiceMicButton
                label="Speak"
                disabled={running}
                onTranscript={(txt) => setT2vPrompt((prev) => appendTranscript(prev, txt))}
                onError={(msg) => setError(msg)}
              />
            </div>

            <textarea
              id="ai-t2v-prompt"
              rows={4}
              dir="auto"
              value={t2vPrompt}
              onChange={(e) => setT2vPrompt(e.target.value)}
              placeholder="Example: Create a 16-second motivational reel in Urdu about hard work with golden particles, smooth zooms, and calm music..."
              className="w-full rounded-xl border border-white/10 bg-black/40 p-3 text-sm text-white placeholder:text-zinc-500 focus:border-[#00C2B8] focus:outline-none"
            />

            <div className="flex flex-wrap gap-1.5">
              {T2V_PROMPT_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  dir="auto"
                  onClick={() => setT2vPrompt(chip)}
                  className="rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-left text-[11px] text-zinc-300 hover:bg-white/[0.12] hover:text-white"
                >
                  {chip}
                </button>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 text-[11px] text-zinc-400">Format</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['9:16', '16:9', '1:1', '4:5'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setT2vFormat(r)}
                      className={`min-h-[36px] rounded-lg text-xs font-medium ${
                        t2vFormat === r
                          ? 'bg-white text-black'
                          : 'bg-white/8 text-zinc-300 hover:bg-white/14'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-[11px] text-zinc-400">Duration</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {([10, 16, 25, 30] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setT2vDuration(d)}
                      className={`min-h-[36px] rounded-lg text-xs font-medium ${
                        t2vDuration === d
                          ? 'bg-white text-black'
                          : 'bg-white/8 text-zinc-300 hover:bg-white/14'
                      }`}
                    >
                      {d}s
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] text-zinc-400">Visual Style</div>
              <div className="grid grid-cols-3 gap-1.5">
                {T2V_STYLES.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setT2vStyle(st.id)}
                    className={`min-h-[36px] rounded-lg border text-xs font-medium transition-colors ${
                      t2vStyle === st.id
                        ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                        : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {summaryNote && (
            <div className="rounded-xl border border-[#00C2B8]/30 bg-[#00C2B8]/10 px-4 py-3 text-xs text-zinc-100" dir="auto">
              {summaryNote}
            </div>
          )}

          {error && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-red-500/30 bg-red-500/12 px-4 py-3 text-xs text-red-200">
              <span>{error}</span>
              {t2vPrompt.trim() && (
                <button
                  type="button"
                  onClick={() => handleRunTextToVideo(true)}
                  className="shrink-0 rounded-lg bg-white/15 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-white/25"
                >
                  Instant Offline Reel (1s)
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={running}
            onClick={() => handleRunTextToVideo(false)}
            className="flex min-h-[54px] w-full items-center justify-center gap-2.5 rounded-2xl bg-[#00C2B8] px-6 text-sm font-bold text-[#041416] transition-transform hover:bg-[#19D4CA] active:scale-[0.99] disabled:opacity-60"
          >
            {running ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>{statusStep || 'Generating animated reel...'}</span>
              </>
            ) : (
              <>
                <Video className="h-5 w-5" />
                <span>Generate Motion Video</span>
              </>
            )}
          </button>
        </>
      )}

      <div className="flex items-center justify-center gap-2 text-[11px] text-zinc-500">
        <Sparkles className="h-3.5 w-3.5 text-[#00C2B8]" />
        <span>Every cut, color wheel, beat &amp; text layer stays fully editable in Kinetix Studio.</span>
      </div>
    </div>
  );
};
