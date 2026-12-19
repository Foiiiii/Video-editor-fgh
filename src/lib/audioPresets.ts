import { encodeWavMono16k } from './mediaUtils';

export interface SoundPreset {
  id: string;
  name: string;
  category: 'SFX' | 'Beat';
  durationSec: number;
}

export const SOUND_PRESETS: SoundPreset[] = [
  { id: 'whoosh', name: 'Whoosh', category: 'SFX', durationSec: 0.7 },
  { id: 'pop', name: 'Pop Click', category: 'SFX', durationSec: 0.25 },
  { id: 'ding', name: 'Bright Ding', category: 'SFX', durationSec: 0.9 },
  { id: 'drop', name: 'Bass Drop', category: 'SFX', durationSec: 1.4 },
  { id: 'riser', name: 'Tension Riser', category: 'SFX', durationSec: 2.0 },
  { id: 'ambient', name: 'Warm Pad', category: 'Beat', durationSec: 8.0 },
  { id: 'lofi-beat', name: 'Chill Beat', category: 'Beat', durationSec: 8.0 },
  { id: 'pulse', name: 'Upbeat Pulse', category: 'Beat', durationSec: 8.0 },
];

export function generateSoundPresetBlob(id: string): { blob: Blob; durationSec: number; name: string } {
  const preset = SOUND_PRESETS.find((p) => p.id === id) ?? SOUND_PRESETS[0];
  const sampleRate = 24000;
  const length = Math.floor(preset.durationSec * sampleRate);
  const data = new Float32Array(length);

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const norm = t / preset.durationSec;

    if (preset.id === 'whoosh') {
      const noise = (Math.random() * 2 - 1);
      const env = Math.sin(norm * Math.PI);
      const sweep = Math.sin(2 * Math.PI * (120 + 680 * env) * t);
      data[i] = (noise * 0.45 + sweep * 0.2) * env * env * 0.8;
    } else if (preset.id === 'pop') {
      const freq = 520 * Math.exp(-t * 28) + 90;
      const env = Math.exp(-t * 22);
      data[i] = Math.sin(2 * Math.PI * freq * t) * env * 0.85;
    } else if (preset.id === 'ding') {
      const env = Math.exp(-t * 4.2);
      data[i] = (Math.sin(2 * Math.PI * 1046.5 * t) * 0.55 + Math.sin(2 * Math.PI * 2093 * t) * 0.25) * env;
    } else if (preset.id === 'drop') {
      const freq = 180 * Math.exp(-t * 2.4) + 38;
      const env = Math.exp(-t * 2.1);
      data[i] = Math.sin(2 * Math.PI * freq * t) * env * 0.9;
    } else if (preset.id === 'riser') {
      const freq = 160 + Math.pow(norm, 2) * 1400;
      const env = Math.pow(norm, 1.8) * (1 - Math.max(0, (norm - 0.94) / 0.06));
      const noise = (Math.random() * 2 - 1) * 0.22;
      data[i] = (Math.sin(2 * Math.PI * freq * t) * 0.4 + noise) * env;
    } else if (preset.id === 'ambient') {
      const env = Math.min(1, t / 1.2) * Math.min(1, (preset.durationSec - t) / 1.4);
      const chord =
        Math.sin(2 * Math.PI * 174.61 * t) * 0.25 +
        Math.sin(2 * Math.PI * 220.0 * t) * 0.22 +
        Math.sin(2 * Math.PI * 261.63 * t) * 0.18 +
        Math.sin(2 * Math.PI * 329.63 * t) * 0.12;
      data[i] = chord * env * (0.85 + 0.15 * Math.sin(2 * Math.PI * 0.5 * t));
    } else if (preset.id === 'lofi-beat') {
      const bpm = 86;
      const beatLen = 60 / bpm;
      const beatPos = t % beatLen;
      const beatIdx = Math.floor(t / beatLen) % 4;
      let val = 0;
      if (beatIdx === 0 || beatIdx === 2) {
        val += Math.sin(2 * Math.PI * (95 * Math.exp(-beatPos * 20) + 42) * beatPos) * Math.exp(-beatPos * 10) * 0.65;
      }
      if (beatIdx === 1 || beatIdx === 3) {
        val += (Math.random() * 2 - 1) * Math.exp(-beatPos * 18) * 0.28;
      }
      const padFreq = Math.floor(t / (beatLen * 4)) % 2 === 0 ? 220 : 196;
      val += Math.sin(2 * Math.PI * padFreq * t) * 0.11 + Math.sin(2 * Math.PI * padFreq * 1.5 * t) * 0.08;
      const env = Math.min(1, t / 0.15) * Math.min(1, (preset.durationSec - t) / 0.5);
      data[i] = Math.max(-0.95, Math.min(0.95, val * env));
    } else if (preset.id === 'pulse') {
      const bpm = 122;
      const beatLen = 60 / bpm;
      const beatPos = t % beatLen;
      const halfPos = t % (beatLen / 2);
      const kick = Math.sin(2 * Math.PI * (120 * Math.exp(-beatPos * 24) + 48) * beatPos) * Math.exp(-beatPos * 12) * 0.6;
      const hat = (Math.random() * 2 - 1) * Math.exp(-halfPos * 45) * 0.15;
      const bassNotes = [110, 110, 130.81, 146.83];
      const bassFreq = bassNotes[Math.floor(t / (beatLen * 2)) % bassNotes.length];
      const bass = Math.sin(2 * Math.PI * bassFreq * t) * 0.2;
      const env = Math.min(1, t / 0.1) * Math.min(1, (preset.durationSec - t) / 0.4);
      data[i] = Math.max(-0.95, Math.min(0.95, (kick + hat + bass) * env));
    }
  }

  const blob = encodeWavMono16k(data, sampleRate);
  return { blob, durationSec: preset.durationSec, name: preset.name };
}
