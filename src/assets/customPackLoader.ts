import type { PackManifest } from '../contracts/index.js';

export const CUSTOM_PACK_DB_NAME = 'krunked_kartz_custom_pack_v1';
const CUSTOM_PACK_DB_VERSION = 1;
const STORE_META = 'meta';
const STORE_FILES = 'files';
const META_MANIFEST_KEY = 'manifest';

const DEV_STATUS_URL = '/__custom_pack__/status';
const DEV_MANIFEST_URL = '/__custom_pack__/manifest.json';
const DEV_BASE_URL = '/__custom_pack__';

export type CustomPackSource = 'indexeddb' | 'dev-middleware' | 'none';

export interface CustomPackProbeResult {
  available: boolean;
  source: CustomPackSource;
  devMiddlewareAvailable: boolean;
  indexedDbAvailable: boolean;
  manifest: PackManifest | null;
  spriteCount: number;
  paletteCount: number;
  audioCount: number;
}

export interface CustomPackLoaded {
  source: Exclude<CustomPackSource, 'none'>;
  manifest: PackManifest;
}

interface StoredFileRecord {
  path: string;
  blob: Blob;
  type: string;
  size: number;
}

interface StoredManifestRecord {
  key: string;
  manifest: PackManifest;
  importedAt: string;
  fileCount: number;
}

function normalizeRelPath(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

export function isValidPackManifest(value: unknown): value is PackManifest {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<PackManifest>;
  return (
    typeof candidate.version === 'number' &&
    (candidate.mode === 'builtin' || candidate.mode === 'custom') &&
    typeof candidate.generatedAt === 'string' &&
    Boolean(candidate.sprites && typeof candidate.sprites === 'object') &&
    Boolean(candidate.palettes && typeof candidate.palettes === 'object') &&
    Boolean(candidate.audio && typeof candidate.audio === 'object')
  );
}

function isIndexedDbSupported(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openPackDb(): Promise<IDBDatabase> {
  if (!isIndexedDbSupported()) {
    return Promise.reject(new Error('IndexedDB is not available in this environment'));
  }

  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(CUSTOM_PACK_DB_NAME, CUSTOM_PACK_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: 'path' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open custom pack IndexedDB'));
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error(`IndexedDB get failed for ${storeName}/${key}`));
  });
}

function encodePathSegments(relPath: string): string {
  return normalizeRelPath(relPath)
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

declare const __KRUNKED_DEV_MIDDLEWARE__: boolean | undefined;

/**
 * Probe the Vite dev server middleware (`/__custom_pack__/status`).
 */
export async function probeDevMiddlewarePack(): Promise<{ available: boolean; manifestUrl: string }> {
  if (typeof __KRUNKED_DEV_MIDDLEWARE__ !== 'undefined' && !__KRUNKED_DEV_MIDDLEWARE__) {
    return { available: false, manifestUrl: DEV_MANIFEST_URL };
  }
  if (typeof fetch !== 'function') {
    return { available: false, manifestUrl: DEV_MANIFEST_URL };
  }
  try {
    const res = await fetch(DEV_STATUS_URL, { cache: 'no-store' });
    if (!res.ok) {
      return { available: false, manifestUrl: DEV_MANIFEST_URL };
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      return { available: false, manifestUrl: DEV_MANIFEST_URL };
    }
    const payload = (await res.json()) as { available?: boolean; manifestUrl?: string };
    return {
      available: Boolean(payload.available),
      manifestUrl: typeof payload.manifestUrl === 'string' ? payload.manifestUrl : DEV_MANIFEST_URL,
    };
  } catch {
    return { available: false, manifestUrl: DEV_MANIFEST_URL };
  }
}

/**
 * Fetch `manifest.json` from Vite dev middleware.
 */
export async function fetchDevMiddlewareManifest(manifestUrl = DEV_MANIFEST_URL): Promise<PackManifest | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const res = await fetch(manifestUrl, { cache: 'no-store' });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return isValidPackManifest(data) ? data : null;
  } catch {
    return null;
  }
}

/**
 * Check whether an imported Custom Pack manifest exists in IndexedDB.
 */
export async function readIndexedDbManifest(): Promise<PackManifest | null> {
  if (!isIndexedDbSupported()) return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openPackDb();
    const record = await idbGet<StoredManifestRecord>(db, STORE_META, META_MANIFEST_KEY);
    return record && isValidPackManifest(record.manifest) ? record.manifest : null;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

/**
 * Persist a user-chosen local folder (`<input type="file" webkitdirectory>`) into IndexedDB.
 */
export async function importFolderToIndexedDB(files: FileList | File[]): Promise<CustomPackLoaded> {
  const fileArray = Array.from(files);
  if (fileArray.length === 0) {
    throw new Error('No files selected for Custom Pack import');
  }

  const normalizedEntries = fileArray.map((file) => {
    const rawPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    return {
      file,
      normPath: normalizeRelPath(rawPath),
    };
  });

  const manifestEntry =
    normalizedEntries.find((entry) => entry.normPath === 'manifest.json') ??
    normalizedEntries.find((entry) => entry.normPath.endsWith('/manifest.json'));

  if (!manifestEntry) {
    throw new Error('Selected folder does not contain a manifest.json file');
  }

  const slashIdx = manifestEntry.normPath.lastIndexOf('/');
  const rootPrefix = slashIdx >= 0 ? manifestEntry.normPath.slice(0, slashIdx + 1) : '';

  const manifestText = await manifestEntry.file.text();
  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(manifestText);
  } catch {
    throw new Error('manifest.json in selected folder is not valid JSON');
  }

  if (!isValidPackManifest(parsedManifest)) {
    throw new Error('manifest.json does not conform to PackManifest schema');
  }

  const records: StoredFileRecord[] = [];
  for (const entry of normalizedEntries) {
    if (rootPrefix && !entry.normPath.startsWith(rootPrefix)) continue;
    const relPath = normalizeRelPath(entry.normPath.slice(rootPrefix.length));
    if (!relPath || relPath === 'manifest.json') continue;
    records.push({
      path: relPath,
      blob: entry.file,
      type: entry.file.type || 'application/octet-stream',
      size: entry.file.size,
    });
  }

  const db = await openPackDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_FILES], 'readwrite');
      const metaStore = tx.objectStore(STORE_META);
      const filesStore = tx.objectStore(STORE_FILES);

      metaStore.clear();
      filesStore.clear();

      const metaRecord: StoredManifestRecord = {
        key: META_MANIFEST_KEY,
        manifest: parsedManifest,
        importedAt: new Date().toISOString(),
        fileCount: records.length,
      };
      metaStore.put(metaRecord);

      for (const rec of records) {
        filesStore.put(rec);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to store Custom Pack in IndexedDB'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted during Custom Pack import'));
    });
  } finally {
    db.close();
  }

  return {
    source: 'indexeddb',
    manifest: parsedManifest,
  };
}

/**
 * Remove any persisted Custom Pack from IndexedDB.
 */
export async function clearIndexedDBPack(): Promise<void> {
  if (!isIndexedDbSupported()) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openPackDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction([STORE_META, STORE_FILES], 'readwrite');
      tx.objectStore(STORE_META).clear();
      tx.objectStore(STORE_FILES).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear Custom Pack IndexedDB'));
    });
  } finally {
    db?.close();
  }
}

/**
 * Browser-safe loader supporting both Vite dev middleware and IndexedDB Custom Packs
 * with automatic object URL lifecycle management.
 */
export class CustomPackLoader {
  private loaded: CustomPackLoaded | null = null;
  private devManifestUrl = DEV_MANIFEST_URL;
  private objectUrls = new Map<string, string>();
  private createdBlobUrls = new Set<string>();
  private imageCache = new Map<string, HTMLImageElement>();
  private bufferCache = new Map<string, ArrayBuffer>();

  async probe(): Promise<CustomPackProbeResult> {
    const [idbManifest, devStatus] = await Promise.all([readIndexedDbManifest(), probeDevMiddlewarePack()]);
    this.devManifestUrl = devStatus.manifestUrl;

    let devManifest: PackManifest | null = null;
    if (devStatus.available) {
      devManifest = await fetchDevMiddlewareManifest(devStatus.manifestUrl);
    }

    const indexedDbAvailable = idbManifest !== null;
    const devMiddlewareAvailable = devManifest !== null;

    // Prefer user-imported IndexedDB pack when present; otherwise fall back to Vite dev middleware.
    const chosenManifest = idbManifest ?? devManifest;
    const source: CustomPackSource = idbManifest
      ? 'indexeddb'
      : devManifest
        ? 'dev-middleware'
        : 'none';

    return {
      available: chosenManifest !== null,
      source,
      devMiddlewareAvailable,
      indexedDbAvailable,
      manifest: chosenManifest,
      spriteCount: chosenManifest ? Object.keys(chosenManifest.sprites).length : 0,
      paletteCount: chosenManifest ? Object.keys(chosenManifest.palettes).length : 0,
      audioCount: chosenManifest ? Object.keys(chosenManifest.audio).length : 0,
    };
  }

  async load(preferredSource?: Exclude<CustomPackSource, 'none'>): Promise<CustomPackLoaded | null> {
    this.clearCaches();

    if (preferredSource === 'indexeddb') {
      const idbManifest = await readIndexedDbManifest();
      if (idbManifest) {
        this.loaded = { source: 'indexeddb', manifest: idbManifest };
        return this.loaded;
      }
      return null;
    }

    if (preferredSource === 'dev-middleware') {
      const status = await probeDevMiddlewarePack();
      this.devManifestUrl = status.manifestUrl;
      if (status.available) {
        const manifest = await fetchDevMiddlewareManifest(status.manifestUrl);
        if (manifest) {
          this.loaded = { source: 'dev-middleware', manifest };
          return this.loaded;
        }
      }
      return null;
    }

    const probeResult = await this.probe();
    if (!probeResult.available || !probeResult.manifest || probeResult.source === 'none') {
      this.loaded = null;
      return null;
    }

    this.loaded = {
      source: probeResult.source,
      manifest: probeResult.manifest,
    };
    return this.loaded;
  }

  async importFolder(files: FileList | File[]): Promise<CustomPackLoaded> {
    this.clearCaches();
    const imported = await importFolderToIndexedDB(files);
    this.loaded = imported;
    return imported;
  }

  async clearIndexedDB(): Promise<void> {
    if (this.loaded?.source === 'indexeddb') {
      this.clearCaches();
      this.loaded = null;
    }
    await clearIndexedDBPack();
  }

  getLoaded(): CustomPackLoaded | null {
    return this.loaded;
  }

  getCachedObjectUrl(relPath: string): string | null {
    return this.objectUrls.get(normalizeRelPath(relPath)) ?? null;
  }

  getCachedImage(relPath: string): HTMLImageElement | null {
    return this.imageCache.get(normalizeRelPath(relPath)) ?? null;
  }

  async getObjectUrl(relPath: string): Promise<string | null> {
    if (!this.loaded) return null;
    const norm = normalizeRelPath(relPath);
    if (!norm) return null;

    const existing = this.objectUrls.get(norm);
    if (existing) return existing;

    if (this.loaded.source === 'dev-middleware') {
      const url = `${DEV_BASE_URL}/${encodePathSegments(norm)}`;
      this.objectUrls.set(norm, url);
      return url;
    }

    const blob = await this.readIndexedDbBlob(norm);
    if (!blob || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return null;
    }

    const blobUrl = URL.createObjectURL(blob);
    this.objectUrls.set(norm, blobUrl);
    this.createdBlobUrls.add(blobUrl);
    return blobUrl;
  }

  async loadImage(relPath: string): Promise<HTMLImageElement | null> {
    if (!this.loaded || typeof Image === 'undefined') return null;
    const norm = normalizeRelPath(relPath);
    if (!norm) return null;

    const cached = this.imageCache.get(norm);
    if (cached && cached.complete && cached.naturalWidth > 0) {
      return cached;
    }

    const url = await this.getObjectUrl(norm);
    if (!url) return null;

    return new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        this.imageCache.set(norm, img);
        resolve(img);
      };
      img.onerror = () => {
        resolve(null);
      };
      img.src = url;
    });
  }

  async loadArrayBuffer(relPath: string): Promise<ArrayBuffer | null> {
    if (!this.loaded) return null;
    const norm = normalizeRelPath(relPath);
    if (!norm) return null;

    const cached = this.bufferCache.get(norm);
    if (cached) return cached;

    if (this.loaded.source === 'indexeddb') {
      const blob = await this.readIndexedDbBlob(norm);
      if (!blob) return null;
      const buf = await blob.arrayBuffer();
      this.bufferCache.set(norm, buf);
      return buf;
    }

    if (typeof fetch !== 'function') return null;
    try {
      const url = `${DEV_BASE_URL}/${encodePathSegments(norm)}`;
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      this.bufferCache.set(norm, buf);
      return buf;
    } catch {
      return null;
    }
  }

  clearCaches(): void {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      for (const blobUrl of this.createdBlobUrls) {
        URL.revokeObjectURL(blobUrl);
      }
    }
    this.createdBlobUrls.clear();
    this.objectUrls.clear();
    this.imageCache.clear();
    this.bufferCache.clear();
  }

  dispose(): void {
    this.clearCaches();
    this.loaded = null;
  }

  private async readIndexedDbBlob(normPath: string): Promise<Blob | null> {
    if (!isIndexedDbSupported()) return null;
    let db: IDBDatabase | null = null;
    try {
      db = await openPackDb();
      const record = await idbGet<StoredFileRecord>(db, STORE_FILES, normPath);
      return record?.blob ?? null;
    } catch {
      return null;
    } finally {
      db?.close();
    }
  }
}
