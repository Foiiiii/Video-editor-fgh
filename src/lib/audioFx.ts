import { encodeWavMono16k } from './mediaUtils';

export type VoiceEffectId =
  | 'normal'
  | 'studio'
  | 'denoise'
  | 'deep'
  | 'chipmunk'
  | 'robot'
  | 'echo'
  | 'megaphone'
  | 'radio';

export interface VoiceEffectOption {
  id: VoiceEffectId;
  label: string;
  desc: string;
}

export const VOICE_EFFECTS: VoiceEffectOption[] = [
  { id: 'studio', label: 'Studio', desc: 'Crisp vocal clarity + compression' },
  { id: 'denoise', label: 'Noise Fix', desc: 'Reduces hiss, hum & room rumble' },
  { id: 'deep', label: 'Deep Voice', desc: 'Rich lower cinematic tone' },
  { id: 'chipmunk', label: 'Chipmunk', desc: 'High playful pitch shift' },
  { id: 'robot', label: 'Robot', desc: 'Metallic ring-modulated voice' },
  { id: 'echo', label: 'Echo Hall', desc: 'Spacious reverb delay tail' },
  { id: 'megaphone', label: 'Megaphone', desc: 'Loud mid-boosted bullhorn' },
  { id: 'radio', label: 'Vintage Radio', desc: 'Warm lo-fi broadcast filter' },
];

function computeWaveformFromBuffer(channel: Float32Array, bars = 48): number[] {
  const step = Math.max(1, Math.floor(channel.length / bars));
  const peaks: number[] = [];
  let maxPeak = 0.01;
  for (let i = 0; i < bars; i++) {
    let peak = 0;
    const start = i * step;
    const end = Math.min(channel.length, start + step);
    const hop = Math.max(1, Math.floor(step / 32));
    for (let j = start; j < end; j += hop) {
      const v = Math.abs(channel[j]);
      if (v > peak) peak = v;
    }
    peaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }
  return peaks.map((p) => Number((p / maxPeak).toFixed(3)));
}

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 256;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((Math.PI + amount) * x) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

/**
 * Applies a real offline Web Audio DSP chain (Noise Reduce, Studio EQ, Deep, Chipmunk, Robot,
 * Echo, Megaphone, Radio) and returns a baked WAV Blob so preview & MP4 export match 100%.
 */
export async function processAudioWithEffect(
  blob: Blob,
  effect: VoiceEffectId
): Promise<{ blob: Blob; duration: number; waveform: number[] }> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();

  try {
    const decoded = await decodeCtx.decodeAudioData((await blob.arrayBuffer()).slice(0));
    const sampleRate = 24000;
    const rateFactor = effect === 'deep' ? 0.78 : effect === 'chipmunk' ? 1.32 : 1;
    const extraTail = effect === 'echo' ? 1.1 : 0;
    const outDuration = Math.min(480, Math.max(0.4, decoded.duration / rateFactor + extraTail));
    const totalFrames = Math.ceil(outDuration * sampleRate);

    const offline = new OfflineAudioContext(1, totalFrames, sampleRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.playbackRate.value = rateFactor;

    let node: AudioNode = src;

    if (effect === 'denoise') {
      const hp = offline.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 105;
      hp.Q.value = 0.7;

      const lp = offline.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 6800;
      lp.Q.value = 0.7;

      const humNotch = offline.createBiquadFilter();
      humNotch.type = 'notch';
      humNotch.frequency.value = 60;
      humNotch.Q.value = 5;

      const comp = offline.createDynamicsCompressor();
      comp.threshold.value = -24;
      comp.knee.value = 18;
      comp.ratio.value = 3;

      node.connect(hp);
      hp.connect(humNotch);
      humNotch.connect(lp);
      lp.connect(comp);
      node = comp;
    } else if (effect === 'studio') {
      const hp = offline.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 80;

      const lowWarmth = offline.createBiquadFilter();
      lowWarmth.type = 'peaking';
      lowWarmth.frequency.value = 190;
      lowWarmth.gain.value = 3.5;

      const presence = offline.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = 3200;
      presence.gain.value = 4.5;

      const air = offline.createBiquadFilter();
      air.type = 'highshelf';
      air.frequency.value = 8000;
      air.gain.value = 3;

      const comp = offline.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 4;

      node.connect(hp);
      hp.connect(lowWarmth);
      lowWarmth.connect(presence);
      presence.connect(air);
      air.connect(comp);
      node = comp;
    } else if (effect === 'deep') {
      const bass = offline.createBiquadFilter();
      bass.type = 'lowshelf';
      bass.frequency.value = 260;
      bass.gain.value = 6;
      node.connect(bass);
      node = bass;
    } else if (effect === 'robot') {
      const ringGain = offline.createGain();
      ringGain.gain.value = 0.0;
      const osc = offline.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 55;
      const oscScale = offline.createGain();
      oscScale.gain.value = 0.9;
      osc.connect(oscScale);
      oscScale.connect(ringGain.gain);
      osc.start(0);
      osc.stop(outDuration);

      const bp = offline.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1200;
      bp.Q.value = 0.9;

      node.connect(ringGain);
      ringGain.connect(bp);
      node = bp;
    } else if (effect === 'echo') {
      const master = offline.createGain();
      const delay = offline.createDelay(1.0);
      delay.delayTime.value = 0.24;
      const fb = offline.createGain();
      fb.gain.value = 0.42;
      const wet = offline.createGain();
      wet.gain.value = 0.55;

      node.connect(master);
      node.connect(delay);
      delay.connect(fb);
      fb.connect(delay);
      delay.connect(wet);
      wet.connect(master);
      node = master;
    } else if (effect === 'megaphone' || effect === 'radio') {
      const bp = offline.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = effect === 'megaphone' ? 1450 : 1050;
      bp.Q.value = effect === 'megaphone' ? 1.8 : 1.1;

      const shaper = offline.createWaveShaper();
      shaper.curve = makeDistortionCurve(effect === 'megaphone' ? 36 : 12);

      const gain = offline.createGain();
      gain.gain.value = effect === 'megaphone' ? 1.35 : 1.1;

      node.connect(bp);
      bp.connect(shaper);
      shaper.connect(gain);
      node = gain;
    }

    node.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    const samples = new Float32Array(rendered.getChannelData(0));

    // Gentle soft noise gate for Noise Fix
    if (effect === 'denoise') {
      let peak = 0;
      for (let i = 0; i < samples.length; i++) {
        const a = Math.abs(samples[i]);
        if (a > peak) peak = a;
      }
      const gateThr = Math.max(0.012, peak * 0.055);
      const win = Math.floor(sampleRate * 0.025);
      for (let i = 0; i < samples.length; i += win) {
        let sumSq = 0;
        const end = Math.min(samples.length, i + win);
        for (let j = i; j < end; j++) sumSq += samples[j] * samples[j];
        const rms = Math.sqrt(sumSq / Math.max(1, end - i));
        if (rms < gateThr) {
          for (let j = i; j < end; j++) samples[j] *= 0.18;
        }
      }
    }

    // Soft limiter so effects never clip
    let maxVal = 0.01;
    for (let i = 0; i < samples.length; i++) {
      const a = Math.abs(samples[i]);
      if (a > maxVal) maxVal = a;
    }
    if (maxVal > 0.96) {
      const norm = 0.92 / maxVal;
      for (let i = 0; i < samples.length; i++) samples[i] *= norm;
    }

    const wavBlob = encodeWavMono16k(samples, sampleRate);
    return {
      blob: wavBlob,
      duration: outDuration,
      waveform: computeWaveformFromBuffer(samples),
    };
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }
}

export interface BeatAnalysisResult {
  bpm: number;
  beatTimes: number[];
}

/**
 * Real RMS onset-energy Beat & BPM detector for audio clips.
 */
export async function detectAudioBeats(blob: Blob): Promise<BeatAnalysisResult> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData((await blob.arrayBuffer()).slice(0));
    const data = decoded.getChannelData(0);
    const sr = decoded.sampleRate;
    const hopSec = 0.025;
    const hop = Math.max(64, Math.floor(sr * hopSec));
    const energies: number[] = [];

    for (let i = 0; i < data.length; i += hop) {
      let sum = 0;
      const end = Math.min(data.length, i + hop);
      for (let j = i; j < end; j++) sum += data[j] * data[j];
      energies.push(Math.sqrt(sum / Math.max(1, end - i)));
    }

    const beatTimes: number[] = [];
    const win = 16; // ~0.4s local average
    const minGapSec = 0.3;
    let lastBeat = -1;

    for (let i = win; i < energies.length - 1; i++) {
      let avg = 0;
      for (let k = i - win; k < i; k++) avg += energies[k];
      avg /= win;
      const cur = energies[i];
      const t = i * hopSec;
      if (
        cur > avg * 1.48 &&
        cur > 0.045 &&
        cur >= energies[i - 1] &&
        cur >= energies[i + 1] &&
        t - lastBeat >= minGapSec
      ) {
        beatTimes.push(Number(t.toFixed(2)));
        lastBeat = t;
      }
    }

    // Estimate BPM from median inter-beat interval
    let bpm = 0;
    if (beatTimes.length >= 2) {
      const diffs: number[] = [];
      for (let i = 1; i < beatTimes.length; i++) {
        const d = beatTimes[i] - beatTimes[i - 1];
        if (d >= 0.3 && d <= 1.2) diffs.push(d);
      }
      if (diffs.length > 0) {
        diffs.sort((a, b) => a - b);
        const median = diffs[Math.floor(diffs.length / 2)];
        bpm = Math.round(60 / median);
      }
    }

    return { bpm, beatTimes: beatTimes.slice(0, 120) };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export interface SpeechSegment {
  startSec: number;
  endSec: number;
}

/**
 * Real RMS silence detector returning active speech/sound ranges within [trimStart, trimEnd].
 */
export async function detectSpeechSegments(
  blob: Blob,
  trimStart = 0,
  trimEnd?: number,
  minSilenceSec = 0.45
): Promise<SpeechSegment[]> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData((await blob.arrayBuffer()).slice(0));
    const sr = decoded.sampleRate;
    const data = decoded.getChannelData(0);
    const startIdx = Math.max(0, Math.floor(trimStart * sr));
    const endIdx = Math.min(data.length, Math.floor((trimEnd ?? decoded.duration) * sr));
    const stepSec = 0.04;
    const step = Math.max(128, Math.floor(sr * stepSec));

    const rmsArr: number[] = [];
    let maxRms = 0.001;
    for (let i = startIdx; i < endIdx; i += step) {
      let sum = 0;
      const e = Math.min(endIdx, i + step);
      for (let j = i; j < e; j++) sum += data[j] * data[j];
      const r = Math.sqrt(sum / Math.max(1, e - i));
      rmsArr.push(r);
      if (r > maxRms) maxRms = r;
    }

    // Dynamic threshold relative to clip loudness
    const threshold = Math.max(0.015, maxRms * 0.12);
    const minSilenceFrames = Math.ceil(minSilenceSec / stepSec);
    const padSec = 0.08;

    const rawActive: SpeechSegment[] = [];
    let inSpeech = false;
    let segStart = 0;
    let silentRun = 0;

    for (let i = 0; i < rmsArr.length; i++) {
      const loud = rmsArr[i] >= threshold;
      const t = trimStart + i * stepSec;
      if (loud) {
        if (!inSpeech) {
          inSpeech = true;
          segStart = Math.max(trimStart, t - padSec);
        }
        silentRun = 0;
      } else if (inSpeech) {
        silentRun++;
        if (silentRun >= minSilenceFrames) {
          const segEnd = Math.min(trimEnd ?? decoded.duration, t - silentRun * stepSec + padSec);
          if (segEnd - segStart >= 0.25) {
            rawActive.push({
              startSec: Number(segStart.toFixed(2)),
              endSec: Number(segEnd.toFixed(2)),
            });
          }
          inSpeech = false;
          silentRun = 0;
        }
      }
    }

    if (inSpeech) {
      const segEnd = Number((trimEnd ?? decoded.duration).toFixed(2));
      if (segEnd - segStart >= 0.25) {
        rawActive.push({ startSec: Number(segStart.toFixed(2)), endSec: segEnd });
      }
    }

    return rawActive;
  } finally {
    await ctx.close().catch(() => undefined);
  }
}
