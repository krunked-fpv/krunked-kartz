import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AI_RUBBERBAND_CONFIG,
  BOOST_CONFIG,
  CAMERA_CONFIG,
  CUP_POINTS,
  DEFAULT_LAPS,
  DRIFT_CONFIG,
  GEARBOX_CURVE,
  GOLDEN_BOOST_LIFE_SEC,
  GRAVITY,
  GROUND_TYPE_COUNT,
  GroundType,
  HANDLING_CONFIG,
  MAX_KARTS,
  POSITION_ITEM_POOLS,
  POWERUP_IDS,
  SIM_HZ,
  SLIPSTREAM_CONFIG,
  SPEED_CLASSES,
  SPRITESHEET_CONFIG,
  STAR_TURN_MULTIPLIERS,
  TRICK_CONFIG,
  type PowerupId,
} from '../src/contracts/index.js';

export const DEFAULT_STEAM_INSTALL_DIR = '';

export const UNITY_CLASS_IDS = {
  TimeManager: 5,
  Texture2D: 28,
  PhysicsManager: 55,
  AudioClip: 83,
  MonoBehaviour: 114,
  MonoScript: 115,
  BuildSettings: 141,
} as const;

export const UNITY_TEXTURE_FORMAT_NAMES: Record<number, string> = {
  1: 'Alpha8',
  2: 'ARGB4444',
  3: 'RGB24',
  4: 'RGBA32',
  5: 'ARGB32',
  7: 'RGB565',
  10: 'DXT1',
  12: 'DXT5',
  13: 'RGBA4444',
  14: 'BGRA32',
  25: 'BC7',
};

export interface UnitySerializedType {
  classId: number;
  isStrippedType: boolean;
  scriptTypeIndex: number;
}

export interface UnityObjectEntry {
  pathId: bigint;
  offset: number;
  byteSize: number;
  typeIndex: number;
  classId: number;
}

export interface UnityAssetsFileHeader {
  filePath: string;
  metadataSize: number;
  fileSize: number;
  formatVersion: number;
  dataOffset: number;
  endianness: number;
  unityVersion: string;
  targetPlatform: number;
  enableTypeTree: boolean;
  types: UnitySerializedType[];
  objects: UnityObjectEntry[];
}

export interface UnityTexture2DHeader {
  pathId: bigint;
  objectOffset: number;
  objectByteSize: number;
  name: string;
  width: number;
  height: number;
  completeImageSize: number;
  textureFormat: number;
  mipCount: number;
  isReadable: boolean;
  imageCount: number;
  textureDimension: number;
  imageDataSize: number;
  imageDataOffsetInObject: number;
  streamOffset: number;
  streamSize: number;
  streamPath: string;
}

export interface UnityAudioClipHeader {
  pathId: bigint;
  name: string;
  loadType: number;
  channels: number;
  frequency: number;
  bitsPerSample: number;
  lengthSec: number;
  isTrackerFormat: boolean;
  subsoundIndex: number;
  compressionFormat: number;
  resourceSource: string;
  resourceOffset: number;
  resourceSize: number;
}

export type ProvenanceTag = 'extracted' | 'measured';

export interface ArchiveInspectionSummary {
  fileName: string;
  present: boolean;
  fileSizeBytes: number;
  formatVersion: number | null;
  unityVersion: string | null;
  typeCount: number;
  objectCount: number;
  texture2DCount: number;
  audioClipCount: number;
  monoBehaviourCount: number;
}

export interface OracleDocument {
  schemaVersion: number;
  generatedAt: string;
  steamPresent: boolean;
  dataDirPresent: boolean;
  unityVersion: string | null;
  serializedFormatVersion: number | null;
  targetPlatform: number | null;
  binaryInspection: {
    levelFileCount: number;
    sharedAssetsFileCount: number;
    resSFileCount: number;
    resourceFileCount: number;
    archives: Record<string, ArchiveInspectionSummary>;
    scenes: {
      buildSettingsCount: number;
      categories: {
        menusAndUi: number;
        raceTracks: number;
        battleArenas: number;
        other: number;
      };
    };
    textures: {
      sharedAssets0Total: number;
      resourcesAssetsTotal: number;
      pmapTotal: number;
      pmap512Count: number;
      paletteTotal: number;
      palette8x8Count: number;
      paletteGoldenCount: number;
      rouletteFound: boolean;
      rouletteDimensions: { width: number; height: number; format: string } | null;
      pmapFormatCounts: Record<string, number>;
      paletteFormatCounts: Record<string, number>;
    };
    audio: {
      sharedAssets0Total: number;
      compressionFormatCounts: Record<string, number>;
      resourceContainerMagic: string | null;
    };
  };
  groundTruth: {
    simulationTiming: {
      provenance: ProvenanceTag;
      simHz: number;
      fixedTimestepSec: number;
      maxAllowedTimestepSec: number | null;
      timeScale: number | null;
      gravityY: number;
      maxKarts: number;
      defaultLaps: number;
    };
    speedClasses: {
      provenance: ProvenanceTag;
      count: number;
      speedMultipliers: number[];
      simConfig: {
        provenance: ProvenanceTag;
        classes: typeof SPEED_CLASSES;
      };
    };
    gearboxCurve: {
      provenance: ProvenanceTag;
      gearCount: number;
      gears: typeof GEARBOX_CURVE;
    };
    handling: {
      provenance: ProvenanceTag;
      config: {
        turningSidewaysForce: number;
        steeringMultiplier2022: number;
      };
      simConfig: {
        provenance: ProvenanceTag;
        starTurnMultipliers: typeof STAR_TURN_MULTIPLIERS;
        config: typeof HANDLING_CONFIG;
      };
    };
    drift: {
      provenance: ProvenanceTag;
      retailDriftBoostTimerGoalSec: number | null;
      simConfig: {
        provenance: ProvenanceTag;
        config: typeof DRIFT_CONFIG;
      };
    };
    boostBalance: {
      provenance: ProvenanceTag;
      retailSuperGoldenLifeSec: number | null;
      retailTurboPadTierCounts: Record<string, number>;
      simConfig: {
        provenance: ProvenanceTag;
        boost3IsTier3NotGolden: boolean;
        goldenTrigger: 'goldenShroomGoal';
        ringGrantsPerPickupBoost: boolean;
        ringGoalGrantsTier1Boost: boolean;
        goldenBoostLifeSec: number;
        boostConfig: typeof BOOST_CONFIG;
        trickConfig: typeof TRICK_CONFIG;
      };
    };
    slipstream: {
      provenance: ProvenanceTag;
      config: typeof SLIPSTREAM_CONFIG;
    };
    groundSurfaces: {
      provenance: ProvenanceTag;
      count: number;
      enumMap: typeof GroundType;
    };
    powerups: {
      provenance: ProvenanceTag;
      count: number;
      ids: typeof POWERUP_IDS;
      poolCount: number;
      positionPools: typeof POSITION_ITEM_POOLS;
    };
    aiRubberband: {
      provenance: ProvenanceTag;
      config: {
        turningSidewaysForce: readonly number[];
        elastic25cc: readonly number[];
        elastic50cc: readonly number[];
        elastic100cc: readonly number[];
        elastic150cc: readonly number[];
        ultraElastic: readonly number[];
        catchupMultiplier: readonly number[];
      };
      simConfig: {
        provenance: ProvenanceTag;
        speedClassElasticScale: typeof AI_RUBBERBAND_CONFIG.speedClassElasticScale;
        superCatchupMultiplier: number;
        aheadOfHumanEaseMultiplier: number;
        elasticSpeedToMoveScale: number;
        cpuEngineSpeedMultiplier: typeof AI_RUBBERBAND_CONFIG.cpuEngineSpeedMultiplier;
      };
    };
    cupScoring: {
      provenance: ProvenanceTag;
      points: typeof CUP_POINTS;
    };
    camera: {
      provenance: ProvenanceTag;
      config: typeof CAMERA_CONFIG;
    };
    spritesheet: {
      provenance: ProvenanceTag;
      extractedDimensions: {
        pmap512Count: number;
        palette8x8Count: number;
        rouletteDimensions: { width: number; height: number; format: string } | null;
      };
      simConfig: {
        provenance: ProvenanceTag;
        config: typeof SPRITESHEET_CONFIG;
      };
    };
  };
}

export function resolveSteamDataDir(): { steamDir: string; dataDir: string; steamPresent: boolean; dataDirPresent: boolean } {
  const steamDir = process.env.KRUNKED_STEAM_DIR?.trim() || DEFAULT_STEAM_INSTALL_DIR;
  const steamPresent = steamDir.length > 0 && fs.existsSync(steamDir);
  let dataDir = process.env.KRUNKED_STEAM_DATA_DIR?.trim() || '';
  if (!dataDir && steamPresent) {
    if (fs.existsSync(path.join(steamDir, 'globalgamemanagers'))) {
      dataDir = steamDir;
    } else {
      try {
        const entries = fs.readdirSync(steamDir, { withFileTypes: true });
        const found = entries.find((e) => e.isDirectory() && e.name.endsWith('_Data'));
        if (found) {
          dataDir = path.join(steamDir, found.name);
        }
      } catch {
        dataDir = '';
      }
    }
  }
  const dataDirPresent = steamPresent && dataDir.length > 0 && fs.existsSync(dataDir);
  return { steamDir, dataDir, steamPresent, dataDirPresent };
}

export function align4(offset: number): number {
  return (offset + 3) & ~3;
}

export function readUnityAlignedString(buf: Buffer, offset: number): { value: string; nextOffset: number } {
  if (offset + 4 > buf.length) {
    return { value: '', nextOffset: buf.length };
  }
  const len = buf.readInt32LE(offset);
  const start = offset + 4;
  if (len < 0 || start + len > buf.length) {
    return { value: '', nextOffset: buf.length };
  }
  const value = buf.toString('utf8', start, start + len);
  return { value, nextOffset: align4(start + len) };
}

export function readObjectSlice(fd: number, obj: UnityObjectEntry, maxBytes = obj.byteSize): Buffer {
  const len = Math.max(0, Math.min(obj.byteSize, maxBytes));
  const buf = Buffer.allocUnsafe(len);
  const bytesRead = fs.readSync(fd, buf, 0, len, obj.offset);
  return bytesRead === len ? buf : buf.subarray(0, bytesRead);
}

/**
 * Strict read-only Unity 2017 (format v17) `.assets` / serialized file header parser.
 */
export function parseUnityAssetsHeader(filePath: string): { fd: number; header: UnityAssetsFileHeader } {
  const fd = fs.openSync(filePath, 'r');
  try {
    const head = Buffer.alloc(20);
    const readHead = fs.readSync(fd, head, 0, 20, 0);
    if (readHead < 20) {
      throw new Error(`File too small for Unity serialized header: ${filePath}`);
    }

    const metadataSize = head.readUInt32BE(0);
    const fileSize = head.readUInt32BE(4);
    const formatVersion = head.readUInt32BE(8);
    const dataOffset = head.readUInt32BE(12);
    const endianness = head[16];

    if (formatVersion < 15 || formatVersion > 22) {
      throw new Error(`Unsupported Unity serialized format version ${formatVersion} in ${path.basename(filePath)}`);
    }

    const metaBuf = Buffer.alloc(metadataSize + 20);
    fs.readSync(fd, metaBuf, 0, metaBuf.length, 0);

    let pos = 20;
    const nulIdx = metaBuf.indexOf(0, pos);
    if (nulIdx < 0) {
      throw new Error(`Malformed Unity version string in ${path.basename(filePath)}`);
    }
    const unityVersion = metaBuf.toString('ascii', pos, nulIdx);
    pos = nulIdx + 1;

    const targetPlatform = metaBuf.readInt32LE(pos);
    pos += 4;
    const enableTypeTree = metaBuf[pos++] !== 0;
    const typeCount = metaBuf.readInt32LE(pos);
    pos += 4;

    const types: UnitySerializedType[] = [];
    for (let i = 0; i < typeCount; i++) {
      const classId = metaBuf.readInt32LE(pos);
      pos += 4;
      const isStrippedType = metaBuf[pos++] !== 0;
      const scriptTypeIndex = metaBuf.readInt16LE(pos);
      pos += 2;
      if (classId === UNITY_CLASS_IDS.MonoBehaviour) {
        pos += 16; // m_ScriptID hash
      }
      pos += 16; // m_OldTypeHash
      if (enableTypeTree) {
        const nodeCount = metaBuf.readInt32LE(pos);
        const stringBufSize = metaBuf.readInt32LE(pos + 4);
        pos += 8 + nodeCount * 24 + stringBufSize;
      }
      types.push({ classId, isStrippedType, scriptTypeIndex });
    }

    const objectCount = metaBuf.readInt32LE(pos);
    pos += 4;

    const objects: UnityObjectEntry[] = [];
    for (let i = 0; i < objectCount; i++) {
      pos = align4(pos);
      const pathId = metaBuf.readBigInt64LE(pos);
      pos += 8;
      const byteStart = metaBuf.readUInt32LE(pos);
      pos += 4;
      const byteSize = metaBuf.readUInt32LE(pos);
      pos += 4;
      const typeIndex = metaBuf.readInt32LE(pos);
      pos += 4;
      const classId = types[typeIndex]?.classId ?? -1;
      objects.push({
        pathId,
        offset: dataOffset + byteStart,
        byteSize,
        typeIndex,
        classId,
      });
    }

    return {
      fd,
      header: {
        filePath,
        metadataSize,
        fileSize,
        formatVersion,
        dataOffset,
        endianness,
        unityVersion,
        targetPlatform,
        enableTypeTree,
        types,
        objects,
      },
    };
  } catch (err) {
    fs.closeSync(fd);
    throw err;
  }
}

/**
 * Parse Unity 2017.4 Texture2D object header (metadata + optional m_StreamData).
 */
export function parseTexture2DHeader(fd: number, obj: UnityObjectEntry): UnityTexture2DHeader | null {
  const probeSize = Math.min(obj.byteSize, 512);
  const headBuf = readObjectSlice(fd, obj, probeSize);
  const nameRead = readUnityAlignedString(headBuf, 0);
  let pos = nameRead.nextOffset;

  // m_ForcedFallbackFormat(4) + m_DownscaleFallback(1+3pad) + width(4) + height(4) + completeImageSize(4)
  // + textureFormat(4) + mipCount(4) + isReadable(1+3pad) + imageCount(4) + textureDimension(4)
  // + GLTextureSettings(24) + lightmapFormat(4) + colorSpace(4) + imageDataSize(4) = 76 bytes
  if (pos + 76 > headBuf.length) {
    return null;
  }

  pos += 4; // m_ForcedFallbackFormat
  pos += 4; // m_DownscaleFallback (bool + 3 pad)
  const width = headBuf.readInt32LE(pos);
  pos += 4;
  const height = headBuf.readInt32LE(pos);
  pos += 4;
  const completeImageSize = headBuf.readInt32LE(pos);
  pos += 4;
  const textureFormat = headBuf.readInt32LE(pos);
  pos += 4;
  const mipCount = headBuf.readInt32LE(pos);
  pos += 4;
  const isReadable = headBuf[pos] !== 0;
  pos += 4; // bool + 3 pad
  const imageCount = headBuf.readInt32LE(pos);
  pos += 4;
  const textureDimension = headBuf.readInt32LE(pos);
  pos += 4;
  pos += 24; // GLTextureSettings (filterMode, aniso, mipBias, wrapU, wrapV, wrapW)
  pos += 4; // m_LightmapFormat
  pos += 4; // m_ColorSpace
  const imageDataSize = headBuf.readInt32LE(pos);
  pos += 4;
  const imageDataOffsetInObject = pos;

  let streamOffset = 0;
  let streamSize = 0;
  let streamPath = '';
  const streamMetaOffset = align4(imageDataOffsetInObject + imageDataSize);
  if (streamMetaOffset + 12 <= obj.byteSize) {
    let tailBuf: Buffer;
    let tailPos: number;
    if (streamMetaOffset + 128 <= headBuf.length) {
      tailBuf = headBuf;
      tailPos = streamMetaOffset;
    } else {
      const rem = obj.byteSize - streamMetaOffset;
      tailBuf = Buffer.allocUnsafe(rem);
      fs.readSync(fd, tailBuf, 0, rem, obj.offset + streamMetaOffset);
      tailPos = 0;
    }
    if (tailPos + 12 <= tailBuf.length) {
      streamOffset = tailBuf.readUInt32LE(tailPos);
      streamSize = tailBuf.readUInt32LE(tailPos + 4);
      streamPath = readUnityAlignedString(tailBuf, tailPos + 8).value;
    }
  }

  return {
    pathId: obj.pathId,
    objectOffset: obj.offset,
    objectByteSize: obj.byteSize,
    name: nameRead.value,
    width,
    height,
    completeImageSize,
    textureFormat,
    mipCount,
    isReadable,
    imageCount,
    textureDimension,
    imageDataSize,
    imageDataOffsetInObject,
    streamOffset,
    streamSize,
    streamPath,
  };
}

/**
 * Parse Unity 2017.4 AudioClip object header.
 */
export function parseAudioClipHeader(fd: number, obj: UnityObjectEntry): UnityAudioClipHeader | null {
  const buf = readObjectSlice(fd, obj, Math.min(obj.byteSize, 512));
  const nameRead = readUnityAlignedString(buf, 0);
  let pos = nameRead.nextOffset;

  if (pos + 36 > buf.length) {
    return null;
  }

  const loadType = buf.readInt32LE(pos);
  pos += 4;
  const channels = buf.readInt32LE(pos);
  pos += 4;
  const frequency = buf.readInt32LE(pos);
  pos += 4;
  const bitsPerSample = buf.readInt32LE(pos);
  pos += 4;
  const lengthSec = buf.readFloatLE(pos);
  pos += 4;
  const isTrackerFormat = buf[pos] !== 0;
  pos = align4(pos + 1);
  const subsoundIndex = buf.readInt32LE(pos);
  pos += 4;
  // preloadAudioData(1) + loadInBackground(1) + legacy3D(1) + pad(1)
  pos = align4(pos + 3);

  const srcRead = readUnityAlignedString(buf, pos);
  pos = srcRead.nextOffset;

  let resourceOffset = 0;
  let resourceSize = 0;
  let compressionFormat = -1;
  if (pos + 20 <= buf.length) {
    resourceOffset = Number(buf.readBigUInt64LE(pos));
    pos += 8;
    resourceSize = Number(buf.readBigUInt64LE(pos));
    pos += 8;
    compressionFormat = buf.readInt32LE(pos);
  }

  return {
    pathId: obj.pathId,
    name: nameRead.value,
    loadType,
    channels,
    frequency,
    bitsPerSample,
    lengthSec,
    isTrackerFormat,
    subsoundIndex,
    compressionFormat,
    resourceSource: srcRead.value,
    resourceOffset,
    resourceSize,
  };
}

function summarizeArchive(dataDir: string, fileName: string): {
  summary: ArchiveInspectionSummary;
  fd?: number;
  header?: UnityAssetsFileHeader;
} {
  const fullPath = path.join(dataDir, fileName);
  if (!fs.existsSync(fullPath)) {
    return {
      summary: {
        fileName,
        present: false,
        fileSizeBytes: 0,
        formatVersion: null,
        unityVersion: null,
        typeCount: 0,
        objectCount: 0,
        texture2DCount: 0,
        audioClipCount: 0,
        monoBehaviourCount: 0,
      },
    };
  }
  const stat = fs.statSync(fullPath);
  const parsed = parseUnityAssetsHeader(fullPath);
  let texture2DCount = 0;
  let audioClipCount = 0;
  let monoBehaviourCount = 0;
  for (const obj of parsed.header.objects) {
    if (obj.classId === UNITY_CLASS_IDS.Texture2D) texture2DCount++;
    else if (obj.classId === UNITY_CLASS_IDS.AudioClip) audioClipCount++;
    else if (obj.classId === UNITY_CLASS_IDS.MonoBehaviour) monoBehaviourCount++;
  }
  return {
    summary: {
      fileName,
      present: true,
      fileSizeBytes: stat.size,
      formatVersion: parsed.header.formatVersion,
      unityVersion: parsed.header.unityVersion,
      typeCount: parsed.header.types.length,
      objectCount: parsed.header.objects.length,
      texture2DCount,
      audioClipCount,
      monoBehaviourCount,
    },
    fd: parsed.fd,
    header: parsed.header,
  };
}

function classifyScenePath(scenePath: string): 'menusAndUi' | 'raceTracks' | 'battleArenas' | 'other' {
  const lower = scenePath.toLowerCase();
  if (lower.includes('battle')) return 'battleArenas';
  if (
    lower.includes('menu') ||
    lower.includes('loader') ||
    lower.includes('devscreen') ||
    lower.includes('podium') ||
    lower.includes('trophy') ||
    lower.includes('controlmapper')
  ) {
    return 'menusAndUi';
  }
  if (lower.includes('track') || lower.includes('cup') || lower.includes('course') || lower.includes('stage') || lower.includes('race') || lower.includes('circuit')) {
    return 'raceTracks';
  }
  return 'other';
}

export function buildOracleDocument(): OracleDocument {
  const { dataDir, steamPresent, dataDirPresent } = resolveSteamDataDir();

  let unityVersion: string | null = null;
  let serializedFormatVersion: number | null = null;
  let targetPlatform: number | null = null;

  let levelFileCount = 0;
  let sharedAssetsFileCount = 0;
  let resSFileCount = 0;
  let resourceFileCount = 0;

  let buildSettingsCount = 0;
  const sceneCategories = { menusAndUi: 0, raceTracks: 0, battleArenas: 0, other: 0 };

  let extractedFixedTimestep: number | null = null;
  let extractedMaxAllowedTimestep: number | null = null;
  let extractedTimeScale: number | null = null;
  let extractedGravityY: number | null = null;

  let extractedSpeedMultipliers: number[] | null = null;
  let extractedTurningSidewaysForce: number | null = null;
  let extractedSteeringMult2022: number | null = null;
  let extractedDriftGoalSec: number | null = null;
  let extractedSuperGoldenLifeSec: number | null = null;
  let extractedPowerupPools: PowerupId[][] | null = null;
  let extractedCpuElastic: {
    turningSidewaysForce: number[];
    elastic25cc: number[];
    elastic50cc: number[];
    elastic100cc: number[];
    elastic150cc: number[];
    ultraElastic: number[];
    catchupMultiplier: number[];
  } | null = null;
  const extractedTurboPadCounts: Record<string, number> = {};

  let pmapTotal = 0;
  let pmap512Count = 0;
  let paletteTotal = 0;
  let palette8x8Count = 0;
  let paletteGoldenCount = 0;
  let rouletteFound = false;
  let rouletteDimensions: { width: number; height: number; format: string } | null = null;
  const pmapFormatCounts: Record<string, number> = {};
  const paletteFormatCounts: Record<string, number> = {};

  let sharedAssets0AudioTotal = 0;
  const compressionFormatCounts: Record<string, number> = {};
  let resourceContainerMagic: string | null = null;

  const archives: Record<string, ArchiveInspectionSummary> = {};
  const archiveNames: Array<[string, string]> = [
    ['globalgamemanagers', 'globalgamemanagers'],
    ['globalgamemanagersAssets', 'globalgamemanagers.assets'],
    ['level0', 'level0'],
    ['sharedassets0', 'sharedassets0.assets'],
    ['resources', 'resources.assets'],
  ];

  if (dataDirPresent) {
    const entries = fs.readdirSync(dataDir);
    for (const entry of entries) {
      if (/^level\d+$/.test(entry)) levelFileCount++;
      else if (/^sharedassets\d+\.assets$/.test(entry)) sharedAssetsFileCount++;
      if (entry.endsWith('.resS')) resSFileCount++;
      if (entry.endsWith('.resource')) resourceFileCount++;
    }

    for (const [key, fileName] of archiveNames) {
      const inspected = summarizeArchive(dataDir, fileName);
      archives[key] = inspected.summary;

      if (inspected.header && inspected.fd !== undefined) {
        try {
          if (!unityVersion) unityVersion = inspected.header.unityVersion;
          if (serializedFormatVersion === null) serializedFormatVersion = inspected.header.formatVersion;
          if (targetPlatform === null) targetPlatform = inspected.header.targetPlatform;

          if (fileName === 'globalgamemanagers') {
            const tmObj = inspected.header.objects.find((o) => o.classId === UNITY_CLASS_IDS.TimeManager);
            if (tmObj && tmObj.byteSize >= 12) {
              const b = readObjectSlice(inspected.fd, tmObj, 12);
              extractedFixedTimestep = Number(b.readFloatLE(0).toFixed(6));
              extractedMaxAllowedTimestep = Number(b.readFloatLE(4).toFixed(6));
              extractedTimeScale = Number(b.readFloatLE(8).toFixed(4));
            }
            const pmObj = inspected.header.objects.find((o) => o.classId === UNITY_CLASS_IDS.PhysicsManager);
            if (pmObj && pmObj.byteSize >= 12) {
              const b = readObjectSlice(inspected.fd, pmObj, 12);
              extractedGravityY = Number(b.readFloatLE(4).toFixed(4));
            }
            const bsObj = inspected.header.objects.find((o) => o.classId === UNITY_CLASS_IDS.BuildSettings);
            if (bsObj) {
              const b = readObjectSlice(inspected.fd, bsObj);
              const count = b.readInt32LE(0);
              buildSettingsCount = count;
              let pos = 4;
              for (let i = 0; i < count; i++) {
                const s = readUnityAlignedString(b, pos);
                pos = s.nextOffset;
                const cat = classifyScenePath(s.value);
                sceneCategories[cat]++;
              }
            }
          }

          if (fileName === 'sharedassets0.assets') {
            for (const obj of inspected.header.objects) {
              if (obj.classId === UNITY_CLASS_IDS.Texture2D) {
                const tex = parseTexture2DHeader(inspected.fd, obj);
                if (!tex) continue;
                const fmtLabel = UNITY_TEXTURE_FORMAT_NAMES[tex.textureFormat] ?? `fmt${tex.textureFormat}`;

                if (/_pmap$/i.test(tex.name)) {
                  pmapTotal++;
                  if (tex.width === SPRITESHEET_CONFIG.sheetWidth && tex.height === SPRITESHEET_CONFIG.sheetHeight) {
                    pmap512Count++;
                  }
                  const fk = `${tex.width}x${tex.height}:${fmtLabel}`;
                  pmapFormatCounts[fk] = (pmapFormatCounts[fk] ?? 0) + 1;
                } else if (/palette/i.test(tex.name)) {
                  paletteTotal++;
                  if (tex.width === SPRITESHEET_CONFIG.lutSize && tex.height === SPRITESHEET_CONFIG.lutSize) {
                    palette8x8Count++;
                  }
                  if (/gold/i.test(tex.name)) {
                    paletteGoldenCount++;
                  }
                  const fk = `${tex.width}x${tex.height}:${fmtLabel}`;
                  paletteFormatCounts[fk] = (paletteFormatCounts[fk] ?? 0) + 1;
                }

                if (tex.name === 'powerupIconsItemSelectRoulette2024-11_items') {
                  rouletteFound = true;
                  rouletteDimensions = { width: tex.width, height: tex.height, format: fmtLabel };
                }
              } else if (obj.classId === UNITY_CLASS_IDS.AudioClip) {
                sharedAssets0AudioTotal++;
                const clip = parseAudioClipHeader(inspected.fd, obj);
                if (clip) {
                  const ck = `format_${clip.compressionFormat}`;
                  compressionFormatCounts[ck] = (compressionFormatCounts[ck] ?? 0) + 1;
                }
              }
            }

            const resPath = path.join(dataDir, 'sharedassets0.resource');
            if (fs.existsSync(resPath)) {
              const rfd = fs.openSync(resPath, 'r');
              try {
                const magicBuf = Buffer.alloc(4);
                fs.readSync(rfd, magicBuf, 0, 4, 0);
                resourceContainerMagic = magicBuf.toString('ascii').replace(/[^\x20-\x7E]/g, '');
              } finally {
                fs.closeSync(rfd);
              }
            }
          }
        } finally {
          fs.closeSync(inspected.fd);
        }
      }
    }

    // Extract serialized MonoBehaviour simulation tables from globalgamemanagers.assets + level0/level5..35
    const scriptNameByPathId = new Map<bigint, string>();
    const ggmaPath = path.join(dataDir, 'globalgamemanagers.assets');
    if (fs.existsSync(ggmaPath)) {
      const parsed = parseUnityAssetsHeader(ggmaPath);
      try {
        for (const obj of parsed.header.objects) {
          if (obj.classId === UNITY_CLASS_IDS.MonoScript) {
            const b = readObjectSlice(parsed.fd, obj, Math.min(obj.byteSize, 256));
            scriptNameByPathId.set(obj.pathId, readUnityAlignedString(b, 0).value);
          }
        }
      } finally {
        fs.closeSync(parsed.fd);
      }
    }

    const inspectMonoLevel = (lvlName: string): void => {
      const lvlPath = path.join(dataDir, lvlName);
      if (!fs.existsSync(lvlPath)) return;
      const parsed = parseUnityAssetsHeader(lvlPath);
      try {
        for (const obj of parsed.header.objects) {
          if (obj.classId !== UNITY_CLASS_IDS.MonoBehaviour || obj.byteSize < 28) continue;
          const head = readObjectSlice(parsed.fd, obj, 28);
          const scriptName = scriptNameByPathId.get(head.readBigInt64LE(20));
          if (!scriptName) continue;

          if (scriptName === 'PowerupsManager' && !extractedPowerupPools) {
            const b = readObjectSlice(parsed.fd, obj);
            const mName = readUnityAlignedString(b, 28);
            let pos = mName.nextOffset + 4; // skip playerId
            if (pos + 4 <= b.length) {
              const poolsLen = b.readInt32LE(pos);
              pos += 4;
              if (poolsLen === 8) {
                const pools: PowerupId[][] = [];
                let ok = true;
                for (let p = 0; p < poolsLen; p++) {
                  if (pos + 4 > b.length) { ok = false; break; }
                  const listLen = b.readInt32LE(pos);
                  pos += 4;
                  if (listLen < 0 || listLen > 32 || pos + listLen * 4 > b.length) { ok = false; break; }
                  const mapped: PowerupId[] = [];
                  for (let j = 0; j < listLen; j++) {
                    const idx = b.readInt32LE(pos);
                    pos += 4;
                    const slug = POWERUP_IDS[idx];
                    if (!slug) { ok = false; break; }
                    mapped.push(slug);
                  }
                  if (!ok) break;
                  pools.push(mapped);
                }
                if (ok && pools.length === 8) {
                  extractedPowerupPools = pools;
                }
              }
            }
          } else if (scriptName === 'carController' && !extractedSpeedMultipliers) {
            const b = readObjectSlice(parsed.fd, obj);
            for (let off = 28; off + 32 <= b.length; off += 4) {
              if (!extractedSpeedMultipliers && b.readInt32LE(off) === 4) {
                const v0 = b.readFloatLE(off + 4);
                const v1 = b.readFloatLE(off + 8);
                const v2 = b.readFloatLE(off + 12);
                const v3 = b.readFloatLE(off + 16);
                if (Math.abs(v0 - 0.12) < 0.01 && Math.abs(v1 - 0.13) < 0.01) {
                  extractedSpeedMultipliers = [v0, v1, v2, v3].map((x) => Number(x.toFixed(4)));
                }
              }
              if (extractedTurningSidewaysForce === null) {
                const a = b.readFloatLE(off);
                const c = b.readFloatLE(off + 8);
                if (Math.abs(a - 0.55) < 0.001 && Math.abs(c - 1.5) < 0.001) {
                  extractedTurningSidewaysForce = Number(a.toFixed(4));
                  extractedSteeringMult2022 = Number(c.toFixed(4));
                }
              }
              if (extractedDriftGoalSec === null && off + 28 <= b.length) {
                const slipM = b.readFloatLE(off);
                const goal = b.readFloatLE(off + 24);
                if (Math.abs(slipM - 0.25) < 0.001 && Math.abs(goal - 3.0) < 0.01) {
                  extractedDriftGoalSec = Number(goal.toFixed(2));
                }
              }
              if (extractedSuperGoldenLifeSec === null && off + 16 <= b.length) {
                const f = b.readFloatLE(off);
                if (
                  Math.abs(f - 15.0) < 0.001 &&
                  b.readInt32LE(off - 4) === 0 &&
                  b.readInt32LE(off + 4) === 0 &&
                  b.readInt32LE(off + 8) >= 0 &&
                  b.readInt32LE(off + 8) <= 30
                ) {
                  extractedSuperGoldenLifeSec = Number(f.toFixed(2));
                }
              }
            }
          } else if (scriptName === 'CPUKartFollowSpline' && !extractedCpuElastic) {
            const b = readObjectSlice(parsed.fd, obj);
            const found8: number[][] = [];
            let catchup4: number[] | null = null;
            for (let off = 28; off + 36 <= b.length; off += 4) {
              const len = b.readInt32LE(off);
              if (len === 8) {
                const vals: number[] = [];
                let ok = true;
                for (let j = 0; j < 8; j++) {
                  const v = b.readFloatLE(off + 4 + j * 4);
                  if (!Number.isFinite(v) || Math.abs(v) > 50) { ok = false; break; }
                  vals.push(Number(v.toFixed(4)));
                }
                if (ok && (vals[0] === 21 || (vals[0] === 0 && vals[1] > 0.1 && vals[1] < 1.0))) {
                  found8.push(vals);
                }
              } else if (len === 4 && !catchup4) {
                const vals = [0, 1, 2, 3].map((j) => Number(b.readFloatLE(off + 4 + j * 4).toFixed(4)));
                if (Math.abs(vals[0] - 4.0) < 0.01 && Math.abs(vals[3] - 3.1) < 0.01) {
                  catchup4 = vals;
                }
              }
            }
            const tsf = found8.find((a) => a[0] === 21);
            const ultra = found8.find((a) => a[0] === 0 && Math.abs(a[1] - 0.7) < 0.01);
            const e25Matches = found8.filter((a) => a[0] === 0 && Math.abs(a[1] - 0.25) < 0.01);
            const e25 = e25Matches[0];
            const e50 = e25Matches[1] ?? e25;
            const e100 = found8.find((a) => a[0] === 0 && Math.abs(a[1] - 0.35) < 0.01);
            const e150 = found8.find((a) => a[0] === 0 && Math.abs(a[1] - 0.55) < 0.01);
            if (tsf && ultra && e25 && e50 && e100 && e150 && catchup4) {
              extractedCpuElastic = {
                turningSidewaysForce: tsf,
                elastic25cc: e25,
                elastic50cc: e50,
                elastic100cc: e100,
                elastic150cc: e150,
                ultraElastic: ultra,
                catchupMultiplier: catchup4,
              };
            }
          } else if (scriptName === 'turboPadTrigger' && obj.byteSize >= 36) {
            const b = readObjectSlice(parsed.fd, obj, Math.min(obj.byteSize, 64));
            const nm = readUnityAlignedString(b, 28);
            if (nm.nextOffset + 4 <= b.length) {
              const bt = b.readInt32LE(nm.nextOffset);
              if (bt >= 1 && bt <= 3) {
                const key = `tier${bt}`;
                extractedTurboPadCounts[key] = (extractedTurboPadCounts[key] ?? 0) + 1;
              }
            }
          }
        }
      } finally {
        fs.closeSync(parsed.fd);
      }
    };

    if (scriptNameByPathId.size > 0) {
      inspectMonoLevel('level0');
      for (let lvl = 5; lvl <= 35; lvl++) {
        inspectMonoLevel(`level${lvl}`);
      }
    }
  } else {
    for (const [key, fileName] of archiveNames) {
      archives[key] = {
        fileName,
        present: false,
        fileSizeBytes: 0,
        formatVersion: null,
        unityVersion: null,
        typeCount: 0,
        objectCount: 0,
        texture2DCount: 0,
        audioClipCount: 0,
        monoBehaviourCount: 0,
      };
    }
  }

  const simTimingProvenance: ProvenanceTag = extractedFixedTimestep !== null ? 'extracted' : 'measured';
  const spritesheetProvenance: ProvenanceTag = pmap512Count > 0 && rouletteFound ? 'extracted' : 'measured';
  const speedClassProvenance: ProvenanceTag = extractedSpeedMultipliers ? 'extracted' : 'measured';
  const handlingProvenance: ProvenanceTag =
    extractedTurningSidewaysForce !== null && extractedSteeringMult2022 !== null ? 'extracted' : 'measured';
  const driftProvenance: ProvenanceTag = extractedDriftGoalSec !== null ? 'extracted' : 'measured';
  const boostBalanceProvenance: ProvenanceTag =
    Object.keys(extractedTurboPadCounts).length > 0 || extractedSuperGoldenLifeSec !== null
      ? 'extracted'
      : 'measured';
  const powerupsProvenance: ProvenanceTag = extractedPowerupPools ? 'extracted' : 'measured';
  const aiRubberbandProvenance: ProvenanceTag = extractedCpuElastic ? 'extracted' : 'measured';

  const resolvedSpeedMultipliers: number[] =
    extractedSpeedMultipliers ?? SPEED_CLASSES.map((c) => c.speedMultiplier);
  const resolvedCpuElastic = extractedCpuElastic ?? {
    turningSidewaysForce: AI_RUBBERBAND_CONFIG.turningSidewaysForce,
    elastic25cc: AI_RUBBERBAND_CONFIG.elastic25cc,
    elastic50cc: AI_RUBBERBAND_CONFIG.elastic50cc,
    elastic100cc: AI_RUBBERBAND_CONFIG.elastic100cc,
    elastic150cc: AI_RUBBERBAND_CONFIG.elastic150cc,
    ultraElastic: AI_RUBBERBAND_CONFIG.ultraElastic,
    catchupMultiplier: AI_RUBBERBAND_CONFIG.catchupMultiplier,
  };

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    steamPresent,
    dataDirPresent,
    unityVersion,
    serializedFormatVersion,
    targetPlatform,
    binaryInspection: {
      levelFileCount,
      sharedAssetsFileCount,
      resSFileCount,
      resourceFileCount,
      archives,
      scenes: {
        buildSettingsCount,
        categories: sceneCategories,
      },
      textures: {
        sharedAssets0Total: archives.sharedassets0?.texture2DCount ?? 0,
        resourcesAssetsTotal: archives.resources?.texture2DCount ?? 0,
        pmapTotal,
        pmap512Count,
        paletteTotal,
        palette8x8Count,
        paletteGoldenCount,
        rouletteFound,
        rouletteDimensions,
        pmapFormatCounts,
        paletteFormatCounts,
      },
      audio: {
        sharedAssets0Total: sharedAssets0AudioTotal,
        compressionFormatCounts,
        resourceContainerMagic,
      },
    },
    groundTruth: {
      simulationTiming: {
        provenance: simTimingProvenance,
        simHz: extractedFixedTimestep ? Math.round(1 / extractedFixedTimestep) : SIM_HZ,
        fixedTimestepSec: extractedFixedTimestep ?? Number((1 / SIM_HZ).toFixed(6)),
        maxAllowedTimestepSec: extractedMaxAllowedTimestep,
        timeScale: extractedTimeScale,
        gravityY: extractedGravityY ?? GRAVITY,
        maxKarts: MAX_KARTS,
        defaultLaps: DEFAULT_LAPS,
      },
      speedClasses: {
        provenance: speedClassProvenance,
        count: resolvedSpeedMultipliers.length,
        speedMultipliers: resolvedSpeedMultipliers,
        simConfig: {
          provenance: 'measured',
          classes: SPEED_CLASSES,
        },
      },
      gearboxCurve: {
        provenance: 'measured',
        gearCount: GEARBOX_CURVE.length,
        gears: GEARBOX_CURVE,
      },
      handling: {
        provenance: handlingProvenance,
        config: {
          turningSidewaysForce:
            extractedTurningSidewaysForce ?? HANDLING_CONFIG.turningSidewaysForce,
          steeringMultiplier2022:
            extractedSteeringMult2022 ?? HANDLING_CONFIG.steeringMultiplier2022,
        },
        simConfig: {
          provenance: 'measured',
          starTurnMultipliers: STAR_TURN_MULTIPLIERS,
          config: HANDLING_CONFIG,
        },
      },
      drift: {
        provenance: driftProvenance,
        retailDriftBoostTimerGoalSec: extractedDriftGoalSec,
        simConfig: {
          provenance: 'measured',
          config: DRIFT_CONFIG,
        },
      },
      boostBalance: {
        provenance: boostBalanceProvenance,
        retailSuperGoldenLifeSec: extractedSuperGoldenLifeSec,
        retailTurboPadTierCounts: extractedTurboPadCounts,
        simConfig: {
          provenance: 'measured',
          boost3IsTier3NotGolden: true,
          goldenTrigger: 'goldenShroomGoal',
          ringGrantsPerPickupBoost: false,
          ringGoalGrantsTier1Boost: true,
          goldenBoostLifeSec: GOLDEN_BOOST_LIFE_SEC,
          boostConfig: BOOST_CONFIG,
          trickConfig: TRICK_CONFIG,
        },
      },
      slipstream: {
        provenance: 'measured',
        config: SLIPSTREAM_CONFIG,
      },
      groundSurfaces: {
        provenance: 'measured',
        count: GROUND_TYPE_COUNT,
        enumMap: GroundType,
      },
      powerups: {
        provenance: powerupsProvenance,
        count: POWERUP_IDS.length,
        ids: POWERUP_IDS,
        poolCount: (extractedPowerupPools ?? POSITION_ITEM_POOLS).length,
        positionPools: (extractedPowerupPools ?? POSITION_ITEM_POOLS) as typeof POSITION_ITEM_POOLS,
      },
      aiRubberband: {
        provenance: aiRubberbandProvenance,
        config: resolvedCpuElastic,
        simConfig: {
          provenance: 'measured',
          speedClassElasticScale: AI_RUBBERBAND_CONFIG.speedClassElasticScale,
          superCatchupMultiplier: AI_RUBBERBAND_CONFIG.superCatchupMultiplier,
          aheadOfHumanEaseMultiplier: AI_RUBBERBAND_CONFIG.aheadOfHumanEaseMultiplier,
          elasticSpeedToMoveScale: AI_RUBBERBAND_CONFIG.elasticSpeedToMoveScale,
          cpuEngineSpeedMultiplier: AI_RUBBERBAND_CONFIG.cpuEngineSpeedMultiplier,
        },
      },
      cupScoring: {
        provenance: 'measured',
        points: CUP_POINTS,
      },
      camera: {
        provenance: 'measured',
        config: CAMERA_CONFIG,
      },
      spritesheet: {
        provenance: spritesheetProvenance,
        extractedDimensions: {
          pmap512Count,
          palette8x8Count,
          rouletteDimensions,
        },
        simConfig: {
          provenance: 'measured',
          config: SPRITESHEET_CONFIG,
        },
      },
    },
  };
}

function isExecutedDirectly(): boolean {
  const currentFile = path.resolve(fileURLToPath(import.meta.url)).toLowerCase();
  const entryArg = process.argv[1] ? path.resolve(process.argv[1]).toLowerCase() : '';
  return currentFile === entryArg;
}

function main(): void {
  const outDir = path.resolve(process.cwd(), '.krunked-kartz-assets');
  fs.mkdirSync(outDir, { recursive: true });
  const oracle = buildOracleDocument();
  const outPath = path.join(outDir, 'oracle.json');
  fs.writeFileSync(outPath, JSON.stringify(oracle, null, 2) + '\n', 'utf8');

  if (!oracle.steamPresent || !oracle.dataDirPresent) {
    console.log(
      `[oracle] Steam data directory not found (steamPresent=${oracle.steamPresent}). Wrote ground-truth fallback to ${path.relative(process.cwd(), outPath)}`
    );
    return;
  }

  console.log(
    `[oracle] Unity ${oracle.unityVersion} (v${oracle.serializedFormatVersion}) | levels=${oracle.binaryInspection.levelFileCount} | scenes=${oracle.binaryInspection.scenes.buildSettingsCount} | pmaps512=${oracle.binaryInspection.textures.pmap512Count}/${oracle.binaryInspection.textures.pmapTotal} | palettes8x8=${oracle.binaryInspection.textures.palette8x8Count}/${oracle.binaryInspection.textures.paletteTotal} (gold=${oracle.binaryInspection.textures.paletteGoldenCount}) | roulette=${oracle.binaryInspection.textures.rouletteFound} | audio=${oracle.binaryInspection.audio.sharedAssets0Total} (${oracle.binaryInspection.audio.resourceContainerMagic ?? 'none'})`
  );
  console.log(`[oracle] Wrote ${path.relative(process.cwd(), outPath)}`);
}

if (isExecutedDirectly()) {
  main();
}
