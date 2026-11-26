import type { AssetPackMode, PackManifest } from '../contracts/index.js';
import {
  CustomPackLoader,
  type CustomPackProbeResult,
  type CustomPackSource,
} from './customPackLoader.js';

export type PackVisualAsset = HTMLCanvasElement | HTMLImageElement;

export interface BuiltinAssetProvider {
  getSprite?: (key: string) => PackVisualAsset | null | undefined;
  getPalette?: (key: string) => PackVisualAsset | null | undefined;
  getAudioUrl?: (key: string) => string | null | undefined;
  getManifest?: () => PackManifest;
}

export interface PackManagerStatus {
  mode: AssetPackMode;
  customAvailable: boolean;
  customSource: CustomPackSource;
  devMiddlewareAvailable: boolean;
  indexedDbAvailable: boolean;
  spriteCount: number;
  paletteCount: number;
  audioCount: number;
  loadedSpriteCount: number;
  loadedPaletteCount: number;
  loading: boolean;
  error: string | null;
}

export type PackChangeListener = (status: PackManagerStatus) => void;

export class PackManager {
  private mode: AssetPackMode = 'builtin';
  private readonly loader = new CustomPackLoader();
  private builtinProvider: BuiltinAssetProvider = {};
  private readonly listeners = new Set<PackChangeListener>();

  private customSprites = new Map<string, HTMLImageElement>();
  private customPalettes = new Map<string, HTMLImageElement>();
  private customAudioUrls = new Map<string, string>();

  private lastProbe: CustomPackProbeResult = {
    available: false,
    source: 'none',
    devMiddlewareAvailable: false,
    indexedDbAvailable: false,
    manifest: null,
    spriteCount: 0,
    paletteCount: 0,
    audioCount: 0,
  };
  private loading = false;
  private error: string | null = null;

  /**
   * Register (or merge) the procedural Built-In asset provider used both in `'builtin'` mode
   * and as the guaranteed per-key fallback whenever a Custom Pack asset is absent or partial.
   */
  registerBuiltinProvider(provider: BuiltinAssetProvider): void {
    this.builtinProvider = {
      ...this.builtinProvider,
      ...provider,
    };
    this.notify();
  }

  getMode(): AssetPackMode {
    return this.mode;
  }

  getManifest(): PackManifest | null {
    if (this.mode === 'custom') {
      const loaded = this.loader.getLoaded();
      if (loaded) return loaded.manifest;
    }
    return this.builtinProvider.getManifest?.() ?? null;
  }

  getCustomManifest(): PackManifest | null {
    return this.loader.getLoaded()?.manifest ?? this.lastProbe.manifest ?? null;
  }

  getStatus(): PackManagerStatus {
    return {
      mode: this.mode,
      customAvailable: this.lastProbe.available || this.loader.getLoaded() !== null,
      customSource: this.loader.getLoaded()?.source ?? this.lastProbe.source,
      devMiddlewareAvailable: this.lastProbe.devMiddlewareAvailable,
      indexedDbAvailable: this.lastProbe.indexedDbAvailable,
      spriteCount: this.lastProbe.spriteCount,
      paletteCount: this.lastProbe.paletteCount,
      audioCount: this.lastProbe.audioCount,
      loadedSpriteCount: this.customSprites.size,
      loadedPaletteCount: this.customPalettes.size,
      loading: this.loading,
      error: this.error,
    };
  }

  subscribe(listener: PackChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async probeCustomPack(): Promise<PackManagerStatus> {
    this.lastProbe = await this.loader.probe();
    this.notify();
    return this.getStatus();
  }

  async setMode(nextMode: AssetPackMode): Promise<AssetPackMode> {
    this.error = null;

    if (nextMode === 'builtin') {
      this.mode = 'builtin';
      this.notify();
      return this.mode;
    }

    this.loading = true;
    this.notify();

    try {
      const loaded = this.loader.getLoaded() ?? (await this.loader.load());
      if (!loaded) {
        this.lastProbe = await this.loader.probe();
        this.error = 'No Custom Pack found in IndexedDB or local dev pack directory';
        this.mode = 'builtin';
        return this.mode;
      }

      this.lastProbe = {
        ...this.lastProbe,
        available: true,
        source: loaded.source,
        manifest: loaded.manifest,
        spriteCount: Object.keys(loaded.manifest.sprites).length,
        paletteCount: Object.keys(loaded.manifest.palettes).length,
        audioCount: Object.keys(loaded.manifest.audio).length,
      };

      await this.warmCustomAssetCaches(loaded.manifest);
      this.mode = 'custom';
      return this.mode;
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Failed to activate Custom Pack';
      this.mode = 'builtin';
      return this.mode;
    } finally {
      this.loading = false;
      this.notify();
    }
  }

  async importCustomPackFolder(
    files: FileList | File[],
    options: { activate?: boolean } = {}
  ): Promise<PackManagerStatus> {
    const activate = options.activate ?? true;
    this.loading = true;
    this.error = null;
    this.notify();

    try {
      this.clearCustomMaps();
      const imported = await this.loader.importFolder(files);
      this.lastProbe = {
        available: true,
        source: imported.source,
        devMiddlewareAvailable: this.lastProbe.devMiddlewareAvailable,
        indexedDbAvailable: true,
        manifest: imported.manifest,
        spriteCount: Object.keys(imported.manifest.sprites).length,
        paletteCount: Object.keys(imported.manifest.palettes).length,
        audioCount: Object.keys(imported.manifest.audio).length,
      };

      if (activate) {
        await this.warmCustomAssetCaches(imported.manifest);
        this.mode = 'custom';
      }
      return this.getStatus();
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Custom Pack folder import failed';
      return this.getStatus();
    } finally {
      this.loading = false;
      this.notify();
    }
  }

  async clearCustomPack(): Promise<PackManagerStatus> {
    this.loading = true;
    this.error = null;
    this.notify();

    try {
      this.clearCustomMaps();
      await this.loader.clearIndexedDB();
      this.lastProbe = await this.loader.probe();

      if (this.mode === 'custom') {
        if (this.lastProbe.available) {
          const reloaded = await this.loader.load();
          if (reloaded) {
            await this.warmCustomAssetCaches(reloaded.manifest);
          } else {
            this.mode = 'builtin';
          }
        } else {
          this.mode = 'builtin';
        }
      }
      return this.getStatus();
    } finally {
      this.loading = false;
      this.notify();
    }
  }

  hasCustomAsset(kind: 'sprite' | 'palette' | 'audio', key: string): boolean {
    if (kind === 'sprite') return this.customSprites.has(key);
    if (kind === 'palette') return this.customPalettes.has(key);
    return this.customAudioUrls.has(key);
  }

  /**
   * Synchronous sprite resolution (`kart/racer-01`..`kart/racer-30`, `hud/roulette-strip`, etc.).
   * Always falls back cleanly to the registered Built-In provider if custom asset is absent.
   */
  getSpriteCanvasOrImage(key: string): PackVisualAsset | null {
    if (this.mode === 'custom') {
      const customImg = this.customSprites.get(key);
      if (customImg && customImg.complete && customImg.naturalWidth > 0) {
        return customImg;
      }
    }
    return this.builtinProvider.getSprite?.(key) ?? null;
  }

  /**
   * Synchronous palette LUT resolution (`palette/racer-01`..`palette/racer-30`, `palette/golden`).
   * Always falls back cleanly to the registered Built-In provider if custom asset is absent.
   */
  getPaletteCanvasOrImage(key: string): PackVisualAsset | null {
    if (this.mode === 'custom') {
      const customPal = this.customPalettes.get(key);
      if (customPal && customPal.complete && customPal.naturalWidth > 0) {
        return customPal;
      }
    }
    return this.builtinProvider.getPalette?.(key) ?? null;
  }

  /**
   * Synchronous audio URL resolution. Skips `fallback: true` / empty entries and always
   * falls back cleanly to the registered Built-In provider (or null for Web Audio synth).
   */
  getAudioUrl(key: string): string | null {
    if (this.mode === 'custom') {
      const customUrl = this.customAudioUrls.get(key);
      if (customUrl) {
        return customUrl;
      }
    }
    return this.builtinProvider.getAudioUrl?.(key) ?? null;
  }

  /**
   * Async audio ArrayBuffer loader for custom browser-playable clips, returning null when
   * the clip is absent or marked `fallback: true`.
   */
  async loadCustomAudioBuffer(key: string): Promise<ArrayBuffer | null> {
    if (this.mode !== 'custom') return null;
    const manifest = this.loader.getLoaded()?.manifest;
    const meta = manifest?.audio[key];
    if (!meta || meta.fallback || !meta.path) return null;
    return this.loader.loadArrayBuffer(meta.path);
  }

  dispose(): void {
    this.clearCustomMaps();
    this.loader.dispose();
    this.listeners.clear();
  }

  private clearCustomMaps(): void {
    this.customSprites.clear();
    this.customPalettes.clear();
    this.customAudioUrls.clear();
  }

  private async warmCustomAssetCaches(manifest: PackManifest): Promise<void> {
    this.clearCustomMaps();

    const spriteTasks = Object.entries(manifest.sprites).map(async ([key, meta]) => {
      if (!meta.path) return;
      const img = await this.loader.loadImage(meta.path);
      if (img) {
        this.customSprites.set(key, img);
      }
    });

    const paletteTasks = Object.entries(manifest.palettes).map(async ([key, meta]) => {
      if (!meta.path) return;
      const img = await this.loader.loadImage(meta.path);
      if (img) {
        this.customPalettes.set(key, img);
      }
    });

    const audioTasks = Object.entries(manifest.audio).map(async ([key, meta]) => {
      if (meta.fallback || !meta.path) return;
      const url = await this.loader.getObjectUrl(meta.path);
      if (url) {
        this.customAudioUrls.set(key, url);
      }
    });

    await Promise.allSettled([...spriteTasks, ...paletteTasks, ...audioTasks]);
  }

  private notify(): void {
    const snapshot = this.getStatus();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Keep listener notifications isolated
      }
    }
  }
}

let singletonPackManager: PackManager | null = null;

/**
 * Returns the shared PackManager singleton (pass `{ fresh: true }` for isolated unit tests).
 */
export function createPackManager(options?: { fresh?: boolean }): PackManager {
  if (options?.fresh) {
    return new PackManager();
  }
  if (!singletonPackManager) {
    singletonPackManager = new PackManager();
  }
  return singletonPackManager;
}

export function getPackManager(): PackManager {
  return createPackManager();
}
