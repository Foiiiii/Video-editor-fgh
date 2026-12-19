import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  buildConstraintInstructionBlock,
  enforceConstraintsOnPlan,
  parsePromptConstraints,
} from './src/lib/promptConstraints.ts';
import { registerCloudVideoRoutes } from './server/cloudVideoRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/aac',
]);

function getGeminiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    return null;
  }
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getAudioAiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  return new GoogleGenAI({
    apiKey: key,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const FAST_TEXT_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen'] as const;
type FastModelId = (typeof FAST_TEXT_MODELS)[number];

const MODEL_TIMEOUT_MS: Record<FastModelId, number> = {
  'gemini-3.5-flash-lite': 14_000,
  'gemini-helium': 18_000,
  'gemini-4-hydrogen': 18_000,
};

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function isFatalAuthError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  return (
    raw.includes('API_KEY_INVALID') ||
    raw.includes('PERMISSION_DENIED') ||
    raw.includes('403') ||
    raw.includes('API key not valid')
  );
}

function extractJsonText(raw: string | undefined): string {
  const cleaned = (raw ?? '').trim();
  if (!cleaned) return '{}';
  // Strip markdown code fences if a fallback model adds them
  const fenced = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : cleaned;
}

interface FastInteractionOptions {
  ai: GoogleGenAI;
  input: unknown;
  system_instruction?: string;
  response_format?: Record<string, unknown>;
  models?: readonly FastModelId[];
  preferLowThinking?: boolean;
}

async function runInteractionWithFallback(opts: FastInteractionOptions): Promise<{
  text: string;
  model: string;
}> {
  const models = opts.models ?? FAST_TEXT_MODELS;
  let lastError: unknown = null;

  for (const model of models) {
    const thinkingLevel =
      model === 'gemini-4-hydrogen'
        ? 'low'
        : opts.preferLowThinking
          ? 'low'
          : 'minimal';

    try {
      const interaction = await withTimeout(
        opts.ai.interactions.create({
          model,
          input: opts.input as never,
          ...(opts.system_instruction ? { system_instruction: opts.system_instruction } : {}),
          generation_config: { thinking_level: thinkingLevel } as never,
          store: false,
          ...(opts.response_format ? { response_format: opts.response_format as never } : {}),
        }),
        MODEL_TIMEOUT_MS[model] ?? 15_000,
        model
      );
      const text = (interaction.output_text ?? '').trim();
      if (!text) {
        throw new Error(`${model} returned an empty response`);
      }
      return { text, model };
    } catch (err) {
      lastError = err;
      if (isFatalAuthError(err)) {
        throw err;
      }
      // Continue silently to the next available model without spamming stderr warnings
    }
  }

  throw lastError ?? new Error('All AI models are temporarily busy.');
}

function formatGeminiError(err: unknown): { status: number; message: string; transient?: boolean } {
  const raw = err instanceof Error ? err.message : String(err);
  if (isFatalAuthError(err)) {
    return {
      status: 403,
      message: 'Your GEMINI_API_KEY appears invalid or lacks permission. Please verify it in Settings > Secrets.',
    };
  }
  if (
    raw.includes('503') ||
    raw.includes('UNAVAILABLE') ||
    raw.includes('high demand') ||
    raw.includes('overloaded') ||
    raw.includes('timed out')
  ) {
    return {
      status: 503,
      transient: true,
      message: 'AI servers are temporarily busy. Tap Retry or use Instant Offline Edit for 1-second results.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      transient: true,
      message: 'AI rate limit reached right now. Wait a few seconds or use Instant Offline Edit.',
    };
  }
  return {
    status: 500,
    message: raw || 'AI request failed. Please try again.',
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/ai/status', (_req: Request, res: Response) => {
    const configured = Boolean(process.env.GEMINI_API_KEY?.trim());
    res.json({ configured });
  });

  registerCloudVideoRoutes(app);

  app.post('/api/ai/auto-captions', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not set in Secrets. Add GEMINI_API_KEY in AI Studio Secrets to generate Auto Captions.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const body = req.body as {
      audioBase64?: unknown;
      mimeType?: unknown;
      language?: unknown;
      durationSec?: unknown;
    };

    if (typeof body.audioBase64 !== 'string' || body.audioBase64.length < 16) {
      res.status(400).json({ error: 'Valid audio data is required for transcription.' });
      return;
    }

    if (body.audioBase64.length > 22 * 1024 * 1024) {
      res.status(413).json({ error: 'Audio clip is too large for a single request. Try trimming under 10 minutes.' });
      return;
    }

    const mimeType = typeof body.mimeType === 'string' && ALLOWED_AUDIO_MIME_TYPES.has(body.mimeType)
      ? body.mimeType
      : 'audio/wav';

    const language = body.language === 'ur' || body.language === 'en' || body.language === 'hi'
      ? body.language
      : 'auto';

    const durationSec = typeof body.durationSec === 'number' && Number.isFinite(body.durationSec) && body.durationSec > 0
      ? body.durationSec
      : 60;

    const languageInstruction =
      language === 'ur'
        ? 'Transcribe in natural Urdu script (اردو). Keep timestamps accurate.'
        : language === 'hi'
          ? 'Transcribe in natural Hindi Devanagari script (हिन्दी). Keep timestamps accurate.'
          : language === 'en'
            ? 'Transcribe in clear English. Keep timestamps accurate.'
            : 'Detect the spoken language automatically (supporting Urdu اردو, Hindi हिन्दी, English, or other languages) and transcribe in that language native script.';

    const prompt = [
      `You are a precise video subtitle timing engine.`,
      languageInstruction,
      `Audio total duration is ${durationSec.toFixed(2)} seconds.`,
      `Split speech into natural short subtitle phrases (2 to 8 words per segment) with accurate startSec and endSec timestamps within 0 to ${durationSec.toFixed(2)}.`,
      `If no clear speech is audible, return an empty segments array.`,
    ].join(' ');

    try {
      const { text } = await runInteractionWithFallback({
        ai,
        input: [
          { type: 'audio', mime_type: mimeType, data: body.audioBase64 },
          { type: 'text', text: prompt },
        ],
        system_instruction: 'Return accurate subtitle segments as JSON.',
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
                  },
                  required: ['startSec', 'endSec', 'text'],
                },
              },
            },
            required: ['detectedLanguage', 'segments'],
          },
        },
      });

      const parsed = JSON.parse(extractJsonText(text)) as {
        detectedLanguage?: string;
        segments?: Array<{ startSec: number; endSec: number; text: string }>;
      };

      const cleanSegments = (Array.isArray(parsed.segments) ? parsed.segments : [])
        .map((seg) => ({
          startSec: Math.max(0, Math.min(durationSec, Number(seg.startSec) || 0)),
          endSec: Math.max(0.2, Math.min(durationSec, Number(seg.endSec) || 0.5)),
          text: String(seg.text || '').trim(),
        }))
        .filter((seg) => seg.text.length > 0 && seg.endSec > seg.startSec);

      res.json({
        detectedLanguage: parsed.detectedLanguage || 'Detected',
        segments: cleanSegments,
      });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, transient: Boolean(mapped.transient) });
    }
  });

  app.post('/api/ai/assist', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not set in Secrets. Add GEMINI_API_KEY in AI Studio Secrets to use AI Editing Assistance.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const body = req.body as {
      goal?: unknown;
      language?: unknown;
      projectSummary?: unknown;
    };

    const goal = typeof body.goal === 'string' ? body.goal.trim().slice(0, 600) : '';
    if (!goal) {
      res.status(400).json({ error: 'Please describe what you want to improve or create.' });
      return;
    }

    const language = body.language === 'ur' || body.language === 'hi' || body.language === 'en'
      ? body.language
      : 'en';

    const langName = language === 'ur' ? 'Urdu (اردو)' : language === 'hi' ? 'Hindi (हिन्दी)' : 'English';
    const summaryText = JSON.stringify(body.projectSummary ?? {}).slice(0, 3000);

    try {
      const { text } = await runInteractionWithFallback({
        ai,
        input: `User editing goal: ${goal}\nCurrent project timeline state: ${summaryText}\nRespond in ${langName}. Provide practical video editing guidance, a punchy hook overlay title, a recommended color filter preset from ['original','cinematic','vintage','cool','noir','vivid','faded'], 3-4 actionable editing tips, and 3-5 short voiceover/caption script lines.`,
        system_instruction: 'You are a senior mobile video editor and creative director. Give concise, practical, non-generic editing recommendations tailored to the user timeline.',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              hookTitle: { type: 'string' },
              suggestedFilter: { type: 'string' },
              tips: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    detail: { type: 'string' },
                    actionType: { type: 'string' },
                  },
                  required: ['title', 'detail', 'actionType'],
                },
              },
              scriptLines: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['summary', 'hookTitle', 'suggestedFilter', 'tips', 'scriptLines'],
          },
        },
      });

      const parsed = JSON.parse(extractJsonText(text));
      res.json(parsed);
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, transient: Boolean(mapped.transient) });
    }
  });

  app.post('/api/ai/auto-grade', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not set in Secrets. Use Instant Auto Grade offline, or add GEMINI_API_KEY in Secrets for AI Vision analysis.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const body = req.body as {
      imageBase64?: unknown;
      mimeType?: unknown;
      sceneHint?: unknown;
    };

    if (typeof body.imageBase64 !== 'string' || body.imageBase64.length < 32) {
      res.status(400).json({ error: 'A valid video frame image is required for AI Auto Color Grading.' });
      return;
    }

    if (body.imageBase64.length > 8 * 1024 * 1024) {
      res.status(413).json({ error: 'Frame image is too large.' });
      return;
    }

    const mimeType =
      body.mimeType === 'image/png' || body.mimeType === 'image/webp'
        ? body.mimeType
        : 'image/jpeg';

    const prompt = [
      'You are a Hollywood colorist (DaVinci Resolve / CapCut Pro level).',
      'Analyze this video frame carefully for exposure, white balance, skin tones, lighting mood, contrast, and color palette.',
      typeof body.sceneHint === 'string' && body.sceneHint.trim()
        ? `Local frame stats: ${body.sceneHint.trim().slice(0, 300)}.`
        : '',
      'Return a short sceneAnalysis description and EXACTLY 3 distinct, flattering color grading recommendations tailored specifically to this frame.',
      'Recommendation 1 should be the best natural/balanced correction.',
      'Recommendation 2 should be a cinematic/film look matching the mood.',
      'Recommendation 3 should be a bold/creative creator look.',
      'Allowed preset values: original, cinematic, warm, cool, vintage, noir, vivid, faded, moody, golden, cyber, matte, teal-orange, kodak, fuji, crisp.',
      'Keep numeric values realistic and tasteful:',
      'exposure/brightness/contrast/highlights/shadows/whites/blacks/temperature/tint in -35..35.',
      'saturation/vibrance in -60..50.',
      'fade/vignette/grain/enhance/sharpness/hdClarity/denoise in 0..75.',
      'liftR/G/B, gammaR/G/B, gainR/G/B in -24..24.',
    ]
      .filter(Boolean)
      .join(' ');

    try {
      const colorPatchSchema = {
        type: 'object',
        properties: {
          preset: { type: 'string' },
          intensity: { type: 'number' },
          exposure: { type: 'number' },
          brightness: { type: 'number' },
          contrast: { type: 'number' },
          highlights: { type: 'number' },
          shadows: { type: 'number' },
          whites: { type: 'number' },
          blacks: { type: 'number' },
          saturation: { type: 'number' },
          vibrance: { type: 'number' },
          temperature: { type: 'number' },
          tint: { type: 'number' },
          fade: { type: 'number' },
          vignette: { type: 'number' },
          grain: { type: 'number' },
          liftR: { type: 'number' },
          liftG: { type: 'number' },
          liftB: { type: 'number' },
          gammaR: { type: 'number' },
          gammaG: { type: 'number' },
          gammaB: { type: 'number' },
          gainR: { type: 'number' },
          gainG: { type: 'number' },
          gainB: { type: 'number' },
          enhance: { type: 'number' },
          sharpness: { type: 'number' },
          hdClarity: { type: 'number' },
          denoise: { type: 'number' },
        },
        required: ['preset', 'exposure', 'contrast', 'highlights', 'shadows', 'saturation', 'vibrance', 'temperature'],
      };

      const { text } = await runInteractionWithFallback({
        ai,
        input: [
          { type: 'image', mime_type: mimeType, data: body.imageBase64 },
          { type: 'text', text: prompt },
        ],
        system_instruction: 'Return 3 flattering Hollywood-level color grades tailored specifically to the frame as concise JSON.',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              sceneAnalysis: { type: 'string' },
              lightingLabel: { type: 'string' },
              recommendations: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    reason: { type: 'string' },
                    colorPatch: colorPatchSchema,
                  },
                  required: ['name', 'reason', 'colorPatch'],
                },
              },
            },
            required: ['sceneAnalysis', 'lightingLabel', 'recommendations'],
          },
        },
      });

      const parsed = JSON.parse(extractJsonText(text));
      res.json(parsed);
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, transient: Boolean(mapped.transient) });
    }
  });

  app.post('/api/ai/auto-edit', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not set in Secrets. Add GEMINI_API_KEY in AI Studio Secrets to use AI Auto Edit.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const body = req.body as {
      prompt?: unknown;
      aspectRatio?: unknown;
      clipsMeta?: unknown;
      keyframes?: unknown;
      selectedStyle?: unknown;
    };

    const userPrompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1400) : '';
    if (!userPrompt) {
      res.status(400).json({ error: 'Please enter a prompt describing how you want your video edited.' });
      return;
    }

    const clipsMeta = Array.isArray(body.clipsMeta) ? body.clipsMeta.slice(0, 20) : [];
    if (clipsMeta.length === 0) {
      res.status(400).json({ error: 'Please add at least one video or image clip first.' });
      return;
    }

    const keyframes = Array.isArray(body.keyframes) ? body.keyframes.slice(0, 6) : [];
    const inputBlocks: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    for (const kf of keyframes) {
      if (
        kf &&
        typeof kf === 'object' &&
        typeof (kf as { imageBase64?: unknown }).imageBase64 === 'string' &&
        (kf as { imageBase64: string }).imageBase64.length > 32
      ) {
        inputBlocks.push({
          type: 'image',
          mime_type: 'image/jpeg',
          data: (kf as { imageBase64: string }).imageBase64,
        });
      }
    }

    const requestedRatio =
      typeof body.aspectRatio === 'string' &&
      ['9:16', '16:9', '1:1', '4:5', '3:4', '21:9'].includes(body.aspectRatio)
        ? body.aspectRatio
        : 'auto';

    const constraints = parsePromptConstraints(userPrompt);
    const hardConstraintsBlock = buildConstraintInstructionBlock(constraints);

    const styleSnippet =
      body.selectedStyle && typeof body.selectedStyle === 'object'
        ? JSON.stringify(body.selectedStyle).slice(0, 1200)
        : '';

    const textOverlayRule =
      constraints.forbidCaptions || constraints.forbidText
        ? '- CRITICAL: User explicitly forbade captions/text/titles -> MUST return textOverlays: [] and generateAutoCaptions: false!'
        : '- Add 1–4 punchy, scroll-stopping textOverlays (hook, key benefit, or CTA) matching the SAME language script as the user prompt (Urdu اردو if Urdu, Hindi हिन्दी if Hindi, English if English).';

    const instruction = [
      'You are a precision short-form video director (Claude-level literal accuracy + CapCut Pro / Premiere Pro / DaVinci Resolve).',
      `User editing command (may be Urdu اردو, Roman Urdu, Hindi हिन्दी, or English): "${userPrompt}".`,
      hardConstraintsBlock,
      `Requested aspectRatio: ${constraints.forceRatio || requestedRatio} (if "auto", choose 9:16 for Reels/TikTok/Ads/Shorts, 16:9 for YouTube landscape, 4:5 for IG feed, 1:1 for square).`,
      `Uploaded clips metadata (0-indexed): ${JSON.stringify(clipsMeta)}.`,
      styleSnippet
        ? `STYLE TEMPLATE REFERENCE (follow its pacing, color grade, transitions, motion, effects & music EXCEPT where contradicted by User editing command or HARD USER CONSTRAINTS above): ${styleSnippet}`
        : '',
      'STRICT OBEDIENCE RULE: Check EVERY single positive AND negative command in the user prompt first. Never add captions, titles, music, filters, transitions, or effects that the user told you to remove or avoid. User prompt ALWAYS beats style template and trend defaults.',
      '2025/2026 TRENDING SOCIAL & AD PLAYBOOK (apply ONLY where not overridden by user instructions):',
      '- Instagram Reels / TikTok Viral: punchy 1.2–2.2s hook clip, dynamic 1.5–2.6s cuts, flash-white or zoom-in transitions, karaoke-teal/karaoke-neon captions (only if allowed), autoCutSilence=true.',
      '- Facebook / Instagram Ads: Hook (0–2.5s) -> Value/Demo (HD enhance 50–65, sharpness 32–45) -> CTA overlay (only if allowed), bold-impact, pulse beat (only if music allowed).',
      '- Bike / Car / Phonk / Velocity Edit: 1.2–1.6s cuts, speedCurve "bullet" or "montage", flash-white/zoom-in/spin, zoom-pulse, moody/cyber grade, pulse beat (only if allowed).',
      '- Aesthetic Cinematic Vlog: soft Fuji/Kodak look, 3.2–4.5s shots, dissolve/fade, drift-up, subtle grain 12–20, lofi-beat (only if allowed).',
      '- Luxury Dark Product Ad: moody golden/black contrast, cinema-bars, slow hero speed 0.78–0.88, ambient beat (only if allowed).',
      '- Urdu Poetry / Quote / Islamic / Emotional Reel: urdu-nastaliq/urdu-modern RTL text (only if allowed), warm golden/kodak fade, soft grain, calm ambient music (only if allowed).',
      '- Talking-Head / Podcast / UGC Review: autoCutSilence=true, natural balanced skin tones, subtle low beat (0.15–0.24, only if allowed).',
      'Technical rules:',
      '- Include EVERY clip index; split long video clips into 2–4 punchy segments with distinct trimStart/duration/motion/cropScale (1.0–1.18) unless user asked for full/uncut video.',
      '- Allowed speedCurve: normal, montage, hero, bullet.',
      '- Allowed transitionIn: none, fade, dissolve, slide-left, slide-right, zoom-in, zoom-out, wipe-right, spin, flash-white.',
      '- Allowed animIn: none, fade-in, zoom-in, slide-up, slide-left, spin-in, pop.',
      '- Allowed motionPreset: none, zoom-in, zoom-out, pan-left, pan-right, drift-up.',
      '- Allowed effect: none, blur, glitch, vhs, shake, grain, light-leak, flash, zoom-pulse, cinema-bars.',
      '- Allowed preset: original, cinematic, warm, cool, vintage, noir, vivid, faded, moody, golden, cyber, matte, teal-orange, kodak, fuji, crisp.',
      '- Allowed suggestedBeat: none, ambient, lofi-beat, pulse.',
      '- Allowed captionTemplateId: bold-impact, karaoke-neon, karaoke-teal, yellow-cinema, classic-sub, white-card, neon-cyber, fire-pop, minimal-shadow, serif-doc, comic-bang, broadcast, urdu-nastaliq, urdu-modern, hindi-bold.',
      '- bgMode: color or blur.',
      '- Lift/Gamma/Gain in -22..22; exposure/brightness/contrast/highlights/shadows/whites/blacks/temperature/tint in -35..35; saturation/vibrance in -60..50; fade/vignette/grain/enhance/sharpness/hdClarity/denoise in 0..75.',
      textOverlayRule,
      '- Write reasoningSummary concisely in the SAME language as the user prompt confirming exactly which requested changes AND removals were applied.',
    ]
      .filter(Boolean)
      .join('\n');

    inputBlocks.push({ type: 'text', text: instruction });

    try {
      const { text, model } = await runInteractionWithFallback({
        ai,
        input: inputBlocks,
        system_instruction: 'Return precise executable JSON editing plans. Obey every explicit positive AND negative user instruction literally (e.g., if user forbids captions/text/music/effects, omit them completely). Never ignore user overrides.',
        preferLowThinking: true,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              projectTitle: { type: 'string' },
              aspectRatio: { type: 'string' },
              bgMode: { type: 'string' },
              reasoningSummary: { type: 'string' },
              suggestedBeat: { type: 'string' },
              beatVolume: { type: 'number' },
              addWhooshOnCuts: { type: 'boolean' },
              autoCutSilence: { type: 'boolean' },
              generateAutoCaptions: { type: 'boolean' },
              captionLanguage: { type: 'string' },
              captionTemplateId: { type: 'string' },
              clipEdits: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    clipIndex: { type: 'number' },
                    trimStart: { type: 'number' },
                    duration: { type: 'number' },
                    speed: { type: 'number' },
                    speedCurve: { type: 'string' },
                    cropScale: { type: 'number' },
                    rotationDeg: { type: 'number' },
                    flipH: { type: 'boolean' },
                    transitionIn: { type: 'string' },
                    transitionDuration: { type: 'number' },
                    animIn: { type: 'string' },
                    motionPreset: { type: 'string' },
                    effect: { type: 'string' },
                    effectIntensity: { type: 'number' },
                    preset: { type: 'string' },
                    exposure: { type: 'number' },
                    brightness: { type: 'number' },
                    contrast: { type: 'number' },
                    highlights: { type: 'number' },
                    shadows: { type: 'number' },
                    whites: { type: 'number' },
                    blacks: { type: 'number' },
                    saturation: { type: 'number' },
                    vibrance: { type: 'number' },
                    temperature: { type: 'number' },
                    tint: { type: 'number' },
                    fade: { type: 'number' },
                    vignette: { type: 'number' },
                    grain: { type: 'number' },
                    liftR: { type: 'number' },
                    liftG: { type: 'number' },
                    liftB: { type: 'number' },
                    gammaR: { type: 'number' },
                    gammaG: { type: 'number' },
                    gammaB: { type: 'number' },
                    gainR: { type: 'number' },
                    gainG: { type: 'number' },
                    gainB: { type: 'number' },
                    enhance: { type: 'number' },
                    sharpness: { type: 'number' },
                    hdClarity: { type: 'number' },
                    denoise: { type: 'number' },
                    muted: { type: 'boolean' },
                  },
                  required: ['clipIndex', 'trimStart', 'duration', 'speed', 'preset', 'transitionIn', 'motionPreset'],
                },
              },
              textOverlays: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    text: { type: 'string' },
                    startTime: { type: 'number' },
                    duration: { type: 'number' },
                    y: { type: 'number' },
                    templateId: { type: 'string' },
                    animation: { type: 'string' },
                    fontSize: { type: 'number' },
                  },
                  required: ['text', 'startTime', 'duration'],
                },
              },
            },
            required: ['projectTitle', 'aspectRatio', 'reasoningSummary', 'clipEdits', 'textOverlays'],
          },
        },
      });

      const parsed = JSON.parse(extractJsonText(text)) as Record<string, unknown>;
      const enforced = enforceConstraintsOnPlan(parsed, constraints);
      res.json({ ...enforced, _model: model });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, transient: Boolean(mapped.transient) });
    }
  });

  app.post('/api/ai/analyze-style', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not set in Secrets. Use Offline Style Clone or add GEMINI_API_KEY in Secrets.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const body = req.body as {
      frames?: unknown;
      metrics?: unknown;
      copyParts?: unknown;
      styleName?: unknown;
      notes?: unknown;
    };

    const frames = Array.isArray(body.frames) ? body.frames.slice(0, 4) : [];
    const inputBlocks: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    for (const f of frames) {
      if (typeof f === 'string' && f.length > 32) {
        inputBlocks.push({ type: 'image', mime_type: 'image/jpeg', data: f });
      }
    }

    const metrics = body.metrics && typeof body.metrics === 'object' ? JSON.stringify(body.metrics).slice(0, 600) : '{}';
    const copyParts = Array.isArray(body.copyParts) ? body.copyParts.map(String).slice(0, 8) : ['cuts', 'color', 'transitions', 'motion', 'music', 'captions'];
    const styleName = typeof body.styleName === 'string' ? body.styleName.trim().slice(0, 50) : '';
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 400) : '';

    inputBlocks.push({
      type: 'text',
      text: [
        'You are a master video style reverse-engineer (CapCut Pro / DaVinci Resolve / TikTok & Instagram Reels trend analyst).',
        'Inspect the attached reference video keyframes and real measured metrics to reverse-engineer its exact reusable Editing Style Recipe.',
        `Measured metrics: ${metrics}.`,
        `Elements user wants to copy: ${copyParts.join(', ')}.`,
        styleName ? `User preferred style name: "${styleName}".` : '',
        notes ? `User notes (may be Urdu اردو, Roman Urdu, Hindi, or English): "${notes}".` : '',
        'Return a faithful, reusable Style Recipe JSON matching the look, pacing, energy, and modern social vibe of this reference video.',
        '- avgCutSec: realistic pacing between 1.0 and 6.0 (use measured avgCutSec closely!).',
        '- speed: 0.55 to 1.6; speedCurve from [normal, montage, hero, bullet].',
        '- transitions: array of 1 to 3 from [none, fade, dissolve, slide-left, slide-right, zoom-in, zoom-out, wipe-right, spin, flash-white].',
        '- motionPresets: array of 1 to 3 from [none, zoom-in, zoom-out, pan-left, pan-right, drift-up].',
        '- animIn from [none, fade-in, zoom-in, slide-up, slide-left, spin-in, pop].',
        '- effect from [none, blur, glitch, vhs, shake, grain, light-leak, flash, zoom-pulse, cinema-bars].',
        '- suggestedBeat from [none, ambient, lofi-beat, pulse].',
        '- captionTemplateId from [bold-impact, karaoke-neon, karaoke-teal, yellow-cinema, classic-sub, white-card, neon-cyber, fire-pop, minimal-shadow, serif-doc, comic-bang, broadcast, urdu-nastaliq, urdu-modern, hindi-bold].',
        '- colorPatch: exact matching preset from [original, cinematic, warm, cool, vintage, noir, vivid, faded, moody, golden, cyber, matte, teal-orange, kodak, fuji, crisp] + exposure/contrast/highlights/shadows/temperature/tint (-35..35), saturation/vibrance (-60..50), fade/vignette/grain/enhance/sharpness/hdClarity/denoise (0..75), and subtle lift/gamma/gain (-20..20).',
        '- Write description in the SAME language as user notes (Urdu اردو if Urdu, otherwise clear English).',
      ]
        .filter(Boolean)
        .join('\n'),
    });

    try {
      const { text, model } = await runInteractionWithFallback({
        ai,
        input: inputBlocks,
        system_instruction: 'Reverse-engineer the reference video into a crisp, accurate, reusable JSON editing style preset.',
        preferLowThinking: true,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              description: { type: 'string' },
              platform: { type: 'string' },
              tags: { type: 'array', items: { type: 'string' } },
              aspectRatio: { type: 'string' },
              bgMode: { type: 'string' },
              avgCutSec: { type: 'number' },
              speed: { type: 'number' },
              speedCurve: { type: 'string' },
              transitions: { type: 'array', items: { type: 'string' } },
              transitionDuration: { type: 'number' },
              animIn: { type: 'string' },
              motionPresets: { type: 'array', items: { type: 'string' } },
              effect: { type: 'string' },
              effectIntensity: { type: 'number' },
              suggestedBeat: { type: 'string' },
              beatVolume: { type: 'number' },
              addWhooshOnCuts: { type: 'boolean' },
              autoCutSilence: { type: 'boolean' },
              captionTemplateId: { type: 'string' },
              generateAutoCaptions: { type: 'boolean' },
              colorPatch: {
                type: 'object',
                properties: {
                  preset: { type: 'string' },
                  intensity: { type: 'number' },
                  exposure: { type: 'number' },
                  contrast: { type: 'number' },
                  highlights: { type: 'number' },
                  shadows: { type: 'number' },
                  saturation: { type: 'number' },
                  vibrance: { type: 'number' },
                  temperature: { type: 'number' },
                  tint: { type: 'number' },
                  fade: { type: 'number' },
                  vignette: { type: 'number' },
                  grain: { type: 'number' },
                  liftR: { type: 'number' },
                  liftG: { type: 'number' },
                  liftB: { type: 'number' },
                  gammaR: { type: 'number' },
                  gammaG: { type: 'number' },
                  gammaB: { type: 'number' },
                  gainR: { type: 'number' },
                  gainG: { type: 'number' },
                  gainB: { type: 'number' },
                  enhance: { type: 'number' },
                  sharpness: { type: 'number' },
                  hdClarity: { type: 'number' },
                  denoise: { type: 'number' },
                },
                required: ['preset', 'contrast', 'exposure', 'saturation', 'vibrance'],
              },
            },
            required: ['name', 'description', 'avgCutSec', 'speed', 'transitions', 'motionPresets', 'suggestedBeat', 'captionTemplateId', 'colorPatch'],
          },
        },
      });

      const parsed = JSON.parse(extractJsonText(text));
      res.json({ ...parsed, _model: model });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, transient: Boolean(mapped.transient) });
    }
  });

  app.post('/api/ai/transcribe', async (req: Request, res: Response) => {
    const audioAi = getAudioAiClient();
    const ai = getGeminiClient();
    if (!audioAi || !ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not set in Secrets. Add GEMINI_API_KEY in AI Studio Secrets for voice commands.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const body = req.body as {
      audioBase64?: unknown;
      mimeType?: unknown;
    };

    if (typeof body.audioBase64 !== 'string' || body.audioBase64.length < 16) {
      res.status(400).json({ error: 'Valid recorded audio is required.' });
      return;
    }

    if (body.audioBase64.length > 10 * 1024 * 1024) {
      res.status(413).json({ error: 'Voice recording is too long. Please keep it under 2 minutes.' });
      return;
    }

    const rawMime = typeof body.mimeType === 'string' ? body.mimeType.split(';')[0].trim() : 'audio/webm';
    const mimeType = ALLOWED_AUDIO_MIME_TYPES.has(rawMime) ? rawMime : 'audio/webm';

    try {
      let text = '';
      try {
        const interaction = await withTimeout(
          audioAi.interactions.create({
            model: 'gemini-3.5-transcribe',
            input: [
              { type: 'audio', data: body.audioBase64, mime_type: mimeType },
              {
                type: 'text',
                text: 'Transcribe the spoken editing command accurately in its native language script (Urdu اردو, Hindi हिन्दी, or English). Return only the spoken text, with no extra commentary.',
              },
            ],
            store: false,
          }),
          8_000,
          'gemini-3.5-transcribe'
        );
        text = (interaction.output_text ?? '').trim();
      } catch {
        const resFallback = await runInteractionWithFallback({
          ai,
          input: [
            { type: 'audio', data: body.audioBase64, mime_type: mimeType },
            {
              type: 'text',
              text: 'Transcribe this spoken command verbatim in its native script (Urdu اردو, Hindi हिन्दी, or English). Return ONLY the transcript text.',
            },
          ],
          preferLowThinking: true,
        });
        text = resFallback.text.trim();
      }

      if (!text) {
        res.status(422).json({ error: 'Could not hear clear speech. Please speak closer to the mic and try again.' });
        return;
      }

      res.json({ text });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, transient: Boolean(mapped.transient) });
    }
  });

  app.post('/api/ai/auto-photo-edit', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not set in Secrets. Add GEMINI_API_KEY in AI Studio Secrets to use AI Photo Edit.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const body = req.body as {
      imageBase64?: unknown;
      mimeType?: unknown;
      prompt?: unknown;
    };

    if (typeof body.imageBase64 !== 'string' || body.imageBase64.length < 32) {
      res.status(400).json({ error: 'Please upload a photo first.' });
      return;
    }

    if (body.imageBase64.length > 10 * 1024 * 1024) {
      res.status(413).json({ error: 'Image is too large.' });
      return;
    }

    const userPrompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 800) : '';
    const effectivePrompt =
      userPrompt ||
      'Enhance this photo professionally with balanced lighting, rich color, crisp detail, and flattering skin tones.';
    const mimeType =
      body.mimeType === 'image/png' || body.mimeType === 'image/webp'
        ? body.mimeType
        : 'image/jpeg';

    const colorSchema = {
      type: 'object',
      properties: {
        preset: { type: 'string' },
        intensity: { type: 'number' },
        exposure: { type: 'number' },
        brightness: { type: 'number' },
        contrast: { type: 'number' },
        highlights: { type: 'number' },
        shadows: { type: 'number' },
        whites: { type: 'number' },
        blacks: { type: 'number' },
        saturation: { type: 'number' },
        vibrance: { type: 'number' },
        temperature: { type: 'number' },
        tint: { type: 'number' },
        fade: { type: 'number' },
        blur: { type: 'number' },
        vignette: { type: 'number' },
        grain: { type: 'number' },
        liftR: { type: 'number' },
        liftG: { type: 'number' },
        liftB: { type: 'number' },
        gammaR: { type: 'number' },
        gammaG: { type: 'number' },
        gammaB: { type: 'number' },
        gainR: { type: 'number' },
        gainG: { type: 'number' },
        gainB: { type: 'number' },
        enhance: { type: 'number' },
        sharpness: { type: 'number' },
        hdClarity: { type: 'number' },
        denoise: { type: 'number' },
      },
      required: ['preset', 'exposure', 'contrast', 'highlights', 'shadows', 'saturation', 'vibrance', 'temperature'],
    };

    try {
      const { text } = await runInteractionWithFallback({
        ai,
        input: [
          { type: 'image', mime_type: mimeType, data: body.imageBase64 },
          {
            type: 'text',
            text: [
              'You are a master Photoshop / Lightroom / DaVinci photo retoucher.',
              `User photo edit command (may be Urdu اردو, Hindi हिन्दी, or English): "${effectivePrompt}".`,
              'Inspect the photo carefully and return:',
              '1. summary: Short explanation in the SAME language as the user command describing what you adjusted.',
              '2. primaryLook: Exact professional color grading & enhancement settings tailored to the user command (including 3-way lift/gamma/gain wheels, exposure, highlights/shadows, vibrance, enhance, sharpness, denoise, vignette, fade, grain, subtle blur if dreamy requested).',
              '3. aspectRatio: "free", "1:1", "4:5", "16:9", or "9:16" (only change if user asks or clearly implies Reels/Instagram/YouTube).',
              '4. zoom (1..1.6), rotateDeg (-15..15 or 90/180/-90 if asked), flipH (boolean).',
              '5. overlayText: Optional short stylish text ONLY if user asked to add text/title/poetry/caption (empty string "" otherwise). Also overlayColor (hex) and overlayFont from ["Plus Jakarta Sans", "Playfair Display", "Montserrat", "Anton", "Noto Nastaliq Urdu", "Noto Sans Arabic", "Noto Sans Devanagari"].',
              '6. alternatives: EXACTLY 2 distinct bonus looks (e.g. a cinematic film look and a bold creator look) with name + colorPatch.',
              'Allowed presets: original, cinematic, warm, cool, vintage, noir, vivid, faded, moody, golden, cyber, matte, teal-orange, kodak, fuji, crisp.',
            ].join('\n'),
          },
        ],
        system_instruction: 'Deliver tasteful, high-precision Lightroom/Photoshop-grade color, lighting, enhancement, and framing parameters as fast JSON.',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              aspectRatio: { type: 'string' },
              zoom: { type: 'number' },
              rotateDeg: { type: 'number' },
              flipH: { type: 'boolean' },
              overlayText: { type: 'string' },
              overlayColor: { type: 'string' },
              overlayFont: { type: 'string' },
              primaryLook: colorSchema,
              alternatives: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    colorPatch: colorSchema,
                  },
                  required: ['name', 'colorPatch'],
                },
              },
            },
            required: ['summary', 'primaryLook', 'alternatives'],
          },
        },
      });

      const parsed = JSON.parse(extractJsonText(text));
      res.json(parsed);
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, transient: Boolean(mapped.transient) });
    }
  });

  app.post('/api/ai/text-to-video', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not set in Secrets. Add GEMINI_API_KEY in AI Studio Secrets for Text-to-Video.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const body = req.body as {
      prompt?: unknown;
      aspectRatio?: unknown;
      totalDurationSec?: unknown;
      visualStyle?: unknown;
    };

    const userPrompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1200) : '';
    if (!userPrompt) {
      res.status(400).json({ error: 'Please describe the video you want to generate.' });
      return;
    }

    const aspectRatio =
      body.aspectRatio === '16:9' || body.aspectRatio === '1:1' || body.aspectRatio === '4:5'
        ? body.aspectRatio
        : '9:16';
    const totalDurationSec = Math.max(
      8,
      Math.min(45, Math.round(Number(body.totalDurationSec) || 16))
    );
    const visualStyle = typeof body.visualStyle === 'string' ? body.visualStyle.slice(0, 40) : 'cinema';

    try {
      const { text } = await runInteractionWithFallback({
        ai,
        input: [
          'You are a creative director specializing in high-retention animated motion graphic videos (Reels, TikTok, YouTube Shorts, promos, Urdu poetry/motivational reels, product launches).',
          `User prompt (may be Urdu اردو, Hindi हिन्दी, or English): "${userPrompt}".`,
          `Format: ${aspectRatio}. Target total duration: ${totalDurationSec} seconds. Preferred style: ${visualStyle}.`,
          'Create a cohesive multi-scene animated video storyboard (4 to 6 scenes whose durations sum close to target total duration).',
          'For each scene specify:',
          '- headline: Short punchy on-screen title (2-6 words, SAME language as user prompt! Urdu script اردو if prompt is Urdu).',
          '- subtext: Supporting line (3-10 words, SAME language as user prompt).',
          '- duration: 2.2 to 7 seconds.',
          '- bgStyle: one of "aurora", "bokeh", "rays", "waves", "grid", "particles".',
          '- primaryColor, secondaryColor, accentColor: rich harmonious hex colors (e.g. #09131C, #143642, #00E5D9). Make sure dark/moody backgrounds contrast strongly with white text!',
          '- textColor: high-contrast hex color (#FFFFFF or #FFE8A3 or #0A0B0E if light bg).',
          '- transitionIn: one of fade, dissolve, zoom-in, zoom-out, slide-left, slide-right, flash-white, wipe-right.',
          '- motionPreset: one of zoom-in, zoom-out, pan-left, pan-right, drift-up.',
          '- effect: one of none, grain, light-leak, cinema-bars, zoom-pulse.',
          '- captionTemplateId: choose from bold-impact, karaoke-neon, karaoke-teal, yellow-cinema, minimal-shadow, serif-doc, neon-cyber, fire-pop, urdu-nastaliq, urdu-modern, hindi-bold.',
          '- suggestedBeat: one of ambient, lofi-beat, pulse.',
        ].join('\n'),
        system_instruction: 'Design striking, cinematic, cohesive animated motion video scenes with high text contrast and authentic native-language copy as fast JSON.',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              projectTitle: { type: 'string' },
              summary: { type: 'string' },
              suggestedBeat: { type: 'string' },
              beatVolume: { type: 'number' },
              addWhooshOnCuts: { type: 'boolean' },
              colorPreset: { type: 'string' },
              scenes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    headline: { type: 'string' },
                    subtext: { type: 'string' },
                    duration: { type: 'number' },
                    bgStyle: { type: 'string' },
                    primaryColor: { type: 'string' },
                    secondaryColor: { type: 'string' },
                    accentColor: { type: 'string' },
                    textColor: { type: 'string' },
                    transitionIn: { type: 'string' },
                    motionPreset: { type: 'string' },
                    effect: { type: 'string' },
                    captionTemplateId: { type: 'string' },
                  },
                  required: [
                    'headline',
                    'subtext',
                    'duration',
                    'bgStyle',
                    'primaryColor',
                    'secondaryColor',
                    'accentColor',
                    'textColor',
                  ],
                },
              },
            },
            required: ['projectTitle', 'summary', 'suggestedBeat', 'scenes'],
          },
        },
      });

      const parsed = JSON.parse(extractJsonText(text));
      res.json(parsed);
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, transient: Boolean(mapped.transient) });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // In Cloud Run / proxied iframe preview, HMR WebSocket (port 24678) is unreachable.
    // Keep all Vite client exports intact while skipping the failing socket connect call.
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) return next();
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR disabled: skip unreachable WebSocket connect */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return; /* HMR disabled: ignore send before connect */'
          )
          .replace(
            'else throw new SendBeforeConnectError("invoke was called before connect");',
            'else return; /* HMR disabled: ignore invoke before connect */'
          );
        res.type('application/javascript').send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kinetix Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
