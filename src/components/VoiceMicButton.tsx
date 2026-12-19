import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Square } from 'lucide-react';

interface VoiceMicButtonProps {
  onTranscript: (text: string) => void;
  onError?: (message: string) => void;
  compact?: boolean;
  label?: string;
  disabled?: boolean;
  className?: string;
}

const MAX_RECORD_SEC = 90;

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // ignore unsupported check
    }
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const VoiceMicButton: React.FC<VoiceMicButtonProps> = ({
  onTranscript,
  onError,
  compact = false,
  label = 'Speak',
  disabled = false,
  className = '',
}) => {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const stopTracksAndTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      try {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        // ignore stop race
      }
      stopTracksAndTimer();
    };
  }, []);

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const startRecording = async () => {
    if (disabled || transcribing || recording) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      onError?.('Voice transcription needs internet. You can type your edit command offline anytime.');
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onError?.('Microphone recording is not supported in this browser.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      onError?.('Voice recording is not available on this device.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      chunksRef.current = [];
      const mimeType = pickSupportedAudioMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = () => {
        stopTracksAndTimer();
        if (mountedRef.current) {
          setRecording(false);
          setElapsedSec(0);
          onError?.('Microphone recording stopped unexpectedly. Please try again.');
        }
      };

      recorder.onstop = async () => {
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const audioBlob = new Blob(chunksRef.current, { type: finalMime });
        chunksRef.current = [];
        stopTracksAndTimer();

        if (!mountedRef.current) return;
        setRecording(false);
        setElapsedSec(0);

        if (audioBlob.size < 400) {
          onError?.('Recording was too short. Hold and speak your command clearly.');
          return;
        }

        setTranscribing(true);
        try {
          const audioBase64 = await blobToBase64(audioBlob);
          const res = await fetch('/api/ai/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64,
              mimeType: finalMime.split(';')[0] || 'audio/webm',
            }),
          });
          const data = (await res.json()) as { text?: string; error?: string };
          if (!res.ok) {
            throw new Error(data.error || 'Could not transcribe voice command.');
          }
          if (mountedRef.current && data.text?.trim()) {
            onTranscript(data.text.trim());
          }
        } catch (err) {
          if (mountedRef.current) {
            onError?.(
              err instanceof Error ? err.message : 'Voice transcription failed. Try again.'
            );
          }
        } finally {
          if (mountedRef.current) setTranscribing(false);
        }
      };

      recorder.start(250);
      setRecording(true);
      setElapsedSec(0);
      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAt) / 1000);
        if (mountedRef.current) setElapsedSec(secs);
        if (secs >= MAX_RECORD_SEC) {
          stopRecording();
        }
      }, 250);
    } catch (err) {
      stopTracksAndTimer();
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Microphone access was blocked. Allow microphone permission in your browser.'
          : 'Could not access the microphone. Check your mic settings.';
      onError?.(msg);
    }
  };

  const handleClick = () => {
    if (recording) {
      stopRecording();
    } else {
      void startRecording();
    }
  };

  if (recording) {
    return (
      <button
        type="button"
        onClick={handleClick}
        aria-label="Stop voice recording"
        title="Tap to stop and transcribe"
        className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-red-500 text-xs font-semibold text-white shadow-lg shadow-red-500/25 transition-colors hover:bg-red-400 ${
          compact ? 'h-9 px-2.5' : 'min-h-[40px] px-3'
        } ${className}`}
      >
        <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
        <Square className="h-3 w-3 fill-current" />
        <span className="font-mono-tabular">{formatTimer(elapsedSec)}</span>
      </button>
    );
  }

  if (transcribing) {
    return (
      <button
        type="button"
        disabled
        aria-label="Transcribing voice"
        className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#00C2B8]/40 bg-[#00C2B8]/15 text-xs font-medium text-[#00C2B8] ${
          compact ? 'h-9 px-2.5' : 'min-h-[40px] px-3'
        } ${className}`}
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {!compact && <span>Listening...</span>}
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={handleClick}
      aria-label="Speak command with microphone"
      title="Speak in Urdu, Hindi, or English"
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/8 text-xs font-medium text-zinc-100 transition-colors hover:border-[#00C2B8]/60 hover:bg-[#00C2B8]/15 hover:text-[#00C2B8] disabled:opacity-50 ${
        compact ? 'h-9 w-9' : 'min-h-[40px] px-3'
      } ${className}`}
    >
      <Mic className="h-4 w-4" />
      {!compact && <span>{label}</span>}
    </button>
  );
};
