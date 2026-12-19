import { disposeMediaElement } from './mediaUtils';

/**
 * Persistent L2 IndexedDB store for filmstrip frames so reopening a project
 * reuses extracted video thumbnails instantly without re-decoding.
 * Uses a dedicated database to avoid migrating/risking existing project storage.
 */
const FILMSTRIP_DB_NAME = 'kinetix-filmstrip-cache';
const FILMSTRIP_DB_VERSION = 1;
const FILMSTRIP_STORE = 'frames';

const MAX_L1_FRAMES = 640; // ~2 MB RAM max at ~3 KB per low-res JPEG tile
const IDLE_DECODER_MS = 10_000;
const SEEK_TIMEOUT_MS = 1_800;

export interface FilmstripFrameRequest {
  mediaId: string;
  srcTimeSec: number;
  bucketMs: number;
  priority: number; // lower = higher priority (visible center/left first)
}

interface MediaExtractorState {
  mediaId: string;
  blob: Blob;
  url: string;
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  ready: boolean;
  failed: boolean;
  width: number;
  height: number;
  duration: number;
  queue: Map<number, FilmstripFrameRequest>; // keyed by bucketMs
  processing: boolean;
  idleTimer: number | null;
  lastUsedAt: number;
}

type FrameListener = (mediaId: string) => void;

class FilmstripEngine {
  private l1 = new Map<string, string>(); // key = `${mediaId}:${bucketMs}` -> jpeg data URL
  private mediaBuckets = new Map<string, Set<number>>(); // sorted lookup helper for nearest fallback frame
  private extractors = new Map<string, MediaExtractorState>();
  private mediaBlobs = new Map<string, Blob>();
  private pendingIdbWrites: Array<{ key: string; mediaId: string; bucketMs: number; dataUrl: string }> = [];
  private idbWriteTimer: number | null = null;
  private idbPromise: Promise<IDBDatabase | null> | null = null;
  private loadedMediaIdsFromIdb = new Set<string>();
  private listeners = new Map<string, Set<FrameListener>>();
  private notifyRaf = new Set<string>();
  private notifyScheduled = false;
  private isPausedForPlayback = false;
  private extractionStats = {
    extractedCount: 0,
    cacheHits: 0,
    idbHits: 0,
    errors: 0,
  };

  private makeKey(mediaId: string, bucketMs: number): string {
    return `${mediaId}:${bucketMs}`;
  }

  private openIdb(): Promise<IDBDatabase | null> {
    if (this.idbPromise) return this.idbPromise;
    if (typeof indexedDB === 'undefined') {
      this.idbPromise = Promise.resolve(null);
      return this.idbPromise;
    }
    this.idbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(FILMSTRIP_DB_NAME, FILMSTRIP_DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(FILMSTRIP_STORE)) {
            const store = db.createObjectStore(FILMSTRIP_STORE, { keyPath: 'key' });
            store.createIndex('mediaId', 'mediaId', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.idbPromise;
  }

  /**
   * Computes an intelligent timestamp bucket interval (ms) based on source duration
   * and timeline zoom level so short clips get dense frames, long clips stay light,
   * and zooming in reveals finer frames without extracting duplicates.
   */
  getBucketStepMs(sourceDurationSec: number, zoomPxPerSec: number, tileWidthPx: number, speed = 1): number {
    const safeDur = Math.max(0.5, sourceDurationSec);
    const secPerTile = (tileWidthPx / Math.max(10, zoomPxPerSec)) * Math.max(0.25, speed);
    const baseCandidates = [100, 200, 250, 500, 1000, 1500, 2000, 3000, 5000, 8000, 10000];
    // Extraction is lazy & viewport-virtualized, so only the visible ~13-30 tiles decode at high zoom
    const minByDuration =
      safeDur > 900 ? 2000 : safeDur > 300 ? 750 : safeDur > 120 ? 500 : safeDur > 45 ? 250 : 150;
    const targetMs = Math.max(minByDuration, secPerTile * 850);
    for (const step of baseCandidates) {
      if (step >= targetMs) return step;
    }
    return baseCandidates[baseCandidates.length - 1];
  }

  snapToBucketMs(srcTimeSec: number, bucketStepMs: number, sourceDurationSec: number): number {
    const maxSec = Math.max(0, sourceDurationSec - 0.04);
    const clampedMs = Math.max(0, Math.min(maxSec, srcTimeSec)) * 1000;
    return Math.round(clampedMs / bucketStepMs) * bucketStepMs;
  }

  registerMediaBlob(mediaId: string, blob: Blob): void {
    const existing = this.mediaBlobs.get(mediaId);
    if (existing !== blob) {
      this.mediaBlobs.set(mediaId, blob);
      const ex = this.extractors.get(mediaId);
      if (ex) this.disposeExtractor(mediaId);
    }
    this.hydrateMediaFromIdb(mediaId);
  }

  setPlaybackPaused(paused: boolean): void {
    this.isPausedForPlayback = paused;
    if (!paused) {
      for (const state of this.extractors.values()) {
        if (state.queue.size > 0 && !state.processing && !state.failed) {
          this.drainExtractor(state);
        }
      }
    }
  }

  subscribe(mediaId: string, listener: FrameListener): () => void {
    let set = this.listeners.get(mediaId);
    if (!set) {
      set = new Set();
      this.listeners.set(mediaId, set);
    }
    set.add(listener);
    return () => {
      const current = this.listeners.get(mediaId);
      if (current) {
        current.delete(listener);
        if (current.size === 0) this.listeners.delete(mediaId);
      }
    };
  }

  private scheduleNotify(mediaId: string): void {
    this.notifyRaf.add(mediaId);
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    requestAnimationFrame(() => {
      this.notifyScheduled = false;
      const batch = Array.from(this.notifyRaf);
      this.notifyRaf.clear();
      for (const id of batch) {
        const set = this.listeners.get(id);
        if (!set) continue;
        for (const l of set) l(id);
      }
    });
  }

  private putL1(mediaId: string, bucketMs: number, dataUrl: string): void {
    const key = this.makeKey(mediaId, bucketMs);
    if (this.l1.has(key)) this.l1.delete(key);
    this.l1.set(key, dataUrl);
    let buckets = this.mediaBuckets.get(mediaId);
    if (!buckets) {
      buckets = new Set();
      this.mediaBuckets.set(mediaId, buckets);
    }
    buckets.add(bucketMs);

    while (this.l1.size > MAX_L1_FRAMES) {
      const oldestKey = this.l1.keys().next().value;
      if (!oldestKey) break;
      this.l1.delete(oldestKey);
      const sep = oldestKey.lastIndexOf(':');
      if (sep > 0) {
        const oid = oldestKey.slice(0, sep);
        const ob = Number(oldestKey.slice(sep + 1));
        this.mediaBuckets.get(oid)?.delete(ob);
      }
    }
  }

  getExactFrame(mediaId: string, bucketMs: number): string | undefined {
    const key = this.makeKey(mediaId, bucketMs);
    const hit = this.l1.get(key);
    if (hit !== undefined) {
      // Refresh LRU position
      this.l1.delete(key);
      this.l1.set(key, hit);
      this.extractionStats.cacheHits++;
    }
    return hit;
  }

  /**
   * Returns exact cached frame if available, otherwise the nearest already-cached
   * real frame from the same video so scrolling/zooming never flashes blank purple strips.
   */
  getBestFrame(mediaId: string, targetBucketMs: number, maxFallbackDistMs = 45_000): {
    url: string | undefined;
    isExact: boolean;
  } {
    const exact = this.getExactFrame(mediaId, targetBucketMs);
    if (exact) return { url: exact, isExact: true };

    const buckets = this.mediaBuckets.get(mediaId);
    if (!buckets || buckets.size === 0) return { url: undefined, isExact: false };

    let bestBucket = -1;
    let bestDist = Infinity;
    for (const b of buckets) {
      const d = Math.abs(b - targetBucketMs);
      if (d < bestDist) {
        bestDist = d;
        bestBucket = b;
      }
    }
    if (bestBucket >= 0 && bestDist <= maxFallbackDistMs) {
      const url = this.l1.get(this.makeKey(mediaId, bestBucket));
      if (url) return { url, isExact: false };
    }
    return { url: undefined, isExact: false };
  }

  private async hydrateMediaFromIdb(mediaId: string): Promise<void> {
    if (this.loadedMediaIdsFromIdb.has(mediaId)) return;
    this.loadedMediaIdsFromIdb.add(mediaId);
    const db = await this.openIdb();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(FILMSTRIP_STORE, 'readonly');
        const idx = tx.objectStore(FILMSTRIP_STORE).index('mediaId');
        const req = idx.getAll(IDBKeyRange.only(mediaId));
        req.onsuccess = () => {
          const rows = (req.result as Array<{ key: string; mediaId: string; bucketMs: number; dataUrl: string }>) || [];
          let added = 0;
          for (const row of rows) {
            if (!this.l1.has(row.key) && typeof row.dataUrl === 'string' && row.dataUrl.startsWith('data:image/')) {
              this.putL1(row.mediaId, row.bucketMs, row.dataUrl);
              this.extractionStats.idbHits++;
              added++;
            }
          }
          if (added > 0) this.scheduleNotify(mediaId);
          resolve();
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  private queueIdbPersist(mediaId: string, bucketMs: number, dataUrl: string): void {
    this.pendingIdbWrites.push({ key: this.makeKey(mediaId, bucketMs), mediaId, bucketMs, dataUrl });
    if (this.idbWriteTimer !== null) return;
    this.idbWriteTimer = window.setTimeout(async () => {
      this.idbWriteTimer = null;
      const batch = this.pendingIdbWrites.splice(0, 80);
      if (batch.length === 0) return;
      const db = await this.openIdb();
      if (!db) return;
      try {
        const tx = db.transaction(FILMSTRIP_STORE, 'readwrite');
        const store = tx.objectStore(FILMSTRIP_STORE);
        for (const item of batch) store.put(item);
      } catch {
        // ignore quota errors gracefully
      }
      if (this.pendingIdbWrites.length > 0) {
        this.queueIdbPersist(
          this.pendingIdbWrites[0].mediaId,
          this.pendingIdbWrites[0].bucketMs,
          this.pendingIdbWrites[0].dataUrl
        );
      }
    }, 350);
  }

  requestFrames(mediaId: string, requests: FilmstripFrameRequest[]): void {
    if (requests.length === 0) return;
    if (!this.loadedMediaIdsFromIdb.has(mediaId)) {
      this.hydrateMediaFromIdb(mediaId);
    }

    const blob = this.mediaBlobs.get(mediaId);
    if (!blob) return;

    const missing = requests.filter((r) => !this.l1.has(this.makeKey(mediaId, r.bucketMs)));
    if (missing.length === 0) return;

    const state = this.getOrCreateExtractor(mediaId, blob);
    if (state.failed) return;
    state.lastUsedAt = Date.now();
    if (state.idleTimer !== null) {
      window.clearTimeout(state.idleTimer);
      state.idleTimer = null;
    }

    // Cap per-media queued batch so fast scrolling replaces stale off-screen requests
    if (state.queue.size > 48) {
      state.queue.clear();
    }
    for (const req of missing) {
      const prev = state.queue.get(req.bucketMs);
      if (!prev || req.priority < prev.priority) {
        state.queue.set(req.bucketMs, req);
      }
    }

    if (!this.isPausedForPlayback && !state.processing) {
      this.drainExtractor(state);
    }
  }

  private getOrCreateExtractor(mediaId: string, blob: Blob): MediaExtractorState {
    const existing = this.extractors.get(mediaId);
    if (existing) return existing;

    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.preload = 'auto';
    video.src = url;

    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 72;
    const ctx = canvas.getContext('2d', { alpha: false });

    const state: MediaExtractorState = {
      mediaId,
      blob,
      url,
      video,
      canvas,
      ctx,
      ready: false,
      failed: false,
      width: 1280,
      height: 720,
      duration: 0,
      queue: new Map(),
      processing: false,
      idleTimer: null,
      lastUsedAt: Date.now(),
    };
    this.extractors.set(mediaId, state);
    return state;
  }

  private async ensureExtractorReady(state: MediaExtractorState): Promise<boolean> {
    if (state.ready) return true;
    if (state.failed) return false;
    const v = state.video;

    const ok = await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (result: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        v.onloadedmetadata = null;
        v.onloadeddata = null;
        v.onerror = null;
        resolve(result);
      };
      const timer = setTimeout(() => done(v.readyState >= 1), 6500);
      if (v.readyState >= 1) {
        done(true);
        return;
      }
      v.onloadedmetadata = () => done(true);
      v.onloadeddata = () => done(true);
      v.onerror = () => done(false);
      try {
        v.load();
      } catch {
        done(false);
      }
    });

    if (!ok || !this.extractors.has(state.mediaId)) {
      state.failed = true;
      this.extractionStats.errors++;
      return false;
    }

    // Handle WebM MediaRecorder Infinity duration gracefully
    if (!Number.isFinite(v.duration) || v.duration <= 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1500);
        const onChange = () => {
          if (Number.isFinite(v.duration) && v.duration > 0) {
            clearTimeout(timer);
            v.removeEventListener('durationchange', onChange);
            resolve();
          }
        };
        v.addEventListener('durationchange', onChange);
        try {
          v.currentTime = 1e6;
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }

    state.width = v.videoWidth || 1280;
    state.height = v.videoHeight || 720;
    state.duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;

    // Fit offscreen thumbnail canvas to source aspect ratio (low-res ~88px tall for speed & memory)
    const ar = Math.max(0.45, Math.min(2.4, state.width / Math.max(1, state.height)));
    const targetH = 84;
    const targetW = Math.max(40, Math.min(180, Math.round(targetH * ar)));
    state.canvas.width = targetW;
    state.canvas.height = targetH;
    state.ready = true;
    return true;
  }

  private async seekAndCapture(state: MediaExtractorState, targetSec: number): Promise<string | null> {
    const v = state.video;
    const maxSec = state.duration > 0 ? Math.max(0, state.duration - 0.05) : targetSec;
    const clamped = Math.max(0, Math.min(maxSec, targetSec));

    if (Math.abs(v.currentTime - clamped) > 0.03 || v.readyState < 2) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          v.onseeked = null;
          v.onloadeddata = null;
          resolve();
        };
        const timer = setTimeout(finish, SEEK_TIMEOUT_MS);
        v.onseeked = finish;
        v.onloadeddata = finish;
        try {
          v.currentTime = clamped;
        } catch {
          finish();
        }
      });
    }

    if (!this.extractors.has(state.mediaId) || v.readyState < 2 || !state.ctx) {
      return null;
    }

    try {
      const cw = state.canvas.width;
      const ch = state.canvas.height;
      state.ctx.drawImage(v, 0, 0, cw, ch);
      return state.canvas.toDataURL('image/jpeg', 0.56);
    } catch {
      this.extractionStats.errors++;
      return null;
    }
  }

  private async drainExtractor(state: MediaExtractorState): Promise<void> {
    if (state.processing || state.failed) return;
    state.processing = true;

    try {
      const ready = await this.ensureExtractorReady(state);
      if (!ready) return;

      while (state.queue.size > 0 && !this.isPausedForPlayback && this.extractors.has(state.mediaId)) {
        // Pick highest priority (smallest priority value) visible frame first
        let bestReq: FilmstripFrameRequest | null = null;
        for (const req of state.queue.values()) {
          if (!bestReq || req.priority < bestReq.priority) {
            bestReq = req;
          }
        }
        if (!bestReq) break;
        state.queue.delete(bestReq.bucketMs);

        if (this.l1.has(this.makeKey(state.mediaId, bestReq.bucketMs))) continue;

        const dataUrl = await this.seekAndCapture(state, bestReq.bucketMs / 1000);
        if (dataUrl && this.extractors.has(state.mediaId)) {
          this.putL1(state.mediaId, bestReq.bucketMs, dataUrl);
          this.extractionStats.extractedCount++;
          this.queueIdbPersist(state.mediaId, bestReq.bucketMs, dataUrl);
          this.scheduleNotify(state.mediaId);
        }

        // Yield back to UI / scroll / touch event loop between decodes
        await new Promise<void>((r) => window.setTimeout(r, 12));
      }
    } finally {
      state.processing = false;
      state.lastUsedAt = Date.now();
      if (state.queue.size === 0 && this.extractors.has(state.mediaId)) {
        if (state.idleTimer !== null) window.clearTimeout(state.idleTimer);
        state.idleTimer = window.setTimeout(() => {
          if (state.queue.size === 0 && !state.processing) {
            this.disposeExtractor(state.mediaId);
          }
        }, IDLE_DECODER_MS);
      }
    }
  }

  private disposeExtractor(mediaId: string): void {
    const state = this.extractors.get(mediaId);
    if (!state) return;
    if (state.idleTimer !== null) window.clearTimeout(state.idleTimer);
    state.queue.clear();
    disposeMediaElement(state.video);
    state.canvas.width = 1;
    state.canvas.height = 1;
    URL.revokeObjectURL(state.url);
    this.extractors.delete(mediaId);
  }

  async clearMedia(mediaId: string): Promise<void> {
    this.disposeExtractor(mediaId);
    this.mediaBlobs.delete(mediaId);
    this.loadedMediaIdsFromIdb.delete(mediaId);
    const buckets = this.mediaBuckets.get(mediaId);
    if (buckets) {
      for (const b of buckets) this.l1.delete(this.makeKey(mediaId, b));
      this.mediaBuckets.delete(mediaId);
    }
    const db = await this.openIdb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(FILMSTRIP_STORE, 'readwrite');
        const idx = tx.objectStore(FILMSTRIP_STORE).index('mediaId');
        const req = idx.openCursor(IDBKeyRange.only(mediaId));
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            cursor.delete();
            cursor.continue();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  disposeAllDecoders(): void {
    for (const id of Array.from(this.extractors.keys())) {
      this.disposeExtractor(id);
    }
  }

  getStats() {
    return {
      ...this.extractionStats,
      l1Size: this.l1.size,
      activeExtractors: this.extractors.size,
      registeredMedia: this.mediaBlobs.size,
    };
  }
}

export const filmstripEngine = new FilmstripEngine();
