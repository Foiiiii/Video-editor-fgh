export interface PerfSnapshot {
  playbackFps: number;
  droppedFrames: number;
  totalFrames: number;
  frameRenderMs: number;
  seekLatencyMs: number;
  timelineLatencyMs: number;
  aiAnalysisMs: number;
  cloudRenderMs: number;
  uploadSpeedMBps: number;
  downloadSpeedMBps: number;
  memoryUsedMB: number | null;
  memoryLimitMB: number | null;
  activeVideoDecoders: number;
  activeAudioDecoders: number;
  activeObjectUrls: number;
  previewResolution: string;
  usingProxy: boolean;
  clockSource: 'video' | 'raf';
  updatedAt: number;
}

type PerfListener = (snap: PerfSnapshot) => void;

const initialSnapshot: PerfSnapshot = {
  playbackFps: 0,
  droppedFrames: 0,
  totalFrames: 0,
  frameRenderMs: 0,
  seekLatencyMs: 0,
  timelineLatencyMs: 0,
  aiAnalysisMs: 0,
  cloudRenderMs: 0,
  uploadSpeedMBps: 0,
  downloadSpeedMBps: 0,
  memoryUsedMB: null,
  memoryLimitMB: null,
  activeVideoDecoders: 0,
  activeAudioDecoders: 0,
  activeObjectUrls: 0,
  previewResolution: '480p',
  usingProxy: false,
  clockSource: 'raf',
  updatedAt: Date.now(),
};

class PerfMonitor {
  private state: PerfSnapshot = { ...initialSnapshot };
  private listeners = new Set<PerfListener>();
  private frameTimestamps: number[] = [];
  private emitTimer: number | null = null;
  private dirty = false;

  subscribe(listener: PerfListener): () => void {
    this.listeners.add(listener);
    this.sampleMemory();
    listener({ ...this.state });
    if (this.emitTimer === null && typeof window !== 'undefined') {
      this.emitTimer = window.setInterval(() => {
        if (!this.dirty && this.listeners.size === 0) return;
        this.sampleMemory();
        this.dirty = false;
        const copy = { ...this.state, updatedAt: Date.now() };
        for (const l of this.listeners) l(copy);
      }, 400);
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && this.emitTimer !== null) {
        window.clearInterval(this.emitTimer);
        this.emitTimer = null;
      }
    };
  }

  hasListeners(): boolean {
    return this.listeners.size > 0;
  }

  private sampleMemory(): void {
    const perf = performance as Performance & {
      memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
    };
    if (perf.memory) {
      this.state.memoryUsedMB = Math.round((perf.memory.usedJSHeapSize / (1024 * 1024)) * 10) / 10;
      this.state.memoryLimitMB = Math.round(perf.memory.jsHeapSizeLimit / (1024 * 1024));
    }
  }

  private ema(prev: number, next: number, alpha = 0.25): number {
    if (!Number.isFinite(next) || next < 0) return prev;
    return prev <= 0 ? Number(next.toFixed(2)) : Number((prev * (1 - alpha) + next * alpha).toFixed(2));
  }

  recordPresentedFrame(now = performance.now()): void {
    this.frameTimestamps.push(now);
    const cutoff = now - 1000;
    while (this.frameTimestamps.length > 0 && this.frameTimestamps[0] < cutoff) {
      this.frameTimestamps.shift();
    }
    this.state.playbackFps = this.frameTimestamps.length;
    this.dirty = true;
  }

  resetPlaybackWindow(): void {
    this.frameTimestamps.length = 0;
    this.state.playbackFps = 0;
    this.dirty = true;
  }

  recordVideoQuality(video: HTMLVideoElement): void {
    const getQ = (
      video as HTMLVideoElement & {
        getVideoPlaybackQuality?: () => { droppedVideoFrames: number; totalVideoFrames: number };
      }
    ).getVideoPlaybackQuality;
    if (typeof getQ === 'function') {
      try {
        const q = getQ.call(video);
        this.state.droppedFrames = q.droppedVideoFrames;
        this.state.totalFrames = q.totalVideoFrames;
        this.dirty = true;
      } catch {
        // ignore unsupported browser call
      }
    }
  }

  recordFrameRenderMs(ms: number): void {
    this.state.frameRenderMs = this.ema(this.state.frameRenderMs, ms, 0.22);
    this.dirty = true;
  }

  recordSeekLatencyMs(ms: number): void {
    this.state.seekLatencyMs = this.ema(this.state.seekLatencyMs, ms, 0.35);
    this.dirty = true;
  }

  recordTimelineLatencyMs(ms: number): void {
    this.state.timelineLatencyMs = this.ema(this.state.timelineLatencyMs, ms, 0.25);
    this.dirty = true;
  }

  recordAiAnalysisMs(ms: number): void {
    this.state.aiAnalysisMs = Math.round(ms);
    this.dirty = true;
  }

  recordCloudRenderMs(ms: number): void {
    this.state.cloudRenderMs = Math.round(ms);
    this.dirty = true;
  }

  recordUploadSpeed(bytes: number, elapsedMs: number): void {
    if (elapsedMs > 20 && bytes > 0) {
      this.state.uploadSpeedMBps = Number(((bytes / (1024 * 1024)) / (elapsedMs / 1000)).toFixed(2));
      this.dirty = true;
    }
  }

  recordDownloadSpeed(bytes: number, elapsedMs: number): void {
    if (elapsedMs > 20 && bytes > 0) {
      this.state.downloadSpeedMBps = Number(((bytes / (1024 * 1024)) / (elapsedMs / 1000)).toFixed(2));
      this.dirty = true;
    }
  }

  updateResources(patch: {
    activeVideoDecoders?: number;
    activeAudioDecoders?: number;
    activeObjectUrls?: number;
    previewResolution?: string;
    usingProxy?: boolean;
    clockSource?: 'video' | 'raf';
  }): void {
    Object.assign(this.state, patch);
    this.dirty = true;
  }

  getSnapshot(): PerfSnapshot {
    this.sampleMemory();
    return { ...this.state };
  }
}

export const perfMonitor = new PerfMonitor();
