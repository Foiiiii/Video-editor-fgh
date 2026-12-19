import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const DEFAULT_WORK_DIR = path.resolve(process.env.CLOUD_WORK_DIR?.trim() || '/tmp/kinetix-cloud-jobs');
const JOB_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export interface StorageDirs {
  root: string;
  uploads: string;
  assets: string;
  jobs: string;
}

export function getStorageDirs(): StorageDirs {
  const dirs: StorageDirs = {
    root: DEFAULT_WORK_DIR,
    uploads: path.join(DEFAULT_WORK_DIR, 'uploads'),
    assets: path.join(DEFAULT_WORK_DIR, 'assets'),
    jobs: path.join(DEFAULT_WORK_DIR, 'jobs'),
  };
  for (const dir of Object.values(dirs)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dirs;
}

export function isValidCloudId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_ID_RE.test(id);
}

export function createCloudId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'job';
  return `${cleanPrefix}_${crypto.randomBytes(12).toString('hex')}`;
}

export function resolveSafeChild(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid path boundary.');
  }
  return resolvedTarget;
}

export function sanitizeFileExtension(fileName: string, mimeType: string): string {
  const rawExt = path.extname(fileName || '').toLowerCase();
  const allowed = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.avi', '.ogg']);
  if (allowed.has(rawExt)) return rawExt;
  if (mimeType.includes('webm')) return '.webm';
  if (mimeType.includes('quicktime') || mimeType.includes('mov')) return '.mov';
  if (mimeType.includes('matroska') || mimeType.includes('mkv')) return '.mkv';
  return '.mp4';
}

export function sanitizeDownloadName(name: string): string {
  const base = path.basename(name || 'edited-video').replace(/\.[^/.]+$/, '');
  const clean = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  return `${clean || 'kinetix_edit'}_edited.mp4`;
}

export function getGcsConfigStatus(): { configured: boolean; bucket?: string } {
  const bucket = process.env.GCS_BUCKET_NAME?.trim();
  const creds = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (bucket && creds) {
    return { configured: true, bucket };
  }
  return { configured: false };
}

export function removeDirSafe(targetDir: string, baseDir: string): void {
  try {
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(targetDir);
    if (!resolvedTarget.startsWith(resolvedBase + path.sep)) return;
    if (fs.existsSync(resolvedTarget)) {
      fs.rmSync(resolvedTarget, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup failure
  }
}

export function cleanupExpiredCloudFiles(): void {
  const dirs = getStorageDirs();
  const now = Date.now();
  for (const parent of [dirs.uploads, dirs.jobs, dirs.assets]) {
    try {
      const entries = fs.readdirSync(parent, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const full = resolveSafeChild(parent, entry.name);
        const stat = fs.statSync(full);
        if (now - stat.mtimeMs > JOB_TTL_MS) {
          removeDirSafe(full, parent);
        }
      }
    } catch {
      // ignore scan error
    }
  }
}
