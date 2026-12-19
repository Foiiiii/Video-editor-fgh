import React, { useRef, useState } from 'react';
import {
  Aperture,
  ArrowLeftRight,
  AudioLines,
  Blend,
  Camera,
  Captions,
  Check,
  ChevronLeft,
  Copy,
  Crop,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  Gauge,
  Layers,
  Loader2,
  Maximize2,
  Mic,
  Music,
  Palette,
  Pipette,
  RefreshCw,
  Repeat,
  RotateCcw,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import {
  DEFAULT_COLOR_SETTINGS,
  type AspectRatio,
  type AudioTrackClip,
  type BlendModeType,
  type ClipAnimation,
  type ColorSettings,
  type FilterPreset,
  type MaskType,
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
  generateSrtString,
  parseSrtString,
} from '../lib/mediaUtils';
import { SOUND_PRESETS } from '../lib/audioPresets';
import { VOICE_EFFECTS, type BeatAnalysisResult, type VoiceEffectId } from '../lib/audioFx';
import { getFilterPresetCss } from '../lib/renderFrame';
import type { SelectionTarget } from './CapCutTimeline';
import { ColorGradeDrawer, type CapturedFrameData } from './ColorGradeDrawer';
import { EnhanceDrawer } from './EnhanceDrawer';
import { ProCaptionsDrawer } from './ProCaptionsDrawer';

export type DrawerTool =
  | null
  | 'speed'
  | 'volume'
  | 'anim'
  | 'filters'
  | 'adjust'
  | 'grade'
  | 'enhance'
  | 'effects'
  | 'transition'
  | 'transform'
  | 'mask'
  | 'chroma'
  | 'blend'
  | 'opacity'
  | 'audio'
  | 'text-edit'
  | 'text-style'
  | 'text-font'
  | 'text-anim'
  | 'stickers'
  | 'canvas'
  | 'captions'
  | 'audio-fade'
  | 'audio-speed'
  | 'audio-fx'
  | 'audio-beats'
  | 'motion';

interface CapCutBottomBarProps {
  project: VideoProject;
  selection: SelectionTarget;
  selectedClip: TimelineClip | null;
  selectedAudio: AudioTrackClip | null;
  selectedText: TextOverlay | null;
  activeDrawer: DrawerTool;
  onOpenDrawer: (tool: DrawerTool) => void;
  onSelect: (sel: SelectionTarget) => void;
  onUpdateProject: (patch: Partial<VideoProject>, commit?: boolean) => void;
  onUpdateClip: (id: string, patch: Partial<TimelineClip>, commit?: boolean) => void;
  onUpdateAudio: (id: string, patch: Partial<AudioTrackClip>, commit?: boolean) => void;
  onUpdateText: (id: string, patch: Partial<TextOverlay>, commit?: boolean) => void;
  onApplyFilterToAll: (preset: FilterPreset, intensity: number) => void;
  onApplyColorToAll: (color: ColorSettings) => void;
  onApplyTransitionToAll: (trans: TransitionType, duration: number) => void;
  onApplyCaptionStyleToAll: (patch: Partial<TextOverlay>) => void;
  onSplit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDeleteTextById: (id: string) => void;
  onSelectAndSeek: (ov: TextOverlay) => void;
  onFreezeFrame: () => void;
  onExtractAudio: (clip: TimelineClip) => void;
  onReorderClip: (clip: TimelineClip, dir: -1 | 1) => void;
  onReplaceClipClick: (clipId: string) => void;
  onAddOverlayClick: () => void;
  onAddText: () => void;
  onAddSticker: (emoji: string) => void;
  onImportAudioFiles: (files: FileList) => void;
  onAddSoundPreset: (presetId: string) => void;
  onSaveVoiceover: (blob: Blob, durationSec: number) => void;
  onAddCaptions: (caps: TextOverlay[]) => void;
  onImportMediaClick: () => void;
  onOpenExport: () => void;
  onCaptureCurrentFrame: () => CapturedFrameData | null;
  onApplyAudioFx: (audioId: string, fx: VoiceEffectId) => Promise<void>;
  onDetectAudioBeats: (audioId: string) => Promise<BeatAnalysisResult | null>;
  onLoopAudioToProject: (audioId: string) => void;
  onAutoCutSilence: (clipId: string) => Promise<string>;
}

const FILTERS: Array<{ id: FilterPreset; label: string }> = [
  { id: 'original', label: 'Original' },
  { id: 'cinematic', label: 'Cinema' },
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cool' },
  { id: 'vintage', label: 'Vintage' },
  { id: 'noir', label: 'B&W' },
  { id: 'vivid', label: 'Vivid' },
  { id: 'faded', label: 'Fade' },
  { id: 'moody', label: 'Moody' },
  { id: 'golden', label: 'Golden' },
  { id: 'cyber', label: 'Cyber' },
  { id: 'matte', label: 'Matte' },
];

const EFFECTS: Array<{ id: VideoEffectType; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'blur', label: 'Blur' },
  { id: 'glitch', label: 'Glitch' },
  { id: 'vhs', label: 'VHS' },
  { id: 'shake', label: 'Shake' },
  { id: 'grain', label: 'Grain' },
  { id: 'light-leak', label: 'Leak' },
  { id: 'flash', label: 'Flash' },
  { id: 'zoom-pulse', label: 'Pulse' },
  { id: 'cinema-bars', label: 'Bars' },
];

const TRANSITIONS: Array<{ id: TransitionType; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'dissolve', label: 'Mix' },
  { id: 'slide-left', label: 'Slide L' },
  { id: 'slide-right', label: 'Slide R' },
  { id: 'zoom-in', label: 'Zoom In' },
  { id: 'zoom-out', label: 'Zoom Out' },
  { id: 'wipe-right', label: 'Wipe' },
  { id: 'spin', label: 'Spin' },
  { id: 'flash-white', label: 'Flash' },
];

const CLIP_ANIMS: Array<{ id: ClipAnimation; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'fade-in', label: 'Fade' },
  { id: 'zoom-in', label: 'Zoom' },
  { id: 'slide-up', label: 'Slide Up' },
  { id: 'slide-left', label: 'Slide L' },
  { id: 'spin-in', label: 'Spin' },
  { id: 'pop', label: 'Pop' },
];

const MASKS: Array<{ id: MaskType; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'circle', label: 'Circle' },
  { id: 'rounded', label: 'Rounded' },
  { id: 'split-h', label: 'Split H' },
  { id: 'split-v', label: 'Split V' },
  { id: 'diamond', label: 'Diamond' },
];

const BLEND_MODES: Array<{ id: BlendModeType; label: string }> = [
  { id: 'source-over', label: 'Normal' },
  { id: 'screen', label: 'Screen' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'darken', label: 'Darken' },
];

const RATIOS: AspectRatio[] = ['9:16', '16:9', '1:1', '4:5', '3:4', '21:9'];
const BG_COLORS = ['#000000', '#FFFFFF', '#111827', '#064E3B', '#312E81', '#7F1D1D', '#78350F'];
const STICKERS = ['🔥', '✨', '❤️', '😂', '🚀', '💯', '🎬', '⭐', '👍', '💥', '👑', '🎵', '📌', '⚡', '✅', '🙌'];
const TEXT_STYLES: Array<{
  label: string;
  color: string;
  bgColor: string;
  bgOpacity: number;
  outline: boolean;
  shadow: boolean;
}> = [
  { label: 'Classic', color: '#FFFFFF', bgColor: '#000000', bgOpacity: 0, outline: true, shadow: true },
  { label: 'Box Dark', color: '#FFFFFF', bgColor: '#000000', bgOpacity: 0.78, outline: false, shadow: false },
  { label: 'Box White', color: '#0A0B0E', bgColor: '#FFFFFF', bgOpacity: 0.92, outline: false, shadow: false },
  { label: 'Teal Pop', color: '#041416', bgColor: '#00C2B8', bgOpacity: 0.95, outline: false, shadow: false },
  { label: 'Yellow Sub', color: '#FFE54C', bgColor: '#000000', bgOpacity: 0.65, outline: true, shadow: true },
  { label: 'Minimal', color: '#FFFFFF', bgColor: '#000000', bgOpacity: 0, outline: false, shadow: true },
];

const ToolbarBtn: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  active?: boolean;
  danger?: boolean;
  onClick: () => void;
}> = ({ icon: Icon, label, active, danger, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`flex min-w-[58px] shrink-0 flex-col items-center justify-center gap-1 rounded-xl px-2 py-2 transition-colors ${
      active
        ? 'text-[#00C2B8]'
        : danger
          ? 'text-red-400 hover:bg-red-500/10'
          : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white'
    }`}
  >
    <Icon className="h-[19px] w-[19px]" />
    <span className="text-[10px] font-medium leading-none whitespace-nowrap">{label}</span>
  </button>
);

export const CapCutBottomBar: React.FC<CapCutBottomBarProps> = ({
  project,
  selection,
  selectedClip,
  selectedAudio,
  selectedText,
  activeDrawer,
  onOpenDrawer,
  onSelect,
  onUpdateProject,
  onUpdateClip,
  onUpdateAudio,
  onUpdateText,
  onApplyFilterToAll,
  onApplyColorToAll,
  onApplyTransitionToAll,
  onApplyCaptionStyleToAll,
  onSplit,
  onDuplicate,
  onDelete,
  onDeleteTextById,
  onSelectAndSeek,
  onFreezeFrame,
  onExtractAudio,
  onReorderClip,
  onReplaceClipClick,
  onAddOverlayClick,
  onAddText,
  onAddSticker,
  onImportAudioFiles,
  onAddSoundPreset,
  onSaveVoiceover,
  onAddCaptions,
  onImportMediaClick,
  onOpenExport,
  onCaptureCurrentFrame,
  onApplyAudioFx,
  onDetectAudioBeats,
  onLoopAudioToProject,
  onAutoCutSilence,
}) => {
  const audioInputRef = useRef<HTMLInputElement>(null);
  const srtInputRef = useRef<HTMLInputElement>(null);

  // Voice-over recording state
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [micErr, setMicErr] = useState<string | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<number | null>(null);
  const recStartRef = useRef<number>(0);

  // Auto Captions inline state
  const [aiLang, setAiLang] = useState<'auto' | 'ur' | 'en' | 'hi'>('auto');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiErr, setAiErr] = useState<string | null>(null);
  const [aiMsg, setAiMsg] = useState<string | null>(null);

  // Audio Pro & Auto-Cut state
  const [fxBusy, setFxBusy] = useState<string | null>(null);
  const [fxNote, setFxNote] = useState<string | null>(null);
  const [beatBusy, setBeatBusy] = useState(false);
  const [beatResult, setBeatResult] = useState<BeatAnalysisResult | null>(null);
  const [autoCutBusy, setAutoCutBusy] = useState(false);
  const [autoCutToast, setAutoCutToast] = useState<string | null>(null);

  const primaryThumb = selectedClip
    ? project.mediaAssets.find((m) => m.id === selectedClip.mediaId)?.thumbnailDataUrl
    : project.mediaAssets.find((m) => m.thumbnailDataUrl)?.thumbnailDataUrl;

  const startVoiceover = async () => {
    setMicErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const rec = new MediaRecorder(stream, { mimeType });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) window.clearInterval(timerRef.current);
        const dur = Math.max(0.5, (Date.now() - recStartRef.current) / 1000);
        onSaveVoiceover(new Blob(chunks, { type: mimeType }), dur);
        setRecording(false);
        setRecordSec(0);
      };
      recStartRef.current = Date.now();
      rec.start(150);
      recRef.current = rec;
      setRecording(true);
      setRecordSec(0);
      timerRef.current = window.setInterval(() => {
        setRecordSec(Math.floor((Date.now() - recStartRef.current) / 1000));
      }, 250);
    } catch {
      setMicErr('Microphone permission denied or unavailable.');
    }
  };

  const stopVoiceover = () => {
    if (recRef.current && recRef.current.state !== 'inactive') {
      recRef.current.stop();
    }
  };

  const runAutoCaptions = async () => {
    setAiErr(null);
    setAiMsg(null);
    setAiLoading(true);
    try {
      const payload = await extractTimelineAudioWavBase64(project);
      const res = await fetch('/api/ai/auto-captions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, language: aiLang }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Auto captions failed');
      const segs = (data.segments || []) as Array<{ startSec: number; endSec: number; text: string }>;
      if (segs.length === 0) {
        setAiErr('No speech detected in audio.');
        return;
      }
      const overlays: TextOverlay[] = segs.map((s, idx) => ({
        id: `cap_${Date.now()}_${idx}`,
        text: s.text,
        startTime: s.startSec,
        duration: Math.max(0.4, s.endSec - s.startSec),
        x: 0.5,
        y: 0.82,
        fontFamily: 'Plus Jakarta Sans',
        fontSize: 46,
        color: '#FFFFFF',
        bgColor: '#000000',
        bgOpacity: 0.72,
        bold: true,
        italic: false,
        align: 'center',
        outline: true,
        shadow: true,
        letterSpacing: 0,
        rotationDeg: 0,
        animation: 'fade',
        isCaption: true,
        isSticker: false,
      }));
      onAddCaptions(overlays);
      setAiMsg(`Added ${overlays.length} synced captions (${data.detectedLanguage || 'Detected'}).`);
    } catch (err) {
      setAiErr(err instanceof Error ? err.message : 'Caption generation failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleImportSrt = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const parsed = parseSrtString(text);
    if (parsed.length > 0) {
      onAddCaptions(parsed);
      setAiMsg(`Imported ${parsed.length} subtitles from SRT.`);
      setAiErr(null);
    } else {
      setAiErr('Could not find valid subtitle entries in that SRT file.');
    }
  };

  const activeClipOrFirst = selectedClip ?? project.clips[0] ?? null;

  const drawerTitleMap: Record<NonNullable<DrawerTool>, string> = {
    speed: 'Speed',
    volume: 'Volume',
    anim: 'Animation',
    filters: 'Filters',
    adjust: 'Adjust',
    grade: 'Color Grading (Pro)',
    enhance: 'HD Quality Enhance',
    effects: 'Video Effects',
    transition: 'Transitions',
    transform: 'Transform & Crop',
    mask: 'Mask',
    chroma: 'Chroma Key',
    blend: 'Blend Mode',
    opacity: 'Opacity',
    audio: 'Audio & Sounds',
    'text-edit': 'Edit Text',
    'text-style': 'Text Style',
    'text-font': 'Font',
    'text-anim': 'Text Animation',
    stickers: 'Stickers',
    canvas: 'Ratio & Canvas',
    captions: 'Auto Captions Studio',
    'audio-fade': 'Fade In / Out',
    'audio-speed': 'Audio Speed',
    'audio-fx': 'Voice Effects & Noise Fix',
    'audio-beats': 'Beat Sync & BPM',
    motion: 'Motion Keyframes',
  };

  return (
    <div className="relative z-30 bg-[#0D0F14] border-t border-white/[0.08] pb-safe">
      {autoCutToast && (
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#141A22] px-4 py-2 text-xs text-[#00C2B8]">
          <span>{autoCutToast}</span>
          <button
            type="button"
            onClick={() => setAutoCutToast(null)}
            className="text-zinc-400 hover:text-white"
            aria-label="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {/* Slide-Up Minimal Tool Sheet (CapCut style) */}
      {activeDrawer && (
        <div className="border-b border-white/[0.08] bg-[#141720] px-3.5 pt-2 pb-2.5 h-[188px] overflow-y-auto no-scrollbar">
          {/* Sheet Header */}
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-white">{drawerTitleMap[activeDrawer]}</span>
            <div className="flex items-center gap-2">
              {activeDrawer === 'filters' && activeClipOrFirst && (
                <button
                  type="button"
                  onClick={() =>
                    onApplyFilterToAll(activeClipOrFirst.color.preset, activeClipOrFirst.color.intensity)
                  }
                  className="rounded-lg bg-white/8 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/15"
                >
                  Apply to all
                </button>
              )}
              {activeDrawer === 'transition' && selectedClip && (
                <button
                  type="button"
                  onClick={() =>
                    onApplyTransitionToAll(selectedClip.transitionIn, selectedClip.transitionDuration)
                  }
                  className="rounded-lg bg-white/8 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/15"
                >
                  Apply to all
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenDrawer(null)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
                aria-label="Done"
              >
                <Check className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* SPEED */}
          {activeDrawer === 'speed' && selectedClip && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                {[0.25, 0.5, 1, 1.5, 2, 3, 4].map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => {
                      const ratio = selectedClip.speed / sp;
                      onUpdateClip(
                        selectedClip.id,
                        { speed: sp, duration: Math.max(0.3, Number((selectedClip.duration * ratio).toFixed(2))) },
                        true
                      );
                    }}
                    className={`flex-1 rounded-lg py-1.5 text-xs font-mono-tabular font-medium ${
                      Math.abs(selectedClip.speed - sp) < 0.05
                        ? 'bg-white text-black'
                        : 'bg-white/8 text-zinc-300'
                    }`}
                  >
                    {sp}x
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-zinc-400 w-10 font-mono-tabular">{selectedClip.speed.toFixed(2)}x</span>
                <input
                  type="range"
                  min={0.25}
                  max={4}
                  step={0.05}
                  value={selectedClip.speed}
                  onChange={(e) => {
                    const ns = Number(e.target.value);
                    const ratio = selectedClip.speed / ns;
                    onUpdateClip(
                      selectedClip.id,
                      { speed: ns, duration: Math.max(0.3, Number((selectedClip.duration * ratio).toFixed(2))) },
                      false
                    );
                  }}
                  onPointerUp={() => onUpdateClip(selectedClip.id, {}, true)}
                  className="studio-slider flex-1"
                />
              </div>
              <div>
                <div className="mb-1.5 text-[11px] text-zinc-400">Speed Curve</div>
                <div className="grid grid-cols-4 gap-2">
                  {(['normal', 'montage', 'hero', 'bullet'] as SpeedCurvePreset[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => onUpdateClip(selectedClip.id, { speedCurve: c }, true)}
                      className={`rounded-lg py-1.5 text-xs capitalize ${
                        selectedClip.speedCurve === c
                          ? 'bg-[#00C2B8] font-semibold text-[#041416]'
                          : 'bg-white/8 text-zinc-300'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* VOLUME (Clip or Audio) */}
          {activeDrawer === 'volume' && (selectedClip || selectedAudio) && (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    if (selectedAudio) onUpdateAudio(selectedAudio.id, { muted: !selectedAudio.muted }, true);
                    else if (selectedClip) onUpdateClip(selectedClip.id, { muted: !selectedClip.muted }, true);
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white"
                >
                  {(selectedAudio?.muted ?? selectedClip?.muted) ? (
                    <VolumeX className="h-4 w-4 text-red-400" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-[#00C2B8]" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={selectedAudio ? selectedAudio.volume : selectedClip!.volume}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (selectedAudio) onUpdateAudio(selectedAudio.id, { volume: v, muted: v === 0 }, false);
                    else if (selectedClip) onUpdateClip(selectedClip.id, { volume: v, muted: v === 0 }, false);
                  }}
                  onPointerUp={() => {
                    if (selectedAudio) onUpdateAudio(selectedAudio.id, {}, true);
                    else if (selectedClip) onUpdateClip(selectedClip.id, {}, true);
                  }}
                  className="studio-slider flex-1"
                />
                <span className="w-11 text-right font-mono-tabular text-xs text-white">
                  {Math.round((selectedAudio ? selectedAudio.volume : selectedClip!.volume) * 100)}%
                </span>
              </div>
            </div>
          )}

          {/* AUDIO FADE */}
          {activeDrawer === 'audio-fade' && selectedAudio && (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-zinc-400">Fade In</span>
                  <span className="font-mono-tabular text-white">{selectedAudio.fadeIn.toFixed(1)}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={3}
                  step={0.1}
                  value={selectedAudio.fadeIn}
                  onChange={(e) => onUpdateAudio(selectedAudio.id, { fadeIn: Number(e.target.value) }, false)}
                  onPointerUp={() => onUpdateAudio(selectedAudio.id, {}, true)}
                  className="studio-slider w-full"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-zinc-400">Fade Out</span>
                  <span className="font-mono-tabular text-white">{selectedAudio.fadeOut.toFixed(1)}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={3}
                  step={0.1}
                  value={selectedAudio.fadeOut}
                  onChange={(e) => onUpdateAudio(selectedAudio.id, { fadeOut: Number(e.target.value) }, false)}
                  onPointerUp={() => onUpdateAudio(selectedAudio.id, {}, true)}
                  className="studio-slider w-full"
                />
              </div>
            </div>
          )}

          {/* AUDIO SPEED */}
          {activeDrawer === 'audio-speed' && selectedAudio && (
            <div className="flex items-center gap-3">
              <span className="w-11 font-mono-tabular text-xs text-white">{selectedAudio.speed.toFixed(2)}x</span>
              <input
                type="range"
                min={0.5}
                max={2}
                step={0.05}
                value={selectedAudio.speed}
                onChange={(e) => {
                  const ns = Number(e.target.value);
                  const ratio = selectedAudio.speed / ns;
                  onUpdateAudio(
                    selectedAudio.id,
                    { speed: ns, duration: Math.max(0.3, Number((selectedAudio.duration * ratio).toFixed(2))) },
                    false
                  );
                }}
                onPointerUp={() => onUpdateAudio(selectedAudio.id, {}, true)}
                className="studio-slider flex-1"
              />
            </div>
          )}

          {/* FILTERS (Live Visual Thumbnails like CapCut) */}
          {activeDrawer === 'filters' && activeClipOrFirst && (
            <div className="space-y-3">
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {FILTERS.map((f) => {
                  const active = activeClipOrFirst.color.preset === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() =>
                        onUpdateClip(
                          activeClipOrFirst.id,
                          { color: { ...activeClipOrFirst.color, preset: f.id } },
                          true
                        )
                      }
                      className="flex shrink-0 flex-col items-center gap-1"
                    >
                      <div
                        className={`h-14 w-14 overflow-hidden rounded-xl border-2 ${
                          active ? 'border-[#00C2B8]' : 'border-transparent'
                        }`}
                      >
                        {primaryThumb ? (
                          <img
                            src={primaryThumb}
                            alt={f.label}
                            style={{ filter: getFilterPresetCss(f.id) }}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div
                            style={{ filter: getFilterPresetCss(f.id) }}
                            className="h-full w-full bg-gradient-to-br from-teal-500 via-indigo-600 to-amber-500"
                          />
                        )}
                      </div>
                      <span className={`text-[10px] ${active ? 'font-semibold text-[#00C2B8]' : 'text-zinc-400'}`}>
                        {f.label}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-zinc-400 w-16">Intensity</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={activeClipOrFirst.color.intensity ?? 100}
                  onChange={(e) =>
                    onUpdateClip(
                      activeClipOrFirst.id,
                      { color: { ...activeClipOrFirst.color, intensity: Number(e.target.value) } },
                      false
                    )
                  }
                  onPointerUp={() => onUpdateClip(activeClipOrFirst.id, {}, true)}
                  className="studio-slider flex-1"
                />
                <span className="w-9 text-right font-mono-tabular text-xs text-white">
                  {activeClipOrFirst.color.intensity ?? 100}
                </span>
              </div>
            </div>
          )}

          {/* ADJUST (Color Grading) */}
          {activeDrawer === 'adjust' && activeClipOrFirst && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                {(
                  [
                    { key: 'brightness', label: 'Brightness', min: -50, max: 50 },
                    { key: 'contrast', label: 'Contrast', min: -50, max: 50 },
                    { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
                    { key: 'exposure', label: 'Exposure', min: -50, max: 50 },
                    { key: 'temperature', label: 'Temp', min: -50, max: 50 },
                    { key: 'tint', label: 'Tint', min: -50, max: 50 },
                    { key: 'fade', label: 'Fade', min: 0, max: 100 },
                    { key: 'vignette', label: 'Vignette', min: 0, max: 100 },
                  ] as const
                ).map((item) => (
                  <div key={item.key}>
                    <div className="flex justify-between text-[11px]">
                      <span className="text-zinc-400">{item.label}</span>
                      <span className="font-mono-tabular text-zinc-200">{activeClipOrFirst.color[item.key] ?? 0}</span>
                    </div>
                    <input
                      type="range"
                      min={item.min}
                      max={item.max}
                      value={activeClipOrFirst.color[item.key] ?? 0}
                      onChange={(e) =>
                        onUpdateClip(
                          activeClipOrFirst.id,
                          { color: { ...activeClipOrFirst.color, [item.key]: Number(e.target.value) } },
                          false
                        )
                      }
                      onPointerUp={() => onUpdateClip(activeClipOrFirst.id, {}, true)}
                      className="studio-slider w-full"
                    />
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateClip(activeClipOrFirst.id, { color: { ...DEFAULT_COLOR_SETTINGS } }, true)
                }
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset all adjustments</span>
              </button>
            </div>
          )}

          {/* VIDEO EFFECTS */}
          {activeDrawer === 'effects' && activeClipOrFirst && (
            <div className="space-y-3">
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {EFFECTS.map((ef) => {
                  const active = activeClipOrFirst.effect === ef.id;
                  return (
                    <button
                      key={ef.id}
                      type="button"
                      onClick={() => onUpdateClip(activeClipOrFirst.id, { effect: ef.id }, true)}
                      className={`min-h-[42px] shrink-0 rounded-xl px-3.5 text-xs font-medium transition-colors ${
                        active ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/8 text-zinc-200 hover:bg-white/14'
                      }`}
                    >
                      {ef.label}
                    </button>
                  );
                })}
              </div>
              {activeClipOrFirst.effect !== 'none' && (
                <div className="flex items-center gap-3">
                  <span className="w-16 text-xs text-zinc-400">Strength</span>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    value={activeClipOrFirst.effectIntensity ?? 75}
                    onChange={(e) =>
                      onUpdateClip(activeClipOrFirst.id, { effectIntensity: Number(e.target.value) }, false)
                    }
                    onPointerUp={() => onUpdateClip(activeClipOrFirst.id, {}, true)}
                    className="studio-slider flex-1"
                  />
                  <span className="w-8 text-right font-mono-tabular text-xs text-white">
                    {activeClipOrFirst.effectIntensity ?? 75}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* TRANSITIONS */}
          {activeDrawer === 'transition' && selectedClip && (
            <div className="space-y-3">
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {TRANSITIONS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onUpdateClip(selectedClip.id, { transitionIn: t.id }, true)}
                    className={`min-h-[42px] shrink-0 rounded-xl px-3.5 text-xs font-medium ${
                      selectedClip.transitionIn === t.id
                        ? 'bg-[#00C2B8] text-[#041416]'
                        : 'bg-white/8 text-zinc-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <span className="w-16 text-xs text-zinc-400">Duration</span>
                <input
                  type="range"
                  min={0.2}
                  max={1.5}
                  step={0.1}
                  value={selectedClip.transitionDuration}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, { transitionDuration: Number(e.target.value) }, false)
                  }
                  onPointerUp={() => onUpdateClip(selectedClip.id, {}, true)}
                  className="studio-slider flex-1"
                />
                <span className="w-10 text-right font-mono-tabular text-xs text-white">
                  {selectedClip.transitionDuration.toFixed(1)}s
                </span>
              </div>
            </div>
          )}

          {/* CLIP ANIMATION */}
          {activeDrawer === 'anim' && selectedClip && (
            <div className="space-y-3">
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {CLIP_ANIMS.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onUpdateClip(selectedClip.id, { animIn: a.id }, true)}
                    className={`min-h-[40px] shrink-0 rounded-xl px-3.5 text-xs font-medium ${
                      selectedClip.animIn === a.id
                        ? 'bg-[#00C2B8] text-[#041416]'
                        : 'bg-white/8 text-zinc-200'
                    }`}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <span className="w-16 text-xs text-zinc-400">Duration</span>
                <input
                  type="range"
                  min={0.2}
                  max={1.5}
                  step={0.1}
                  value={selectedClip.animDuration ?? 0.5}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, { animDuration: Number(e.target.value) }, false)
                  }
                  onPointerUp={() => onUpdateClip(selectedClip.id, {}, true)}
                  className="studio-slider flex-1"
                />
                <span className="w-10 text-right font-mono-tabular text-xs text-white">
                  {(selectedClip.animDuration ?? 0.5).toFixed(1)}s
                </span>
              </div>
            </div>
          )}

          {/* TRANSFORM / CROP / ROTATE / FLIP */}
          {activeDrawer === 'transform' && selectedClip && (
            <div className="space-y-3">
              <div className="grid grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateClip(
                      selectedClip.id,
                      { rotationDeg: ((selectedClip.rotationDeg + 90 + 180) % 360) - 180 },
                      true
                    )
                  }
                  className="flex min-h-[38px] items-center justify-center gap-1 rounded-xl bg-white/8 text-xs text-zinc-200"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span>90°</span>
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateClip(selectedClip.id, { flipH: !selectedClip.flipH }, true)}
                  className={`flex min-h-[38px] items-center justify-center gap-1 rounded-xl text-xs ${
                    selectedClip.flipH ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/8 text-zinc-200'
                  }`}
                >
                  <FlipHorizontal2 className="h-3.5 w-3.5" />
                  <span>Mirror</span>
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateClip(selectedClip.id, { flipV: !selectedClip.flipV }, true)}
                  className={`flex min-h-[38px] items-center justify-center gap-1 rounded-xl text-xs ${
                    selectedClip.flipV ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/8 text-zinc-200'
                  }`}
                >
                  <FlipVertical2 className="h-3.5 w-3.5" />
                  <span>Flip V</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateClip(
                      selectedClip.id,
                      { cropScale: 1, panX: 0, panY: 0, rotationDeg: 0, flipH: false, flipV: false },
                      true
                    )
                  }
                  className="flex min-h-[38px] items-center justify-center rounded-xl bg-white/8 text-xs text-zinc-300"
                >
                  Reset
                </button>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                <div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-zinc-400">Zoom / Crop</span>
                    <span className="font-mono-tabular text-zinc-200">{Math.round(selectedClip.cropScale * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={3.5}
                    step={0.05}
                    value={selectedClip.cropScale}
                    onChange={(e) => onUpdateClip(selectedClip.id, { cropScale: Number(e.target.value) }, false)}
                    onPointerUp={() => onUpdateClip(selectedClip.id, {}, true)}
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-zinc-400">Rotate</span>
                    <span className="font-mono-tabular text-zinc-200">{selectedClip.rotationDeg}°</span>
                  </div>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    value={selectedClip.rotationDeg}
                    onChange={(e) => onUpdateClip(selectedClip.id, { rotationDeg: Number(e.target.value) }, false)}
                    onPointerUp={() => onUpdateClip(selectedClip.id, {}, true)}
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-zinc-400">Move X</span>
                    <span className="font-mono-tabular text-zinc-200">{Math.round(selectedClip.panX * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={-0.85}
                    max={0.85}
                    step={0.02}
                    value={selectedClip.panX}
                    onChange={(e) => onUpdateClip(selectedClip.id, { panX: Number(e.target.value) }, false)}
                    onPointerUp={() => onUpdateClip(selectedClip.id, {}, true)}
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-zinc-400">Move Y</span>
                    <span className="font-mono-tabular text-zinc-200">{Math.round(selectedClip.panY * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={-0.85}
                    max={0.85}
                    step={0.02}
                    value={selectedClip.panY}
                    onChange={(e) => onUpdateClip(selectedClip.id, { panY: Number(e.target.value) }, false)}
                    onPointerUp={() => onUpdateClip(selectedClip.id, {}, true)}
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            </div>
          )}

          {/* MASK */}
          {activeDrawer === 'mask' && selectedClip && (
            <div className="grid grid-cols-3 gap-2">
              {MASKS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onUpdateClip(selectedClip.id, { mask: m.id }, true)}
                  className={`min-h-[42px] rounded-xl text-xs font-medium ${
                    selectedClip.mask === m.id ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/8 text-zinc-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}

          {/* CHROMA KEY (Green Screen) */}
          {activeDrawer === 'chroma' && selectedClip && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs text-white">
                  <input
                    type="checkbox"
                    checked={selectedClip.chromaKey}
                    onChange={(e) => onUpdateClip(selectedClip.id, { chromaKey: e.target.checked }, true)}
                    className="h-4 w-4 accent-[#00C2B8]"
                  />
                  <span>Enable Green Screen / Chroma Key</span>
                </label>
                <input
                  type="color"
                  value={selectedClip.chromaColor}
                  onChange={(e) => onUpdateClip(selectedClip.id, { chromaColor: e.target.value }, true)}
                  className="h-8 w-12 cursor-pointer rounded border border-white/15 bg-transparent"
                  aria-label="Key color"
                />
              </div>
              {selectedClip.chromaKey && (
                <div className="flex items-center gap-3">
                  <span className="w-16 text-xs text-zinc-400">Strength</span>
                  <input
                    type="range"
                    min={15}
                    max={140}
                    value={selectedClip.chromaThreshold}
                    onChange={(e) =>
                      onUpdateClip(selectedClip.id, { chromaThreshold: Number(e.target.value) }, false)
                    }
                    onPointerUp={() => onUpdateClip(selectedClip.id, {}, true)}
                    className="studio-slider flex-1"
                  />
                  <span className="w-8 text-right font-mono-tabular text-xs text-white">
                    {selectedClip.chromaThreshold}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* BLEND MODE */}
          {activeDrawer === 'blend' && selectedClip && (
            <div className="grid grid-cols-3 gap-2">
              {BLEND_MODES.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onUpdateClip(selectedClip.id, { blendMode: b.id }, true)}
                  className={`min-h-[40px] rounded-xl text-xs font-medium ${
                    selectedClip.blendMode === b.id ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/8 text-zinc-200'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          )}

          {/* OPACITY */}
          {activeDrawer === 'opacity' && selectedClip && (
            <div className="flex items-center gap-3">
              <span className="w-14 text-xs text-zinc-400">Opacity</span>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={selectedClip.opacity}
                onChange={(e) => onUpdateClip(selectedClip.id, { opacity: Number(e.target.value) }, false)}
                onPointerUp={() => onUpdateClip(selectedClip.id, {}, true)}
                className="studio-slider flex-1"
              />
              <span className="w-10 text-right font-mono-tabular text-xs text-white">
                {Math.round(selectedClip.opacity * 100)}%
              </span>
            </div>
          )}

          {/* CANVAS (Ratio & Background Blur/Color) */}
          {activeDrawer === 'canvas' && (
            <div className="space-y-3">
              <div className="grid grid-cols-6 gap-1.5">
                {RATIOS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => onUpdateProject({ aspectRatio: r }, true)}
                    className={`min-h-[38px] rounded-lg text-xs font-medium ${
                      project.aspectRatio === r ? 'bg-white text-black' : 'bg-white/8 text-zinc-300'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => onUpdateProject({ bgMode: 'blur' }, true)}
                  className={`min-h-[36px] shrink-0 rounded-xl px-3.5 text-xs font-medium ${
                    project.bgMode === 'blur' ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/8 text-zinc-200'
                  }`}
                >
                  Blur BG
                </button>
                {BG_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => onUpdateProject({ bgMode: 'color', bgColor: hex }, true)}
                    style={{ backgroundColor: hex }}
                    className={`h-8 w-8 shrink-0 rounded-full border-2 ${
                      project.bgMode === 'color' && project.bgColor === hex
                        ? 'border-[#00C2B8]'
                        : 'border-white/25'
                    }`}
                    aria-label={`Background color ${hex}`}
                  />
                ))}
              </div>
            </div>
          )}

          {/* AUDIO & SOUND EFFECTS */}
          {activeDrawer === 'audio' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white/10 px-3.5 text-xs font-medium text-white hover:bg-white/15"
                >
                  <Music className="h-4 w-4 text-[#00C2B8]" />
                  <span>From Device</span>
                </button>
                {!recording ? (
                  <button
                    type="button"
                    onClick={startVoiceover}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#00C2B8] px-3.5 text-xs font-semibold text-[#041416]"
                  >
                    <Mic className="h-4 w-4" />
                    <span>Voiceover</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopVoiceover}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-red-500 px-3.5 text-xs font-semibold text-white"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span className="font-mono-tabular">Stop {recordSec}s</span>
                  </button>
                )}
              </div>
              {micErr && <div className="text-xs text-red-300">{micErr}</div>}
              <div>
                <div className="mb-1.5 text-[11px] text-zinc-400">Built-in Sounds & Beats (Offline)</div>
                <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                  {SOUND_PRESETS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => onAddSoundPreset(s.id)}
                      className="flex min-h-[44px] shrink-0 flex-col items-start justify-center rounded-xl bg-white/8 px-3 text-left hover:bg-white/15"
                    >
                      <span className="text-xs font-medium text-white">{s.name}</span>
                      <span className="text-[10px] text-zinc-400">
                        {s.category} · {s.durationSec}s
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* STICKERS */}
          {activeDrawer === 'stickers' && (
            <div className="grid grid-cols-8 gap-2">
              {STICKERS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    onAddSticker(emoji);
                    onOpenDrawer(null);
                  }}
                  className="flex h-11 items-center justify-center rounded-xl bg-white/6 text-2xl hover:bg-white/15 active:scale-95"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          {/* TEXT EDIT */}
          {activeDrawer === 'text-edit' && selectedText && (
            <div className="space-y-2.5">
              <textarea
                rows={2}
                dir="auto"
                value={selectedText.text}
                onChange={(e) => onUpdateText(selectedText.id, { text: e.target.value }, false)}
                onBlur={() => onUpdateText(selectedText.id, {}, true)}
                className="w-full rounded-xl bg-white/8 p-2.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-[#00C2B8]"
              />
              <div className="flex items-center gap-3">
                <span className="w-12 text-xs text-zinc-400">Size</span>
                <input
                  type="range"
                  min={22}
                  max={140}
                  value={selectedText.fontSize}
                  onChange={(e) => onUpdateText(selectedText.id, { fontSize: Number(e.target.value) }, false)}
                  onPointerUp={() => onUpdateText(selectedText.id, {}, true)}
                  className="studio-slider flex-1"
                />
                <span className="w-9 text-right font-mono-tabular text-xs text-white">
                  {selectedText.fontSize}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="w-12 text-xs text-zinc-400">Rotate</span>
                <input
                  type="range"
                  min={-90}
                  max={90}
                  value={selectedText.rotationDeg ?? 0}
                  onChange={(e) => onUpdateText(selectedText.id, { rotationDeg: Number(e.target.value) }, false)}
                  onPointerUp={() => onUpdateText(selectedText.id, {}, true)}
                  className="studio-slider flex-1"
                />
                <span className="w-9 text-right font-mono-tabular text-xs text-white">
                  {selectedText.rotationDeg ?? 0}°
                </span>
              </div>
            </div>
          )}

          {/* TEXT STYLE */}
          {activeDrawer === 'text-style' && selectedText && (
            <div className="space-y-3">
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {TEXT_STYLES.map((st) => (
                  <button
                    key={st.label}
                    type="button"
                    onClick={() =>
                      onUpdateText(
                        selectedText.id,
                        {
                          color: st.color,
                          bgColor: st.bgColor,
                          bgOpacity: st.bgOpacity,
                          outline: st.outline,
                          shadow: st.shadow,
                        },
                        true
                      )
                    }
                    className="shrink-0 rounded-xl bg-white/8 px-3 py-2 text-xs font-semibold hover:bg-white/15"
                    style={{ color: st.bgOpacity > 0.5 ? st.color : '#fff' }}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="flex items-center gap-1.5 text-zinc-300">
                  <span>Text</span>
                  <input
                    type="color"
                    value={selectedText.color}
                    onChange={(e) => onUpdateText(selectedText.id, { color: e.target.value }, true)}
                    className="h-7 w-9 rounded bg-transparent"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-zinc-300">
                  <span>BG</span>
                  <input
                    type="color"
                    value={selectedText.bgColor}
                    onChange={(e) => onUpdateText(selectedText.id, { bgColor: e.target.value }, true)}
                    className="h-7 w-9 rounded bg-transparent"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => onUpdateText(selectedText.id, { bold: !selectedText.bold }, true)}
                  className={`rounded-lg px-2.5 py-1 font-bold ${
                    selectedText.bold ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/10 text-zinc-200'
                  }`}
                >
                  B
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateText(selectedText.id, { italic: !selectedText.italic }, true)}
                  className={`rounded-lg px-2.5 py-1 italic ${
                    selectedText.italic ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/10 text-zinc-200'
                  }`}
                >
                  I
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateText(selectedText.id, { outline: !selectedText.outline }, true)}
                  className={`rounded-lg px-2.5 py-1 ${
                    selectedText.outline ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/10 text-zinc-200'
                  }`}
                >
                  Stroke
                </button>
              </div>
              <div className="flex items-center gap-3">
                <span className="w-16 text-xs text-zinc-400">BG Opacity</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={selectedText.bgOpacity}
                  onChange={(e) => onUpdateText(selectedText.id, { bgOpacity: Number(e.target.value) }, false)}
                  onPointerUp={() => onUpdateText(selectedText.id, {}, true)}
                  className="studio-slider flex-1"
                />
              </div>
            </div>
          )}

          {/* TEXT FONT */}
          {activeDrawer === 'text-font' && selectedText && (
            <div className="grid grid-cols-2 gap-2">
              {[
                { val: 'Plus Jakarta Sans', label: 'Modern Sans' },
                { val: 'Georgia', label: 'Classic Serif' },
                { val: 'JetBrains Mono', label: 'Mono' },
                { val: 'Impact', label: 'Poster Bold' },
              ].map((f) => (
                <button
                  key={f.val}
                  type="button"
                  onClick={() => onUpdateText(selectedText.id, { fontFamily: f.val }, true)}
                  style={{ fontFamily: f.val }}
                  className={`min-h-[42px] rounded-xl text-sm ${
                    selectedText.fontFamily === f.val
                      ? 'bg-[#00C2B8] font-semibold text-[#041416]'
                      : 'bg-white/8 text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          {/* TEXT ANIMATION */}
          {activeDrawer === 'text-anim' && selectedText && (
            <div className="grid grid-cols-3 gap-2">
              {(['none', 'fade', 'pop', 'slide-up', 'bounce', 'typewriter'] as TextAnimation[]).map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => onUpdateText(selectedText.id, { animation: a }, true)}
                  className={`min-h-[40px] rounded-xl text-xs font-medium capitalize ${
                    selectedText.animation === a ? 'bg-[#00C2B8] text-[#041416]' : 'bg-white/8 text-zinc-200'
                  }`}
                >
                  {a}
                </button>
              ))}
            </div>
          )}

          {/* PRO COLOR GRADING (Auto Analyze + DaVinci Wheels + LUTs) */}
          {activeDrawer === 'grade' && activeClipOrFirst && (
            <ColorGradeDrawer
              clip={activeClipOrFirst}
              thumb={primaryThumb}
              onUpdateClip={onUpdateClip}
              onApplyColorToAll={onApplyColorToAll}
              onCaptureCurrentFrame={onCaptureCurrentFrame}
            />
          )}

          {/* MOTION KEYFRAMES (Ken Burns / Pan / Drift) */}
          {activeDrawer === 'motion' && selectedClip && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'none', label: 'None' },
                    { id: 'zoom-in', label: 'Zoom In' },
                    { id: 'zoom-out', label: 'Zoom Out' },
                    { id: 'pan-left', label: 'Pan Left' },
                    { id: 'pan-right', label: 'Pan Right' },
                    { id: 'drift-up', label: 'Drift Up' },
                  ] as Array<{ id: MotionKeyframePreset; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onUpdateClip(selectedClip.id, { motionPreset: m.id }, true)}
                    className={`min-h-[42px] rounded-xl text-xs font-medium ${
                      (selectedClip.motionPreset ?? 'none') === m.id
                        ? 'bg-[#00C2B8] font-semibold text-[#041416]'
                        : 'bg-white/8 text-zinc-200 hover:bg-white/14'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-zinc-400">
                Smooth animated camera keyframes baked identically into preview &amp; MP4 export.
              </p>
            </div>
          )}

          {/* AUDIO VOICE EFFECTS & NOISE REDUCTION */}
          {activeDrawer === 'audio-fx' && selectedAudio && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                {VOICE_EFFECTS.map((fx) => {
                  const busy = fxBusy === fx.id;
                  return (
                    <button
                      key={fx.id}
                      type="button"
                      disabled={Boolean(fxBusy)}
                      onClick={async () => {
                        setFxNote(null);
                        setFxBusy(fx.id);
                        try {
                          await onApplyAudioFx(selectedAudio.id, fx.id);
                          setFxNote(`Applied "${fx.label}" (undo restores original).`);
                        } catch (err) {
                          setFxNote(err instanceof Error ? err.message : 'Could not apply effect.');
                        } finally {
                          setFxBusy(null);
                        }
                      }}
                      className="flex min-h-[46px] flex-col items-start justify-center rounded-xl bg-white/8 px-3 py-1.5 text-left hover:bg-white/15 disabled:opacity-50"
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-white">{fx.label}</span>
                        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00C2B8]" />}
                      </div>
                      <span className="text-[10px] text-zinc-400">{fx.desc}</span>
                    </button>
                  );
                })}
              </div>
              {fxNote && <div className="text-[11px] text-[#00C2B8]">{fxNote}</div>}
            </div>
          )}

          {/* AUDIO BEAT DETECTION & LOOP */}
          {activeDrawer === 'audio-beats' && selectedAudio && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={beatBusy}
                  onClick={async () => {
                    setBeatBusy(true);
                    try {
                      const res = await onDetectAudioBeats(selectedAudio.id);
                      setBeatResult(res);
                    } finally {
                      setBeatBusy(false);
                    }
                  }}
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#00C2B8] px-3 text-xs font-semibold text-[#041416] disabled:opacity-60"
                >
                  {beatBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  <span>{beatBusy ? 'Scanning...' : 'Detect Beats'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onLoopAudioToProject(selectedAudio.id)}
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/15"
                >
                  <Repeat className="h-3.5 w-3.5 text-[#00C2B8]" />
                  <span>Loop to Video</span>
                </button>
              </div>
              {beatResult ? (
                <div className="space-y-1.5 rounded-xl bg-black/30 p-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">
                      {beatResult.bpm > 0 ? `~${beatResult.bpm} BPM` : 'Beats Detected'}
                    </span>
                    <span className="font-mono-tabular text-[#00C2B8]">
                      {beatResult.beatTimes.length} beats
                    </span>
                  </div>
                  <div className="flex gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
                    {beatResult.beatTimes.slice(0, 20).map((t) => (
                      <span
                        key={t}
                        className="shrink-0 rounded-md bg-white/8 px-1.5 py-0.5 font-mono-tabular text-[10px] text-zinc-300"
                      >
                        {t.toFixed(1)}s
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-zinc-400">
                  Scan music tempo (BPM) or loop the clip seamlessly to match your full video length.
                </p>
              )}
            </div>
          )}

          {/* WINK-STYLE HD QUALITY ENHANCER */}
          {activeDrawer === 'enhance' && activeClipOrFirst && (
            <EnhanceDrawer
              clip={activeClipOrFirst}
              onUpdateClip={onUpdateClip}
              onApplyColorToAll={onApplyColorToAll}
              onOpenExport={onOpenExport}
            />
          )}

          {/* PRO AUTO CAPTIONS STUDIO */}
          {activeDrawer === 'captions' && (
            <ProCaptionsDrawer
              project={project}
              selectedText={selectedText}
              onAddCaptions={onAddCaptions}
              onUpdateText={onUpdateText}
              onApplyStyleToAll={onApplyCaptionStyleToAll}
              onDeleteText={onDeleteTextById}
              onSelectAndSeek={onSelectAndSeek}
            />
          )}
        </div>
      )}

      {/* Primary Bottom Horizontal Icon Toolbar (CapCut Style) */}
      <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar px-2 py-1.5">
        {!selection && (
          <>
            <ToolbarBtn
              icon={Scissors}
              label="Edit"
              onClick={() => {
                if (project.clips[0]) onSelect({ kind: 'clip', id: project.clips[0].id });
                else onImportMediaClick();
              }}
            />
            <ToolbarBtn
              icon={Music}
              label="Audio"
              active={activeDrawer === 'audio'}
              onClick={() => onOpenDrawer(activeDrawer === 'audio' ? null : 'audio')}
            />
            <ToolbarBtn icon={Type} label="Text" onClick={onAddText} />
            <ToolbarBtn
              icon={Captions}
              label="Captions"
              active={activeDrawer === 'captions'}
              onClick={() => onOpenDrawer(activeDrawer === 'captions' ? null : 'captions')}
            />
            <ToolbarBtn
              icon={Aperture}
              label="Grade"
              active={activeDrawer === 'grade'}
              onClick={() => {
                if (project.clips[0]) onOpenDrawer(activeDrawer === 'grade' ? null : 'grade');
              }}
            />
            <ToolbarBtn
              icon={Sparkles}
              label="Enhance"
              active={activeDrawer === 'enhance'}
              onClick={() => {
                if (project.clips[0]) onOpenDrawer(activeDrawer === 'enhance' ? null : 'enhance');
              }}
            />
            <ToolbarBtn
              icon={Smile}
              label="Stickers"
              active={activeDrawer === 'stickers'}
              onClick={() => onOpenDrawer(activeDrawer === 'stickers' ? null : 'stickers')}
            />
            <ToolbarBtn icon={Layers} label="Overlay" onClick={onAddOverlayClick} />
            <ToolbarBtn
              icon={Wand2}
              label="Effects"
              active={activeDrawer === 'effects'}
              onClick={() => {
                if (project.clips[0]) {
                  onOpenDrawer(activeDrawer === 'effects' ? null : 'effects');
                }
              }}
            />
            <ToolbarBtn
              icon={Palette}
              label="Filters"
              active={activeDrawer === 'filters'}
              onClick={() => {
                if (project.clips[0]) {
                  onOpenDrawer(activeDrawer === 'filters' ? null : 'filters');
                }
              }}
            />
            <ToolbarBtn
              icon={SlidersHorizontal}
              label="Adjust"
              active={activeDrawer === 'adjust'}
              onClick={() => {
                if (project.clips[0]) {
                  onOpenDrawer(activeDrawer === 'adjust' ? null : 'adjust');
                }
              }}
            />
            <ToolbarBtn
              icon={Maximize2}
              label="Ratio"
              active={activeDrawer === 'canvas'}
              onClick={() => onOpenDrawer(activeDrawer === 'canvas' ? null : 'canvas')}
            />
          </>
        )}

        {selection?.kind === 'clip' && selectedClip && (
          <>
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                onOpenDrawer(null);
              }}
              className="mr-1 flex h-12 w-9 shrink-0 items-center justify-center rounded-xl bg-white/8 text-white"
              aria-label="Back to main tools"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <ToolbarBtn icon={Scissors} label="Split" onClick={onSplit} />
            <ToolbarBtn
              icon={Gauge}
              label="Speed"
              active={activeDrawer === 'speed'}
              onClick={() => onOpenDrawer(activeDrawer === 'speed' ? null : 'speed')}
            />
            {selectedClip.kind === 'video' && (
              <ToolbarBtn
                icon={Volume2}
                label="Volume"
                active={activeDrawer === 'volume'}
                onClick={() => onOpenDrawer(activeDrawer === 'volume' ? null : 'volume')}
              />
            )}
            <ToolbarBtn
              icon={Sparkles}
              label="Anim"
              active={activeDrawer === 'anim'}
              onClick={() => onOpenDrawer(activeDrawer === 'anim' ? null : 'anim')}
            />
            <ToolbarBtn
              icon={Aperture}
              label="Grade"
              active={activeDrawer === 'grade'}
              onClick={() => onOpenDrawer(activeDrawer === 'grade' ? null : 'grade')}
            />
            <ToolbarBtn
              icon={Sparkles}
              label="Enhance"
              active={activeDrawer === 'enhance'}
              onClick={() => onOpenDrawer(activeDrawer === 'enhance' ? null : 'enhance')}
            />
            <ToolbarBtn
              icon={Maximize2}
              label="Motion"
              active={activeDrawer === 'motion'}
              onClick={() => onOpenDrawer(activeDrawer === 'motion' ? null : 'motion')}
            />
            {selectedClip.kind === 'video' && (
              <ToolbarBtn
                icon={Scissors}
                label={autoCutBusy ? 'Cutting...' : 'Auto Cut'}
                active={autoCutBusy}
                onClick={async () => {
                  if (autoCutBusy) return;
                  setAutoCutBusy(true);
                  setAutoCutToast(null);
                  try {
                    const msg = await onAutoCutSilence(selectedClip.id);
                    setAutoCutToast(msg);
                    window.setTimeout(() => setAutoCutToast((cur) => (cur === msg ? null : cur)), 4500);
                  } finally {
                    setAutoCutBusy(false);
                  }
                }}
              />
            )}
            <ToolbarBtn
              icon={FlipHorizontal2}
              label="Mirror"
              active={selectedClip.flipH}
              onClick={() => onUpdateClip(selectedClip.id, { flipH: !selectedClip.flipH }, true)}
            />
            <ToolbarBtn
              icon={Palette}
              label="Filters"
              active={activeDrawer === 'filters'}
              onClick={() => onOpenDrawer(activeDrawer === 'filters' ? null : 'filters')}
            />
            <ToolbarBtn
              icon={SlidersHorizontal}
              label="Adjust"
              active={activeDrawer === 'adjust'}
              onClick={() => onOpenDrawer(activeDrawer === 'adjust' ? null : 'adjust')}
            />
            <ToolbarBtn
              icon={Wand2}
              label="Effects"
              active={activeDrawer === 'effects'}
              onClick={() => onOpenDrawer(activeDrawer === 'effects' ? null : 'effects')}
            />
            <ToolbarBtn
              icon={ArrowLeftRight}
              label="Trans"
              active={activeDrawer === 'transition'}
              onClick={() => onOpenDrawer(activeDrawer === 'transition' ? null : 'transition')}
            />
            <ToolbarBtn
              icon={Crop}
              label="Transform"
              active={activeDrawer === 'transform'}
              onClick={() => onOpenDrawer(activeDrawer === 'transform' ? null : 'transform')}
            />
            <ToolbarBtn
              icon={X}
              label="Mask"
              active={activeDrawer === 'mask'}
              onClick={() => onOpenDrawer(activeDrawer === 'mask' ? null : 'mask')}
            />
            <ToolbarBtn
              icon={Pipette}
              label="Chroma"
              active={activeDrawer === 'chroma'}
              onClick={() => onOpenDrawer(activeDrawer === 'chroma' ? null : 'chroma')}
            />
            <ToolbarBtn
              icon={Blend}
              label="Blend"
              active={activeDrawer === 'blend'}
              onClick={() => onOpenDrawer(activeDrawer === 'blend' ? null : 'blend')}
            />
            <ToolbarBtn
              icon={Layers}
              label={selectedClip.trackIndex === 0 ? 'To PIP' : 'To Main'}
              onClick={() =>
                onUpdateClip(selectedClip.id, { trackIndex: selectedClip.trackIndex === 0 ? 1 : 0 }, true)
              }
            />
            <ToolbarBtn
              icon={SlidersHorizontal}
              label="Opacity"
              active={activeDrawer === 'opacity'}
              onClick={() => onOpenDrawer(activeDrawer === 'opacity' ? null : 'opacity')}
            />
            <ToolbarBtn icon={Camera} label="Freeze" onClick={onFreezeFrame} />
            {selectedClip.kind === 'video' && (
              <ToolbarBtn icon={Music} label="Extract" onClick={() => onExtractAudio(selectedClip)} />
            )}
            <ToolbarBtn
              icon={ArrowLeftRight}
              label="Move L"
              onClick={() => onReorderClip(selectedClip, -1)}
            />
            <ToolbarBtn
              icon={ArrowLeftRight}
              label="Move R"
              onClick={() => onReorderClip(selectedClip, 1)}
            />
            <ToolbarBtn
              icon={RefreshCw}
              label="Replace"
              onClick={() => onReplaceClipClick(selectedClip.id)}
            />
            <ToolbarBtn icon={Copy} label="Copy" onClick={onDuplicate} />
            <ToolbarBtn icon={Trash2} label="Delete" danger onClick={onDelete} />
          </>
        )}

        {selection?.kind === 'text' && selectedText && (
          <>
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                onOpenDrawer(null);
              }}
              className="mr-1 flex h-12 w-9 shrink-0 items-center justify-center rounded-xl bg-white/8 text-white"
              aria-label="Back to main tools"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <ToolbarBtn
              icon={Type}
              label="Edit"
              active={activeDrawer === 'text-edit'}
              onClick={() => onOpenDrawer(activeDrawer === 'text-edit' ? null : 'text-edit')}
            />
            {!selectedText.isSticker && (
              <>
                <ToolbarBtn
                  icon={Palette}
                  label="Style"
                  active={activeDrawer === 'text-style'}
                  onClick={() => onOpenDrawer(activeDrawer === 'text-style' ? null : 'text-style')}
                />
                <ToolbarBtn
                  icon={Type}
                  label="Font"
                  active={activeDrawer === 'text-font'}
                  onClick={() => onOpenDrawer(activeDrawer === 'text-font' ? null : 'text-font')}
                />
              </>
            )}
            <ToolbarBtn
              icon={Sparkles}
              label="Anim"
              active={activeDrawer === 'text-anim'}
              onClick={() => onOpenDrawer(activeDrawer === 'text-anim' ? null : 'text-anim')}
            />
            <ToolbarBtn icon={Scissors} label="Split" onClick={onSplit} />
            <ToolbarBtn icon={Copy} label="Copy" onClick={onDuplicate} />
            <ToolbarBtn icon={Trash2} label="Delete" danger onClick={onDelete} />
          </>
        )}

        {selection?.kind === 'audio' && selectedAudio && (
          <>
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                onOpenDrawer(null);
              }}
              className="mr-1 flex h-12 w-9 shrink-0 items-center justify-center rounded-xl bg-white/8 text-white"
              aria-label="Back to main tools"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <ToolbarBtn
              icon={Volume2}
              label="Volume"
              active={activeDrawer === 'volume'}
              onClick={() => onOpenDrawer(activeDrawer === 'volume' ? null : 'volume')}
            />
            <ToolbarBtn
              icon={SlidersHorizontal}
              label="Fade"
              active={activeDrawer === 'audio-fade'}
              onClick={() => onOpenDrawer(activeDrawer === 'audio-fade' ? null : 'audio-fade')}
            />
            <ToolbarBtn
              icon={Gauge}
              label="Speed"
              active={activeDrawer === 'audio-speed'}
              onClick={() => onOpenDrawer(activeDrawer === 'audio-speed' ? null : 'audio-speed')}
            />
            <ToolbarBtn
              icon={AudioLines}
              label="Voice FX"
              active={activeDrawer === 'audio-fx'}
              onClick={() => onOpenDrawer(activeDrawer === 'audio-fx' ? null : 'audio-fx')}
            />
            <ToolbarBtn
              icon={Sparkles}
              label="Beats"
              active={activeDrawer === 'audio-beats'}
              onClick={() => onOpenDrawer(activeDrawer === 'audio-beats' ? null : 'audio-beats')}
            />
            <ToolbarBtn
              icon={Repeat}
              label="Loop"
              onClick={() => onLoopAudioToProject(selectedAudio.id)}
            />
            <ToolbarBtn icon={Scissors} label="Split" onClick={onSplit} />
            <ToolbarBtn icon={Copy} label="Copy" onClick={onDuplicate} />
            <ToolbarBtn icon={Trash2} label="Delete" danger onClick={onDelete} />
          </>
        )}
      </div>

      {/* Hidden File Inputs */}
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onImportAudioFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={srtInputRef}
        type="file"
        accept=".srt,.txt"
        className="hidden"
        onChange={(e) => {
          handleImportSrt(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
};
