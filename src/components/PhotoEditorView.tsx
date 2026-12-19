import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  FlipHorizontal2,
  FlipVertical2,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  RotateCw,
  Sliders,
  Sparkles,
  Type,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  DEFAULT_COLOR_SETTINGS,
  type ColorSettings,
  type FilterPreset,
} from '../types/editor';
import {
  applyProGradeAndEnhance,
  buildCanvasFilterString,
} from '../lib/renderFrame';
import { sanitizeColorPatch } from '../lib/autoGrade';
import { buildOfflinePhotoEditPlan } from '../lib/offlineAutoEdit';
import { CAPTION_FONTS } from '../lib/captionTemplates';
import { downloadBlob } from '../lib/mediaUtils';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { VoiceMicButton } from './VoiceMicButton';

interface PhotoEditorViewProps {
  onSendImageToVideo: (blob: Blob, name: string) => void;
}

type PhotoTab = 'adjust' | 'filters' | 'crop' | 'text';
type PhotoAspect = 'free' | '1:1' | '4:5' | '16:9' | '9:16';

interface AILookChip {
  name: string;
  color: ColorSettings;
}

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const VALID_ASPECTS = new Set<PhotoAspect>(['free', '1:1', '4:5', '16:9', '9:16']);

const FILTER_PRESETS: Array<{ id: FilterPreset; label: string }> = [
  { id: 'original', label: 'Original' },
  { id: 'cinematic', label: 'Cinematic' },
  { id: 'teal-orange', label: 'Teal & Orange' },
  { id: 'golden', label: 'Golden' },
  { id: 'moody', label: 'Moody' },
  { id: 'kodak', label: 'Kodak Film' },
  { id: 'fuji', label: 'Fuji Soft' },
  { id: 'vintage', label: 'Vintage' },
  { id: 'cool', label: 'Cool' },
  { id: 'noir', label: 'B&W Noir' },
  { id: 'vivid', label: 'Vivid' },
  { id: 'crisp', label: 'Crisp HD' },
];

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

export const PhotoEditorView: React.FC<PhotoEditorViewProps> = ({ onSendImageToVideo }) => {
  const [imageEl, setImageEl] = useState<HTMLImageElement | null>(null);
  const [imageName, setImageName] = useState('studio-photo');
  const [activeTab, setActiveTab] = useState<PhotoTab>('adjust');

  const [color, setColor] = useState<ColorSettings>({ ...DEFAULT_COLOR_SETTINGS });
  const [aspect, setAspect] = useState<PhotoAspect>('free');
  const [zoom, setZoom] = useState(1);
  const [rotateDeg, setRotateDeg] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);

  const [overlayText, setOverlayText] = useState('');
  const [textFont, setTextFont] = useState('Plus Jakarta Sans');
  const [textColor, setTextColor] = useState('#FFFFFF');
  const [textSize, setTextSize] = useState(56);
  const [textX, setTextX] = useState(0.5);
  const [textY, setTextY] = useState(0.8);
  const [draggingText, setDraggingText] = useState(false);

  // AI Command Bar state
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiRunning, setAiRunning] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiLooks, setAiLooks] = useState<AILookChip[]>([]);
  const [activeLookIdx, setActiveLookIdx] = useState<number | null>(null);
  const isOnline = useOnlineStatus();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const updateColor = (patch: Partial<ColorSettings>) => {
    setColor((prev) => ({ ...prev, ...patch }));
    setActiveLookIdx(null);
  };

  const loadSamplePhoto = () => {
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 1500;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 1200, 1500);
    grad.addColorStop(0, '#0F2027');
    grad.addColorStop(0.5, '#203A43');
    grad.addColorStop(1, '#2C5364');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1200, 1500);

    ctx.beginPath();
    ctx.arc(600, 620, 290, 0, Math.PI * 2);
    ctx.fillStyle = '#00C2B8';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(600, 620, 210, 0, Math.PI * 2);
    ctx.fillStyle = '#12141A';
    ctx.fill();

    ctx.fillStyle = '#F4F5F7';
    ctx.font = '700 64px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('KINETIX PHOTO', 600, 1080);

    const img = new Image();
    img.onload = () => {
      setImageEl(img);
      setImageName('studio-sample');
      setAiLooks([]);
      setAiSummary(null);
      setAiError(null);
    };
    img.src = c.toDataURL('image/png');
  };

  const handleUpload = (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setImageEl(img);
      setImageName(file.name.replace(/\.[^/.]+$/, ''));
      setAiLooks([]);
      setAiSummary(null);
      setAiError(null);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const getOutputSize = (img: HTMLImageElement): { width: number; height: number } => {
    const maxEdge = 1440;
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (aspect === '1:1') {
      w = 1080;
      h = 1080;
    } else if (aspect === '4:5') {
      w = 1080;
      h = 1350;
    } else if (aspect === '16:9') {
      w = 1280;
      h = 720;
    } else if (aspect === '9:16') {
      w = 720;
      h = 1280;
    } else {
      const scale = Math.min(1, maxEdge / Math.max(w, h));
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
    return { width: w, height: h };
  };

  const renderToCanvas = (canvas: HTMLCanvasElement, img: HTMLImageElement) => {
    const { width, height } = getOutputSize(img);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.filter = buildCanvasFilterString(color);
    const scaleFit =
      aspect === 'free'
        ? Math.min(width / img.naturalWidth, height / img.naturalHeight)
        : Math.max(width / img.naturalWidth, height / img.naturalHeight);
    const drawW = img.naturalWidth * scaleFit * zoom;
    const drawH = img.naturalHeight * scaleFit * zoom;
    ctx.translate(width / 2, height / 2);
    ctx.rotate((rotateDeg * Math.PI) / 180);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (hasPixelGrade(color)) {
      const graded = applyProGradeAndEnhance(canvas, width, height, color, false, 0);
      ctx.drawImage(graded, 0, 0, width, height);
    }

    if (color.vignette > 0) {
      const grad = ctx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.28,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.72
      );
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(0,0,0,${(color.vignette / 100) * 0.85})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    if (overlayText.trim()) {
      ctx.save();
      const px = Math.round((textSize * width) / 1080);
      const isRtl = RTL_REGEX.test(overlayText);
      ctx.direction = isRtl ? 'rtl' : 'ltr';
      ctx.font = `700 ${px}px "${textFont}", "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(2, px * 0.1);
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(overlayText, textX * width, textY * height);
      ctx.fillStyle = textColor;
      ctx.fillText(overlayText, textX * width, textY * height);
      ctx.restore();
    }
  };

  useEffect(() => {
    if (imageEl && canvasRef.current) {
      renderToCanvas(canvasRef.current, imageEl);
    }
  });

  const handleRunAIPhotoEdit = async (forceOffline = false) => {
    if (!imageEl) return;
    setAiError(null);
    setAiSummary(null);
    setAiRunning(true);
    try {
      let data: Record<string, unknown>;
      if (forceOffline || !navigator.onLine) {
        data = buildOfflinePhotoEditPlan(imageEl, aiPrompt.trim()) as unknown as Record<
          string,
          unknown
        >;
      } else {
        try {
          // Encode a crisp downscaled JPEG snapshot (768px) for ultra-fast multimodal analysis
          const snap = document.createElement('canvas');
          const maxDim = 768;
          const scale = Math.min(1, maxDim / Math.max(imageEl.naturalWidth, imageEl.naturalHeight));
          snap.width = Math.max(16, Math.round(imageEl.naturalWidth * scale));
          snap.height = Math.max(16, Math.round(imageEl.naturalHeight * scale));
          snap.getContext('2d')!.drawImage(imageEl, 0, 0, snap.width, snap.height);
          const dataUrl = snap.toDataURL('image/jpeg', 0.8);
          const imageBase64 = dataUrl.slice(dataUrl.indexOf(',') + 1);

          const res = await fetch('/api/ai/auto-photo-edit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(25000),
            body: JSON.stringify({
              imageBase64,
              mimeType: 'image/jpeg',
              prompt: aiPrompt.trim(),
            }),
          });
          const parsed = await res.json();
          if (!res.ok) {
            throw new Error(parsed.error || 'AI Photo Edit failed.');
          }
          data = parsed as Record<string, unknown>;
        } catch (netErr) {
          if (netErr instanceof TypeError || !navigator.onLine) {
            data = buildOfflinePhotoEditPlan(imageEl, aiPrompt.trim()) as unknown as Record<
              string,
              unknown
            >;
          } else {
            throw netErr;
          }
        }
      }

      const primaryColor: ColorSettings = {
        ...DEFAULT_COLOR_SETTINGS,
        ...sanitizeColorPatch((data.primaryLook || {}) as Record<string, unknown>),
      };

      const looks: AILookChip[] = [{ name: 'AI Primary', color: primaryColor }];
      if (Array.isArray(data.alternatives)) {
        data.alternatives.slice(0, 2).forEach((alt: { name?: string; colorPatch?: Record<string, unknown> }, i: number) => {
          looks.push({
            name: typeof alt.name === 'string' && alt.name.trim() ? alt.name.trim() : `Alt ${i + 1}`,
            color: {
              ...DEFAULT_COLOR_SETTINGS,
              ...sanitizeColorPatch((alt.colorPatch || {}) as Record<string, unknown>),
            },
          });
        });
      }

      setColor(primaryColor);
      setAiLooks(looks);
      setActiveLookIdx(0);

      if (typeof data.aspectRatio === 'string' && VALID_ASPECTS.has(data.aspectRatio as PhotoAspect)) {
        setAspect(data.aspectRatio as PhotoAspect);
      }
      if (Number.isFinite(Number(data.zoom))) {
        setZoom(Math.max(1, Math.min(2, Number(data.zoom))));
      }
      if (Number.isFinite(Number(data.rotateDeg))) {
        setRotateDeg(Math.max(-180, Math.min(180, Number(data.rotateDeg))));
      }
      if (typeof data.flipH === 'boolean') {
        setFlipH(data.flipH);
      }
      if (typeof data.overlayText === 'string' && data.overlayText.trim()) {
        setOverlayText(data.overlayText.trim());
      }
      if (typeof data.overlayColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(data.overlayColor)) {
        setTextColor(data.overlayColor);
      }
      if (typeof data.overlayFont === 'string' && data.overlayFont.trim()) {
        setTextFont(data.overlayFont.trim());
      }
      if (typeof data.summary === 'string' && data.summary.trim()) {
        setAiSummary(data.summary.trim());
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI Photo Edit failed.');
    } finally {
      setAiRunning(false);
    }
  };

  const handleResetAll = () => {
    setColor({ ...DEFAULT_COLOR_SETTINGS });
    setAspect('free');
    setZoom(1);
    setRotateDeg(0);
    setFlipH(false);
    setFlipV(false);
    setOverlayText('');
    setTextFont('Plus Jakarta Sans');
    setAiLooks([]);
    setActiveLookIdx(null);
    setAiSummary(null);
    setAiError(null);
  };

  const handleExportPhoto = (format: 'image/png' | 'image/jpeg') => {
    if (!canvasRef.current || !imageEl) return;
    canvasRef.current.toBlob(
      (blob) => {
        if (blob) {
          downloadBlob(blob, `${imageName}-edited.${format === 'image/png' ? 'png' : 'jpg'}`);
        }
      },
      format,
      0.95
    );
  };

  const handleSendToVideo = () => {
    if (!canvasRef.current || !imageEl) return;
    canvasRef.current.toBlob(
      (blob) => {
        if (blob) {
          onSendImageToVideo(blob, `${imageName}-edited.png`);
        }
      },
      'image/png'
    );
  };

  const updateTextPosFromPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingText || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    setTextX(Math.max(0.08, Math.min(0.92, (e.clientX - rect.left) / rect.width)));
    setTextY(Math.max(0.08, Math.min(0.92, (e.clientY - rect.top) / rect.height)));
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-24 lg:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Photo Studio</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            AI voice command retouch, 3-way color wheels, Wink HD enhance, Urdu/English text &amp; full-res export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/12 bg-[#181B23] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10"
          >
            <Upload className="h-4 w-4 text-[#00C2B8]" />
            <span>Import Photo</span>
          </button>

          {imageEl && (
            <>
              <button
                type="button"
                onClick={handleSendToVideo}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/12 bg-[#181B23] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/10"
              >
                <span>Use in Video</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportPhoto('image/jpeg')}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#00C2B8] px-4 py-2 text-xs font-semibold text-[#061214] hover:bg-[#19D4CA]"
              >
                <Download className="h-4 w-4" />
                <span>Export JPG</span>
              </button>
            </>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            handleUpload(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>

      {!imageEl ? (
        <div className="rounded-3xl border border-dashed border-white/14 bg-[#12141A] p-12 text-center">
          <ImageIcon className="mx-auto h-10 w-10 text-zinc-500" />
          <p className="mt-3 text-base font-semibold text-white">Import a photo to start editing</p>
          <p className="mt-1 text-xs text-zinc-400">
            Supports JPG, PNG, WebP. Color wheels, HD enhance &amp; AI retouch ready.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] rounded-xl bg-[#00C2B8] px-5 py-2.5 text-sm font-semibold text-[#061214] hover:bg-[#19D4CA]"
            >
              Choose Photo
            </button>
            <button
              type="button"
              onClick={loadSamplePhoto}
              className="min-h-[44px] rounded-xl border border-white/15 bg-[#181B23] px-4 py-2.5 text-sm font-medium text-white hover:bg-white/10"
            >
              Try Sample Photo
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* AI Edit Command Bar with Voice Mic */}
          <div className="space-y-2.5 rounded-2xl border border-[#00C2B8]/25 bg-[#12141A] p-3.5">
            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <input
                type="text"
                dir="auto"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !aiRunning) {
                    void handleRunAIPhotoEdit();
                  }
                }}
                placeholder="Tell or speak AI edit (e.g. golden hour portrait, crisp HD, crop 4:5)..."
                className="min-h-[42px] min-w-[200px] flex-1 rounded-xl border border-white/10 bg-black/40 px-3.5 text-xs text-white placeholder:text-zinc-500 focus:border-[#00C2B8] focus:outline-none"
              />
              <VoiceMicButton
                compact
                disabled={aiRunning}
                onTranscript={(txt) =>
                  setAiPrompt((prev) => (prev.trim() ? `${prev.trim()} ${txt}` : txt))
                }
                onError={(msg) => setAiError(msg)}
              />
              <button
                type="button"
                disabled={aiRunning}
                onClick={() => handleRunAIPhotoEdit(false)}
                className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#00C2B8] px-4 text-xs font-bold text-[#041416] hover:bg-[#19D4CA] disabled:opacity-60"
              >
                {aiRunning ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Editing...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3.5 w-3.5" />
                    <span>{isOnline ? 'AI Edit' : 'Smart Edit'}</span>
                  </>
                )}
              </button>
            </div>

            {aiSummary && (
              <p className="text-[11px] text-zinc-200" dir="auto">
                {aiSummary}
              </p>
            )}
            {aiError && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200">
                <span>{aiError}</span>
                <button
                  type="button"
                  onClick={() => handleRunAIPhotoEdit(true)}
                  className="shrink-0 rounded-md bg-white/15 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-white/25"
                >
                  Instant Offline Edit
                </button>
              </div>
            )}

            {aiLooks.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {aiLooks.map((look, i) => (
                  <button
                    key={`${look.name}_${i}`}
                    type="button"
                    onClick={() => {
                      setColor({ ...look.color });
                      setActiveLookIdx(i);
                    }}
                    className={`min-h-[32px] rounded-lg border px-2.5 text-[11px] font-medium transition-colors ${
                      activeLookIdx === i
                        ? 'border-[#00C2B8] bg-[#00C2B8]/18 text-[#00C2B8]'
                        : 'border-white/10 bg-white/6 text-zinc-300 hover:bg-white/12'
                    }`}
                  >
                    {look.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
            <div className="flex min-h-[340px] items-center justify-center rounded-2xl border border-white/8 bg-[#0E1015] p-4">
              <canvas
                ref={canvasRef}
                onPointerDown={(e) => {
                  if (overlayText.trim()) {
                    setDraggingText(true);
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }
                }}
                onPointerMove={updateTextPosFromPointer}
                onPointerUp={() => setDraggingText(false)}
                className="max-h-[56vh] max-w-full touch-none rounded-lg object-contain shadow-xl"
              />
            </div>

            <div className="flex flex-col justify-between rounded-2xl border border-white/8 bg-[#12141A] p-4">
              <div>
                <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#181B23] p-1">
                  {(
                    [
                      { id: 'adjust', label: 'Adjust', icon: Sliders },
                      { id: 'filters', label: 'Filters', icon: Sparkles },
                      { id: 'crop', label: 'Crop', icon: RotateCw },
                      { id: 'text', label: 'Text', icon: Type },
                    ] as const
                  ).map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setActiveTab(t.id)}
                        className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                          activeTab === t.id
                            ? 'bg-[#00C2B8] text-[#061214]'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4 max-h-[46vh] space-y-3 overflow-y-auto pr-1">
                  {activeTab === 'adjust' && (
                    <>
                      {(
                        [
                          { label: 'HD Enhance', key: 'enhance', min: 0, max: 100 },
                          { label: 'Exposure', key: 'exposure', min: -50, max: 50 },
                          { label: 'Brightness', key: 'brightness', min: -50, max: 50 },
                          { label: 'Contrast', key: 'contrast', min: -50, max: 50 },
                          { label: 'Highlights', key: 'highlights', min: -50, max: 50 },
                          { label: 'Shadows', key: 'shadows', min: -50, max: 50 },
                          { label: 'Saturation', key: 'saturation', min: -100, max: 100 },
                          { label: 'Vibrance', key: 'vibrance', min: -100, max: 100 },
                          { label: 'Temperature', key: 'temperature', min: -50, max: 50 },
                          { label: 'Sharpness', key: 'sharpness', min: 0, max: 100 },
                          { label: 'Denoise', key: 'denoise', min: 0, max: 100 },
                          { label: 'Vignette', key: 'vignette', min: 0, max: 100 },
                          { label: 'Blur', key: 'blur', min: 0, max: 12 },
                        ] as const
                      ).map((ctrl) => (
                        <div key={ctrl.key}>
                          <div className="flex justify-between text-xs">
                            <span className="text-zinc-300">{ctrl.label}</span>
                            <span className="font-mono-tabular text-zinc-400">
                              {color[ctrl.key]}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={ctrl.min}
                            max={ctrl.max}
                            value={color[ctrl.key]}
                            onChange={(e) => updateColor({ [ctrl.key]: Number(e.target.value) })}
                            className="studio-slider mt-1 w-full"
                          />
                        </div>
                      ))}
                    </>
                  )}

                  {activeTab === 'filters' && (
                    <div className="grid grid-cols-2 gap-2">
                      {FILTER_PRESETS.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => updateColor({ preset: f.id })}
                          className={`min-h-[42px] rounded-xl border px-3 text-xs font-medium transition-colors ${
                            color.preset === f.id
                              ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                              : 'border-white/10 bg-[#181B23] text-zinc-300 hover:border-white/20'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {activeTab === 'crop' && (
                    <div className="space-y-4">
                      <div>
                        <span className="text-xs text-zinc-400">Aspect Ratio</span>
                        <div className="mt-2 grid grid-cols-5 gap-1.5">
                          {(['free', '1:1', '4:5', '16:9', '9:16'] as const).map((r) => (
                            <button
                              key={r}
                              type="button"
                              onClick={() => setAspect(r)}
                              className={`min-h-[40px] rounded-lg border text-xs font-medium ${
                                aspect === r
                                  ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                                  : 'border-white/10 bg-[#181B23] text-zinc-300'
                              }`}
                            >
                              {r === 'free' ? 'Free' : r}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-300">Crop Zoom</span>
                          <span className="font-mono-tabular text-zinc-400">{zoom.toFixed(2)}x</span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={2.5}
                          step={0.05}
                          value={zoom}
                          onChange={(e) => setZoom(Number(e.target.value))}
                          className="studio-slider mt-1 w-full"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-300">Rotate</span>
                          <span className="font-mono-tabular text-zinc-400">{rotateDeg}°</span>
                        </div>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          value={rotateDeg}
                          onChange={(e) => setRotateDeg(Number(e.target.value))}
                          className="studio-slider mt-1 w-full"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => setRotateDeg((d) => ((d + 90 + 180) % 360) - 180)}
                          className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#181B23] text-xs font-medium text-zinc-200 hover:bg-white/10"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                          <span>90°</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setFlipH((v) => !v)}
                          className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-medium ${
                            flipH
                              ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                              : 'border-white/10 bg-[#181B23] text-zinc-200'
                          }`}
                        >
                          <FlipHorizontal2 className="h-3.5 w-3.5" />
                          <span>Flip H</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setFlipV((v) => !v)}
                          className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-medium ${
                            flipV
                              ? 'border-[#00C2B8] bg-[#00C2B8]/15 text-[#00C2B8]'
                              : 'border-white/10 bg-[#181B23] text-zinc-200'
                          }`}
                        >
                          <FlipVertical2 className="h-3.5 w-3.5" />
                          <span>Flip V</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {activeTab === 'text' && (
                    <div className="space-y-3">
                      <div>
                        <label className="text-xs text-zinc-400">
                          Text Overlay (Urdu, Hindi or English · drag to position)
                        </label>
                        <input
                          type="text"
                          dir="auto"
                          value={overlayText}
                          onChange={(e) => setOverlayText(e.target.value)}
                          placeholder="Type caption or title..."
                          className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/10 bg-[#181B23] px-3 text-sm text-white placeholder:text-zinc-500 focus:border-[#00C2B8] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-zinc-400">Font</label>
                        <select
                          value={textFont}
                          onChange={(e) => setTextFont(e.target.value)}
                          className="mt-1 min-h-[40px] w-full rounded-xl border border-white/10 bg-[#181B23] px-3 text-xs text-white focus:border-[#00C2B8] focus:outline-none"
                        >
                          {CAPTION_FONTS.map((f) => (
                            <option key={f.value} value={f.value}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <label className="text-xs text-zinc-300">Color</label>
                        <input
                          type="color"
                          value={textColor}
                          onChange={(e) => setTextColor(e.target.value)}
                          className="h-9 w-16 cursor-pointer rounded border border-white/15 bg-transparent"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-300">Size</span>
                          <span className="font-mono-tabular text-zinc-400">{textSize}px</span>
                        </div>
                        <input
                          type="range"
                          min={24}
                          max={120}
                          value={textSize}
                          onChange={(e) => setTextSize(Number(e.target.value))}
                          className="studio-slider mt-1 w-full"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-5 flex items-center justify-between gap-2 border-t border-white/8 pt-4">
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/10 px-3 text-xs font-medium text-zinc-300 hover:bg-white/10"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPhoto('image/png')}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#00C2B8]/40 bg-[#00C2B8]/15 px-3.5 text-xs font-semibold text-[#00C2B8] hover:bg-[#00C2B8]/25"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download PNG</span>
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
