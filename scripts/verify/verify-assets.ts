import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CUP_POINTS,
  GEARBOX_CURVE,
  GROUND_TYPE_COUNT,
  GroundType,
  POSITION_ITEM_POOLS,
  POWERUP_IDS,
  SIM_DT,
  SIM_HZ,
  SPEED_CLASSES,
  SPRITESHEET_CONFIG,
  TASTE_BASE_NAMES,
  TASTE_NAME_REGEX,
  getTasteDisplayName,
  type ArenaDef,
  type CharacterDef,
  type CupDef,
  type MissionDef,
  type PackManifest,
  type PowerupDef,
  type TrackDef,
} from '../../src/contracts/index.js';

const ROOT_DIR = process.cwd();
const ASSETS_DIR = path.join(ROOT_DIR, '.krunked-kartz-assets');

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Base64-encoded third-party retail franchise / character tokens (decoded in-memory only).
const FORBIDDEN_TOKEN_B64: readonly string[] = [
  'c3VwZXIgaW5kaWUga2FydHM=',
  'c3VwZXJpbmRpZWthcnRz',
  'c2hvdmVsIGtuaWdodA==',
  'Z3VhY2FtZWxlZQ==',
  'anVhbiBhZ3VhY2F0ZQ==',
  'bXV0YW50IG11ZGRz',
  'bWF4aW1pbGxpYW4=',
  'a25pZ2h0bWFyZSB0b3dlcg==',
  'dG90byB0ZW1wbGU=',
  'Y2FuYWJhbHQ=',
  'Y3Jvc3Njb2Rl',
  'dG9lamFt',
  'c2hhbnRhZQ==',
  'ZnJlZWRvbSBwbGFuZXQ=',
  'c2FzaCBsaWxhYw==',
  'eW9va2E=',
  'bGF5bGVl',
  'Y2F2ZSBzdG9yeQ==',
  'dGVzbGFncmFk',
  'cnVuYm93',
  'cGVyY3ls',
  'Z3VuYm9sdA==',
  'Y29tbWFuZGVydmlkZW8=',
  'Y29tbWFuZGVyIHZpZGVv',
  'c3BlbHVua3k=',
  'b2N0b2RhZA==',
  'Y2FzdGxlIGNyYXNoZXJz',
  'bWVhdCBib3k=',
  'bmlkZWhvZ2c=',
  'c2hhZHkga25pZ2h0',
  'bWFyaW8ga2FydA==',
  'bWFyaW9rYXJ0',
  'Zi16ZXJv',
];

const FORBIDDEN_REGEXES: readonly RegExp[] = FORBIDDEN_TOKEN_B64.map((b64) => {
  const token = Buffer.from(b64, 'base64').toString('utf8');
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i');
});

const FORBIDDEN_BINARY_EXTENSIONS = new Set([
  '.assets',
  '.ress',
  '.resource',
  '.dll',
  '.exe',
  '.unity3d',
  '.fsb',
]);

const TEXT_SCAN_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.css',
  '.html',
  '.md',
  '.svg',
]);

const failures: string[] = [];
const notes: string[] = [];

function fail(message: string): void {
  failures.push(message);
}

function assert(condition: boolean, message: string): void {
  if (!condition) fail(message);
}

function walkFiles(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const out: string[] = [];
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
  }
  return out;
}

// ----------------------------------------------------------------------------
// 1. Contract Invariants
// ----------------------------------------------------------------------------
function verifyContractInvariants(): void {
  assert(SIM_HZ === 60, `Expected SIM_HZ===60, got ${SIM_HZ}`);
  assert(Math.abs(SIM_DT - 1 / 60) < 1e-9, `Expected SIM_DT===1/60, got ${SIM_DT}`);
  assert(SPEED_CLASSES.length === 4, `Expected 4 SPEED_CLASSES, got ${SPEED_CLASSES.length}`);
  assert(
    SPEED_CLASSES.map((s) => s.label).join(',') === '25cc,50cc,100cc,150cc',
    'SPEED_CLASSES labels mismatch'
  );
  assert(GEARBOX_CURVE.length === 8, `Expected 8 GEARBOX_CURVE entries, got ${GEARBOX_CURVE.length}`);
  for (let i = 0; i < GEARBOX_CURVE.length; i++) {
    assert(GEARBOX_CURVE[i].gear === i, `GEARBOX_CURVE[${i}].gear mismatch`);
    if (i > 0) {
      assert(
        GEARBOX_CURVE[i].speedToMoveMax > GEARBOX_CURVE[i - 1].speedToMoveMax,
        `GEARBOX_CURVE speedToMoveMax must increase at gear ${i}`
      );
    }
  }

  assert(POWERUP_IDS.length === 11, `Expected 11 POWERUP_IDS, got ${POWERUP_IDS.length}`);
  assert(new Set(POWERUP_IDS).size === 11, 'POWERUP_IDS contains duplicate entries');

  assert(POSITION_ITEM_POOLS.length === 8, `Expected 8 POSITION_ITEM_POOLS, got ${POSITION_ITEM_POOLS.length}`);
  const powerupSet = new Set<string>(POWERUP_IDS);
  for (let i = 0; i < POSITION_ITEM_POOLS.length; i++) {
    const pool = POSITION_ITEM_POOLS[i];
    assert(pool.length > 0, `POSITION_ITEM_POOLS[${i}] is empty`);
    for (const item of pool) {
      assert(powerupSet.has(item), `POSITION_ITEM_POOLS[${i}] contains unknown powerup "${item}"`);
    }
  }

  assert(GROUND_TYPE_COUNT === 14, `Expected GROUND_TYPE_COUNT===14, got ${GROUND_TYPE_COUNT}`);
  assert(
    Object.keys(GroundType).length === GROUND_TYPE_COUNT,
    `GroundType enum key count (${Object.keys(GroundType).length}) !== ${GROUND_TYPE_COUNT}`
  );

  const expectedPoints = [12, 10, 8, 6, 4, 3, 2, 1];
  assert(
    CUP_POINTS.length === expectedPoints.length &&
      CUP_POINTS.every((pts, idx) => pts === expectedPoints[idx]),
    `CUP_POINTS mismatch: got [${CUP_POINTS.join(',')}]`
  );

  assert(TASTE_BASE_NAMES.length === 10, `Expected 10 TASTE_BASE_NAMES, got ${TASTE_BASE_NAMES.length}`);
  for (let slot = 0; slot < 30; slot++) {
    const name = getTasteDisplayName(slot);
    assert(TASTE_NAME_REGEX.test(name), `getTasteDisplayName(${slot})="${name}" failed TASTE_NAME_REGEX`);
  }

  assert(SPRITESHEET_CONFIG.sheetWidth === 512 && SPRITESHEET_CONFIG.sheetHeight === 512, 'SPRITESHEET_CONFIG must be 512x512');
  assert(SPRITESHEET_CONFIG.gridCols === 8 && SPRITESHEET_CONFIG.gridRows === 8, 'SPRITESHEET_CONFIG grid must be 8x8');
  assert(SPRITESHEET_CONFIG.angleSlices === 25, 'SPRITESHEET_CONFIG angleSlices must be 25');
  assert(SPRITESHEET_CONFIG.lutSize === 8, 'SPRITESHEET_CONFIG lutSize must be 8');
  assert(
    SPRITESHEET_CONFIG.rouletteStripWidth === 352 &&
      SPRITESHEET_CONFIG.rouletteStripHeight === 32 &&
      SPRITESHEET_CONFIG.rouletteItemCount === 11,
    'SPRITESHEET_CONFIG roulette strip must be 352x32 with 11 items'
  );

  notes.push('Contract invariants OK (60Hz, 4 classes, 8 gears, 11 powerups, 8 pools, 14 surfaces, CUP_POINTS, TASTE_NOTES)');
}

// ----------------------------------------------------------------------------
// 2. Content & TASTE_NOTES Roster Validation (when src/data/ exists)
// ----------------------------------------------------------------------------
async function tryImportDataModule(fileName: string): Promise<Record<string, unknown> | null> {
  const fullPath = path.join(ROOT_DIR, 'src', 'data', fileName);
  if (!fs.existsSync(fullPath)) return null;
  return (await import(pathToFileURL(fullPath).href)) as Record<string, unknown>;
}

function findExportedArray<T>(mod: Record<string, unknown> | null, candidateKeys: string[]): T[] | null {
  if (!mod) return null;
  for (const key of candidateKeys) {
    const val = mod[key];
    if (Array.isArray(val)) return val as T[];
  }
  return null;
}

async function verifyContentData(): Promise<void> {
  const dataDir = path.join(ROOT_DIR, 'src', 'data');
  if (!fs.existsSync(dataDir)) {
    notes.push('src/data/ not yet present (skipped content data checks)');
    return;
  }

  const indexMod = await tryImportDataModule('index.ts');
  const charsMod = (await tryImportDataModule('characters.ts')) ?? indexMod;
  const powerupsMod = (await tryImportDataModule('powerups.ts')) ?? indexMod;
  const cupsMod = (await tryImportDataModule('cups.ts')) ?? indexMod;
  const tracksMod = (await tryImportDataModule('tracks.ts')) ?? indexMod;
  const arenasMod = (await tryImportDataModule('arenas.ts')) ?? indexMod;
  const missionsMod = (await tryImportDataModule('missions.ts')) ?? indexMod;

  const characters = findExportedArray<CharacterDef>(charsMod, ['CHARACTERS', 'characters', 'ROSTER']);
  const powerups = findExportedArray<PowerupDef>(powerupsMod, ['POWERUPS', 'powerups']);
  const cups = findExportedArray<CupDef>(cupsMod, ['CUPS', 'cups']);
  const tracks = findExportedArray<TrackDef>(tracksMod, ['TRACKS', 'tracks']);
  const arenas = findExportedArray<ArenaDef>(arenasMod, ['ARENAS', 'arenas']);
  const missions = findExportedArray<MissionDef>(missionsMod, ['MISSIONS', 'missions']);

  const charIds = new Set<string>();
  if (characters) {
    assert(characters.length === 30, `Expected 30 characters in src/data, got ${characters.length}`);
    const seenSlots = new Set<number>();
    for (const ch of characters) {
      charIds.add(ch.id);
      assert(
        Number.isInteger(ch.slotIndex) && ch.slotIndex >= 0 && ch.slotIndex < characters.length,
        `Invalid character slotIndex ${ch.slotIndex} for ${ch.id}`
      );
      assert(!seenSlots.has(ch.slotIndex), `Duplicate character slotIndex ${ch.slotIndex}`);
      seenSlots.add(ch.slotIndex);

      const expectedName = getTasteDisplayName(ch.slotIndex);
      assert(
        TASTE_NAME_REGEX.test(ch.displayName),
        `Character ${ch.id} displayName "${ch.displayName}" fails TASTE_NAME_REGEX`
      );
      assert(
        ch.displayName === expectedName,
        `Character ${ch.id} (slot ${ch.slotIndex}) displayName "${ch.displayName}" !== expected "${expectedName}"`
      );
      assert(
        /^kart\/racer-(0[1-9]|[12]\d|30)$/.test(ch.spriteKey),
        `Character ${ch.id} has non-canonical spriteKey "${ch.spriteKey}"`
      );
      assert(
        /^palette\/racer-(0[1-9]|[12]\d|30)$/.test(ch.paletteKey),
        `Character ${ch.id} has non-canonical paletteKey "${ch.paletteKey}"`
      );
    }
    notes.push(`Validated ${characters.length} characters against strict 10-name TASTE_NOTES cycle`);
  }

  if (powerups) {
    assert(powerups.length === POWERUP_IDS.length, `Expected ${POWERUP_IDS.length} powerups, got ${powerups.length}`);
    const seenIds = new Set<string>();
    const seenStrips = new Set<number>();
    for (const p of powerups) {
      assert((POWERUP_IDS as readonly string[]).includes(p.id), `Unknown powerup id "${p.id}"`);
      assert(!seenIds.has(p.id), `Duplicate powerup id "${p.id}"`);
      seenIds.add(p.id);
      assert(
        Number.isInteger(p.stripIndex) && p.stripIndex >= 0 && p.stripIndex < POWERUP_IDS.length,
        `Powerup "${p.id}" has invalid stripIndex ${p.stripIndex}`
      );
      assert(!seenStrips.has(p.stripIndex), `Duplicate powerup stripIndex ${p.stripIndex}`);
      seenStrips.add(p.stripIndex);
      assert(Boolean(p.iconKey && p.iconKey.trim().length > 0), `Powerup "${p.id}" missing iconKey`);
    }
    notes.push(`Validated ${powerups.length} powerup definitions`);
  }

  const trackIds = new Set<string>();
  const cupIds = new Set<string>();
  if (cups) {
    assert(cups.length === 12, `Expected 12 cups in src/data, got ${cups.length}`);
    for (const cup of cups) {
      cupIds.add(cup.id);
      assert(cup.trackIds.length === 4, `Cup "${cup.id}" must have 4 tracks, got ${cup.trackIds.length}`);
    }
  }
  if (tracks) {
    assert(tracks.length === 48, `Expected 48 tracks in src/data, got ${tracks.length}`);
    for (const track of tracks) {
      trackIds.add(track.id);
      if (cupIds.size > 0) {
        assert(cupIds.has(track.cupId), `Track "${track.id}" references unknown cupId "${track.cupId}"`);
      }
      assert(track.controlPoints.length >= 4, `Track "${track.id}" needs >= 4 controlPoints`);
      assert(Boolean(track.musicTrackId), `Track "${track.id}" missing musicTrackId`);
    }
  }
  if (cups && tracks) {
    for (const cup of cups) {
      for (const tid of cup.trackIds) {
        assert(trackIds.has(tid), `Cup "${cup.id}" references unknown trackId "${tid}"`);
      }
    }
    notes.push(`Validated ${cups.length} cups and ${tracks.length} tracks cross-references`);
  }

  const arenaIds = new Set<string>();
  if (arenas) {
    assert(arenas.length === 9, `Expected 9 battle arenas in src/data, got ${arenas.length}`);
    for (const arena of arenas) {
      arenaIds.add(arena.id);
      assert(arena.spawnPoints.length >= 8, `Arena "${arena.id}" needs >= 8 spawnPoints`);
      assert(arena.itemPadCoords.length >= 4, `Arena "${arena.id}" needs >= 4 itemPadCoords`);
      assert(Boolean(arena.musicTrackId), `Arena "${arena.id}" missing musicTrackId`);
    }
    notes.push(`Validated ${arenas.length} battle arenas`);
  }

  if (missions) {
    assert(missions.length === 16, `Expected 16 missions in src/data, got ${missions.length}`);
    for (const mission of missions) {
      if (charIds.size > 0) {
        assert(charIds.has(mission.characterId), `Mission "${mission.id}" references unknown characterId "${mission.characterId}"`);
      }
      assert(
        Boolean(mission.trackId || mission.arenaId),
        `Mission "${mission.id}" must specify trackId or arenaId`
      );
      if (mission.trackId && trackIds.size > 0) {
        assert(trackIds.has(mission.trackId), `Mission "${mission.id}" references unknown trackId "${mission.trackId}"`);
      }
      if (mission.arenaId && arenaIds.size > 0) {
        assert(arenaIds.has(mission.arenaId), `Mission "${mission.id}" references unknown arenaId "${mission.arenaId}"`);
      }
    }
    notes.push(`Validated ${missions.length} missions`);
  }
}

// ----------------------------------------------------------------------------
// 3. Third-Party Name Scan (src/, README.md, dist/ if present)
// ----------------------------------------------------------------------------
function scanTextFileForForbiddenNames(filePath: string): void {
  const ext = path.extname(filePath).toLowerCase();
  if (!TEXT_SCAN_EXTENSIONS.has(ext)) return;

  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/);
  const rel = path.relative(ROOT_DIR, filePath).replace(/\\/g, '/');

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    for (let tokenIdx = 0; tokenIdx < FORBIDDEN_REGEXES.length; tokenIdx++) {
      if (FORBIDDEN_REGEXES[tokenIdx].test(line)) {
        fail(`IP hygiene violation: ${rel}:${lineIdx + 1} matched forbidden third-party token #${tokenIdx + 1}`);
        break;
      }
    }
  }
}

function verifyThirdPartyNameHygiene(): void {
  let scannedCount = 0;
  const targets: string[] = [];

  for (const dir of ['src', 'tools', 'scripts', 'dna']) {
    const absDir = path.join(ROOT_DIR, dir);
    if (fs.existsSync(absDir)) {
      targets.push(...walkFiles(absDir));
    }
  }

  for (const docFile of ['README.md', 'GAME_DNA.md']) {
    const docPath = path.join(ROOT_DIR, docFile);
    if (fs.existsSync(docPath)) targets.push(docPath);
  }

  const distDir = path.join(ROOT_DIR, 'dist');
  if (fs.existsSync(distDir)) {
    targets.push(...walkFiles(distDir));
  }

  for (const file of targets) {
    const ext = path.extname(file).toLowerCase();
    if (TEXT_SCAN_EXTENSIONS.has(ext)) {
      scannedCount++;
      scanTextFileForForbiddenNames(file);
    }
  }

  notes.push(`IP hygiene text scan completed (${scannedCount} files in src/, tools/, scripts/, dna/, README.md, GAME_DNA.md, dist/)`);
}

// ----------------------------------------------------------------------------
// 4. IP Firewall (git ls-files + dist/)
// ----------------------------------------------------------------------------
function checkFirewallPath(relPath: string, scopeLabel: string): void {
  const norm = relPath.replace(/\\/g, '/');
  const lower = norm.toLowerCase();
  if (lower.startsWith('.krunked-kartz-assets/') || lower.includes('/.krunked-kartz-assets/')) {
    fail(`IP firewall violation (${scopeLabel}): forbidden assets dir path "${norm}"`);
  }
  const ext = path.extname(lower);
  if (FORBIDDEN_BINARY_EXTENSIONS.has(ext)) {
    fail(`IP firewall violation (${scopeLabel}): forbidden binary extension "${norm}"`);
  }
  for (let i = 0; i < FORBIDDEN_REGEXES.length; i++) {
    if (FORBIDDEN_REGEXES[i].test(norm)) {
      fail(`IP firewall violation (${scopeLabel}): retail binary/path reference "${norm}"`);
      break;
    }
  }
}

function verifyIpFirewall(): void {
  let trackedCount = 0;
  try {
    const out = execFileSync('git', ['ls-files'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const tracked = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    trackedCount = tracked.length;
    for (const rel of tracked) {
      checkFirewallPath(rel, 'git ls-files');
    }
  } catch {
    notes.push('git ls-files unavailable (non-git environment); skipped tracked-file firewall');
  }

  let distCount = 0;
  const distDir = path.join(ROOT_DIR, 'dist');
  if (fs.existsSync(distDir)) {
    const distFiles = walkFiles(distDir);
    distCount = distFiles.length;
    for (const abs of distFiles) {
      const rel = path.relative(distDir, abs);
      checkFirewallPath(rel, 'dist/');
    }
  }

  notes.push(`IP firewall OK (tracked=${trackedCount}, dist=${distCount})`);
}

// ----------------------------------------------------------------------------
// 5. Local Oracle & Custom Pack Manifest Validation (when present)
// ----------------------------------------------------------------------------
function readPngIhdrDimensions(filePath: string): { valid: boolean; width: number; height: number } {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(24);
    const n = fs.readSync(fd, buf, 0, 24, 0);
    if (n < 24) return { valid: false, width: 0, height: 0 };
    if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return { valid: false, width: 0, height: 0 };
    if (buf.toString('ascii', 12, 16) !== 'IHDR') return { valid: false, width: 0, height: 0 };
    return {
      valid: true,
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  } finally {
    fs.closeSync(fd);
  }
}

function verifyLocalOracleAndManifest(): void {
  const oraclePath = path.join(ASSETS_DIR, 'oracle.json');
  if (fs.existsSync(oraclePath)) {
    const raw = JSON.parse(fs.readFileSync(oraclePath, 'utf8')) as Record<string, unknown>;
    assert(raw.schemaVersion === 1, 'oracle.json schemaVersion must be 1');
    assert(typeof raw.generatedAt === 'string', 'oracle.json missing generatedAt');
    assert(typeof raw.steamPresent === 'boolean', 'oracle.json missing boolean steamPresent');

    const gt = raw.groundTruth as Record<string, Record<string, unknown>> | undefined;
    assert(Boolean(gt && typeof gt === 'object'), 'oracle.json missing groundTruth');
    if (gt) {
      for (const [section, payload] of Object.entries(gt)) {
        const prov = payload?.provenance;
        assert(
          prov === 'extracted' || prov === 'measured',
          `oracle.json groundTruth.${section} has invalid provenance "${String(prov)}"`
        );
      }
      assert(gt.simulationTiming?.simHz === SIM_HZ, 'oracle.json simHz parity mismatch');
      assert(gt.speedClasses?.count === SPEED_CLASSES.length, 'oracle.json speedClasses count parity mismatch');
      assert(gt.gearboxCurve?.gearCount === GEARBOX_CURVE.length, 'oracle.json gearboxCurve count parity mismatch');
      assert(gt.powerups?.count === POWERUP_IDS.length, 'oracle.json powerups count parity mismatch');
      assert(gt.powerups?.poolCount === POSITION_ITEM_POOLS.length, 'oracle.json item pool count parity mismatch');
      assert(gt.groundSurfaces?.count === GROUND_TYPE_COUNT, 'oracle.json groundSurfaces count parity mismatch');
      const oraclePoints = gt.cupScoring?.points as number[] | undefined;
      assert(
        Array.isArray(oraclePoints) &&
          oraclePoints.length === CUP_POINTS.length &&
          oraclePoints.every((v, i) => v === CUP_POINTS[i]),
        'oracle.json cupScoring points parity mismatch'
      );
    }
    notes.push(`Validated local .krunked-kartz-assets/oracle.json (steamPresent=${String(raw.steamPresent)})`);
  }

  const manifestPath = path.join(ASSETS_DIR, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PackManifest;
    assert(typeof manifest.version === 'number', 'manifest.json missing numeric version');
    assert(manifest.mode === 'custom' || manifest.mode === 'builtin', 'manifest.json invalid mode');
    assert(typeof manifest.generatedAt === 'string', 'manifest.json missing generatedAt');
    assert(Boolean(manifest.sprites && typeof manifest.sprites === 'object'), 'manifest.json missing sprites');
    assert(Boolean(manifest.palettes && typeof manifest.palettes === 'object'), 'manifest.json missing palettes');
    assert(Boolean(manifest.audio && typeof manifest.audio === 'object'), 'manifest.json missing audio');

    const spriteKeys = Object.keys(manifest.sprites);
    const paletteKeys = Object.keys(manifest.palettes);
    const audioKeys = Object.keys(manifest.audio);

    for (const key of spriteKeys) {
      assert(
        /^kart\/racer-(0[1-9]|[12]\d|30)$/.test(key) || /^hud\/[a-z0-9-]+$/.test(key),
        `manifest.json sprite key "${key}" is not a canonical Krunked key`
      );
      const meta = manifest.sprites[key];
      const absPath = path.resolve(ASSETS_DIR, meta.path);
      assert(absPath.startsWith(ASSETS_DIR + path.sep), `manifest.json sprite path escapes assets dir: ${meta.path}`);
      assert(fs.existsSync(absPath), `manifest.json sprite file missing on disk: ${meta.path}`);
      if (fs.existsSync(absPath) && meta.path.toLowerCase().endsWith('.png')) {
        const ihdr = readPngIhdrDimensions(absPath);
        assert(ihdr.valid, `manifest.json sprite "${key}" is not a valid PNG: ${meta.path}`);
        assert(
          ihdr.width === meta.width && ihdr.height === meta.height,
          `manifest.json sprite "${key}" PNG size ${ihdr.width}x${ihdr.height} !== manifest ${meta.width}x${meta.height}`
        );
      }
    }

    for (const key of paletteKeys) {
      assert(
        /^palette\/(racer-(0[1-9]|[12]\d|30)|golden)$/.test(key),
        `manifest.json palette key "${key}" is not a canonical Krunked key`
      );
      const meta = manifest.palettes[key];
      const absPath = path.resolve(ASSETS_DIR, meta.path);
      assert(absPath.startsWith(ASSETS_DIR + path.sep), `manifest.json palette path escapes assets dir: ${meta.path}`);
      assert(fs.existsSync(absPath), `manifest.json palette file missing on disk: ${meta.path}`);
      if (fs.existsSync(absPath) && meta.path.toLowerCase().endsWith('.png')) {
        const ihdr = readPngIhdrDimensions(absPath);
        assert(ihdr.valid, `manifest.json palette "${key}" is not a valid PNG: ${meta.path}`);
        assert(
          ihdr.width === meta.width && ihdr.height === meta.height,
          `manifest.json palette "${key}" PNG size ${ihdr.width}x${ihdr.height} !== manifest ${meta.width}x${meta.height}`
        );
      }
    }

    for (const key of audioKeys) {
      const meta = manifest.audio[key];
      if (!meta.fallback && meta.path) {
        const absPath = path.resolve(ASSETS_DIR, meta.path);
        assert(absPath.startsWith(ASSETS_DIR + path.sep), `manifest.json audio path escapes assets dir: ${meta.path}`);
        assert(fs.existsSync(absPath), `manifest.json audio file missing on disk: ${meta.path}`);
      }
    }

    // Ensure manifest.json text itself has zero forbidden third-party retail names
    const manifestText = fs.readFileSync(manifestPath, 'utf8');
    for (let i = 0; i < FORBIDDEN_REGEXES.length; i++) {
      assert(!FORBIDDEN_REGEXES[i].test(manifestText), `manifest.json matched forbidden third-party token #${i + 1}`);
    }

    notes.push(
      `Validated local .krunked-kartz-assets/manifest.json (sprites=${spriteKeys.length}, palettes=${paletteKeys.length}, audio=${audioKeys.length})`
    );
  }
}

async function main(): Promise<void> {
  verifyContractInvariants();
  await verifyContentData();
  verifyThirdPartyNameHygiene();
  verifyIpFirewall();
  verifyLocalOracleAndManifest();

  for (const note of notes) {
    console.log(`[verify:assets] PASS: ${note}`);
  }

  if (failures.length > 0) {
    for (const err of failures) {
      console.error(`[verify:assets] FAIL: ${err}`);
    }
    process.exit(1);
  }

  console.log('[verify:assets] Gate A PASSED (0 errors)');
}

main().catch((err) => {
  console.error('[verify:assets] Fatal error:', err);
  process.exit(1);
});
