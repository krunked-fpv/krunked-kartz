import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  SPRITESHEET_CONFIG,
  type PackAudioMeta,
  type PackManifest,
  type PackPaletteMeta,
  type PackSpriteMeta,
} from '../src/contracts/index.js';
import {
  UNITY_CLASS_IDS,
  parseAudioClipHeader,
  parseTexture2DHeader,
  parseUnityAssetsHeader,
  resolveSteamDataDir,
  type UnityTexture2DHeader,
} from './oracle-dump.js';

const SUPPORTED_TEXTURE_FORMATS = new Set<number>([
  3, // RGB24
  4, // RGBA32
  5, // ARGB32
  10, // DXT1
  12, // DXT5
  14, // BGRA32
]);

const MAX_RACER_SLOTS = 30;
const MAX_AUDIO_INDEX_ENTRIES = 32;

// Precompute IEEE 802.3 CRC-32 table for PNG chunks
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, payload: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(payload.length, 0);
  const crcInput = Buffer.concat([typeBuf, payload]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

/**
 * Pure Node PNG encoder (RGBA8888, top-down) using node:zlib.
 */
export function encodePngRgba(rgba: Uint8Array, width: number, height: number): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const rowStride = width * 4;
  const rawScanlines = Buffer.allocUnsafe(height * (rowStride + 1));
  for (let y = 0; y < height; y++) {
    const dstRow = y * (rowStride + 1);
    rawScanlines[dstRow] = 0; // filter type None
    const srcRow = y * rowStride;
    rawScanlines.set(rgba.subarray(srcRow, srcRow + rowStride), dstRow + 1);
  }

  const compressed = zlib.deflateSync(rawScanlines, { level: 6 });

  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function decodeRgb565(c: number): [number, number, number] {
  const r5 = (c >> 11) & 0x1f;
  const g6 = (c >> 5) & 0x3f;
  const b5 = c & 0x1f;
  return [(r5 << 3) | (r5 >> 2), (g6 << 2) | (g6 >> 4), (b5 << 3) | (b5 >> 2)];
}

function decodeDxt1(raw: Buffer, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  let offset = 0;

  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      if (offset + 8 > raw.length) break;
      const c0 = raw.readUInt16LE(offset);
      const c1 = raw.readUInt16LE(offset + 2);
      const bits = raw.readUInt32LE(offset + 4);
      offset += 8;

      const [r0, g0, b0] = decodeRgb565(c0);
      const [r1, g1, b1] = decodeRgb565(c1);

      const palette: Array<[number, number, number, number]> = [
        [r0, g0, b0, 255],
        [r1, g1, b1, 255],
        c0 > c1
          ? [Math.floor((2 * r0 + r1) / 3), Math.floor((2 * g0 + g1) / 3), Math.floor((2 * b0 + b1) / 3), 255]
          : [Math.floor((r0 + r1) / 2), Math.floor((g0 + g1) / 2), Math.floor((b0 + b1) / 2), 255],
        c0 > c1
          ? [Math.floor((r0 + 2 * r1) / 3), Math.floor((g0 + 2 * g1) / 3), Math.floor((b0 + 2 * b1) / 3), 255]
          : [0, 0, 0, 0],
      ];

      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const idx = (bits >>> (2 * (py * 4 + px))) & 0x03;
          const col = palette[idx];
          const dst = (y * width + x) * 4;
          out[dst] = col[0];
          out[dst + 1] = col[1];
          out[dst + 2] = col[2];
          out[dst + 3] = col[3];
        }
      }
    }
  }
  return out;
}

function decodeDxt5(raw: Buffer, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  let offset = 0;

  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      if (offset + 16 > raw.length) break;
      const a0 = raw[offset];
      const a1 = raw[offset + 1];
      let alphaBits = 0n;
      for (let i = 0; i < 6; i++) {
        alphaBits |= BigInt(raw[offset + 2 + i]) << BigInt(i * 8);
      }

      const alphaLut = new Uint8Array(8);
      alphaLut[0] = a0;
      alphaLut[1] = a1;
      if (a0 > a1) {
        for (let i = 1; i <= 6; i++) {
          alphaLut[i + 1] = Math.floor(((7 - i) * a0 + i * a1) / 7);
        }
      } else {
        for (let i = 1; i <= 4; i++) {
          alphaLut[i + 1] = Math.floor(((5 - i) * a0 + i * a1) / 5);
        }
        alphaLut[6] = 0;
        alphaLut[7] = 255;
      }

      const c0 = raw.readUInt16LE(offset + 8);
      const c1 = raw.readUInt16LE(offset + 10);
      const bits = raw.readUInt32LE(offset + 12);
      offset += 16;

      const [r0, g0, b0] = decodeRgb565(c0);
      const [r1, g1, b1] = decodeRgb565(c1);
      const palette: Array<[number, number, number]> = [
        [r0, g0, b0],
        [r1, g1, b1],
        [Math.floor((2 * r0 + r1) / 3), Math.floor((2 * g0 + g1) / 3), Math.floor((2 * b0 + b1) / 3)],
        [Math.floor((r0 + 2 * r1) / 3), Math.floor((g0 + 2 * g1) / 3), Math.floor((b0 + 2 * b1) / 3)],
      ];

      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const pixelIndex = py * 4 + px;
          const cIdx = (bits >>> (2 * pixelIndex)) & 0x03;
          const aIdx = Number((alphaBits >> BigInt(3 * pixelIndex)) & 0x07n);
          const col = palette[cIdx];
          const dst = (y * width + x) * 4;
          out[dst] = col[0];
          out[dst + 1] = col[1];
          out[dst + 2] = col[2];
          out[dst + 3] = alphaLut[aIdx];
        }
      }
    }
  }
  return out;
}

/**
 * Decode Unity raw Texture2D payload into top-down RGBA8888 (flipping Unity bottom-up rows).
 */
export function decodeUnityTextureToRgba(
  raw: Buffer,
  width: number,
  height: number,
  textureFormat: number
): Uint8Array {
  const pixelCount = width * height;
  let bottomUp: Uint8Array;

  switch (textureFormat) {
    case 3: {
      // RGB24
      if (raw.length < pixelCount * 3) {
        throw new Error(`RGB24 buffer too short: ${raw.length} < ${pixelCount * 3}`);
      }
      bottomUp = new Uint8Array(pixelCount * 4);
      for (let i = 0, j = 0; i < pixelCount; i++, j += 3) {
        const dst = i * 4;
        bottomUp[dst] = raw[j];
        bottomUp[dst + 1] = raw[j + 1];
        bottomUp[dst + 2] = raw[j + 2];
        bottomUp[dst + 3] = 255;
      }
      break;
    }
    case 4: {
      // RGBA32
      if (raw.length < pixelCount * 4) {
        throw new Error(`RGBA32 buffer too short: ${raw.length} < ${pixelCount * 4}`);
      }
      bottomUp = new Uint8Array(raw.subarray(0, pixelCount * 4));
      break;
    }
    case 5: {
      // ARGB32
      if (raw.length < pixelCount * 4) {
        throw new Error(`ARGB32 buffer too short: ${raw.length} < ${pixelCount * 4}`);
      }
      bottomUp = new Uint8Array(pixelCount * 4);
      for (let i = 0; i < pixelCount * 4; i += 4) {
        bottomUp[i] = raw[i + 1];
        bottomUp[i + 1] = raw[i + 2];
        bottomUp[i + 2] = raw[i + 3];
        bottomUp[i + 3] = raw[i];
      }
      break;
    }
    case 14: {
      // BGRA32
      if (raw.length < pixelCount * 4) {
        throw new Error(`BGRA32 buffer too short: ${raw.length} < ${pixelCount * 4}`);
      }
      bottomUp = new Uint8Array(pixelCount * 4);
      for (let i = 0; i < pixelCount * 4; i += 4) {
        bottomUp[i] = raw[i + 2];
        bottomUp[i + 1] = raw[i + 1];
        bottomUp[i + 2] = raw[i];
        bottomUp[i + 3] = raw[i + 3];
      }
      break;
    }
    case 10: {
      bottomUp = decodeDxt1(raw, width, height);
      break;
    }
    case 12: {
      bottomUp = decodeDxt5(raw, width, height);
      break;
    }
    default:
      throw new Error(`Unsupported Unity Texture2D format: ${textureFormat}`);
  }

  // Flip Y so row 0 is the top of the PNG (standard PNG & WebGL flipY=true convention)
  const topDown = new Uint8Array(pixelCount * 4);
  const rowBytes = width * 4;
  for (let y = 0; y < height; y++) {
    const srcStart = (height - 1 - y) * rowBytes;
    const dstStart = y * rowBytes;
    topDown.set(bottomUp.subarray(srcStart, srcStart + rowBytes), dstStart);
  }
  return topDown;
}

function readTextureRawBytes(
  assetsFd: number,
  dataDir: string,
  tex: UnityTexture2DHeader,
  streamFdCache: Map<string, number>
): Buffer {
  if (tex.imageDataSize > 0) {
    const buf = Buffer.allocUnsafe(tex.imageDataSize);
    fs.readSync(assetsFd, buf, 0, tex.imageDataSize, tex.objectOffset + tex.imageDataOffsetInObject);
    return buf;
  }

  if (tex.streamSize > 0 && tex.streamPath) {
    const cleanRel = tex.streamPath.replace(/^archive:\/[^/]+\//i, '').replace(/^\/+/, '');
    const streamFile = path.join(dataDir, path.basename(cleanRel));
    if (!fs.existsSync(streamFile)) {
      throw new Error(`Missing Unity stream file: ${path.basename(streamFile)}`);
    }
    let sfd = streamFdCache.get(streamFile);
    if (sfd === undefined) {
      sfd = fs.openSync(streamFile, 'r');
      streamFdCache.set(streamFile, sfd);
    }
    const buf = Buffer.allocUnsafe(tex.streamSize);
    fs.readSync(sfd, buf, 0, tex.streamSize, tex.streamOffset);
    return buf;
  }

  throw new Error(`Texture2D has neither inline nor streamed pixel bytes (pathId=${tex.pathId})`);
}

function formatRacerSlot(index1Based: number): string {
  return String(index1Based).padStart(2, '0');
}

function scoreDefaultPaletteCandidate(palName: string, pmapBaseLower: string): number {
  const suffix = palName.toLowerCase().slice(pmapBaseLower.length);
  if (/gold/i.test(suffix)) return -1000;
  if (suffix === '_palette-1' || suffix === '_palette1' || suffix === '_palette') return 100;
  if (suffix === '_palette-01' || suffix === '_palette01') return 95;
  if (/^_palette-?1([^0-9]|$)/.test(suffix)) return 80;
  if (/^_palette-?0([^0-9]|$)/.test(suffix)) return 75;
  return 50 - suffix.length;
}

function detectAudioMagic(buf: Buffer): { format: string; ext: string | null; browserPlayable: boolean } {
  if (buf.length >= 4) {
    const ascii4 = buf.toString('ascii', 0, 4);
    if (ascii4 === 'RIFF') return { format: 'wav', ext: 'wav', browserPlayable: true };
    if (ascii4 === 'OggS') return { format: 'ogg', ext: 'ogg', browserPlayable: true };
    if (ascii4 === 'FSB5') return { format: 'fsb5', ext: null, browserPlayable: false };
    if (ascii4.startsWith('ID3') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) {
      return { format: 'mp3', ext: 'mp3', browserPlayable: true };
    }
  }
  return { format: 'unknown', ext: null, browserPlayable: false };
}

export interface ExtractionReport {
  skipped: boolean;
  racerSpritesExtracted: number;
  racerPalettesExtracted: number;
  goldenPaletteExtracted: boolean;
  rouletteStripExtracted: boolean;
  audioClipsScanned: number;
  audioExtractedCount: number;
  audioFallbackCount: number;
  manifestPath: string | null;
}

export function extractCustomPack(): ExtractionReport {
  const { dataDir, steamPresent, dataDirPresent } = resolveSteamDataDir();
  if (!steamPresent || !dataDirPresent) {
    console.log(
      '[extract] Steam install not found; skipping custom pack extraction (Built-In procedural pack remains active).'
    );
    return {
      skipped: true,
      racerSpritesExtracted: 0,
      racerPalettesExtracted: 0,
      goldenPaletteExtracted: false,
      rouletteStripExtracted: false,
      audioClipsScanned: 0,
      audioExtractedCount: 0,
      audioFallbackCount: 0,
      manifestPath: null,
    };
  }

  const shared0Path = path.join(dataDir, 'sharedassets0.assets');
  if (!fs.existsSync(shared0Path)) {
    throw new Error(`Expected sharedassets0.assets in ${dataDir}`);
  }

  const outRoot = path.resolve(process.cwd(), '.krunked-kartz-assets');
  const spritesDir = path.join(outRoot, 'sprites');
  const palettesDir = path.join(outRoot, 'palettes');
  const audioDir = path.join(outRoot, 'audio');
  fs.mkdirSync(spritesDir, { recursive: true });
  fs.mkdirSync(palettesDir, { recursive: true });

  const { fd, header } = parseUnityAssetsHeader(shared0Path);
  const streamFdCache = new Map<string, number>();

  try {
    const pmapCandidates: UnityTexture2DHeader[] = [];
    const palette8x8List: UnityTexture2DHeader[] = [];
    let rouletteTex: UnityTexture2DHeader | null = null;
    const audioClips: ReturnType<typeof parseAudioClipHeader>[] = [];

    for (const obj of header.objects) {
      if (obj.classId === UNITY_CLASS_IDS.Texture2D) {
        const tex = parseTexture2DHeader(fd, obj);
        if (!tex || !SUPPORTED_TEXTURE_FORMATS.has(tex.textureFormat)) continue;

        if (
          /_pmap$/i.test(tex.name) &&
          tex.width === SPRITESHEET_CONFIG.sheetWidth &&
          tex.height === SPRITESHEET_CONFIG.sheetHeight
        ) {
          pmapCandidates.push(tex);
        } else if (
          /palette/i.test(tex.name) &&
          tex.width === SPRITESHEET_CONFIG.lutSize &&
          tex.height === SPRITESHEET_CONFIG.lutSize
        ) {
          palette8x8List.push(tex);
        } else if (tex.name === 'powerupIconsItemSelectRoulette2024-11_items') {
          rouletteTex = tex;
        }
      } else if (obj.classId === UNITY_CLASS_IDS.AudioClip) {
        const clip = parseAudioClipHeader(fd, obj);
        if (clip) audioClips.push(clip);
      }
    }

    // Deterministic sort so racer-01..racer-30 are stable across runs
    pmapCandidates.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    palette8x8List.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

    // Match each 512x512 pmap with its best default (non-gold) 8x8 palette
    const pairedPmaps: Array<{ pmap: UnityTexture2DHeader; palette: UnityTexture2DHeader }> = [];
    const unpairedPmaps: UnityTexture2DHeader[] = [];

    for (const pmap of pmapCandidates) {
      const baseLower = pmap.name.replace(/_pmap$/i, '').toLowerCase();
      const matching = palette8x8List
        .filter((p) => p.name.toLowerCase().startsWith(baseLower + '_palette') && !/gold/i.test(p.name))
        .sort((a, b) => scoreDefaultPaletteCandidate(b.name, baseLower) - scoreDefaultPaletteCandidate(a.name, baseLower));
      if (matching.length > 0) {
        pairedPmaps.push({ pmap, palette: matching[0] });
      } else {
        unpairedPmaps.push(pmap);
      }
    }

    // Prioritize pmaps that have a matching 8x8 palette; fill remaining up to 30 if needed
    const fallbackPalette = palette8x8List.find((p) => !/gold/i.test(p.name)) ?? null;
    const selectedRacers: Array<{ pmap: UnityTexture2DHeader; palette: UnityTexture2DHeader | null }> = [
      ...pairedPmaps.slice(0, MAX_RACER_SLOTS),
    ];
    for (const up of unpairedPmaps) {
      if (selectedRacers.length >= MAX_RACER_SLOTS) break;
      selectedRacers.push({ pmap: up, palette: fallbackPalette });
    }

    const sprites: Record<string, PackSpriteMeta> = {};
    const palettes: Record<string, PackPaletteMeta> = {};
    const audio: Record<string, PackAudioMeta> = {};

    let racerSpritesExtracted = 0;
    let racerPalettesExtracted = 0;

    for (let i = 0; i < selectedRacers.length; i++) {
      const slotStr = formatRacerSlot(i + 1);
      const { pmap, palette } = selectedRacers[i];

      const pmapRaw = readTextureRawBytes(fd, dataDir, pmap, streamFdCache);
      const pmapRgba = decodeUnityTextureToRgba(pmapRaw, pmap.width, pmap.height, pmap.textureFormat);
      const pmapPng = encodePngRgba(pmapRgba, pmap.width, pmap.height);
      const spriteRelPath = `sprites/racer-${slotStr}.png`;
      fs.writeFileSync(path.join(outRoot, spriteRelPath), pmapPng);
      sprites[`kart/racer-${slotStr}`] = {
        path: spriteRelPath,
        width: pmap.width,
        height: pmap.height,
        cols: SPRITESHEET_CONFIG.gridCols,
        rows: SPRITESHEET_CONFIG.gridRows,
        angles: SPRITESHEET_CONFIG.angleSlices,
        sourceName: `sharedassets0.assets#${pmap.pathId.toString()}`,
      };
      racerSpritesExtracted++;

      if (palette) {
        const palRaw = readTextureRawBytes(fd, dataDir, palette, streamFdCache);
        const palRgba = decodeUnityTextureToRgba(palRaw, palette.width, palette.height, palette.textureFormat);
        const palPng = encodePngRgba(palRgba, palette.width, palette.height);
        const palRelPath = `palettes/racer-${slotStr}.png`;
        fs.writeFileSync(path.join(outRoot, palRelPath), palPng);
        palettes[`palette/racer-${slotStr}`] = {
          path: palRelPath,
          width: palette.width,
          height: palette.height,
          sourceName: `sharedassets0.assets#${palette.pathId.toString()}`,
        };
        racerPalettesExtracted++;
      }
    }

    // Extract canonical golden palette LUT
    let goldenPaletteExtracted = false;
    const goldenCandidate =
      palette8x8List.find((p) => /_palette-?1gold$/i.test(p.name)) ??
      palette8x8List.find((p) => /gold/i.test(p.name)) ??
      null;

    if (goldenCandidate) {
      const raw = readTextureRawBytes(fd, dataDir, goldenCandidate, streamFdCache);
      const rgba = decodeUnityTextureToRgba(raw, goldenCandidate.width, goldenCandidate.height, goldenCandidate.textureFormat);
      const png = encodePngRgba(rgba, goldenCandidate.width, goldenCandidate.height);
      const relPath = 'palettes/golden.png';
      fs.writeFileSync(path.join(outRoot, relPath), png);
      palettes['palette/golden'] = {
        path: relPath,
        width: goldenCandidate.width,
        height: goldenCandidate.height,
        sourceName: `sharedassets0.assets#${goldenCandidate.pathId.toString()}`,
      };
      goldenPaletteExtracted = true;
    }

    // Extract powerup roulette icon strip (352x32)
    let rouletteStripExtracted = false;
    if (rouletteTex) {
      const raw = readTextureRawBytes(fd, dataDir, rouletteTex, streamFdCache);
      const rgba = decodeUnityTextureToRgba(raw, rouletteTex.width, rouletteTex.height, rouletteTex.textureFormat);
      const png = encodePngRgba(rgba, rouletteTex.width, rouletteTex.height);
      const relPath = 'sprites/roulette-strip.png';
      fs.writeFileSync(path.join(outRoot, relPath), png);
      sprites['hud/roulette-strip'] = {
        path: relPath,
        width: rouletteTex.width,
        height: rouletteTex.height,
        cols: SPRITESHEET_CONFIG.rouletteItemCount,
        rows: 1,
        sourceName: `sharedassets0.assets#${rouletteTex.pathId.toString()}`,
      };
      rouletteStripExtracted = true;
    }

    // Scan AudioClip metadata & extract browser-playable clips or mark FMOD/FSB5 cleanly as fallback: true
    let audioExtractedCount = 0;
    let audioFallbackCount = 0;
    let audioIndex = 0;

    for (const clip of audioClips) {
      if (!clip) continue;
      let magicInfo: { format: string; ext: string | null; browserPlayable: boolean } = {
        format: 'fsb5',
        ext: null,
        browserPlayable: false,
      };
      let clipBytes: Buffer | null = null;

      if (clip.resourceSource && clip.resourceSize > 0) {
        const resFile = path.join(dataDir, path.basename(clip.resourceSource));
        if (fs.existsSync(resFile)) {
          let rfd = streamFdCache.get(resFile);
          if (rfd === undefined) {
            rfd = fs.openSync(resFile, 'r');
            streamFdCache.set(resFile, rfd);
          }
          const headProbe = Buffer.alloc(4);
          fs.readSync(rfd, headProbe, 0, 4, clip.resourceOffset);
          magicInfo = detectAudioMagic(headProbe);
          if (magicInfo.browserPlayable && magicInfo.ext) {
            clipBytes = Buffer.allocUnsafe(clip.resourceSize);
            fs.readSync(rfd, clipBytes, 0, clip.resourceSize, clip.resourceOffset);
          }
        }
      }

      if (magicInfo.browserPlayable && clipBytes && magicInfo.ext) {
        audioIndex++;
        fs.mkdirSync(audioDir, { recursive: true });
        const key = `sfx/clip-${String(audioIndex).padStart(3, '0')}`;
        const relPath = `audio/clip-${String(audioIndex).padStart(3, '0')}.${magicInfo.ext}`;
        fs.writeFileSync(path.join(outRoot, relPath), clipBytes);
        audio[key] = {
          path: relPath,
          format: magicInfo.format,
          fallback: false,
          sourceName: `sharedassets0.assets#${clip.pathId.toString()}`,
        };
        audioExtractedCount++;
      } else {
        audioFallbackCount++;
        if (audioIndex < MAX_AUDIO_INDEX_ENTRIES) {
          audioIndex++;
          const key = `sfx/clip-${String(audioIndex).padStart(3, '0')}`;
          audio[key] = {
            path: '',
            format: magicInfo.format,
            fallback: true,
            sourceName: `sharedassets0.assets#${clip.pathId.toString()}`,
          };
        }
      }
    }

    const manifest: PackManifest = {
      version: 1,
      mode: 'custom',
      generatedAt: new Date().toISOString(),
      sprites,
      palettes,
      audio,
    };

    const manifestPath = path.join(outRoot, 'manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    console.log(
      `[extract] Extracted ${racerSpritesExtracted} racer sprites (512x512), ${racerPalettesExtracted} racer palettes (8x8), golden=${goldenPaletteExtracted}, roulette=${rouletteStripExtracted}, audioScanned=${audioClips.length} (playable=${audioExtractedCount}, fsb5Fallback=${audioFallbackCount})`
    );
    console.log(`[extract] Wrote ${path.relative(process.cwd(), manifestPath)}`);

    return {
      skipped: false,
      racerSpritesExtracted,
      racerPalettesExtracted,
      goldenPaletteExtracted,
      rouletteStripExtracted,
      audioClipsScanned: audioClips.length,
      audioExtractedCount,
      audioFallbackCount,
      manifestPath,
    };
  } finally {
    fs.closeSync(fd);
    for (const sfd of streamFdCache.values()) {
      fs.closeSync(sfd);
    }
  }
}

function isExecutedDirectly(): boolean {
  const currentFile = path.resolve(fileURLToPath(import.meta.url)).toLowerCase();
  const entryArg = process.argv[1] ? path.resolve(process.argv[1]).toLowerCase() : '';
  return currentFile === entryArg;
}

if (isExecutedDirectly()) {
  extractCustomPack();
}
