import type { ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import express, { type Express, type Request, type Response } from 'express';
import {
  CLOUD_EDITING_PRESETS,
  type CloudCapabilities,
  type CloudEditingPresetId,
  type CloudJobSnapshot,
  type CloudJobStatus,
  type CloudOutputRatio,
  type CloudOutputResolution,
  type CloudVideoMeta,
} from '../src/types/cloudEdit.ts';
import {
  cleanupExpiredCloudFiles,
  createCloudId,
  getGcsConfigStatus,
  getStorageDirs,
  isValidCloudId,
  removeDirSafe,
  resolveSafeChild,
  sanitizeDownloadName,
  sanitizeFileExtension,
} from './cloudStorage.ts';
import {
  detectSceneChanges,
  detectSilences,
  extractAnalysisKeyframes,
  extractAudioForTranscription,
  generateProxyPreviewMp4,
  generateThumbnailDataUrl,
  getFfmpegRuntimeInfo,
  probeVideoFile,
  renderEdlToMp4,
} from './ffmpegEngine.ts';
import { analyzeAndPlanWithGemini, transcribeVideoAudio } from './aiVideoAgent.ts';

const MAX_UPLOAD_BYTES = 250 * 1024 * 1024; // 250 MB
const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_CONCURRENT_JOBS = Math.max(1, Math.min(3, Number(process.env.CLOUD_MAX_CONCURRENT_JOBS) || 1));

interface UploadSession {
  uploadId: string;
  fileName: string;
  mimeType: string;
  totalSize: number;
  totalChunks: number;
  receivedChunks: number[];
  createdAt: number;
}

interface InternalJobContext {
  snapshot: CloudJobSnapshot;
  assetPath: string;
  language: 'auto' | 'en' | 'ur' | 'hi';
  removeSilenceOverride?: boolean;
  enableCaptionsOverride?: boolean;
  musicEnabledOverride?: boolean;
  refinementInstruction?: string;
  previousEdl?: CloudJobSnapshot['edl'];
  cancelled: boolean;
  proc: ChildProcess | null;
}

interface AssetAnalysisCache {
  sceneChangesSec: number[];
  silences: Array<{ startSec: number; endSec: number; durationSec: number }>;
  keyframes: Array<{ timeSec: number; base64: string }>;
  transcript: Array<{ startSec: number; endSec: number; text: string; speaker?: string }>;
  detectedLanguage: string;
  createdAt: number;
}

const uploadSessions = new Map<string, UploadSession>();
const jobsMap = new Map<string, InternalJobContext>();
const jobQueue: string[] = [];
const sseClients = new Map<string, Set<Response>>();
const proxyInFlight = new Map<string, Promise<{ ready: boolean; sizeBytes: number }>>();
const activeProcs = new Set<ChildProcess>();
let runningJobs = 0;
let shutdownHookInstalled = false;

function readAnalysisCache(assetDir: string): AssetAnalysisCache | null {
  try {
    const cachePath = path.join(assetDir, 'analysis-cache.json');
    if (!fs.existsSync(cachePath)) return null;
    const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as Partial<AssetAnalysisCache>;
    if (!Array.isArray(raw.sceneChangesSec) || !Array.isArray(raw.silences) || !Array.isArray(raw.keyframes)) {
      return null;
    }
    return {
      sceneChangesSec: raw.sceneChangesSec,
      silences: raw.silences,
      keyframes: raw.keyframes,
      transcript: Array.isArray(raw.transcript) ? raw.transcript : [],
      detectedLanguage: typeof raw.detectedLanguage === 'string' ? raw.detectedLanguage : 'auto',
      createdAt: Number(raw.createdAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

function writeAnalysisCache(assetDir: string, cache: AssetAnalysisCache): void {
  try {
    const cachePath = path.join(assetDir, 'analysis-cache.json');
    const tmpPath = `${cachePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(cache), 'utf8');
    fs.renameSync(tmpPath, cachePath);
  } catch {
    // ignore cache write failure
  }
}

function trackProcess(ctx: InternalJobContext, proc: ChildProcess | null): void {
  if (ctx.proc && ctx.proc !== proc) {
    activeProcs.delete(ctx.proc);
  }
  ctx.proc = proc;
  if (proc) {
    activeProcs.add(proc);
  }
}

function installShutdownCleanup(): void {
  if (shutdownHookInstalled) return;
  shutdownHookInstalled = true;
  const cleanup = () => {
    for (const proc of activeProcs) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    activeProcs.clear();
  };
  process.once('SIGTERM', cleanup);
  process.once('SIGINT', cleanup);
}

async function assembleChunksStreaming(
  uploadDir: string,
  totalChunks: number,
  targetPath: string
): Promise<void> {
  const writeStream = fs.createWriteStream(targetPath);
  try {
    for (let i = 0; i < totalChunks; i++) {
      const chunkPath = resolveSafeChild(uploadDir, `chunk_${String(i).padStart(5, '0')}`);
      await new Promise<void>((resolve, reject) => {
        const readStream = fs.createReadStream(chunkPath);
        const onErr = (err: Error) => {
          readStream.destroy();
          reject(err);
        };
        readStream.once('error', onErr);
        writeStream.once('error', onErr);
        readStream.once('end', () => {
          writeStream.removeListener('error', onErr);
          resolve();
        });
        readStream.pipe(writeStream, { end: false });
      });
    }
    await new Promise<void>((resolve, reject) => {
      writeStream.once('error', reject);
      writeStream.end(() => resolve());
    });
  } catch (err) {
    writeStream.destroy();
    throw err;
  }
}

function jobDedupKey(params: {
  assetId: string;
  prompt: string;
  presetId: CloudEditingPresetId;
  aspectRatio: CloudOutputRatio;
  resolution: CloudOutputResolution;
  removeSilence?: boolean;
  enableCaptions?: boolean;
  musicEnabled?: boolean;
}): string {
  return JSON.stringify([
    params.assetId,
    params.prompt.trim().toLowerCase(),
    params.presetId,
    params.aspectRatio,
    params.resolution,
    params.removeSilence ?? 'auto',
    params.enableCaptions ?? 'auto',
    params.musicEnabled ?? 'auto',
  ]);
}

function persistJobSnapshot(snapshot: CloudJobSnapshot): void {
  try {
    const dirs = getStorageDirs();
    const jobDir = resolveSafeChild(dirs.jobs, snapshot.jobId);
    fs.mkdirSync(jobDir, { recursive: true });
    fs.writeFileSync(path.join(jobDir, 'job.json'), JSON.stringify(snapshot), 'utf8');
  } catch {
    // ignore disk metadata write failure
  }
}

function broadcastJob(snapshot: CloudJobSnapshot): void {
  const clients = sseClients.get(snapshot.jobId);
  if (!clients || clients.size === 0) return;
  const payload = `data: ${JSON.stringify(snapshot)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

function updateJob(
  ctx: InternalJobContext,
  patch: Partial<CloudJobSnapshot>,
  logStage?: CloudJobStatus,
  logMessage?: string
): void {
  const now = Date.now();
  ctx.snapshot = {
    ...ctx.snapshot,
    ...patch,
    updatedAt: now,
  };
  if (logStage && logMessage) {
    ctx.snapshot.logs = [
      ...ctx.snapshot.logs.slice(-40),
      { at: now, stage: logStage, message: logMessage },
    ];
  }
  persistJobSnapshot(ctx.snapshot);
  broadcastJob(ctx.snapshot);
}

function hydrateExistingJobs(): void {
  const dirs = getStorageDirs();
  try {
    const entries = fs.readdirSync(dirs.jobs, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !isValidCloudId(entry.name)) continue;
      const metaPath = resolveSafeChild(dirs.jobs, entry.name, 'job.json');
      if (!fs.existsSync(metaPath)) continue;
      try {
        const snap = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as CloudJobSnapshot;
        if (!isValidCloudId(snap.jobId) || !isValidCloudId(snap.assetId)) continue;
        const assetMetaPath = resolveSafeChild(dirs.assets, snap.assetId, 'meta.json');
        if (!fs.existsSync(assetMetaPath)) continue;
        const assetMeta = JSON.parse(fs.readFileSync(assetMetaPath, 'utf8')) as { storedFile: string };
        const assetPath = resolveSafeChild(dirs.assets, snap.assetId, assetMeta.storedFile);
        if (['queued', 'probing', 'analyzing', 'transcribing', 'planning', 'rendering', 'verifying'].includes(snap.status)) {
          snap.status = 'failed';
          snap.error = 'Server restarted while this job was running. Tap Edit Again to retry.';
        }
        jobsMap.set(snap.jobId, {
          snapshot: snap,
          assetPath,
          language: 'auto',
          cancelled: false,
          proc: null,
        });
      } catch {
        // skip corrupt job record
      }
    }
  } catch {
    // ignore scan failure
  }
}

async function processJob(ctx: InternalJobContext): Promise<void> {
  const dirs = getStorageDirs();
  const jobDir = resolveSafeChild(dirs.jobs, ctx.snapshot.jobId);
  const workDir = path.join(jobDir, 'work');
  const framesDir = path.join(workDir, 'frames');
  const outputPath = path.join(jobDir, 'output.mp4');
  fs.mkdirSync(framesDir, { recursive: true });

  const preset =
    CLOUD_EDITING_PRESETS.find((p) => p.id === ctx.snapshot.presetId) || CLOUD_EDITING_PRESETS[0];

  try {
    const startTs = Date.now();
    updateJob(ctx, { status: 'probing', progress: 5, startedAt: startTs, stageMessage: 'Verifying source video with ffprobe...' }, 'probing', 'Probing video streams & metadata');

    if (!fs.existsSync(ctx.assetPath)) {
      throw new Error('Source video file is no longer available on the server. Please upload again.');
    }

    const freshMeta = await probeVideoFile(ctx.assetPath, {
      assetId: ctx.snapshot.assetId,
      fileName: ctx.snapshot.originalMeta.fileName,
      mimeType: ctx.snapshot.originalMeta.mimeType,
    });
    updateJob(ctx, { originalMeta: { ...freshMeta, thumbnailDataUrl: ctx.snapshot.originalMeta.thumbnailDataUrl } });

    if (ctx.cancelled) throw new Error('Job cancelled by user.');

    const analysisStartTs = Date.now();
    const assetDir = resolveSafeChild(dirs.assets, ctx.snapshot.assetId);
    const cached = readAnalysisCache(assetDir);
    const cacheHit = Boolean(cached);

    let sceneChangesSec: number[] = [];
    let silences: Array<{ startSec: number; endSec: number; durationSec: number }> = [];
    let keyframes: Array<{ timeSec: number; base64: string }> = [];
    let transcript = ctx.snapshot.analysis?.transcript ?? [];
    let detectedLanguage =
      ctx.snapshot.analysis?.detectedLanguage ?? (ctx.language === 'auto' ? 'auto' : ctx.language);

    const shouldTranscribe =
      freshMeta.hasAudio &&
      ctx.enableCaptionsOverride !== false &&
      Boolean(process.env.GEMINI_API_KEY?.trim());

    if (cached) {
      sceneChangesSec = cached.sceneChangesSec;
      silences = cached.silences;
      keyframes = cached.keyframes;
      if (transcript.length === 0 && cached.transcript.length > 0) {
        transcript = cached.transcript;
        detectedLanguage = cached.detectedLanguage || detectedLanguage;
      }
      updateJob(
        ctx,
        {
          status: 'analyzing',
          progress: 24,
          cacheHit: true,
          stageMessage: `Loaded cached analysis (${sceneChangesSec.length} scenes, ${silences.length} pauses)...`,
        },
        'analyzing',
        'Reusing per-asset analysis cache'
      );

      // Only run speech transcription if cache had no transcript yet and captions are enabled
      if (shouldTranscribe && transcript.length === 0 && !ctx.previousEdl) {
        updateJob(
          ctx,
          { status: 'transcribing', progress: 28, stageMessage: 'Transcribing speech for animated subtitles...' },
          'transcribing',
          'Extracting audio & running Gemini speech transcription'
        );
        const audioMp3 = path.join(workDir, 'speech.mp3');
        const extracted = await extractAudioForTranscription(ctx.assetPath, audioMp3);
        if (extracted) {
          const trans = await transcribeVideoAudio(audioMp3, freshMeta.durationSec, ctx.language);
          transcript = trans.cues;
          detectedLanguage = trans.detectedLanguage;
          writeAnalysisCache(assetDir, {
            ...cached,
            transcript,
            detectedLanguage,
          });
        }
      }
    } else {
      // Stage: Parallel Scene Detection + Silence Detection + Even Keyframes + Speech Transcription
      updateJob(
        ctx,
        {
          status: 'analyzing',
          progress: 12,
          cacheHit: false,
          stageMessage: 'Scanning scenes, pauses, keyframes & speech in parallel...',
        },
        'analyzing',
        'Running parallel FFmpeg analysis & keyframe extraction'
      );

      const transcribeTask = async (): Promise<{
        cues: typeof transcript;
        detectedLanguage: string;
      } | null> => {
        if (!shouldTranscribe || ctx.previousEdl) return null;
        const audioMp3 = path.join(workDir, 'speech.mp3');
        const extracted = await extractAudioForTranscription(ctx.assetPath, audioMp3).catch(() => false);
        if (!extracted) return null;
        return transcribeVideoAudio(audioMp3, freshMeta.durationSec, ctx.language).catch(() => null);
      };

      const [scenesRes, silencesRes, keyframesRes, transRes] = await Promise.all([
        detectSceneChanges(ctx.assetPath, freshMeta.durationSec).catch(() => []),
        freshMeta.hasAudio
          ? detectSilences(ctx.assetPath, freshMeta.durationSec).catch(() => [])
          : Promise.resolve([]),
        extractAnalysisKeyframes(ctx.assetPath, framesDir, freshMeta.durationSec, [], 6).catch(() => []),
        transcribeTask(),
      ]);

      sceneChangesSec = scenesRes;
      silences = silencesRes;
      keyframes = keyframesRes;
      if (transRes) {
        transcript = transRes.cues;
        detectedLanguage = transRes.detectedLanguage;
      }

      if (ctx.cancelled) throw new Error('Job cancelled by user.');

      writeAnalysisCache(assetDir, {
        sceneChangesSec,
        silences,
        keyframes,
        transcript,
        detectedLanguage,
        createdAt: Date.now(),
      });

      updateJob(
        ctx,
        {
          progress: 28,
          stageMessage: `Analyzed ${sceneChangesSec.length} scenes, ${silences.length} pauses & ${keyframes.length} keyframes.`,
        },
        'analyzing',
        `Parallel scan done (${sceneChangesSec.length} scenes, ${silences.length} pauses, ${transcript.length} cues)`
      );
    }

    if (ctx.cancelled) throw new Error('Job cancelled by user.');

    // Stage: AI Director Planning & Executable EDL Generation
    updateJob(ctx, { status: 'planning', progress: 34, stageMessage: 'AI Director analyzing video & creating Editing Decision List (EDL)...' }, 'planning', 'Generating executable EDL with Gemini');
    const { analysis, edl } = await analyzeAndPlanWithGemini({
      meta: freshMeta,
      keyframes,
      sceneChangesSec,
      silences,
      transcript,
      detectedLanguage,
      preset,
      prompt: ctx.snapshot.prompt,
      requestedRatio: ctx.snapshot.aspectRatio,
      resolution: ctx.snapshot.resolution,
      removeSilenceOverride: ctx.removeSilenceOverride,
      enableCaptionsOverride: ctx.enableCaptionsOverride,
      musicEnabledOverride: ctx.musicEnabledOverride,
      previousEdl: ctx.previousEdl,
      refinementInstruction: ctx.refinementInstruction,
    });

    const analysisMs = Date.now() - analysisStartTs;

    if (ctx.cancelled) throw new Error('Job cancelled by user.');

    const nextHistory = [
      ...ctx.snapshot.history,
      {
        version: edl.version,
        instruction: ctx.refinementInstruction || ctx.snapshot.prompt,
        summary: edl.summary,
        at: Date.now(),
      },
    ].slice(-12);

    updateJob(
      ctx,
      {
        status: 'rendering',
        progress: 38,
        version: edl.version,
        analysis,
        analysisMs,
        cacheHit,
        edl,
        history: nextHistory,
        stageMessage: `Starting FFmpeg render (${edl.segments.length} cuts, ${edl.aspectRatio} ${edl.resolution})...`,
      },
      'rendering',
      `EDL ready (${(analysisMs / 1000).toFixed(1)}s${cacheHit ? ' cached' : ''}): ${edl.segments.length} segments, ${edl.colorGrade.presetName}, music=${edl.musicMood}, captions=${edl.subtitles.length}`
    );

    // Stage: Real FFmpeg Render Execution (maps 0..100 -> 38..97)
    const renderStartTs = Date.now();
    const renderResult = await renderEdlToMp4({
      inputPath: ctx.assetPath,
      originalMeta: freshMeta,
      workDir,
      outputPath,
      edl,
      onProgress: (subPct, message, speed) => {
        const mapped = Math.min(97, Math.max(38, Math.round(38 + (subPct / 100) * 59)));
        updateJob(ctx, {
          status: subPct >= 97 ? 'verifying' : 'rendering',
          progress: mapped,
          stageMessage: message,
          ...(speed ? { renderSpeed: speed } : {}),
        });
      },
      registerProc: (proc) => {
        trackProcess(ctx, proc);
      },
      isCancelled: () => ctx.cancelled,
    });

    const completedAt = Date.now();
    const renderMs = completedAt - renderStartTs;
    const processingMs = completedAt - startTs;
    const { singlePass, ...outMeta } = renderResult;

    updateJob(
      ctx,
      {
        status: 'completed',
        progress: 100,
        stageMessage: 'Final MP4 rendered & verified!',
        completedAt,
        processingMs,
        analysisMs,
        renderMs,
        cacheHit,
        singlePassRender: singlePass,
        outputMeta: outMeta,
        outputUrl: `/api/cloud/media/${ctx.snapshot.jobId}/output?v=${edl.version}`,
        downloadUrl: `/api/cloud/media/${ctx.snapshot.jobId}/output?download=1&v=${edl.version}`,
        error: undefined,
      },
      'completed',
      `Completed in ${(processingMs / 1000).toFixed(1)}s (analysis ${(analysisMs / 1000).toFixed(1)}s, render ${(renderMs / 1000).toFixed(1)}s${singlePass ? ', single-pass' : ''}) — ${outMeta.width}x${outMeta.height} (${(outMeta.sizeBytes / (1024 * 1024)).toFixed(2)} MB)`
    );

    // Clean heavy scratch work folder immediately after final MP4 is safely written
    removeDirSafe(workDir, jobDir);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Cloud rendering failed.';
    if (ctx.cancelled) {
      updateJob(ctx, { status: 'cancelled', stageMessage: 'Cancelled by user.', error: undefined }, 'cancelled', 'Job cancelled');
    } else {
      updateJob(ctx, { status: 'failed', stageMessage: 'Processing failed.', error: message }, 'failed', message);
    }
    removeDirSafe(workDir, jobDir);
  }
}

function drainQueue(): void {
  while (runningJobs < MAX_CONCURRENT_JOBS && jobQueue.length > 0) {
    const nextId = jobQueue.shift()!;
    const ctx = jobsMap.get(nextId);
    if (!ctx || ctx.cancelled) continue;
    runningJobs++;
    processJob(ctx).finally(() => {
      runningJobs = Math.max(0, runningJobs - 1);
      drainQueue();
    });
  }
}

function streamFileWithRange(req: Request, res: Response, filePath: string, mimeType: string, downloadName?: string): void {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Video file not found or expired.' });
    return;
  }
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', mimeType);
  if (downloadName) {
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeDownloadName(downloadName)}"`);
  }

  const rangeHeader = req.headers.range;
  if (!rangeHeader) {
    res.setHeader('Content-Length', String(totalSize));
    const rs = fs.createReadStream(filePath);
    res.on('close', () => rs.destroy());
    rs.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    rs.pipe(res);
    return;
  }

  const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
  if (!match) {
    res.status(416).end();
    return;
  }
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= totalSize) {
    res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
    return;
  }

  res.status(206);
  res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
  res.setHeader('Content-Length', String(end - start + 1));
  const rs = fs.createReadStream(filePath, { start, end });
  res.on('close', () => rs.destroy());
  rs.on('error', () => {
    if (!res.headersSent) res.status(500).end();
    else res.end();
  });
  rs.pipe(res);
}

export function registerCloudVideoRoutes(app: Express): void {
  getStorageDirs();
  cleanupExpiredCloudFiles();
  hydrateExistingJobs();
  installShutdownCleanup();

  // Periodic background cleanup every 30 minutes
  const timer = setInterval(cleanupExpiredCloudFiles, 30 * 60 * 1000);
  if (typeof timer.unref === 'function') timer.unref();

  app.get('/api/cloud/capabilities', async (_req: Request, res: Response) => {
    const runtime = await getFfmpegRuntimeInfo();
    const gcs = getGcsConfigStatus();
    const payload: CloudCapabilities = {
      ffmpegAvailable: runtime.ffmpegAvailable,
      ffmpegVersion: runtime.ffmpegVersion,
      ffprobeAvailable: runtime.ffprobeAvailable,
      libassAvailable: runtime.libassAvailable,
      urduFontAvailable: runtime.urduFontAvailable,
      hwAccelEncoder: runtime.hwAccelEncoder,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      storageProvider: gcs.configured ? 'gcs' : 'local-persistent',
      gcsConfigured: gcs.configured,
      ...(gcs.bucket ? { gcsBucket: gcs.bucket } : {}),
      maxUploadBytes: MAX_UPLOAD_BYTES,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
      activeJobs: runningJobs + jobQueue.length,
    };
    res.json(payload);
  });

  // 1. Initialize Chunked Upload
  app.post('/api/cloud/uploads/init', (req: Request, res: Response) => {
    const body = req.body as {
      fileName?: unknown;
      mimeType?: unknown;
      totalSize?: unknown;
      totalChunks?: unknown;
    };
    const fileName = typeof body.fileName === 'string' ? path.basename(body.fileName).slice(0, 120) : 'video.mp4';
    const mimeType = typeof body.mimeType === 'string' && body.mimeType.startsWith('video/')
      ? body.mimeType.slice(0, 60)
      : 'video/mp4';
    const totalSize = Number(body.totalSize) || 0;
    const totalChunks = Math.max(1, Math.floor(Number(body.totalChunks) || 1));

    if (totalSize <= 0 || totalSize > MAX_UPLOAD_BYTES) {
      res.status(413).json({
        error: `Video must be between 1 byte and ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
      });
      return;
    }
    if (totalChunks > 250) {
      res.status(400).json({ error: 'Too many upload chunks.' });
      return;
    }

    const uploadId = createCloudId('upl');
    const dirs = getStorageDirs();
    const uploadDir = resolveSafeChild(dirs.uploads, uploadId);
    fs.mkdirSync(uploadDir, { recursive: true });

    uploadSessions.set(uploadId, {
      uploadId,
      fileName,
      mimeType,
      totalSize,
      totalChunks,
      receivedChunks: [],
      createdAt: Date.now(),
    });

    res.json({ uploadId, chunkSizeBytes: CHUNK_SIZE_BYTES });
  });

  // 2. Receive Binary Chunk
  app.put(
    '/api/cloud/uploads/:uploadId/chunk/:index',
    express.raw({ type: 'application/octet-stream', limit: '15mb' }),
    (req: Request, res: Response) => {
      const { uploadId, index } = req.params;
      if (!isValidCloudId(uploadId)) {
        res.status(400).json({ error: 'Invalid uploadId.' });
        return;
      }
      const session = uploadSessions.get(uploadId);
      if (!session) {
        res.status(404).json({ error: 'Upload session not found or expired.' });
        return;
      }
      const chunkIdx = Number(index);
      if (!Number.isInteger(chunkIdx) || chunkIdx < 0 || chunkIdx >= session.totalChunks) {
        res.status(400).json({ error: 'Invalid chunk index.' });
        return;
      }
      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        res.status(400).json({ error: 'Empty chunk payload.' });
        return;
      }

      const dirs = getStorageDirs();
      const chunkPath = resolveSafeChild(dirs.uploads, uploadId, `chunk_${String(chunkIdx).padStart(5, '0')}`);
      fs.writeFileSync(chunkPath, buf);
      if (!session.receivedChunks.includes(chunkIdx)) {
        session.receivedChunks.push(chunkIdx);
      }

      res.json({
        ok: true,
        chunkIndex: chunkIdx,
        receivedCount: session.receivedChunks.length,
        totalChunks: session.totalChunks,
      });
    }
  );

  // 3. Assemble Upload & Verify via ffprobe
  app.post('/api/cloud/uploads/:uploadId/complete', async (req: Request, res: Response) => {
    const { uploadId } = req.params;
    if (!isValidCloudId(uploadId)) {
      res.status(400).json({ error: 'Invalid uploadId.' });
      return;
    }
    const session = uploadSessions.get(uploadId);
    if (!session) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }
    if (session.receivedChunks.length < session.totalChunks) {
      res.status(400).json({
        error: `Missing chunks (${session.receivedChunks.length}/${session.totalChunks} uploaded).`,
      });
      return;
    }

    const dirs = getStorageDirs();
    const assetId = createCloudId('ast');
    const assetDir = resolveSafeChild(dirs.assets, assetId);
    fs.mkdirSync(assetDir, { recursive: true });
    const ext = sanitizeFileExtension(session.fileName, session.mimeType);
    const storedFile = `source${ext}`;
    const targetPath = resolveSafeChild(assetDir, storedFile);
    const uploadDir = resolveSafeChild(dirs.uploads, uploadId);

    try {
      await assembleChunksStreaming(uploadDir, session.totalChunks, targetPath);

      const meta = await probeVideoFile(targetPath, {
        assetId,
        fileName: session.fileName,
        mimeType: session.mimeType,
      });
      const thumbnailDataUrl = await generateThumbnailDataUrl(targetPath, meta.durationSec);
      const fullMeta: CloudVideoMeta = {
        ...meta,
        thumbnailDataUrl,
        proxyUrl: `/api/cloud/assets/${assetId}/proxy`,
      };

      fs.writeFileSync(
        path.join(assetDir, 'meta.json'),
        JSON.stringify({ storedFile, meta: fullMeta }),
        'utf8'
      );

      uploadSessions.delete(uploadId);
      removeDirSafe(uploadDir, dirs.uploads);
      res.json({ assetId, meta: fullMeta });
    } catch (err) {
      removeDirSafe(assetDir, dirs.assets);
      removeDirSafe(uploadDir, dirs.uploads);
      uploadSessions.delete(uploadId);
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to assemble and verify uploaded video.',
      });
    }
  });

  // 3b. Lazy CFR 480p Fast-Seek Proxy Preview Generation & Range Streaming
  app.post('/api/cloud/assets/:assetId/proxy', async (req: Request, res: Response) => {
    const { assetId } = req.params;
    if (!isValidCloudId(assetId)) {
      res.status(400).json({ error: 'Invalid assetId.' });
      return;
    }
    const dirs = getStorageDirs();
    const assetDir = resolveSafeChild(dirs.assets, assetId);
    const assetMetaPath = resolveSafeChild(dirs.assets, assetId, 'meta.json');
    if (!fs.existsSync(assetMetaPath)) {
      res.status(404).json({ error: 'Asset not found or expired.' });
      return;
    }
    try {
      const stored = JSON.parse(fs.readFileSync(assetMetaPath, 'utf8')) as {
        storedFile: string;
        meta: CloudVideoMeta;
      };
      if (typeof stored.storedFile !== 'string' || path.basename(stored.storedFile) !== stored.storedFile) {
        res.status(400).json({ error: 'Invalid stored asset metadata.' });
        return;
      }
      const sourcePath = resolveSafeChild(dirs.assets, assetId, stored.storedFile);
      const proxyPath = resolveSafeChild(dirs.assets, assetId, 'proxy.mp4');
      if (!fs.existsSync(sourcePath)) {
        res.status(404).json({ error: 'Source video file is missing.' });
        return;
      }

      if (fs.existsSync(proxyPath) && fs.statSync(proxyPath).size > 4096) {
        res.json({
          assetId,
          proxyUrl: `/api/cloud/assets/${assetId}/proxy`,
          ready: true,
          cached: true,
          sizeBytes: fs.statSync(proxyPath).size,
        });
        return;
      }

      let task = proxyInFlight.get(assetId);
      if (!task) {
        task = generateProxyPreviewMp4(sourcePath, proxyPath, stored.meta.durationSec)
          .then((ok) => ({
            ready: ok && fs.existsSync(proxyPath),
            sizeBytes: ok && fs.existsSync(proxyPath) ? fs.statSync(proxyPath).size : 0,
          }))
          .finally(() => {
            proxyInFlight.delete(assetId);
          });
        proxyInFlight.set(assetId, task);
      }

      const result = await task;
      if (!result.ready) {
        res.status(500).json({ error: 'Failed to generate fast-seek proxy preview.' });
        return;
      }
      // Ensure assetDir still exists before responding
      if (!fs.existsSync(assetDir)) {
        res.status(404).json({ error: 'Asset expired during proxy generation.' });
        return;
      }
      res.json({
        assetId,
        proxyUrl: `/api/cloud/assets/${assetId}/proxy`,
        ready: true,
        cached: false,
        sizeBytes: result.sizeBytes,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Proxy generation failed.',
      });
    }
  });

  app.get('/api/cloud/assets/:assetId/proxy', (req: Request, res: Response) => {
    const { assetId } = req.params;
    if (!isValidCloudId(assetId)) {
      res.status(400).json({ error: 'Invalid assetId.' });
      return;
    }
    const dirs = getStorageDirs();
    const proxyPath = resolveSafeChild(dirs.assets, assetId, 'proxy.mp4');
    streamFileWithRange(req, res, proxyPath, 'video/mp4');
  });

  // 4. Create Cloud AI Edit Job
  app.post('/api/cloud/jobs', (req: Request, res: Response) => {
    const body = req.body as {
      assetId?: unknown;
      prompt?: unknown;
      presetId?: unknown;
      aspectRatio?: unknown;
      resolution?: unknown;
      language?: unknown;
      removeSilence?: unknown;
      enableCaptions?: unknown;
      musicEnabled?: unknown;
    };

    if (!isValidCloudId(body.assetId)) {
      res.status(400).json({ error: 'Valid uploaded assetId is required.' });
      return;
    }

    const dirs = getStorageDirs();
    const assetMetaPath = resolveSafeChild(dirs.assets, body.assetId, 'meta.json');
    if (!fs.existsSync(assetMetaPath)) {
      res.status(404).json({ error: 'Uploaded video asset not found or expired. Please upload again.' });
      return;
    }

    const stored = JSON.parse(fs.readFileSync(assetMetaPath, 'utf8')) as {
      storedFile: string;
      meta: CloudVideoMeta;
    };
    if (typeof stored.storedFile !== 'string' || path.basename(stored.storedFile) !== stored.storedFile) {
      res.status(400).json({ error: 'Invalid stored asset metadata.' });
      return;
    }
    const assetPath = resolveSafeChild(dirs.assets, body.assetId, stored.storedFile);
    if (!fs.existsSync(assetPath)) {
      res.status(404).json({ error: 'Source video file is missing.' });
      return;
    }

    const validPresets = new Set(CLOUD_EDITING_PRESETS.map((p) => p.id));
    const presetId: CloudEditingPresetId = validPresets.has(body.presetId as CloudEditingPresetId)
      ? (body.presetId as CloudEditingPresetId)
      : 'cinematic';

    const validRatios = new Set<CloudOutputRatio>(['auto', '9:16', '16:9', '1:1', '4:5']);
    const aspectRatio: CloudOutputRatio = validRatios.has(body.aspectRatio as CloudOutputRatio)
      ? (body.aspectRatio as CloudOutputRatio)
      : 'auto';

    const validRes = new Set<CloudOutputResolution>(['480p', '720p', '1080p']);
    const resolution: CloudOutputResolution = validRes.has(body.resolution as CloudOutputResolution)
      ? (body.resolution as CloudOutputResolution)
      : '720p';

    const language =
      body.language === 'ur' || body.language === 'en' || body.language === 'hi'
        ? body.language
        : 'auto';

    const preset = CLOUD_EDITING_PRESETS.find((p) => p.id === presetId)!;
    const prompt =
      typeof body.prompt === 'string' && body.prompt.trim()
        ? body.prompt.trim().slice(0, 1500)
        : `Edit this video in ${preset.name} style: ${preset.description}`;

    const removeSilenceOverride = typeof body.removeSilence === 'boolean' ? body.removeSilence : undefined;
    const enableCaptionsOverride = typeof body.enableCaptions === 'boolean' ? body.enableCaptions : undefined;
    const musicEnabledOverride = typeof body.musicEnabled === 'boolean' ? body.musicEnabled : undefined;

    // Deduplicate identical active/queued requests
    const reqKey = jobDedupKey({
      assetId: body.assetId,
      prompt,
      presetId,
      aspectRatio,
      resolution,
      removeSilence: removeSilenceOverride,
      enableCaptions: enableCaptionsOverride,
      musicEnabled: musicEnabledOverride,
    });
    const activeStatuses = new Set<CloudJobStatus>([
      'queued',
      'probing',
      'analyzing',
      'transcribing',
      'planning',
      'rendering',
      'verifying',
    ]);
    for (const existing of jobsMap.values()) {
      if (existing.cancelled || !activeStatuses.has(existing.snapshot.status)) continue;
      if (existing.refinementInstruction) continue;
      const existingKey = jobDedupKey({
        assetId: existing.snapshot.assetId,
        prompt: existing.snapshot.prompt,
        presetId: existing.snapshot.presetId,
        aspectRatio: existing.snapshot.aspectRatio,
        resolution: existing.snapshot.resolution,
        removeSilence: existing.removeSilenceOverride,
        enableCaptions: existing.enableCaptionsOverride,
        musicEnabled: existing.musicEnabledOverride,
      });
      if (existingKey === reqKey) {
        res.status(200).json(existing.snapshot);
        return;
      }
    }

    const jobId = createCloudId('job');
    const now = Date.now();
    const snapshot: CloudJobSnapshot = {
      jobId,
      assetId: body.assetId,
      version: 1,
      status: 'queued',
      progress: 1,
      stageMessage: 'Queued for cloud AI video engine...',
      prompt,
      presetId,
      aspectRatio,
      resolution,
      createdAt: now,
      updatedAt: now,
      originalMeta: stored.meta,
      history: [],
      originalUrl: `/api/cloud/media/${jobId}/original`,
      logs: [{ at: now, stage: 'queued', message: 'Job queued' }],
    };

    const ctx: InternalJobContext = {
      snapshot,
      assetPath,
      language,
      removeSilenceOverride,
      enableCaptionsOverride,
      musicEnabledOverride,
      cancelled: false,
      proc: null,
    };

    jobsMap.set(jobId, ctx);
    persistJobSnapshot(snapshot);
    jobQueue.push(jobId);
    drainQueue();

    res.status(202).json(snapshot);
  });

  // 5. Iterative "Edit Again" Refinement against an existing job's raw asset + previous EDL
  app.post('/api/cloud/jobs/:jobId/refine', (req: Request, res: Response) => {
    const { jobId } = req.params;
    if (!isValidCloudId(jobId)) {
      res.status(400).json({ error: 'Invalid jobId.' });
      return;
    }
    const prev = jobsMap.get(jobId);
    if (!prev) {
      res.status(404).json({ error: 'Previous job not found.' });
      return;
    }
    const body = req.body as {
      instruction?: unknown;
      presetId?: unknown;
      aspectRatio?: unknown;
      resolution?: unknown;
    };
    const instruction = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 1000) : '';
    if (!instruction) {
      res.status(400).json({ error: 'Please enter your follow-up editing instruction.' });
      return;
    }

    const validPresets = new Set(CLOUD_EDITING_PRESETS.map((p) => p.id));
    const presetId: CloudEditingPresetId = validPresets.has(body.presetId as CloudEditingPresetId)
      ? (body.presetId as CloudEditingPresetId)
      : prev.snapshot.presetId;

    const validRatios = new Set<CloudOutputRatio>(['auto', '9:16', '16:9', '1:1', '4:5']);
    const aspectRatio: CloudOutputRatio = validRatios.has(body.aspectRatio as CloudOutputRatio)
      ? (body.aspectRatio as CloudOutputRatio)
      : prev.snapshot.aspectRatio;

    const validRes = new Set<CloudOutputResolution>(['480p', '720p', '1080p']);
    const resolution: CloudOutputResolution = validRes.has(body.resolution as CloudOutputResolution)
      ? (body.resolution as CloudOutputResolution)
      : prev.snapshot.resolution;

    const nextJobId = createCloudId('job');
    const now = Date.now();
    const snapshot: CloudJobSnapshot = {
      jobId: nextJobId,
      assetId: prev.snapshot.assetId,
      version: (prev.snapshot.version || 1) + 1,
      status: 'queued',
      progress: 2,
      stageMessage: 'Applying your follow-up edit instruction...',
      prompt: prev.snapshot.prompt,
      presetId,
      aspectRatio,
      resolution,
      createdAt: now,
      updatedAt: now,
      originalMeta: prev.snapshot.originalMeta,
      analysis: prev.snapshot.analysis,
      history: [...prev.snapshot.history],
      originalUrl: `/api/cloud/media/${nextJobId}/original`,
      logs: [{ at: now, stage: 'queued', message: `Refinement requested: ${instruction.slice(0, 80)}` }],
    };

    const nextCtx: InternalJobContext = {
      snapshot,
      assetPath: prev.assetPath,
      language: prev.language,
      previousEdl: prev.snapshot.edl,
      refinementInstruction: instruction,
      cancelled: false,
      proc: null,
    };

    jobsMap.set(nextJobId, nextCtx);
    persistJobSnapshot(snapshot);
    // Prioritize interactive refinements ahead of newly queued background edits
    jobQueue.unshift(nextJobId);
    drainQueue();

    res.status(202).json(snapshot);
  });

  // 6. List Jobs & Get Status
  app.get('/api/cloud/jobs', (_req: Request, res: Response) => {
    const list = Array.from(jobsMap.values())
      .map((c) => c.snapshot)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 20);
    res.json({ jobs: list });
  });

  app.get('/api/cloud/jobs/:jobId', (req: Request, res: Response) => {
    const { jobId } = req.params;
    if (!isValidCloudId(jobId)) {
      res.status(400).json({ error: 'Invalid jobId.' });
      return;
    }
    const ctx = jobsMap.get(jobId);
    if (!ctx) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    res.json(ctx.snapshot);
  });

  // 7. Server-Sent Events Live Progress Stream
  app.get('/api/cloud/jobs/:jobId/stream', (req: Request, res: Response) => {
    const { jobId } = req.params;
    if (!isValidCloudId(jobId)) {
      res.status(400).end();
      return;
    }
    const ctx = jobsMap.get(jobId);
    if (!ctx) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let set = sseClients.get(jobId);
    if (!set) {
      set = new Set();
      sseClients.set(jobId, set);
    }
    set.add(res);

    res.write(`data: ${JSON.stringify(ctx.snapshot)}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 15_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      const current = sseClients.get(jobId);
      if (current) {
        current.delete(res);
        if (current.size === 0) sseClients.delete(jobId);
      }
    });
  });

  // 8. Cancel Job
  app.post('/api/cloud/jobs/:jobId/cancel', (req: Request, res: Response) => {
    const { jobId } = req.params;
    if (!isValidCloudId(jobId)) {
      res.status(400).json({ error: 'Invalid jobId.' });
      return;
    }
    const ctx = jobsMap.get(jobId);
    if (!ctx) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    ctx.cancelled = true;
    if (ctx.proc) {
      try {
        ctx.proc.kill('SIGTERM');
        setTimeout(() => {
          try {
            ctx.proc?.kill('SIGKILL');
          } catch {
            // ignore
          }
        }, 1200);
      } catch {
        // ignore
      }
    }
    updateJob(ctx, { status: 'cancelled', stageMessage: 'Job cancelled.' }, 'cancelled', 'Cancelled by user');
    res.json(ctx.snapshot);
  });

  // 9. Stream Original & Rendered Output MP4 (HTTP Range supported for scrubbing & comparison)
  app.get('/api/cloud/media/:jobId/original', (req: Request, res: Response) => {
    const { jobId } = req.params;
    if (!isValidCloudId(jobId)) {
      res.status(400).json({ error: 'Invalid jobId.' });
      return;
    }
    const ctx = jobsMap.get(jobId);
    if (!ctx) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    streamFileWithRange(req, res, ctx.assetPath, ctx.snapshot.originalMeta.mimeType || 'video/mp4');
  });

  app.get('/api/cloud/media/:jobId/output', (req: Request, res: Response) => {
    const { jobId } = req.params;
    if (!isValidCloudId(jobId)) {
      res.status(400).json({ error: 'Invalid jobId.' });
      return;
    }
    const ctx = jobsMap.get(jobId);
    if (!ctx) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    const dirs = getStorageDirs();
    const outputPath = resolveSafeChild(dirs.jobs, jobId, 'output.mp4');
    const downloadName =
      req.query.download === '1'
        ? ctx.snapshot.edl?.title || ctx.snapshot.originalMeta.fileName
        : undefined;
    streamFileWithRange(req, res, outputPath, 'video/mp4', downloadName);
  });

  // 10. Delete Job
  app.delete('/api/cloud/jobs/:jobId', (req: Request, res: Response) => {
    const { jobId } = req.params;
    if (!isValidCloudId(jobId)) {
      res.status(400).json({ error: 'Invalid jobId.' });
      return;
    }
    const ctx = jobsMap.get(jobId);
    if (ctx) {
      ctx.cancelled = true;
      try {
        ctx.proc?.kill('SIGKILL');
      } catch {
        // ignore
      }
      jobsMap.delete(jobId);
    }
    const dirs = getStorageDirs();
    removeDirSafe(resolveSafeChild(dirs.jobs, jobId), dirs.jobs);
    res.json({ ok: true });
  });
}
