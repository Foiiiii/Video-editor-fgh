import { normalizeProject, type VideoProject } from '../types/editor';

const DB_NAME = 'kinetix-studio-db';
const DB_VERSION = 1;
const PROJECTS_STORE = 'projects';
const MEDIA_STORE = 'mediaBlobs';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        const store = db.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(MEDIA_STORE)) {
        db.createObjectStore(MEDIA_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function saveMediaBlob(id: string, blob: Blob): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readwrite');
    tx.objectStore(MEDIA_STORE).put({ id, blob, savedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save media blob'));
  });
}

export async function getMediaBlob(id: string): Promise<Blob | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readonly');
    const req = tx.objectStore(MEDIA_STORE).get(id);
    req.onsuccess = () => {
      const result = req.result as { id: string; blob: Blob } | undefined;
      resolve(result ? result.blob : null);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to read media blob'));
  });
}

export async function deleteMediaBlob(id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readwrite');
    tx.objectStore(MEDIA_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to delete media blob'));
  });
}

export async function saveProject(project: VideoProject): Promise<void> {
  const db = await openDB();
  const payload: VideoProject = {
    ...project,
    updatedAt: Date.now(),
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE, 'readwrite');
    tx.objectStore(PROJECTS_STORE).put(payload);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save project'));
  });
}

export async function loadProject(id: string): Promise<VideoProject | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE, 'readonly');
    const req = tx.objectStore(PROJECTS_STORE).get(id);
    req.onsuccess = () => {
      const res = req.result as VideoProject | undefined;
      resolve(res ? normalizeProject(res) : null);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to load project'));
  });
}

export async function listProjects(): Promise<VideoProject[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE, 'readonly');
    const req = tx.objectStore(PROJECTS_STORE).getAll();
    req.onsuccess = () => {
      const items = ((req.result as VideoProject[]) ?? []).map(normalizeProject);
      items.sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to list projects'));
  });
}

export async function deleteProject(id: string): Promise<void> {
  const projects = await listProjects();
  const target = projects.find((p) => p.id === id);
  const usedElsewhere = new Set<string>();
  for (const p of projects) {
    if (p.id !== id) {
      for (const m of p.mediaAssets) usedElsewhere.add(m.id);
    }
  }

  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE, 'readwrite');
    tx.objectStore(PROJECTS_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to delete project'));
  });

  if (target) {
    for (const m of target.mediaAssets) {
      if (!usedElsewhere.has(m.id)) {
        await deleteMediaBlob(m.id).catch(() => undefined);
      }
    }
  }
}

export async function duplicateProject(id: string): Promise<VideoProject | null> {
  const existing = await loadProject(id);
  if (!existing) return null;
  const now = Date.now();
  const copy: VideoProject = {
    ...structuredClone(existing),
    id: `proj_${now}_${Math.random().toString(36).slice(2, 7)}`,
    title: `${existing.title} (Copy)`,
    createdAt: now,
    updatedAt: now,
  };
  await saveProject(copy);
  return copy;
}

export async function clearAllLocalData(): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([PROJECTS_STORE, MEDIA_STORE], 'readwrite');
    tx.objectStore(PROJECTS_STORE).clear();
    tx.objectStore(MEDIA_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to clear storage'));
  });
}

export async function getStorageStats(): Promise<{ projectCount: number; mediaCount: number; estimatedBytes: number }> {
  const db = await openDB();
  const projects = await listProjects();
  const mediaCount = await new Promise<number>((resolve) => {
    const tx = db.transaction(MEDIA_STORE, 'readonly');
    const req = tx.objectStore(MEDIA_STORE).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(0);
  });
  let estimatedBytes = 0;
  if (navigator.storage?.estimate) {
    const est = await navigator.storage.estimate();
    estimatedBytes = est.usage ?? 0;
  }
  return { projectCount: projects.length, mediaCount, estimatedBytes };
}
