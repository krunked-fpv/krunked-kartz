// ============================================================================
// KRUNKED KARTZ — BUILT-IN PROCEDURAL ASSET PACK PROVIDER
// Registers canonical `kart/racer-01`..`kart/racer-30`, `palette/racer-01`..
// `palette/racer-30`, `palette/golden`, and `hud/roulette-strip` into PackManager.
// Lazily caches generated canvases for instantaneous startup and zero stutter.
// ============================================================================

import {
  SPRITESHEET_CONFIG,
  type CharacterDef,
  type PackManifest,
  type PackPaletteMeta,
  type PackSpriteMeta,
} from '../contracts/index.js';
import type { PackManager } from './packManager.js';
import {
  createFallbackCharacterForKey,
  generateGoldenPaletteLut,
  generateKartSpritesheet,
  generateRacerPaletteLut,
  generateRouletteStrip,
  getRouletteIconDataUrl,
  sliceRouletteIconCanvas,
} from './proceduralArt.js';

export class BuiltinAssetPack {
  private readonly charBySpriteKey = new Map<string, CharacterDef>();
  private readonly charByPaletteKey = new Map<string, CharacterDef>();
  private readonly charById = new Map<string, CharacterDef>();

  private readonly spriteCache = new Map<string, HTMLCanvasElement>();
  private readonly paletteCache = new Map<string, HTMLCanvasElement>();
  private readonly rouletteIconUrlCache = new Map<number, string>();
  private rouletteStripCache: HTMLCanvasElement | null = null;
  private goldenPaletteCache: HTMLCanvasElement | null = null;
  private readonly manifest: PackManifest;

  constructor(characters: readonly CharacterDef[]) {
    const sprites: Record<string, PackSpriteMeta> = {};
    const palettes: Record<string, PackPaletteMeta> = {};

    for (const ch of characters) {
      this.charBySpriteKey.set(ch.spriteKey, ch);
      this.charByPaletteKey.set(ch.paletteKey, ch);
      this.charById.set(ch.id, ch);

      sprites[ch.spriteKey] = {
        path: `builtin://${ch.spriteKey}`,
        width: SPRITESHEET_CONFIG.sheetWidth,
        height: SPRITESHEET_CONFIG.sheetHeight,
        cols: SPRITESHEET_CONFIG.gridCols,
        rows: SPRITESHEET_CONFIG.gridRows,
        angles: SPRITESHEET_CONFIG.angleSlices,
      };
      palettes[ch.paletteKey] = {
        path: `builtin://${ch.paletteKey}`,
        width: SPRITESHEET_CONFIG.lutSize,
        height: SPRITESHEET_CONFIG.lutSize,
      };
    }

    sprites['hud/roulette-strip'] = {
      path: 'builtin://hud/roulette-strip',
      width: SPRITESHEET_CONFIG.rouletteStripWidth,
      height: SPRITESHEET_CONFIG.rouletteStripHeight,
      cols: SPRITESHEET_CONFIG.rouletteItemCount,
      rows: 1,
    };

    palettes['palette/golden'] = {
      path: 'builtin://palette/golden',
      width: SPRITESHEET_CONFIG.lutSize,
      height: SPRITESHEET_CONFIG.lutSize,
    };

    this.manifest = {
      version: 1,
      mode: 'builtin',
      generatedAt: new Date().toISOString(),
      sprites,
      palettes,
      audio: {},
    };
  }

  getManifest(): PackManifest {
    return this.manifest;
  }

  getSprite(key: string): HTMLCanvasElement | null {
    if (key === 'hud/roulette-strip') {
      return this.getRouletteStrip();
    }

    const cached = this.spriteCache.get(key);
    if (cached) return cached;

    const char = this.charBySpriteKey.get(key) ?? (key.startsWith('kart/') ? createFallbackCharacterForKey(key) : null);
    if (!char) return null;

    const canvas = generateKartSpritesheet(char);
    this.spriteCache.set(key, canvas);
    return canvas;
  }

  getPalette(key: string): HTMLCanvasElement | null {
    if (key === 'palette/golden') {
      if (!this.goldenPaletteCache) {
        this.goldenPaletteCache = generateGoldenPaletteLut();
      }
      return this.goldenPaletteCache;
    }

    const cached = this.paletteCache.get(key);
    if (cached) return cached;

    const char =
      this.charByPaletteKey.get(key) ??
      (key.startsWith('palette/') ? createFallbackCharacterForKey(key) : null);
    if (!char) return null;

    const canvas = generateRacerPaletteLut(char);
    this.paletteCache.set(key, canvas);
    return canvas;
  }

  getRouletteStrip(): HTMLCanvasElement {
    if (!this.rouletteStripCache) {
      this.rouletteStripCache = generateRouletteStrip();
    }
    return this.rouletteStripCache;
  }

  getRouletteIconCanvas(stripIndex: number): HTMLCanvasElement {
    return sliceRouletteIconCanvas(this.getRouletteStrip(), stripIndex);
  }

  getRouletteIconDataUrl(stripIndex: number): string {
    const idx = Math.max(0, Math.min(SPRITESHEET_CONFIG.rouletteItemCount - 1, Math.floor(stripIndex)));
    let url = this.rouletteIconUrlCache.get(idx);
    if (!url) {
      url = getRouletteIconDataUrl(this.getRouletteStrip(), idx);
      this.rouletteIconUrlCache.set(idx, url);
    }
    return url;
  }

  /**
   * Slices a single 64x64 preview cell from a character's spritesheet (default angle 16 = 3/4 front-right).
   */
  getCharacterPreviewCanvas(
    characterIdOrSpriteKey: string,
    angleIndex = 16
  ): HTMLCanvasElement | null {
    const ch = this.charById.get(characterIdOrSpriteKey);
    const spriteKey = ch ? ch.spriteKey : characterIdOrSpriteKey;
    const sheet = this.getSprite(spriteKey);
    if (!sheet) return null;

    const out = document.createElement('canvas');
    out.width = SPRITESHEET_CONFIG.cellSize;
    out.height = SPRITESHEET_CONFIG.cellSize;
    const ctx = out.getContext('2d');
    if (!ctx) return out;

    ctx.imageSmoothingEnabled = false;
    const clamped = Math.max(0, Math.min(SPRITESHEET_CONFIG.angleSlices - 1, Math.floor(angleIndex)));
    const col = clamped % SPRITESHEET_CONFIG.gridCols;
    const row = Math.floor(clamped / SPRITESHEET_CONFIG.gridCols);
    const cell = SPRITESHEET_CONFIG.cellSize;
    ctx.drawImage(sheet, col * cell, row * cell, cell, cell, 0, 0, cell, cell);
    return out;
  }
}

export function registerBuiltinPack(
  packManager: PackManager,
  characters: readonly CharacterDef[]
): BuiltinAssetPack {
  const pack = new BuiltinAssetPack(characters);
  packManager.registerBuiltinProvider({
    getSprite: (key) => pack.getSprite(key),
    getPalette: (key) => pack.getPalette(key),
    getManifest: () => pack.getManifest(),
  });
  return pack;
}
