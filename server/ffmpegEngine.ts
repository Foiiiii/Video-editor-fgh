import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import type {
  CloudColorGrade,
  CloudEDL,
  CloudMusicMood,
  CloudOutputRatio,
  CloudOutputResolution,
  CloudSilenceInterval,
  CloudSubtitleCue,
  CloudSubtitleStyleId,
  CloudVideoMeta,
} from '../src/types/cloudEdit.ts';

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

export interface FfmpegRuntimeInfo {
  ffmpegAvailable: boolean;
  ffmpegVersion: string;
  ffprobeAvailable: boolean;
  libassAvailable: boolean;
  urduFontAvailable: boolean;
  hwAccelEncoder: string | null;
}

let cachedRuntimeInfo: FfmpegRuntimeInfo | null = null;

function runCapture(cmd: string, args: string[], timeoutMs = 15_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    };

    const child = spawn(cmd, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(-1);
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', () => finish(-1));
    child.on('close', (code) => finish(code ?? -1));
  });
}

async function detectUsableHwEncoder(encodersOutput: string): Promise<string | null> {
  const candidates: Array<{ name: string; testArgs: string[] }> = [];
  if (encodersOutput.includes('h264_nvenc') && fs.existsSync('/dev/nvidia0')) {
    candidates.push({
      name: 'h264_nvenc',
      testArgs: ['-f', 'lavfi', '-i', 'color=c=black:s=128x128:d=0.1:r=30', '-c:v', 'h264_nvenc', '-f', 'null', '-'],
    });
  }
  if (encodersOutput.includes('h264_vaapi') && fs.existsSync('/dev/dri/renderD128')) {
    candidates.push({
      name: 'h264_vaapi',
      testArgs: ['-vaapi_device', '/dev/dri/renderD128', '-f', 'lavfi', '-i', 'color=c=black:s=128x128:d=0.1:r=30', '-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi', '-f', 'null', '-'],
    });
  }
  if (encodersOutput.includes('h264_qsv') && fs.existsSync('/dev/dri/renderD128')) {
    candidates.push({
      name: 'h264_qsv',
      testArgs: ['-f', 'lavfi', '-i', 'color=c=black:s=128x128:d=0.1:r=30', '-c:v', 'h264_qsv', '-f', 'null', '-'],
    });
  }
  for (const cand of candidates) {
    const res = await runCapture('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...cand.testArgs], 4000);
    if (res.code === 0) return cand.name;
  }
  return null;
}

export async function getFfmpegRuntimeInfo(): Promise<FfmpegRuntimeInfo> {
  if (cachedRuntimeInfo) return cachedRuntimeInfo;
  const [ffVer, fpVer, fcUrdu, ffEnc] = await Promise.all([
    runCapture('ffmpeg', ['-version'], 6000),
    runCapture('ffprobe', ['-version'], 6000),
    runCapture('fc-list', [':lang=ur', 'family'], 6000),
    runCapture('ffmpeg', ['-hide_banner', '-encoders'], 6000),
  ]);
  const firstLine = ffVer.stdout.split('\n')[0] || '';
  const match = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
  const hwAccelEncoder = ffVer.code === 0 ? await detectUsableHwEncoder(ffEnc.stdout) : null;
  const info: FfmpegRuntimeInfo = {
    ffmpegAvailable: ffVer.code === 0,
    ffmpegVersion: match ? match[1] : ffVer.code === 0 ? 'available' : 'missing',
    ffprobeAvailable: fpVer.code === 0,
    libassAvailable: ffVer.stdout.includes('--enable-libass'),
    urduFontAvailable: fcUrdu.code === 0 && /nastaliq|arabic|naskh/i.test(fcUrdu.stdout),
    hwAccelEncoder,
  };
  cachedRuntimeInfo = info;
  return info;
}

export async function probeVideoFile(
  filePath: string,
  metaSeed: { assetId: string; fileName: string; mimeType: string }
): Promise<CloudVideoMeta> {
  const res = await runCapture(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    20_000
  );
  if (res.code !== 0) {
    throw new Error('Uploaded file is not a valid readable video.');
  }

  let parsed: {
    format?: { duration?: string; size?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
      avg_frame_rate?: string;
      tags?: { rotate?: string };
      side_data_list?: Array<{ rotation?: number }>;
    }>;
  } = {};

  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    throw new Error('Could not parse video metadata from ffprobe.');
  }

  const videoStream = (parsed.streams || []).find((s) => s.codec_type === 'video');
  if (!videoStream) {
    throw new Error('No video stream found in the uploaded file.');
  }
  const hasAudio = (parsed.streams || []).some((s) => s.codec_type === 'audio');

  let width = Math.max(2, Number(videoStream.width) || 640);
  let height = Math.max(2, Number(videoStream.height) || 360);

  // Account for smartphone rotation metadata (90° / 270°)
  const tagRotate = Number(videoStream.tags?.rotate || 0);
  const sideRotate = Number(videoStream.side_data_list?.find((d) => typeof d.rotation === 'number')?.rotation || 0);
  const rot = Math.abs(tagRotate || sideRotate) % 180;
  if (rot === 90) {
    const tmp = width;
    width = height;
    height = tmp;
  }

  const parseRatio = (s?: string): number => {
    if (!s || s === '0/0') return 0;
    const [n, d] = s.split('/').map(Number);
    return n && d ? n / d : 0;
  };
  const avgRaw = parseRatio(videoStream.avg_frame_rate);
  const rRaw = parseRatio(videoStream.r_frame_rate);
  const avgFps = avgRaw ? Math.round(avgRaw * 100) / 100 : 0;
  const rFps = rRaw ? Math.round(rRaw * 100) / 100 : 0;
  const isVfr = Boolean(avgFps > 0 && rFps > 0 && Math.abs(rFps - avgFps) > 1.25);
  const fpsBase = avgFps || rFps || 30;
  const fps = Math.max(10, Math.min(60, Math.round(fpsBase * 100) / 100));

  const durationSec = Math.max(0.2, Number(parsed.format?.duration) || 1);
  const sizeBytes = Number(parsed.format?.size) || (fs.existsSync(filePath) ? fs.statSync(filePath).size : 0);

  const orientation: CloudVideoMeta['orientation'] =
    width / height > 1.08 ? 'landscape' : height / width > 1.08 ? 'portrait' : 'square';

  return {
    assetId: metaSeed.assetId,
    fileName: metaSeed.fileName,
    mimeType: metaSeed.mimeType || 'video/mp4',
    sizeBytes,
    durationSec: Number(durationSec.toFixed(2)),
    width,
    height,
    fps,
    hasAudio,
    codec: videoStream.codec_name || 'unknown',
    orientation,
    isVfr,
    rFps,
    avgFps,
  };
}

export async function generateThumbnailDataUrl(filePath: string, durationSec: number): Promise<string | undefined> {
  const seekAt = Math.min(Math.max(0.1, durationSec * 0.15), Math.max(0.1, durationSec - 0.1));
  const tmpOut = path.join(path.dirname(filePath), 'thumb.jpg');
  const res = await runCapture(
    'ffmpeg',
    [
      '-y',
      '-ss',
      seekAt.toFixed(2),
      '-i',
      filePath,
      '-frames:v',
      '1',
      '-vf',
      'scale=320:-2',
      '-q:v',
      '5',
      tmpOut,
    ],
    15_000
  );
  if (res.code === 0 && fs.existsSync(tmpOut)) {
    const buf = fs.readFileSync(tmpOut);
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  }
  return undefined;
}

/**
 * Generates a lightweight, fast-seek CFR H.264 480p proxy preview MP4 with short GOP (-g 15)
 * so scrubbing & multi-track timeline previews stay instant even on 4K/VFR/MOV footage.
 */
export async function generateProxyPreviewMp4(
  inputPath: string,
  proxyOutPath: string,
  durationSec: number
): Promise<boolean> {
  if (fs.existsSync(proxyOutPath) && fs.statSync(proxyOutPath).size > 4096) return true;
  const res = await runCapture(
    'ffmpeg',
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      inputPath,
      '-vf',
      "scale='min(854,iw)':-2:flags=bilinear,fps=30,format=yuv420p",
      '-vsync',
      'cfr',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-tune',
      'fastdecode',
      '-crf',
      '28',
      '-g',
      '15',
      '-keyint_min',
      '15',
      '-sc_threshold',
      '0',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-ar',
      '48000',
      '-movflags',
      '+faststart',
      proxyOutPath,
    ],
    Math.min(180_000, Math.max(30_000, Math.round(durationSec * 1500)))
  );
  return res.code === 0 && fs.existsSync(proxyOutPath) && fs.statSync(proxyOutPath).size > 4096;
}

/**
 * Downsampled scene-change detection (10-25x faster than full-resolution frame scan).
 */
export async function detectSceneChanges(filePath: string, durationSec: number): Promise<number[]> {
  const threshold = 0.28;
  const sampleFps = durationSec > 300 ? 2 : durationSec > 120 ? 3 : 4;
  const res = await runCapture(
    'ffmpeg',
    [
      '-hide_banner',
      '-threads',
      '0',
      '-i',
      filePath,
      '-vf',
      `fps=${sampleFps},scale=256:-2:flags=fast_bilinear,select='gt(scene,${threshold})',showinfo`,
      '-an',
      '-f',
      'null',
      '-',
    ],
    Math.min(90_000, Math.max(20_000, Math.round(durationSec * 800)))
  );

  const times: number[] = [];
  const regex = /pts_time:([0-9]+(?:\.[0-9]+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(res.stderr)) !== null) {
    const t = Number(match[1]);
    if (Number.isFinite(t) && t > 0.3 && t < durationSec - 0.3) {
      if (times.length === 0 || t - times[times.length - 1] >= 0.75) {
        times.push(Number(t.toFixed(2)));
      }
    }
  }
  return times.slice(0, 40);
}

export async function detectSilences(
  filePath: string,
  durationSec: number,
  noiseDb = -32,
  minDurSec = 0.5
): Promise<CloudSilenceInterval[]> {
  const res = await runCapture(
    'ffmpeg',
    [
      '-hide_banner',
      '-i',
      filePath,
      '-af',
      `silencedetect=noise=${noiseDb}dB:d=${minDurSec.toFixed(2)}`,
      '-vn',
      '-f',
      'null',
      '-',
    ],
    Math.min(45_000, Math.max(15_000, Math.round(durationSec * 1500)))
  );

  const silences: CloudSilenceInterval[] = [];
  let currentStart: number | null = null;
  const lines = res.stderr.split('\n');
  for (const line of lines) {
    const startMatch = line.match(/silence_start:\s*([0-9]+(?:\.[0-9]+)?)/);
    if (startMatch) {
      currentStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(/silence_end:\s*([0-9]+(?:\.[0-9]+)?)\s*\|\s*silence_duration:\s*([0-9]+(?:\.[0-9]+)?)/);
    if (endMatch && currentStart !== null) {
      const endSec = Number(endMatch[1]);
      const dur = Number(endMatch[2]);
      if (dur >= minDurSec && endSec <= durationSec + 0.2) {
        silences.push({
          startSec: Number(currentStart.toFixed(2)),
          endSec: Number(Math.min(durationSec, endSec).toFixed(2)),
          durationSec: Number(dur.toFixed(2)),
        });
      }
      currentStart = null;
    }
  }
  if (currentStart !== null && durationSec - currentStart >= minDurSec) {
    silences.push({
      startSec: Number(currentStart.toFixed(2)),
      endSec: Number(durationSec.toFixed(2)),
      durationSec: Number((durationSec - currentStart).toFixed(2)),
    });
  }
  return silences.slice(0, 60);
}

export async function extractAnalysisKeyframes(
  filePath: string,
  outDir: string,
  durationSec: number,
  sceneChangesSec: number[],
  maxFrames = 6
): Promise<Array<{ timeSec: number; base64: string }>> {
  fs.mkdirSync(outDir, { recursive: true });
  const timestamps: number[] = [];

  if (sceneChangesSec.length >= 2) {
    timestamps.push(Math.min(0.4, durationSec * 0.1));
    const step = Math.max(1, Math.floor(sceneChangesSec.length / (maxFrames - 2)));
    for (let i = 0; i < sceneChangesSec.length && timestamps.length < maxFrames - 1; i += step) {
      timestamps.push(Math.min(durationSec - 0.15, sceneChangesSec[i] + 0.2));
    }
    timestamps.push(Math.max(0.2, durationSec * 0.88));
  } else {
    const count = Math.min(maxFrames, Math.max(3, Math.ceil(durationSec / 4)));
    for (let i = 0; i < count; i++) {
      const frac = count === 1 ? 0.5 : i / (count - 1);
      timestamps.push(Number(Math.max(0.1, Math.min(durationSec - 0.15, frac * (durationSec - 0.2))).toFixed(2)));
    }
  }

  const deduped = Array.from(new Set(timestamps.map((t) => Number(t.toFixed(1))))).slice(0, maxFrames);
  const results: Array<{ timeSec: number; base64: string }> = [];

  await Promise.all(
    deduped.map(async (timeSec, idx) => {
      const outPath = path.join(outDir, `kf_${idx}.jpg`);
      const res = await runCapture(
        'ffmpeg',
        ['-y', '-ss', timeSec.toFixed(2), '-i', filePath, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '6', outPath],
        12_000
      );
      if (res.code === 0 && fs.existsSync(outPath)) {
        const buf = fs.readFileSync(outPath);
        if (buf.length > 100) {
          results.push({ timeSec, base64: buf.toString('base64') });
        }
      }
    })
  );

  return results.sort((a, b) => a.timeSec - b.timeSec);
}

export async function extractAudioForTranscription(filePath: string, outMp3Path: string, maxSec = 360): Promise<boolean> {
  const res = await runCapture(
    'ffmpeg',
    [
      '-y',
      '-i',
      filePath,
      '-t',
      String(maxSec),
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-b:a',
      '32k',
      outMp3Path,
    ],
    45_000
  );
  return res.code === 0 && fs.existsSync(outMp3Path) && fs.statSync(outMp3Path).size > 400;
}

/**
 * Pure PCM WAV synthesis for copyright-free background music beds (no external API needed).
 */
export function generateBackgroundMusicWav(outPath: string, mood: CloudMusicMood, durationSec: number): boolean {
  if (mood === 'none' || durationSec < 0.5) return false;
  const sampleRate = 22050;
  const channels = 2;
  const safeDur = Math.min(300, Math.max(1, durationSec + 1));
  const totalSamples = Math.floor(safeDur * sampleRate);
  const dataSize = totalSamples * channels * 2;
  const buf = Buffer.alloc(44 + dataSize);

  // WAV Header
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  // Chord progressions in Hz
  const chordsByMood: Record<Exclude<CloudMusicMood, 'none'>, number[][]> = {
    cinematic: [
      [110.0, 164.81, 220.0, 261.63], // Am
      [87.31, 130.81, 174.61, 220.0], // F
      [130.81, 196.0, 261.63, 329.63], // C
      [98.0, 146.83, 196.0, 246.94], // G
    ],
    motivational: [
      [130.81, 196.0, 261.63, 329.63], // C
      [98.0, 146.83, 196.0, 293.66], // G
      [110.0, 164.81, 220.0, 261.63], // Am
      [87.31, 174.61, 220.0, 261.63], // F
    ],
    lofi: [
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [164.81, 196.0, 246.94, 293.66], // Em7
      [146.83, 174.61, 220.0, 261.63], // Dm7
      [130.81, 164.81, 196.0, 246.94], // Cmaj7
    ],
    ambient: [
      [98.0, 146.83, 196.0, 293.66],
      [110.0, 164.81, 220.0, 329.63],
      [87.31, 130.81, 174.61, 261.63],
      [98.0, 146.83, 196.0, 246.94],
    ],
    upbeat: [
      [146.83, 220.0, 293.66, 369.99],
      [110.0, 164.81, 220.0, 277.18],
      [123.47, 185.0, 246.94, 293.66],
      [98.0, 146.83, 196.0, 246.94],
    ],
  };

  const chords = chordsByMood[mood];
  const bpm = mood === 'upbeat' ? 122 : mood === 'motivational' ? 112 : mood === 'lofi' ? 84 : 72;
  const beatSec = 60 / bpm;
  const chordLenSec = beatSec * 4;

  let offset = 44;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const chordIdx = Math.floor(t / chordLenSec) % chords.length;
    const chordPos = (t % chordLenSec) / chordLenSec;
    const chord = chords[chordIdx];

    // Smooth pad envelope
    const padEnv = Math.sin(Math.min(1, chordPos * 6) * (Math.PI / 2)) *
      (chordPos > 0.88 ? Math.max(0, (1 - chordPos) / 0.12) : 1);

    let left = 0;
    let right = 0;

    for (let n = 0; n < chord.length; n++) {
      const f = chord[n];
      const detune = 1 + (n % 2 === 0 ? -0.002 : 0.002);
      const tone =
        Math.sin(2 * Math.PI * f * t) * 0.55 +
        Math.sin(2 * Math.PI * f * detune * t) * 0.25 +
        Math.sin(2 * Math.PI * f * 2 * t) * 0.08;
      const pan = 0.35 + (n / Math.max(1, chord.length - 1)) * 0.3;
      left += tone * (1 - pan);
      right += tone * pan;
    }
    left *= padEnv * 0.26;
    right *= padEnv * 0.26;

    // Gentle rhythmic pulse / kick for upbeat & motivational & lofi
    const beatPos = t % beatSec;
    if (mood === 'motivational' || mood === 'upbeat') {
      const kickEnv = Math.exp(-beatPos * 14);
      const kickFreq = 52 + 88 * Math.exp(-beatPos * 30);
      const kick = Math.sin(2 * Math.PI * kickFreq * beatPos) * kickEnv * (mood === 'upbeat' ? 0.34 : 0.28);
      left += kick;
      right += kick;

      // Soft driving bass eighth pulse
      const eighthPos = t % (beatSec / 2);
      const bassEnv = Math.exp(-eighthPos * 8) * 0.18;
      const bass = Math.sin(2 * Math.PI * (chord[0] * 0.5) * t) * bassEnv;
      left += bass;
      right += bass;
    } else if (mood === 'lofi') {
      const kickEnv = Math.exp(-beatPos * 18);
      const kick = Math.sin(2 * Math.PI * (55 + 65 * Math.exp(-beatPos * 26)) * beatPos) * kickEnv * 0.22;
      left += kick;
      right += kick;
    } else if (mood === 'cinematic') {
      // Deep warm sub swell
      const sub = Math.sin(2 * Math.PI * (chord[0] * 0.5) * t) * (0.12 + 0.06 * Math.sin(t * 0.6));
      left += sub;
      right += sub;
    }

    // Master fade in / fade out
    const fadeIn = Math.min(1, t / 1.2);
    const fadeOut = Math.min(1, Math.max(0, (durationSec - t) / 1.8));
    const gain = fadeIn * fadeOut;

    const lSample = Math.max(-1, Math.min(1, left * gain));
    const rSample = Math.max(-1, Math.min(1, right * gain));
    buf.writeInt16LE(Math.round(lSample * 32767), offset);
    buf.writeInt16LE(Math.round(rSample * 32767), offset + 2);
    offset += 4;
  }

  fs.writeFileSync(outPath, buf);
  return true;
}

export function generateWhooshWav(outPath: string): void {
  const sampleRate = 22050;
  const duration = 0.42;
  const samples = Math.floor(sampleRate * duration);
  const buf = Buffer.alloc(44 + samples * 2);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);

  let lp = 0;
  for (let i = 0; i < samples; i++) {
    const p = i / samples;
    const env = Math.sin(p * Math.PI) ** 1.6;
    const white = Math.random() * 2 - 1;
    const alpha = 0.05 + 0.35 * Math.sin(p * Math.PI);
    lp = lp + alpha * (white - lp);
    const val = Math.max(-1, Math.min(1, lp * env * 0.72));
    buf.writeInt16LE(Math.round(val * 32767), 44 + i * 2);
  }
  fs.writeFileSync(outPath, buf);
}

function getOutputDimensions(
  ratio: Exclude<CloudOutputRatio, 'auto'>,
  resolution: CloudOutputResolution
): { width: number; height: number; crf: number; audioBitrate: string } {
  const base = resolution === '1080p' ? 1080 : resolution === '720p' ? 720 : 480;
  const crf = resolution === '1080p' ? 20 : resolution === '720p' ? 22 : 24;
  const audioBitrate = resolution === '1080p' ? '192k' : resolution === '720p' ? '160k' : '128k';

  const makeEven = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  switch (ratio) {
    case '9:16':
      return { width: makeEven(base), height: makeEven((base * 16) / 9), crf, audioBitrate };
    case '16:9':
      return { width: makeEven((base * 16) / 9), height: makeEven(base), crf, audioBitrate };
    case '1:1':
      return { width: makeEven(base), height: makeEven(base), crf, audioBitrate };
    case '4:5':
      return { width: makeEven(base), height: makeEven((base * 5) / 4), crf, audioBitrate };
  }
}

function buildColorFilterChain(grade: CloudColorGrade): string {
  const parts: string[] = [];
  const brightness = Math.max(-0.3, Math.min(0.3, grade.brightness || 0));
  const contrast = Math.max(0.5, Math.min(1.8, grade.contrast || 1));
  const saturation = Math.max(0, Math.min(2.0, grade.saturation ?? 1));
  const gamma = Math.max(0.6, Math.min(1.6, grade.gamma || 1));

  parts.push(
    `eq=brightness=${brightness.toFixed(3)}:contrast=${contrast.toFixed(3)}:saturation=${saturation.toFixed(3)}:gamma=${gamma.toFixed(3)}`
  );

  // 3-way color balance for authentic film look
  let rs = 0, gs = 0, bs = 0;
  let rh = 0, gh = 0, bh = 0;
  if (grade.shadowsTint === 'teal') {
    rs = -0.06; gs = 0.03; bs = 0.08;
  } else if (grade.shadowsTint === 'cool') {
    rs = -0.04; gs = 0.0; bs = 0.07;
  } else if (grade.shadowsTint === 'warm') {
    rs = 0.05; gs = 0.02; bs = -0.04;
  }
  if (grade.highlightsTint === 'warm') {
    rh = 0.07; gh = 0.02; bh = -0.05;
  } else if (grade.highlightsTint === 'gold') {
    rh = 0.1; gh = 0.05; bh = -0.08;
  } else if (grade.highlightsTint === 'cool') {
    rh = -0.04; gh = 0.02; bh = 0.07;
  }
  const temp = Math.max(-0.2, Math.min(0.2, grade.temperature || 0));
  rh += temp * 0.45;
  bh -= temp * 0.45;

  if (Math.abs(rs) + Math.abs(gs) + Math.abs(bs) + Math.abs(rh) + Math.abs(gh) + Math.abs(bh) > 0.01) {
    parts.push(
      `colorbalance=rs=${rs.toFixed(3)}:gs=${gs.toFixed(3)}:bs=${bs.toFixed(3)}:rh=${rh.toFixed(3)}:gh=${gh.toFixed(3)}:bh=${bh.toFixed(3)}`
    );
  }

  if ((grade.sharpness || 0) > 0.15) {
    const amt = Math.min(1.4, grade.sharpness * 0.9);
    parts.push(`unsharp=5:5:${amt.toFixed(2)}:3:3:0.0`);
  }

  if ((grade.vignette || 0) > 0.08) {
    const angle = Math.min(0.65, Math.max(0.18, grade.vignette * 0.85));
    parts.push(`vignette=angle=${angle.toFixed(2)}`);
  }

  return parts.join(',');
}

function buildAtempoChain(speed: number): string {
  const safe = Math.max(0.5, Math.min(2.5, speed || 1));
  if (safe <= 2.0) {
    return `atempo=${safe.toFixed(3)}`;
  }
  const second = safe / 2.0;
  return `atempo=2.0,atempo=${second.toFixed(3)}`;
}

function toAssTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const cs = Math.min(99, Math.round((clamped - Math.floor(clamped)) * 100));
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(raw: string): string {
  return raw
    .replace(/\\/g, '')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r?\n/g, '\\N')
    .trim();
}

function getAssStyleLine(
  styleId: CloudSubtitleStyleId,
  hasUrdu: boolean,
  videoW: number,
  videoH: number
): string {
  const isPortrait = videoH > videoW;
  const fontSize = Math.round(
    isPortrait ? videoW * (hasUrdu ? 0.068 : 0.062) : videoH * (hasUrdu ? 0.072 : 0.062)
  );
  const marginV = Math.round(isPortrait ? videoH * 0.14 : videoH * 0.08);
  const fontName = hasUrdu ? 'Noto Nastaliq Urdu' : 'Liberation Sans';
  const outline = Math.max(2, Math.round(fontSize * 0.09));

  // ASS colors are &HAABBGGRR
  let primary = '&H00FFFFFF';
  let secondary = '&H00B8C200';
  let back = '&H80000000';
  let borderStyle = 1; // 1 = outline+shadow, 3 = opaque box
  let bold = -1;
  let shadow = 2;

  switch (styleId) {
    case 'yellow-cinema':
      primary = '&H003CE5FF'; // vivid golden yellow
      bold = -1;
      break;
    case 'teal-pop':
      primary = '&H00B8C200'; // Kinetix teal (#00C2B8)
      bold = -1;
      break;
    case 'clean-box':
      primary = '&H00FFFFFF';
      back = '&H99000000';
      borderStyle = 3;
      shadow = 0;
      bold = -1;
      break;
    case 'minimal-doc':
      primary = '&H00F2F4F8';
      bold = 0;
      shadow = 2;
      break;
    case 'neon-gaming':
      primary = '&H00FFFF00'; // cyan neon
      bold = -1;
      shadow = 3;
      break;
    case 'urdu-nastaliq':
      primary = '&H00FFFFFF';
      bold = 0;
      shadow = 3;
      break;
    case 'bold-white':
    default:
      primary = '&H00FFFFFF';
      bold = -1;
      break;
  }

  return `Style: Main,${fontName},${fontSize},${primary},${secondary},&H00080A0D,${back},${bold},0,0,0,100,100,0,0,${borderStyle},${outline},${shadow},2,48,48,${marginV},1`;
}

export function buildAssSubtitlesFile(
  outPath: string,
  subtitles: CloudSubtitleCue[],
  styleId: CloudSubtitleStyleId,
  videoW: number,
  videoH: number,
  totalOutDuration: number,
  introTitle: string,
  introDurationSec: number,
  outroText: string,
  outroDurationSec: number
): boolean {
  const allText = `${introTitle} ${outroText} ${subtitles.map((s) => s.text).join(' ')}`;
  const hasUrdu = RTL_REGEX.test(allText);
  const titleFont = hasUrdu ? 'Noto Nastaliq Urdu' : 'Liberation Sans';
  const titleSize = Math.round(Math.min(videoW, videoH) * (hasUrdu ? 0.082 : 0.075));
  const titleOutline = Math.max(3, Math.round(titleSize * 0.08));

  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${videoW}`,
    `PlayResY: ${videoH}`,
    'ScaledBorderAndShadow: yes',
    'WrapStyle: 0',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    getAssStyleLine(styleId, hasUrdu, videoW, videoH),
    `Style: TitleCard,${titleFont},${titleSize},&H00FFFFFF,&H00B8C200,&H000A0B0E,&HAA000000,-1,0,0,0,100,100,0,0,1,${titleOutline},3,5,60,60,60,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  let eventCount = 0;

  if (introTitle.trim() && introDurationSec >= 0.6) {
    const end = Math.min(totalOutDuration, introDurationSec);
    const txt = escapeAssText(introTitle.trim());
    lines.push(
      `Dialogue: 2,${toAssTime(0.08)},${toAssTime(end)},TitleCard,,0,0,0,,{\\fad(180,260)\\t(0,220,\\fscx106\\fscy106)\\t(220,440,\\fscx100\\fscy100)}${txt}`
    );
    eventCount++;
  }

  for (const cue of subtitles) {
    const txt = escapeAssText(cue.text || '');
    if (!txt) continue;
    const start = Math.max(0, cue.startSec);
    const end = Math.min(totalOutDuration, Math.max(start + 0.35, cue.endSec));
    if (start >= totalOutDuration - 0.1) continue;
    lines.push(
      `Dialogue: 1,${toAssTime(start)},${toAssTime(end)},Main,,0,0,0,,{\\fad(100,80)\\t(0,95,\\fscx105\\fscy105)\\t(95,180,\\fscx100\\fscy100)}${txt}`
    );
    eventCount++;
  }

  if (outroText.trim() && outroDurationSec >= 0.6 && totalOutDuration > 2.2) {
    const start = Math.max(0, totalOutDuration - outroDurationSec);
    const txt = escapeAssText(outroText.trim());
    lines.push(
      `Dialogue: 2,${toAssTime(start)},${toAssTime(totalOutDuration)},TitleCard,,0,0,0,,{\\fad(220,180)\\t(0,180,\\fscx108\\fscy108)\\t(180,360,\\fscx100\\fscy100)}${txt}`
    );
    eventCount++;
  }

  if (eventCount === 0) return false;
  fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
  return true;
}

function runFfmpegWithProgress(
  args: string[],
  cwd: string,
  expectedDurationSec: number,
  onProgress: (fraction: number, speed: string) => void,
  registerProc?: (proc: ChildProcess | null) => void,
  isCancelled?: () => boolean
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (isCancelled?.()) {
      reject(new Error('Job cancelled by user.'));
      return;
    }

    const finalArgs = ['-hide_banner', '-progress', 'pipe:1', '-nostats', ...args];
    const child = spawn('ffmpeg', finalArgs, { shell: false, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    registerProc?.(child);

    let stderrTail = '';
    let latestSpeed = '';
    let stdoutBuf = '';

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        const kv = line.trim();
        if (kv.startsWith('speed=')) {
          latestSpeed = kv.slice(6).trim();
        } else if (kv.startsWith('out_time_us=')) {
          const us = Number(kv.slice(12));
          if (Number.isFinite(us) && expectedDurationSec > 0) {
            const frac = Math.max(0, Math.min(0.99, us / 1_000_000 / expectedDurationSec));
            onProgress(frac, latestSpeed);
          }
        } else if (kv.startsWith('out_time_ms=')) {
          const ms = Number(kv.slice(12));
          if (Number.isFinite(ms) && expectedDurationSec > 0) {
            const frac = Math.max(0, Math.min(0.99, ms / 1_000_000 / expectedDurationSec));
            onProgress(frac, latestSpeed);
          }
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail += chunk.toString('utf8');
      if (stderrTail.length > 4000) stderrTail = stderrTail.slice(-4000);
    });

    child.on('error', (err) => {
      registerProc?.(null);
      reject(err);
    });

    child.on('close', (code) => {
      registerProc?.(null);
      if (isCancelled?.()) {
        reject(new Error('Job cancelled by user.'));
      } else if (code === 0) {
        onProgress(1, latestSpeed);
        resolve();
      } else {
        const compactErr = stderrTail
          .split('\n')
          .filter((l) => l.trim() && !l.startsWith('  '))
          .slice(-4)
          .join(' | ');
        reject(new Error(`FFmpeg render failed (code ${code}): ${compactErr || 'Unknown encoding error'}`));
      }
    });
  });
}

function mapXfadeTransition(t: string): string {
  switch (t) {
    case 'wipeleft':
      return 'wipeleft';
    case 'zoomin':
      return 'zoomin';
    case 'flash':
      return 'fadewhite';
    case 'dissolve':
      return 'dissolve';
    case 'fade':
    default:
      return 'fade';
  }
}

export interface RenderEdlOptions {
  inputPath: string;
  originalMeta: CloudVideoMeta;
  workDir: string;
  outputPath: string;
  edl: CloudEDL;
  onProgress: (pct: number, message: string, speed?: string) => void;
  registerProc?: (proc: ChildProcess | null) => void;
  isCancelled?: () => boolean;
}

/**
 * Full real FFmpeg Editing Decision List (EDL) rendering pipeline:
 * 1) Cut, trim, speed ramp, aspect-convert (blur pad or smart crop), color grade & zoom segments
 * 2) Join segments with real xfade/acrossfade transitions (or safe concat fallback)
 * 3) Enhance voice, mix procedural background music & transition whooshes, burn animated ASS subtitles
 * 4) Encode final H.264/AAC MP4 with faststart and verify with ffprobe
 */
export async function renderEdlToMp4(opts: RenderEdlOptions): Promise<{
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  sizeBytes: number;
  codec: string;
  singlePass: boolean;
}> {
  const { inputPath, originalMeta, workDir, outputPath, edl, onProgress, registerProc, isCancelled } = opts;
  fs.mkdirSync(workDir, { recursive: true });

  const { width, height, crf: baseCrf, audioBitrate } = getOutputDimensions(edl.aspectRatio, edl.resolution);
  const quality = edl.qualityPreset ?? 'balanced';
  const finalPreset = quality === 'fast' ? 'superfast' : quality === 'high' ? 'fast' : 'veryfast';
  const crf = quality === 'fast' ? baseCrf + 2 : quality === 'high' ? Math.max(17, baseCrf - 2) : baseCrf;
  const fps = 30;
  const segments = edl.segments.slice(0, 24);
  if (segments.length === 0) {
    throw new Error('Editing plan contains no video segments.');
  }

  const colorFilter = buildColorFilterChain(edl.colorGrade);
  const segFiles: Array<{ file: string; outDur: number; transitionIn: string; transitionDuration: number }> = [];
  const runtimeInfo = await getFfmpegRuntimeInfo();

  const buildMotionFilter = (seg: CloudEDL['segments'][number], outDur: number): string => {
    const frameCount = Math.max(8, Math.round(outDur * fps));
    const zoomAmt = seg.zoomMode !== 'none' ? Math.max(0.02, Math.min(0.14, seg.zoomAmount || 0.06)) : 0;
    if (zoomAmt <= 0.015) return '';
    const overW = Math.round((width * (1 + zoomAmt)) / 2) * 2;
    const overH = Math.round((height * (1 + zoomAmt)) / 2) * 2;
    let zpExpr: string;
    if (seg.zoomMode === 'punch') {
      const punchFrames = Math.max(4, Math.round(Math.min(0.6, outDur * 0.55) * fps));
      zpExpr = `if(lt(on\\,${punchFrames})\\,1+${zoomAmt.toFixed(3)}*(1-on/${punchFrames})\\,1)`;
    } else if (seg.zoomMode === 'out') {
      zpExpr = `if(lt(on\\,${frameCount})\\,1+${zoomAmt.toFixed(3)}*(1-on/${frameCount})\\,1)`;
    } else {
      zpExpr = `if(lt(on\\,${frameCount})\\,1+${zoomAmt.toFixed(3)}*(on/${frameCount})\\,${(1 + zoomAmt).toFixed(3)})`;
    }
    return `,scale=${overW}:${overH}:force_original_aspect_ratio=increase,crop=${overW}:${overH},zoompan=z='${zpExpr}':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${width}x${height}:fps=${fps},setsar=1`;
  };

  // FAST PATH: Single-segment edit — collapse cut, framing, color, zoom, subtitles & audio mix into ONE FFmpeg pass (~2x faster!)
  if (segments.length === 1) {
    if (isCancelled?.()) throw new Error('Job cancelled by user.');
    const seg = segments[0];
    const start = Math.max(0, Math.min(originalMeta.durationSec - 0.2, seg.sourceStartSec));
    const end = Math.max(start + 0.3, Math.min(originalMeta.durationSec, seg.sourceEndSec));
    const rawDur = end - start;
    const speed = Math.max(0.5, Math.min(2.5, seg.speed || 1));
    const outDur = Math.max(0.25, rawDur / speed);
    const motionFilter = buildMotionFilter(seg, outDur);

    const assName = 'captions.ass';
    const hasAssFile =
      runtimeInfo.libassAvailable &&
      buildAssSubtitlesFile(
        path.join(workDir, assName),
        edl.enableCaptions ? edl.subtitles : [],
        edl.subtitleStyle,
        width,
        height,
        outDur,
        edl.introTitle,
        edl.introDurationSec,
        edl.outroText,
        edl.outroDurationSec
      );
    const musicName = 'music.wav';
    const hasMusic =
      edl.musicMood !== 'none' &&
      edl.musicVolume > 0.01 &&
      generateBackgroundMusicWav(path.join(workDir, musicName), edl.musicMood, outDur);

    const assTail = hasAssFile ? `,ass=${assName}` : '';
    const vFilter = edl.bgBlurPad
      ? `[0:v]split=2[bg][fg];` +
        `[bg]scale=160:160:force_original_aspect_ratio=increase,crop=160:160,boxblur=10:2,scale=${width}:${height}:flags=bilinear,eq=brightness=-0.12,setsar=1[bgb];` +
        `[fg]scale=${width}:${height}:force_original_aspect_ratio=decrease,setsar=1[fgs];` +
        `[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1,setpts=(PTS-STARTPTS)/${speed.toFixed(3)},fps=${fps},${colorFilter}${motionFilter}${assTail},setsar=1,format=yuv420p[vf]`
      : `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,setpts=(PTS-STARTPTS)/${speed.toFixed(3)},fps=${fps},${colorFilter}${motionFilter}${assTail},setsar=1,format=yuv420p[vf]`;

    const singleArgs: string[] = ['-y', '-threads', '0', '-ss', start.toFixed(3), '-t', rawDur.toFixed(3), '-i', inputPath];
    let nextIdx = 1;
    let baseAudioIdx = 0;
    const filterParts: string[] = [vFilter];
    if (!originalMeta.hasAudio || edl.muteOriginalAudio) {
      singleArgs.push('-f', 'lavfi', '-t', outDur.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
      baseAudioIdx = nextIdx++;
      filterParts.push(`[${baseAudioIdx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[avoice]`);
    } else {
      const enh = edl.enhanceAudio
        ? ',highpass=f=70,acompressor=threshold=-20dB:ratio=3:attack=10:release=120,loudnorm=I=-16:TP=-1.5:LRA=11'
        : '';
      filterParts.push(`[0:a]asetpts=PTS-STARTPTS,${buildAtempoChain(speed)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo${enh}[avoice]`);
    }

    if (hasMusic) {
      singleArgs.push('-i', musicName);
      const musicIdx = nextIdx++;
      const mVol = Math.max(0.05, Math.min(0.45, edl.musicVolume));
      const fadeOutAt = Math.max(0.4, outDur - 1.4);
      filterParts.push(
        `[${musicIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${mVol.toFixed(3)},afade=t=in:st=0:d=0.9,afade=t=out:st=${fadeOutAt.toFixed(2)}:d=1.4[amusic]`,
        `[avoice][amusic]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[af]`
      );
    } else {
      filterParts.push(`[avoice]anull[af]`);
    }

    const finalName = path.basename(outputPath);
    singleArgs.push(
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[vf]',
      '-map',
      '[af]',
      '-t',
      outDur.toFixed(3),
      '-vsync',
      'cfr',
      '-r',
      String(fps),
      '-c:v',
      'libx264',
      '-preset',
      finalPreset,
      '-crf',
      String(crf),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-c:a',
      'aac',
      '-b:a',
      audioBitrate,
      '-ar',
      '48000',
      '-ac',
      '2',
      finalName
    );

    await runFfmpegWithProgress(
      singleArgs,
      workDir,
      outDur,
      (frac, spd) => onProgress(Math.round(frac * 94), 'Rendering final MP4 in single-pass mode...', spd),
      registerProc,
      isCancelled
    );

    const localFinal = path.join(workDir, finalName);
    if (localFinal !== outputPath) fs.copyFileSync(localFinal, outputPath);
    if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 2048) {
      throw new Error('Rendered MP4 output file is missing or empty.');
    }
    onProgress(98, 'Verifying final MP4 with ffprobe...');
    const outMeta = await probeVideoFile(outputPath, {
      assetId: 'output',
      fileName: path.basename(outputPath),
      mimeType: 'video/mp4',
    });
    return {
      durationSec: outMeta.durationSec,
      width: outMeta.width,
      height: outMeta.height,
      fps: outMeta.fps,
      sizeBytes: outMeta.sizeBytes,
      codec: outMeta.codec,
      singlePass: true,
    };
  }

  // Stage 1: Render each cut segment with grading, framing, zoom & CFR normalization (0% -> 58%)
  for (let i = 0; i < segments.length; i++) {
    if (isCancelled?.()) throw new Error('Job cancelled by user.');
    const seg = segments[i];
    const start = Math.max(0, Math.min(originalMeta.durationSec - 0.2, seg.sourceStartSec));
    const end = Math.max(start + 0.3, Math.min(originalMeta.durationSec, seg.sourceEndSec));
    const rawDur = end - start;
    const speed = Math.max(0.5, Math.min(2.5, seg.speed || 1));
    const outDur = Math.max(0.25, rawDur / speed);
    const segName = `seg_${String(i).padStart(3, '0')}.mp4`;

    const motionFilter = buildMotionFilter(seg, outDur);

    const baseVFilter = edl.bgBlurPad
      ? `[0:v]split=2[bg][fg];` +
        `[bg]scale=160:160:force_original_aspect_ratio=increase,crop=160:160,boxblur=10:2,scale=${width}:${height}:flags=bilinear,eq=brightness=-0.12,setsar=1[bgb];` +
        `[fg]scale=${width}:${height}:force_original_aspect_ratio=decrease,setsar=1[fgs];` +
        `[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1,setpts=(PTS-STARTPTS)/${speed.toFixed(3)},fps=${fps},${colorFilter}${motionFilter},setsar=1,format=yuv420p[vout]`
      : `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,setpts=(PTS-STARTPTS)/${speed.toFixed(3)},fps=${fps},${colorFilter}${motionFilter},setsar=1,format=yuv420p[vout]`;

    const segArgs: string[] = [
      '-y',
      '-ss',
      start.toFixed(3),
      '-t',
      rawDur.toFixed(3),
      '-i',
      inputPath,
    ];

    if (originalMeta.hasAudio && !edl.muteOriginalAudio) {
      const aFilter = `[0:a]asetpts=PTS-STARTPTS,${buildAtempoChain(speed)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[aout]`;
      segArgs.push(
        '-filter_complex',
        `${baseVFilter};${aFilter}`,
        '-map',
        '[vout]',
        '-map',
        '[aout]'
      );
    } else {
      segArgs.push(
        '-f',
        'lavfi',
        '-t',
        outDur.toFixed(3),
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=48000',
        '-filter_complex',
        baseVFilter,
        '-map',
        '[vout]',
        '-map',
        '1:a'
      );
    }

    // Use ultrafast intermediate encode to minimize double-encode overhead before final mastering
    segArgs.push(
      '-t',
      outDur.toFixed(3),
      '-vsync',
      'cfr',
      '-r',
      String(fps),
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '17',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-ar',
      '48000',
      '-ac',
      '2',
      segName
    );

    const segBasePct = (i / segments.length) * 58;
    const segSpanPct = 58 / segments.length;

    await runFfmpegWithProgress(
      segArgs,
      workDir,
      outDur,
      (frac, spd) => {
        onProgress(
          Math.round(segBasePct + frac * segSpanPct),
          `Rendering clip ${i + 1} of ${segments.length} (cuts, color & zoom)...`,
          spd
        );
      },
      registerProc,
      isCancelled
    );

    segFiles.push({
      file: segName,
      outDur,
      transitionIn: seg.transitionIn,
      transitionDuration: Math.min(0.55, Math.max(0.15, seg.transitionDuration || 0.3)),
    });
  }

  // Stage 2: Join segments with real xfade transitions or fast concat (58% -> 74%)
  const joinedName = 'joined.mp4';
  const joinedPath = path.join(workDir, joinedName);
  let totalJoinedDur = segFiles.reduce((s, f) => s + f.outDur, 0);
  const cutBoundarySec: number[] = [];

  if (segFiles.length === 1) {
    fs.copyFileSync(path.join(workDir, segFiles[0].file), joinedPath);
    totalJoinedDur = segFiles[0].outDur;
  } else {
    const canXfade =
      segFiles.length <= 8 &&
      segFiles.some((f, idx) => idx > 0 && f.transitionIn !== 'none') &&
      segFiles.every((f) => f.outDur >= 0.85);

    let xfadeOk = false;
    if (canXfade) {
      try {
        const xArgs: string[] = ['-y'];
        for (const sf of segFiles) {
          xArgs.push('-i', sf.file);
        }
        const vParts: string[] = [];
        const aParts: string[] = [];
        // Normalize timebase, FPS, SAR, pixel format & audio layout before xfade (required on FFmpeg 4.4)
        for (let i = 0; i < segFiles.length; i++) {
          vParts.push(`[${i}:v]settb=AVTB,fps=${fps},setsar=1,format=yuv420p[vn${i}]`);
          aParts.push(`[${i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[an${i}]`);
        }
        let lastV = '[vn0]';
        let lastA = '[an0]';
        let runningDur = segFiles[0].outDur;

        for (let i = 1; i < segFiles.length; i++) {
          const sf = segFiles[i];
          const tDur =
            sf.transitionIn === 'none'
              ? 0.08
              : Math.min(sf.transitionDuration, segFiles[i - 1].outDur * 0.35, sf.outDur * 0.35);
          const offset = Math.max(0.1, runningDur - tDur);
          cutBoundarySec.push(Number(offset.toFixed(2)));
          const outV = i === segFiles.length - 1 ? '[vxout]' : `[vx${i}]`;
          const outA = i === segFiles.length - 1 ? '[axout]' : `[ax${i}]`;
          const trans = mapXfadeTransition(sf.transitionIn);
          vParts.push(`${lastV}[vn${i}]xfade=transition=${trans}:duration=${tDur.toFixed(3)}:offset=${offset.toFixed(3)}${outV}`);
          aParts.push(`${lastA}[an${i}]acrossfade=d=${tDur.toFixed(3)}:c1=tri:c2=tri${outA}`);
          lastV = outV;
          lastA = outA;
          runningDur = offset + sf.outDur;
        }

        totalJoinedDur = Math.max(0.5, runningDur);
        xArgs.push(
          '-filter_complex',
          `${vParts.join(';')};${aParts.join(';')}`,
          '-map',
          '[vxout]',
          '-map',
          '[axout]',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '19',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '160k',
          joinedName
        );

        await runFfmpegWithProgress(
          xArgs,
          workDir,
          totalJoinedDur,
          (frac, spd) => onProgress(Math.round(58 + frac * 16), 'Rendering smooth transitions...', spd),
          registerProc,
          isCancelled
        );
        xfadeOk = fs.existsSync(joinedPath) && fs.statSync(joinedPath).size > 1024;
      } catch {
        xfadeOk = false;
      }
    }

    if (!xfadeOk) {
      cutBoundarySec.length = 0;
      let acc = 0;
      const listTxt = segFiles
        .map((sf, idx) => {
          if (idx > 0) cutBoundarySec.push(Number(acc.toFixed(2)));
          acc += sf.outDur;
          return `file '${sf.file}'`;
        })
        .join('\n');
      fs.writeFileSync(path.join(workDir, 'concat.txt'), listTxt, 'utf8');
      totalJoinedDur = acc;
      await runFfmpegWithProgress(
        ['-y', '-f', 'concat', '-safe', '0', '-i', 'concat.txt', '-c', 'copy', joinedName],
        workDir,
        totalJoinedDur,
        (frac, spd) => onProgress(Math.round(58 + frac * 16), 'Joining edited clips...', spd),
        registerProc,
        isCancelled
      );
    }
  }

  // Stage 3: Build animated ASS subtitles + procedural background music + whoosh SFX
  const assName = 'captions.ass';
  const hasAssFile =
    runtimeInfo.libassAvailable &&
    buildAssSubtitlesFile(
      path.join(workDir, assName),
      edl.enableCaptions ? edl.subtitles : [],
      edl.subtitleStyle,
      width,
      height,
      totalJoinedDur,
      edl.introTitle,
      edl.introDurationSec,
      edl.outroText,
      edl.outroDurationSec
    );

  const musicName = 'music.wav';
  const hasMusic =
    edl.musicMood !== 'none' &&
    edl.musicVolume > 0.01 &&
    generateBackgroundMusicWav(path.join(workDir, musicName), edl.musicMood, totalJoinedDur);

  const whooshName = 'whoosh.wav';
  const useWhoosh = edl.sfxOnCuts && cutBoundarySec.length > 0 && edl.musicMood !== 'none';
  if (useWhoosh) {
    generateWhooshWav(path.join(workDir, whooshName));
  }

  // Stage 4: Final mastering pass (subtitles + audio enhancement + music/SFX mix + faststart MP4)
  const finalName = path.basename(outputPath);
  const finalArgs: string[] = ['-y', '-i', joinedName];
  let inputIdx = 1;
  let musicIdx = -1;
  let whooshIdx = -1;

  if (hasMusic) {
    finalArgs.push('-i', musicName);
    musicIdx = inputIdx++;
  }
  if (useWhoosh) {
    finalArgs.push('-i', whooshName);
    whooshIdx = inputIdx++;
  }

  const filterParts: string[] = [];
  if (hasAssFile) {
    filterParts.push(`[0:v]ass=${assName},format=yuv420p[vf]`);
  } else {
    filterParts.push(`[0:v]format=yuv420p[vf]`);
  }

  // Audio mix & voice enhancement
  const voiceChain = edl.enhanceAudio && originalMeta.hasAudio && !edl.muteOriginalAudio
    ? `[0:a]highpass=f=70,acompressor=threshold=-20dB:ratio=3:attack=10:release=120,loudnorm=I=-16:TP=-1.5:LRA=11[avoice]`
    : `[0:a]anull[avoice]`;
  filterParts.push(voiceChain);

  const mixInputs: string[] = ['[avoice]'];
  if (musicIdx >= 0) {
    const mVol = Math.max(0.05, Math.min(0.45, edl.musicVolume));
    const fadeOutAt = Math.max(0.4, totalJoinedDur - 1.4);
    filterParts.push(
      `[${musicIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${mVol.toFixed(3)},afade=t=in:st=0:d=0.9,afade=t=out:st=${fadeOutAt.toFixed(2)}:d=1.4[amusic]`
    );
    mixInputs.push('[amusic]');
  }

  if (whooshIdx >= 0) {
    const activeCuts = cutBoundarySec.slice(0, 6);
    if (activeCuts.length === 1) {
      const ms = Math.max(0, Math.round((activeCuts[0] - 0.16) * 1000));
      filterParts.push(`[${whooshIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.28,adelay=${ms}|${ms}[aw0]`);
      mixInputs.push('[aw0]');
    } else if (activeCuts.length > 1) {
      const splitLabels = activeCuts.map((_, idx) => `[ws${idx}]`).join('');
      filterParts.push(`[${whooshIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.26,asplit=${activeCuts.length}${splitLabels}`);
      activeCuts.forEach((sec, idx) => {
        const ms = Math.max(0, Math.round((sec - 0.16) * 1000));
        filterParts.push(`[ws${idx}]adelay=${ms}|${ms}[aw${idx}]`);
        mixInputs.push(`[aw${idx}]`);
      });
    }
  }

  if (mixInputs.length === 1) {
    filterParts.push(`[avoice]anull[af]`);
  } else {
    filterParts.push(`${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[af]`);
  }

  finalArgs.push(
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[vf]',
    '-map',
    '[af]',
    '-threads',
    '0',
    '-vsync',
    'cfr',
    '-r',
    String(fps),
    '-c:v',
    'libx264',
    '-preset',
    finalPreset,
    '-crf',
    String(crf),
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-c:a',
    'aac',
    '-b:a',
    audioBitrate,
    '-ar',
    '48000',
    finalName
  );

  await runFfmpegWithProgress(
    finalArgs,
    workDir,
    totalJoinedDur,
    (frac, spd) => onProgress(Math.round(74 + frac * 22), 'Mixing audio, burning animated subtitles & encoding MP4...', spd),
    registerProc,
    isCancelled
  );

  const localFinal = path.join(workDir, finalName);
  if (localFinal !== outputPath) {
    fs.copyFileSync(localFinal, outputPath);
  }

  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 2048) {
    throw new Error('Rendered MP4 output file is missing or empty.');
  }

  onProgress(98, 'Verifying final MP4 with ffprobe...');
  const outMeta = await probeVideoFile(outputPath, {
    assetId: 'output',
    fileName: path.basename(outputPath),
    mimeType: 'video/mp4',
  });

  // Clean heavy intermediate segment files to save disk immediately
  for (const sf of segFiles) {
    try {
      fs.unlinkSync(path.join(workDir, sf.file));
    } catch {
      // ignore
    }
  }
  try {
    if (fs.existsSync(joinedPath)) fs.unlinkSync(joinedPath);
  } catch {
    // ignore
  }

  return {
    durationSec: outMeta.durationSec,
    width: outMeta.width,
    height: outMeta.height,
    fps: outMeta.fps,
    sizeBytes: outMeta.sizeBytes,
    codec: outMeta.codec,
    singlePass: false,
  };
}
