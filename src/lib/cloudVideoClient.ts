import type {
  CloudCapabilities,
  CloudEditingPresetId,
  CloudJobSnapshot,
  CloudOutputRatio,
  CloudOutputResolution,
  CloudVideoMeta,
} from '../types/cloudEdit';
import { perfMonitor } from './perfMonitor';

export async function fetchCloudCapabilities(): Promise<CloudCapabilities> {
  const res = await fetch('/api/cloud/capabilities', { cache: 'no-store' });
  if (!res.ok) throw new Error('Could not check cloud rendering engine status.');
  return res.json() as Promise<CloudCapabilities>;
}

export async function listCloudJobs(): Promise<CloudJobSnapshot[]> {
  const res = await fetch('/api/cloud/jobs', { cache: 'no-store' });
  if (!res.ok) return [];
  const data = (await res.json()) as { jobs?: CloudJobSnapshot[] };
  return Array.isArray(data.jobs) ? data.jobs : [];
}

/**
 * Chunked binary video upload (4 MB slices with automatic retry per chunk).
 */
export async function uploadVideoInChunks(
  file: File,
  onProgress: (info: { percent: number; uploadedBytes: number; totalBytes: number; stage: string }) => void
): Promise<{ assetId: string; meta: CloudVideoMeta }> {
  const totalBytes = file.size;
  const initRes = await fetch('/api/cloud/uploads/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || 'video/mp4',
      totalSize: totalBytes,
      totalChunks: Math.max(1, Math.ceil(totalBytes / (4 * 1024 * 1024))),
    }),
  });
  const initData = (await initRes.json()) as { uploadId?: string; chunkSizeBytes?: number; error?: string };
  if (!initRes.ok || !initData.uploadId) {
    throw new Error(initData.error || 'Could not start video upload.');
  }

  const uploadId = initData.uploadId;
  const chunkSize = initData.chunkSizeBytes || 4 * 1024 * 1024;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / chunkSize));
  let uploadedBytes = 0;

  const uploadStartedAt = performance.now();
  for (let idx = 0; idx < totalChunks; idx++) {
    const start = idx * chunkSize;
    const end = Math.min(totalBytes, start + chunkSize);
    const slice = file.slice(start, end);

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const chunkRes = await fetch(`/api/cloud/uploads/${uploadId}/chunk/${idx}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: slice,
        });
        if (!chunkRes.ok) {
          const errJson = (await chunkRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `Chunk ${idx + 1} failed.`);
        }
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (lastErr) throw lastErr;

    uploadedBytes = end;
    perfMonitor.recordUploadSpeed(uploadedBytes, performance.now() - uploadStartedAt);
    onProgress({
      percent: Math.round((uploadedBytes / Math.max(1, totalBytes)) * 92),
      uploadedBytes,
      totalBytes,
      stage: `Uploading video (${idx + 1}/${totalChunks})...`,
    });
  }

  onProgress({
    percent: 96,
    uploadedBytes: totalBytes,
    totalBytes,
    stage: 'Verifying video streams with FFprobe...',
  });

  const completeRes = await fetch(`/api/cloud/uploads/${uploadId}/complete`, {
    method: 'POST',
  });
  const completeData = (await completeRes.json()) as {
    assetId?: string;
    meta?: CloudVideoMeta;
    error?: string;
  };
  if (!completeRes.ok || !completeData.assetId || !completeData.meta) {
    throw new Error(completeData.error || 'Video verification failed on server.');
  }

  onProgress({
    percent: 100,
    uploadedBytes: totalBytes,
    totalBytes,
    stage: 'Ready for AI editing',
  });
  return { assetId: completeData.assetId, meta: completeData.meta };
}

export async function startCloudEditJob(payload: {
  assetId: string;
  prompt: string;
  presetId: CloudEditingPresetId;
  aspectRatio: CloudOutputRatio;
  resolution: CloudOutputResolution;
  language: 'auto' | 'en' | 'ur' | 'hi';
  removeSilence?: boolean;
  enableCaptions?: boolean;
  musicEnabled?: boolean;
}): Promise<CloudJobSnapshot> {
  const res = await fetch('/api/cloud/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as CloudJobSnapshot & { error?: string };
  if (!res.ok) throw new Error(data.error || 'Could not start AI cloud edit job.');
  return data;
}

export async function refineCloudEditJob(
  jobId: string,
  payload: {
    instruction: string;
    presetId?: CloudEditingPresetId;
    aspectRatio?: CloudOutputRatio;
    resolution?: CloudOutputResolution;
  }
): Promise<CloudJobSnapshot> {
  const res = await fetch(`/api/cloud/jobs/${jobId}/refine`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as CloudJobSnapshot & { error?: string };
  if (!res.ok) throw new Error(data.error || 'Could not submit follow-up instruction.');
  return data;
}

export async function cancelCloudJob(jobId: string): Promise<void> {
  await fetch(`/api/cloud/jobs/${jobId}/cancel`, { method: 'POST' });
}

export async function deleteCloudJob(jobId: string): Promise<void> {
  await fetch(`/api/cloud/jobs/${jobId}`, { method: 'DELETE' });
}

export async function requestAssetProxy(
  assetId: string
): Promise<{ assetId: string; proxyUrl: string; ready: boolean; cached?: boolean; sizeBytes: number }> {
  const res = await fetch(`/api/cloud/assets/${assetId}/proxy`, { method: 'POST' });
  const data = (await res.json()) as {
    assetId?: string;
    proxyUrl?: string;
    ready?: boolean;
    cached?: boolean;
    sizeBytes?: number;
    error?: string;
  };
  if (!res.ok || !data.proxyUrl) {
    throw new Error(data.error || 'Could not generate fast-seek proxy preview.');
  }
  return {
    assetId: data.assetId || assetId,
    proxyUrl: data.proxyUrl,
    ready: Boolean(data.ready),
    cached: data.cached,
    sizeBytes: Number(data.sizeBytes) || 0,
  };
}

export function subscribeToCloudJob(
  jobId: string,
  onUpdate: (snapshot: CloudJobSnapshot) => void
): () => void {
  let closed = false;
  let pollTimer: number | null = null;
  let es: EventSource | null = null;

  const stopPolling = () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const startFallbackPolling = () => {
    if (closed || pollTimer !== null) return;
    pollTimer = window.setInterval(async () => {
      if (closed) return;
      try {
        const res = await fetch(`/api/cloud/jobs/${jobId}`, { cache: 'no-store' });
        if (!res.ok) return;
        const snap = (await res.json()) as CloudJobSnapshot;
        onUpdate(snap);
        if (snap.status === 'completed' || snap.status === 'failed' || snap.status === 'cancelled') {
          stopPolling();
        }
      } catch {
        // retry on next tick
      }
    }, 1500);
  };

  try {
    es = new EventSource(`/api/cloud/jobs/${jobId}/stream`);
    es.onmessage = (evt) => {
      if (closed) return;
      try {
        const snap = JSON.parse(evt.data) as CloudJobSnapshot;
        onUpdate(snap);
        if (snap.status === 'completed' || snap.status === 'failed' || snap.status === 'cancelled') {
          es?.close();
          stopPolling();
        }
      } catch {
        // ignore parse error
      }
    };
    es.onerror = () => {
      es?.close();
      es = null;
      startFallbackPolling();
    };
  } catch {
    startFallbackPolling();
  }

  return () => {
    closed = true;
    es?.close();
    stopPolling();
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
