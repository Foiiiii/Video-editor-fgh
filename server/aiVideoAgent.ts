import fs from 'fs';
import { GoogleGenAI } from '@google/genai';
import {
  CLOUD_EDITING_PRESETS,
  type CloudColorGrade,
  type CloudEDL,
  type CloudEDLSegment,
  type CloudEditingPreset,
  type CloudEditingPresetId,
  type CloudMusicMood,
  type CloudOutputRatio,
  type CloudOutputResolution,
  type CloudSilenceInterval,
  type CloudSubtitleCue,
  type CloudSubtitleStyleId,
  type CloudTransitionStyle,
  type CloudVideoAnalysis,
  type CloudVideoMeta,
} from '../src/types/cloudEdit.ts';
import {
  buildConstraintInstructionBlock,
  parsePromptConstraints,
} from '../src/lib/promptConstraints.ts';

const FAST_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen'] as const;
const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

function getAiClient(apiVersion?: 'v1beta'): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  return new GoogleGenAI({
    apiKey: key,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function extractJson(raw: string | undefined): string {
  const cleaned = (raw ?? '').trim();
  if (!cleaned) return '{}';
  const fenced = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : cleaned;
}

async function runFastGeminiJson(opts: {
  input: unknown;
  systemInstruction: string;
  schema: Record<string, unknown>;
}): Promise<{ data: Record<string, unknown>; model: string }> {
  const ai = getAiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured in Secrets.');
  }

  let lastErr: unknown = null;
  for (const model of FAST_MODELS) {
    const thinking = model === 'gemini-4-hydrogen' ? 'low' : 'minimal';
    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model,
          input: opts.input as never,
          system_instruction: opts.systemInstruction,
          generation_config: { thinking_level: thinking } as never,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: opts.schema,
          } as never,
        }),
        model === 'gemini-3.5-flash-lite' ? 16_000 : 20_000,
        model
      );
      const text = (interaction.output_text ?? '').trim();
      if (!text) throw new Error(`${model} returned empty output.`);
      const parsed = JSON.parse(extractJson(text)) as Record<string, unknown>;
      return { data: parsed, model };
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
        throw err;
      }
    }
  }
  throw lastErr ?? new Error('AI models temporarily unavailable.');
}

/**
 * Transcribes speech in the uploaded video using Gemini Audio Transcription (gemini-3.5-transcribe).
 * Gracefully falls back to empty cues if audio has no speech or API key is missing.
 */
export async function transcribeVideoAudio(
  audioMp3Path: string,
  durationSec: number,
  language: 'auto' | 'en' | 'ur' | 'hi'
): Promise<{ cues: CloudSubtitleCue[]; detectedLanguage: string }> {
  if (!fs.existsSync(audioMp3Path)) {
    return { cues: [], detectedLanguage: language === 'auto' ? 'unknown' : language };
  }
  const ai = getAiClient('v1beta');
  if (!ai) {
    return { cues: [], detectedLanguage: language === 'auto' ? 'unknown' : language };
  }

  const audioBase64 = fs.readFileSync(audioMp3Path).toString('base64');
  if (audioBase64.length > 18 * 1024 * 1024) {
    return { cues: [], detectedLanguage: language === 'auto' ? 'unknown' : language };
  }

  const langHint =
    language === 'ur'
      ? 'Transcribe spoken speech in Urdu script (اردو).'
      : language === 'hi'
        ? 'Transcribe spoken speech in Hindi Devanagari script (हिन्दी).'
        : language === 'en'
          ? 'Transcribe spoken speech in clear English.'
          : 'Auto-detect language (English, Urdu اردو, Hindi हिन्दी, etc.) and transcribe in native script.';

  const prompt = [
    langHint,
    `Audio length is ${durationSec.toFixed(1)}s.`,
    'Return short subtitle cues (2–7 words each) with accurate startSec and endSec.',
    'If there is no clear speech, return an empty segments array.',
  ].join(' ');

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          { type: 'audio', mime_type: 'audio/mp3', data: audioBase64 },
          { type: 'text', text: prompt },
        ] as never,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              detectedLanguage: { type: 'string' },
              segments: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    startSec: { type: 'number' },
                    endSec: { type: 'number' },
                    text: { type: 'string' },
                    speaker: { type: 'string' },
                  },
                  required: ['startSec', 'endSec', 'text'],
                },
              },
            },
            required: ['segments'],
          },
        } as never,
      }),
      25_000,
      'gemini-3.5-transcribe'
    );

    const parsed = JSON.parse(extractJson(interaction.output_text)) as {
      detectedLanguage?: string;
      segments?: Array<{ startSec: number; endSec: number; text: string; speaker?: string }>;
    };

    const cues: CloudSubtitleCue[] = (Array.isArray(parsed.segments) ? parsed.segments : [])
      .map((s) => ({
        startSec: Math.max(0, Math.min(durationSec, Number(s.startSec) || 0)),
        endSec: Math.max(0.2, Math.min(durationSec, Number(s.endSec) || 0)),
        text: String(s.text || '').trim(),
        ...(s.speaker ? { speaker: String(s.speaker).trim() } : {}),
      }))
      .filter((c) => c.text.length > 0 && c.endSec > c.startSec + 0.15)
      .slice(0, 120);

    return { cues, detectedLanguage: parsed.detectedLanguage || language };
  } catch {
    // Try compact fallback via fast text/audio model if transcribe route is unavailable
    try {
      const { data } = await runFastGeminiJson({
        input: [
          { type: 'audio', mime_type: 'audio/mp3', data: audioBase64 },
          { type: 'text', text: prompt },
        ],
        systemInstruction: 'Transcribe speech accurately with short subtitle timestamps as JSON.',
        schema: {
          type: 'object',
          properties: {
            detectedLanguage: { type: 'string' },
            segments: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  startSec: { type: 'number' },
                  endSec: { type: 'number' },
                  text: { type: 'string' },
                },
                required: ['startSec', 'endSec', 'text'],
              },
            },
          },
          required: ['segments'],
        },
      });
      const segs = Array.isArray(data.segments) ? data.segments : [];
      const cues: CloudSubtitleCue[] = segs
        .map((raw) => {
          const s = raw as Record<string, unknown>;
          return {
            startSec: Math.max(0, Math.min(durationSec, Number(s.startSec) || 0)),
            endSec: Math.max(0.2, Math.min(durationSec, Number(s.endSec) || 0)),
            text: String(s.text || '').trim(),
          };
        })
        .filter((c) => c.text.length > 0 && c.endSec > c.startSec + 0.15)
        .slice(0, 120);
      return { cues, detectedLanguage: String(data.detectedLanguage || language) };
    } catch {
      return { cues: [], detectedLanguage: language === 'auto' ? 'unknown' : language };
    }
  }
}

/**
 * Remaps raw-video subtitle timestamps onto the newly cut/speed-adjusted EDL timeline.
 */
export function remapSubtitlesToEdlTimeline(
  rawCues: CloudSubtitleCue[],
  segments: CloudEDLSegment[],
  transitionOverlapSec: number
): CloudSubtitleCue[] {
  if (rawCues.length === 0 || segments.length === 0) return [];
  const mapped: CloudSubtitleCue[] = [];
  let cursor = 0;

  segments.forEach((seg, segIdx) => {
    if (segIdx > 0 && seg.transitionIn !== 'none' && transitionOverlapSec > 0) {
      cursor = Math.max(0, cursor - Math.min(transitionOverlapSec, (seg.sourceEndSec - seg.sourceStartSec) / seg.speed * 0.35));
    }
    const segDur = Math.max(0.25, (seg.sourceEndSec - seg.sourceStartSec) / Math.max(0.5, seg.speed));
    for (const cue of rawCues) {
      const ovStart = Math.max(cue.startSec, seg.sourceStartSec);
      const ovEnd = Math.min(cue.endSec, seg.sourceEndSec);
      if (ovEnd > ovStart + 0.18) {
        const outStart = cursor + (ovStart - seg.sourceStartSec) / seg.speed;
        const outEnd = cursor + (ovEnd - seg.sourceStartSec) / seg.speed;
        mapped.push({
          startSec: Number(outStart.toFixed(2)),
          endSec: Number(Math.max(outStart + 0.35, outEnd).toFixed(2)),
          text: cue.text,
          ...(cue.speaker ? { speaker: cue.speaker } : {}),
        });
      }
    }
    cursor += segDur;
  });

  return mapped;
}

/**
 * Computes active speech/non-silence segments from real FFmpeg silencedetect output.
 */
export function buildSpeechSegmentsFromSilences(
  durationSec: number,
  silences: CloudSilenceInterval[],
  preset: CloudEditingPreset,
  maxSegments = 16
): CloudEDLSegment[] {
  const activeRanges: Array<{ start: number; end: number }> = [];
  const pad = 0.08;
  let cursor = 0;

  const sorted = [...silences].sort((a, b) => a.startSec - b.startSec);
  for (const sil of sorted) {
    if (sil.startSec > cursor + 0.35) {
      activeRanges.push({
        start: Math.max(0, cursor - (cursor > 0 ? pad : 0)),
        end: Math.min(durationSec, sil.startSec + pad),
      });
    }
    cursor = Math.max(cursor, sil.endSec);
  }
  if (durationSec > cursor + 0.35) {
    activeRanges.push({ start: Math.max(0, cursor - pad), end: durationSec });
  }

  // Fallback to full duration if video is mostly silent (e.g. music/scenic b-roll)
  const kept = activeRanges.length > 0 && activeRanges.reduce((s, r) => s + (r.end - r.start), 0) >= durationSec * 0.2
    ? activeRanges
    : [{ start: 0, end: durationSec }];

  // Sub-slice long ranges into rhythmic cuts matching the preset pacing
  const segments: CloudEDLSegment[] = [];
  let idx = 0;
  for (const r of kept) {
    const rDur = r.end - r.start;
    if (rDur <= preset.avgCutSec * 1.45 || segments.length >= maxSegments - 1) {
      segments.push({
        id: `seg_${idx}`,
        sourceStartSec: Number(r.start.toFixed(2)),
        sourceEndSec: Number(r.end.toFixed(2)),
        speed: preset.speedBase,
        zoomMode: preset.dynamicZoom ? (idx % 2 === 0 ? 'in' : 'out') : 'none',
        zoomAmount: preset.dynamicZoom ? preset.zoomAmount : 0,
        transitionIn: idx === 0 ? 'none' : preset.transition,
        transitionDuration: idx === 0 ? 0 : preset.transitionDuration,
        reason: idx === 0 ? 'Opening hook' : 'Active moment',
      });
      idx++;
    } else {
      const targetPieces = Math.min(maxSegments - segments.length, Math.max(2, Math.round(rDur / preset.avgCutSec)));
      const pieceLen = rDur / targetPieces;
      for (let p = 0; p < targetPieces; p++) {
        const s = r.start + p * pieceLen;
        const e = Math.min(r.end, s + pieceLen);
        if (e - s < 0.6) continue;
        segments.push({
          id: `seg_${idx}`,
          sourceStartSec: Number(s.toFixed(2)),
          sourceEndSec: Number(e.toFixed(2)),
          speed: preset.speedBase,
          zoomMode: preset.dynamicZoom ? (idx === 0 ? 'punch' : idx % 2 === 0 ? 'in' : 'out') : 'none',
          zoomAmount: preset.dynamicZoom ? preset.zoomAmount : 0,
          transitionIn: idx === 0 ? 'none' : preset.transition,
          transitionDuration: idx === 0 ? 0 : preset.transitionDuration,
          reason: idx === 0 ? 'Dynamic hook cut' : 'Rhythm pacing cut',
        });
        idx++;
      }
    }
    if (segments.length >= maxSegments) break;
  }

  return segments.slice(0, maxSegments);
}

export async function analyzeAndPlanWithGemini(opts: {
  meta: CloudVideoMeta;
  keyframes: Array<{ timeSec: number; base64: string }>;
  sceneChangesSec: number[];
  silences: CloudSilenceInterval[];
  transcript: CloudSubtitleCue[];
  detectedLanguage: string;
  preset: CloudEditingPreset;
  prompt: string;
  requestedRatio: CloudOutputRatio;
  resolution: CloudOutputResolution;
  removeSilenceOverride?: boolean;
  enableCaptionsOverride?: boolean;
  musicEnabledOverride?: boolean;
  previousEdl?: CloudEDL;
  refinementInstruction?: string;
}): Promise<{ analysis: CloudVideoAnalysis; edl: CloudEDL }> {
  const {
    meta,
    keyframes,
    sceneChangesSec,
    silences,
    transcript,
    detectedLanguage,
    preset,
    prompt,
    requestedRatio,
    resolution,
    previousEdl,
    refinementInstruction,
  } = opts;

  const effectiveCommand = refinementInstruction ? `${prompt}\nFollow-up edit instruction: ${refinementInstruction}` : prompt;
  const constraints = parsePromptConstraints(effectiveCommand);
  const hardRulesBlock = buildConstraintInstructionBlock(constraints);
  const isUrduPrompt = RTL_REGEX.test(effectiveCommand) || detectedLanguage === 'ur';

  const targetRatio: Exclude<CloudOutputRatio, 'auto'> =
    constraints.forceRatio && constraints.forceRatio !== '3:4' && constraints.forceRatio !== '21:9'
      ? (constraints.forceRatio as Exclude<CloudOutputRatio, 'auto'>)
      : requestedRatio !== 'auto'
        ? requestedRatio
        : preset.defaultRatio;

  const removeSilence =
    constraints.forceNoSilenceCut
      ? false
      : constraints.forceAutoCutSilence
        ? true
        : typeof opts.removeSilenceOverride === 'boolean'
          ? opts.removeSilenceOverride
          : preset.removeSilence;

  const enableCaptions =
    constraints.forbidCaptions
      ? false
      : constraints.forceCaptions
        ? true
        : typeof opts.enableCaptionsOverride === 'boolean'
          ? opts.enableCaptionsOverride
          : preset.enableCaptions;

  const allowMusic =
    constraints.forbidMusic
      ? false
      : typeof opts.musicEnabledOverride === 'boolean'
        ? opts.musicEnabledOverride
        : preset.musicMood !== 'none';

  const inputBlocks: Array<
    { type: 'image'; mime_type: string; data: string } | { type: 'text'; text: string }
  > = [];

  for (const kf of keyframes.slice(0, 6)) {
    inputBlocks.push({ type: 'image', mime_type: 'image/jpeg', data: kf.base64 });
  }

  const briefing = [
    'You are a Senior AI Video Director generating an executable FFmpeg Editing Decision List (EDL).',
    `RAW VIDEO METADATA: duration=${meta.durationSec}s, ${meta.width}x${meta.height} (${meta.orientation}), fps=${meta.fps}, hasAudio=${meta.hasAudio}.`,
    `DETECTED SCENE CHANGES (real FFmpeg): ${JSON.stringify(sceneChangesSec)}.`,
    `DETECTED SILENCES (real FFmpeg): ${JSON.stringify(silences.slice(0, 25))}.`,
    `TRANSCRIPT CUES (real speech recognition): ${JSON.stringify(transcript.slice(0, 35))}.`,
    `SELECTED STYLE PRESET: ${preset.name} (${preset.description}).`,
    `USER PROMPT: "${effectiveCommand}".`,
    hardRulesBlock,
    previousEdl
      ? `PREVIOUS EDL (ITERATIVE "EDIT AGAIN" — apply the follow-up instruction cleanly while keeping what the user did not ask to change): ${JSON.stringify({
          aspectRatio: previousEdl.aspectRatio,
          musicMood: previousEdl.musicMood,
          musicVolume: previousEdl.musicVolume,
          enableCaptions: previousEdl.enableCaptions,
          subtitleStyle: previousEdl.subtitleStyle,
          colorGrade: previousEdl.colorGrade,
          introTitle: previousEdl.introTitle,
          outroText: previousEdl.outroText,
          segmentCount: previousEdl.segments.length,
        })}.`
      : '',
    `Target output: aspectRatio="${targetRatio}", resolution="${resolution}".`,
    'Strict EDL rules:',
    `- Output 1 to 12 chronological segments covering key moments within 0..${meta.durationSec.toFixed(2)}.`,
    removeSilence
      ? '- Skip long silence intervals listed above to keep pacing tight and engaging.'
      : '- Preserve full natural footage without aggressively cutting pauses.',
    '- Allowed zoomMode: none, in, out, punch.',
    '- Allowed transitionIn: none, fade, dissolve, wipeleft, zoomin, flash.',
    '- Allowed musicMood: none, cinematic, motivational, lofi, ambient, upbeat.',
    '- Allowed subtitleStyle: bold-white, yellow-cinema, teal-pop, clean-box, minimal-doc, neon-gaming, urdu-nastaliq.',
    '- Never output introTitle/outroText if user forbade captions/text/titles!',
    '- Match introTitle/outroText/summary language to the user prompt (Urdu script if Urdu).',
    '- Adjust colorGrade brightness (-0.25..0.25), contrast (0.7..1.45), saturation (0..1.65; 0 for black & white), gamma (0.75..1.35), temperature (-0.2..0.2), vignette (0..0.6), sharpness (0..1.2).',
  ]
    .filter(Boolean)
    .join('\n');

  inputBlocks.push({ type: 'text', text: briefing });

  let aiModel = 'deterministic-ffmpeg-edl';
  let aiData: Record<string, unknown> = {};
  let aiAvailable = Boolean(process.env.GEMINI_API_KEY?.trim());

  if (aiAvailable) {
    const res = await runFastGeminiJson({
      input: inputBlocks,
      systemInstruction:
        'Analyze video keyframes, scene changes, silences, and speech transcript. Return a precise, executable FFmpeg EDL JSON obeying EVERY positive and negative user constraint literally.',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          summary: { type: 'string' },
          emotionalTone: { type: 'string' },
          qualityAssessment: { type: 'string' },
          recommendedStyle: { type: 'string' },
          keyMoments: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                timeSec: { type: 'number' },
                label: { type: 'string' },
                score: { type: 'number' },
              },
              required: ['timeSec', 'label'],
            },
          },
          segments: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                sourceStartSec: { type: 'number' },
                sourceEndSec: { type: 'number' },
                speed: { type: 'number' },
                zoomMode: { type: 'string' },
                zoomAmount: { type: 'number' },
                transitionIn: { type: 'string' },
                transitionDuration: { type: 'number' },
                reason: { type: 'string' },
              },
              required: ['sourceStartSec', 'sourceEndSec'],
            },
          },
          colorGrade: {
            type: 'object',
            properties: {
              presetName: { type: 'string' },
              brightness: { type: 'number' },
              contrast: { type: 'number' },
              saturation: { type: 'number' },
              gamma: { type: 'number' },
              temperature: { type: 'number' },
              shadowsTint: { type: 'string' },
              highlightsTint: { type: 'string' },
              vignette: { type: 'number' },
              sharpness: { type: 'number' },
              fade: { type: 'number' },
            },
          },
          musicMood: { type: 'string' },
          musicVolume: { type: 'number' },
          sfxOnCuts: { type: 'boolean' },
          subtitleStyle: { type: 'string' },
          introTitle: { type: 'string' },
          outroText: { type: 'string' },
        },
        required: ['title', 'summary', 'segments'],
      },
    });
    aiData = res.data;
    aiModel = res.model;
  }

  // Build validated EDL segments (with real FFmpeg silence fallback if needed)
  const rawSegs = Array.isArray(aiData.segments) ? aiData.segments : [];
  const validTransitions = new Set<CloudTransitionStyle>(['none', 'fade', 'dissolve', 'wipeleft', 'zoomin', 'flash']);
  const validZooms = new Set(['none', 'in', 'out', 'punch']);

  let segments: CloudEDLSegment[] = rawSegs
    .map((raw, idx) => {
      const s = raw as Record<string, unknown>;
      const start = Math.max(0, Math.min(meta.durationSec - 0.3, Number(s.sourceStartSec) || 0));
      const end = Math.max(start + 0.5, Math.min(meta.durationSec, Number(s.sourceEndSec) || meta.durationSec));
      const speedRaw = constraints.forceSpeed ?? (Number(s.speed) || preset.speedBase);
      const speed = Math.max(0.5, Math.min(2.2, speedRaw));
      const zoomMode = constraints.forbidEffects
        ? 'none'
        : validZooms.has(String(s.zoomMode))
          ? (String(s.zoomMode) as CloudEDLSegment['zoomMode'])
          : preset.dynamicZoom
            ? idx % 2 === 0 ? 'in' : 'out'
            : 'none';
      const transitionIn: CloudTransitionStyle =
        constraints.forbidTransitions || idx === 0
          ? 'none'
          : validTransitions.has(String(s.transitionIn) as CloudTransitionStyle)
            ? (String(s.transitionIn) as CloudTransitionStyle)
            : preset.transition;

      return {
        id: `seg_${idx}`,
        sourceStartSec: Number(start.toFixed(2)),
        sourceEndSec: Number(end.toFixed(2)),
        speed: Number(speed.toFixed(2)),
        zoomMode,
        zoomAmount: zoomMode === 'none' ? 0 : Math.max(0.03, Math.min(0.14, Number(s.zoomAmount) || preset.zoomAmount)),
        transitionIn,
        transitionDuration: transitionIn === 'none' ? 0 : Math.max(0.18, Math.min(0.55, Number(s.transitionDuration) || preset.transitionDuration)),
        reason: typeof s.reason === 'string' ? s.reason.slice(0, 80) : undefined,
      };
    })
    .filter((s) => s.sourceEndSec > s.sourceStartSec + 0.35)
    .slice(0, 14);

  if (segments.length === 0) {
    segments = removeSilence
      ? buildSpeechSegmentsFromSilences(meta.durationSec, silences, preset)
      : [
          {
            id: 'seg_0',
            sourceStartSec: 0,
            sourceEndSec: meta.durationSec,
            speed: constraints.forceSpeed ?? preset.speedBase,
            zoomMode: constraints.forbidEffects ? 'none' : preset.dynamicZoom ? 'in' : 'none',
            zoomAmount: constraints.forbidEffects ? 0 : preset.zoomAmount,
            transitionIn: 'none',
            transitionDuration: 0,
            reason: 'Full source footage',
          },
        ];
  }

  // Merge Color Grade safely + enforce naturalColor / b&w noir constraints
  const rawCg = (aiData.colorGrade && typeof aiData.colorGrade === 'object'
    ? aiData.colorGrade
    : {}) as Record<string, unknown>;
  const validTints = new Set(['neutral', 'cool', 'warm', 'teal', 'gold']);

  const colorGrade: CloudColorGrade = constraints.naturalColor
    ? {
        presetName: 'Original Natural',
        brightness: 0,
        contrast: 1,
        saturation: 1,
        gamma: 1,
        temperature: 0,
        shadowsTint: 'neutral',
        highlightsTint: 'neutral',
        vignette: 0,
        sharpness: 0,
        fade: 0,
      }
    : {
        presetName:
          constraints.forcePreset === 'noir'
            ? 'B&W Noir'
            : typeof rawCg.presetName === 'string' && rawCg.presetName.trim()
              ? rawCg.presetName.trim().slice(0, 40)
              : preset.colorGrade.presetName,
        brightness: Math.max(-0.25, Math.min(0.25, Number(rawCg.brightness ?? preset.colorGrade.brightness))),
        contrast: Math.max(0.7, Math.min(1.45, Number(rawCg.contrast ?? preset.colorGrade.contrast))),
        saturation:
          constraints.forcePreset === 'noir'
            ? 0
            : Math.max(0, Math.min(1.65, Number(rawCg.saturation ?? preset.colorGrade.saturation))),
        gamma: Math.max(0.75, Math.min(1.35, Number(rawCg.gamma ?? preset.colorGrade.gamma))),
        temperature: Math.max(-0.2, Math.min(0.2, Number(rawCg.temperature ?? preset.colorGrade.temperature))),
        shadowsTint: validTints.has(String(rawCg.shadowsTint))
          ? (String(rawCg.shadowsTint) as CloudColorGrade['shadowsTint'])
          : preset.colorGrade.shadowsTint,
        highlightsTint: validTints.has(String(rawCg.highlightsTint))
          ? (String(rawCg.highlightsTint) as CloudColorGrade['highlightsTint'])
          : preset.colorGrade.highlightsTint,
        vignette: Math.max(0, Math.min(0.6, Number(rawCg.vignette ?? preset.colorGrade.vignette))),
        sharpness: constraints.forceEnhance
          ? Math.max(0.8, Number(rawCg.sharpness ?? preset.colorGrade.sharpness))
          : Math.max(0, Math.min(1.2, Number(rawCg.sharpness ?? preset.colorGrade.sharpness))),
        fade: Math.max(0, Math.min(0.2, Number(rawCg.fade ?? preset.colorGrade.fade))),
      };

  const validMoods = new Set<CloudMusicMood>(['none', 'cinematic', 'motivational', 'lofi', 'ambient', 'upbeat']);
  const musicMood: CloudMusicMood = !allowMusic
    ? 'none'
    : validMoods.has(String(aiData.musicMood) as CloudMusicMood)
      ? (String(aiData.musicMood) as CloudMusicMood)
      : preset.musicMood;

  const musicVolume =
    musicMood === 'none'
      ? 0
      : Math.max(0.06, Math.min(0.38, Number(aiData.musicVolume) || preset.musicVolume));

  const sfxOnCuts =
    !constraints.forbidWhoosh &&
    musicMood !== 'none' &&
    (typeof aiData.sfxOnCuts === 'boolean' ? aiData.sfxOnCuts : preset.sfxOnCuts);

  const validSubStyles = new Set<CloudSubtitleStyleId>([
    'bold-white',
    'yellow-cinema',
    'teal-pop',
    'clean-box',
    'minimal-doc',
    'neon-gaming',
    'urdu-nastaliq',
  ]);
  const subtitleStyle: CloudSubtitleStyleId = isUrduPrompt
    ? 'urdu-nastaliq'
    : validSubStyles.has(String(aiData.subtitleStyle) as CloudSubtitleStyleId)
      ? (String(aiData.subtitleStyle) as CloudSubtitleStyleId)
      : preset.subtitleStyle;

  const allowTextCards = !constraints.forbidCaptions && !constraints.forbidText;
  const introTitle =
    allowTextCards && preset.introEnabled
      ? typeof aiData.introTitle === 'string' && aiData.introTitle.trim()
        ? aiData.introTitle.trim().slice(0, 42)
        : ''
      : allowTextCards && typeof aiData.introTitle === 'string'
        ? aiData.introTitle.trim().slice(0, 42)
        : '';
  const outroText =
    allowTextCards && preset.outroEnabled
      ? typeof aiData.outroText === 'string' && aiData.outroText.trim()
        ? aiData.outroText.trim().slice(0, 42)
        : ''
      : allowTextCards && typeof aiData.outroText === 'string'
        ? aiData.outroText.trim().slice(0, 42)
        : '';

  const mappedSubtitles = enableCaptions
    ? remapSubtitlesToEdlTimeline(transcript, segments, preset.transitionDuration)
    : [];

  const appliedRules: string[] = [];
  if (constraints.forbidCaptions) appliedRules.push('Captions: OFF');
  else if (enableCaptions) appliedRules.push(`Captions: ${mappedSubtitles.length > 0 ? `${mappedSubtitles.length} cues` : 'Auto (no speech found)'}`);
  if (constraints.forbidMusic || !allowMusic) appliedRules.push('Music: OFF');
  else appliedRules.push(`Music: ${musicMood}`);
  if (constraints.naturalColor) appliedRules.push('Color: Original');
  else appliedRules.push(`Color: ${colorGrade.presetName}`);
  if (removeSilence) appliedRules.push(`Silence Cut: ${silences.length} pauses found`);
  if (constraints.forceSpeed !== null) appliedRules.push(`Speed: ${constraints.forceSpeed}x`);
  if (constraints.forbidTransitions) appliedRules.push('Transitions: OFF');
  if (constraints.forbidEffects) appliedRules.push('Zoom/FX: OFF');

  const edl: CloudEDL = {
    version: previousEdl ? previousEdl.version + 1 : 1,
    title: typeof aiData.title === 'string' && aiData.title.trim() ? aiData.title.trim().slice(0, 60) : `${preset.name} Edit`,
    summary:
      typeof aiData.summary === 'string' && aiData.summary.trim()
        ? aiData.summary.trim()
        : `Edited with ${preset.name} preset (${segments.length} segments, ${colorGrade.presetName}).`,
    aspectRatio: targetRatio,
    resolution,
    bgBlurPad: meta.orientation !== (targetRatio === '16:9' ? 'landscape' : targetRatio === '1:1' ? 'square' : 'portrait'),
    segments,
    colorGrade,
    musicMood,
    musicVolume,
    sfxOnCuts,
    muteOriginalAudio: constraints.muteOriginalAudio,
    enhanceAudio: meta.hasAudio && !constraints.muteOriginalAudio,
    enableCaptions,
    subtitleStyle,
    subtitles: mappedSubtitles,
    introTitle,
    introDurationSec: introTitle ? 2.2 : 0,
    outroText,
    outroDurationSec: outroText ? 2.2 : 0,
    appliedRules,
  };

  const validPresetIds = new Set(CLOUD_EDITING_PRESETS.map((p) => p.id));
  const rawRec = String(aiData.recommendedStyle || preset.id);
  const recommendedStyle = (validPresetIds.has(rawRec as CloudEditingPresetId) ? rawRec : preset.id) as CloudEditingPresetId;

  const keyMoments = (Array.isArray(aiData.keyMoments) ? aiData.keyMoments : [])
    .slice(0, 6)
    .map((m) => {
      const km = m as Record<string, unknown>;
      return {
        timeSec: Math.max(0, Math.min(meta.durationSec, Number(km.timeSec) || 0)),
        label: String(km.label || 'Highlight').slice(0, 50),
        score: Math.max(0, Math.min(1, Number(km.score) || 0.8)),
      };
    });

  const analysis: CloudVideoAnalysis = {
    summary: edl.summary,
    emotionalTone: typeof aiData.emotionalTone === 'string' ? aiData.emotionalTone : preset.name,
    qualityAssessment:
      typeof aiData.qualityAssessment === 'string'
        ? aiData.qualityAssessment
        : `${meta.width}x${meta.height} ${meta.orientation}, ${meta.fps}fps, ${meta.hasAudio ? 'audio track ready' : 'silent clip'}`,
    sceneChangesSec,
    silences,
    keyMoments,
    transcript,
    detectedLanguage,
    recommendedStyle,
    aiModel,
  };

  return { analysis, edl };
}
