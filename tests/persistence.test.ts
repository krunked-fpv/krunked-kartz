import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_CONTROLLER_SETTINGS,
  DEFAULT_KEY_BINDINGS,
  SAVE_KEY,
  compileTrackSpline,
  type GhostTape,
  type PackManifest,
} from '../src/contracts/index.js';
import { CHARACTERS, MISSIONS, TRACKS } from '../src/data/index.js';
import {
  SaveManager,
  createDefaultSaveData,
  sanitizeControllerSettings,
  sanitizeSaveData,
} from '../src/app/saveManager.js';
import { createPackManager, type PackVisualAsset } from '../src/assets/packManager.js';
import {
  computeGantryTowerOffset,
  getSceneryHorizontalRadius,
  resolveSafeSceneryPlacement,
} from '../src/render/trackMesh.js';

class MemoryStorage {
  private readonly store = new Map<string, string>();
  get length(): number {
    return this.store.size;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  clear(): void {
    this.store.clear();
  }
}

const g = globalThis as Record<string, unknown>;
let origWindow: unknown;
let origFetch: unknown;
let origImage: unknown;

describe('Persistence (SaveManager) & Asset Pack Fallback (PackManager)', () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    origWindow = g.window;
    origFetch = g.fetch;
    origImage = g.Image;
    storage = new MemoryStorage();
    g.window = { localStorage: storage };
  });

  afterEach(() => {
    if (origWindow === undefined) delete g.window;
    else g.window = origWindow;

    if (origFetch === undefined) delete g.fetch;
    else g.fetch = origFetch;

    if (origImage === undefined) delete g.Image;
    else g.Image = origImage;
  });

  it('persists round-trip under krunked_kartz_save_v1 and auto-recovers corrupt JSON to safe defaults', () => {
    expect(SAVE_KEY).toBe('krunked_kartz_save_v1');

    // Empty storage yields safe defaults with 10 default unlocked characters
    const sm1 = new SaveManager();
    expect(sm1.getData().version).toBe(1);
    expect(sm1.getData().unlockedCharacters).toHaveLength(10);
    expect(sm1.isCharacterUnlocked('racer-01')).toBe(true);
    expect(sm1.isCharacterUnlocked('racer-11')).toBe(false);

    // Mutate settings and verify round-trip reload from localStorage
    sm1.setSelectedCharacter('racer-05');
    sm1.setSelectedSpeedClass(3);
    sm1.setPreferredPackMode('custom');
    sm1.updateRenderSettings({ targetFps: 60, resolutionMode: 'retro320', cameraMode: 'cockpit' });
    sm1.updateAudioSettings({ masterVolume: 0.65, musicVolume: 0.4, sfxVolume: 0.9, muted: true });
    sm1.updateKeyBindings({ accelerate: 'ArrowUp', hopDrift: 'ShiftLeft' });
    sm1.updateControllerSettings({
      gamepadPreset: 'classic',
      stickDeadzone: 0.25,
      steeringSensitivity: 1.4,
      autoAccelerate: true,
      touchAutoGas: false,
      rumbleEnabled: false,
      touchControlsMode: 'on',
      touchLayout: 'buttons',
      touchpadSteer: 'off',
    });
    sm1.recordBattleWin();

    expect(storage.getItem(SAVE_KEY)).not.toBeNull();

    const sm2 = new SaveManager();
    const loaded = sm2.getData();
    expect(loaded.selectedCharacterId).toBe('racer-05');
    expect(loaded.selectedSpeedClass).toBe(3);
    expect(loaded.preferredPackMode).toBe('custom');
    expect(loaded.renderSettings.targetFps).toBe(60);
    expect(loaded.renderSettings.resolutionMode).toBe('retro320');
    expect(loaded.renderSettings.cameraMode).toBe('cockpit');
    expect(loaded.audioSettings.masterVolume).toBeCloseTo(0.65, 5);
    expect(loaded.audioSettings.muted).toBe(true);
    expect(loaded.keyBindings.accelerate).toBe('ArrowUp');
    expect(loaded.keyBindings.hopDrift).toBe('ShiftLeft');
    expect(loaded.keyBindings.brake).toBe(DEFAULT_KEY_BINDINGS.brake);
    expect(loaded.controllerSettings).toEqual({
      gamepadPreset: 'classic',
      stickDeadzone: 0.25,
      steeringSensitivity: 1.4,
      autoAccelerate: true,
      touchAutoGas: false,
      rumbleEnabled: false,
      touchControlsMode: 'on',
      touchLayout: 'buttons',
      touchpadSteer: 'off',
    });
    expect(loaded.totalBattleWins).toBe(1);

    // Reset controller settings restores defaults and persists
    sm2.resetControllerSettings();
    expect(new SaveManager().getData().controllerSettings).toEqual(DEFAULT_CONTROLLER_SETTINGS);

    // Backward compatibility: older v1 save lacking controllerSettings loads defaults cleanly
    const legacySave = { ...createDefaultSaveData() } as Record<string, unknown>;
    delete legacySave.controllerSettings;
    storage.setItem(SAVE_KEY, JSON.stringify(legacySave));
    expect(new SaveManager().getData().controllerSettings).toEqual(DEFAULT_CONTROLLER_SETTINGS);

    // Corrupt JSON auto-recovery
    storage.setItem(SAVE_KEY, '{corrupt_json:::[[[not_valid');
    const recovered = new SaveManager();
    expect(recovered.getData()).toEqual(createDefaultSaveData());

    // Schema sanitization against invalid field values & out-of-range numbers
    const sanitized = sanitizeSaveData({
      version: 999,
      selectedCharacterId: 'racer-invalid',
      selectedSpeedClass: 99,
      preferredPackMode: 'bogus',
      renderSettings: { targetFps: 999, resolutionMode: 'ultra8k', cameraMode: 'orbit' },
      audioSettings: { masterVolume: 99, musicVolume: -5, sfxVolume: Number.NaN, muted: 'yes' },
      keyBindings: { accelerate: '', brake: 'KeyX' },
      controllerSettings: {
        gamepadPreset: 'invalidPreset',
        stickDeadzone: 0.99,
        steeringSensitivity: 0.01,
        autoAccelerate: 'true',
        rumbleEnabled: 0,
        touchControlsMode: 'sometimes',
        touchLayout: 'wheel',
        touchpadSteer: 'always',
      },
      cupTrophies: { 'cup-vr-meloon_2_N': 'gold', badKey: 'platinum' },
      missionMedals: { 'mission-01': 'master', badMission: 'diamond' },
      ghosts: { broken: { trackId: 't', characterId: 'c', finishTimeSec: 10, frames: [] } },
      totalRacesCompleted: -10,
      totalBattleWins: Number.POSITIVE_INFINITY,
    });
    expect(sanitized.version).toBe(1);
    expect(sanitized.selectedCharacterId).toBe(CHARACTERS[1].id);
    expect(sanitized.selectedSpeedClass).toBe(2);
    expect(sanitized.preferredPackMode).toBe('builtin');
    expect(sanitized.renderSettings.targetFps).toBe(120);
    expect(sanitized.audioSettings.masterVolume).toBe(1);
    expect(sanitized.audioSettings.musicVolume).toBe(0);
    expect(sanitized.keyBindings.accelerate).toBe(DEFAULT_KEY_BINDINGS.accelerate);
    expect(sanitized.keyBindings.brake).toBe('KeyX');
    expect(sanitized.controllerSettings.gamepadPreset).toBe(DEFAULT_CONTROLLER_SETTINGS.gamepadPreset);
    expect(sanitized.controllerSettings.stickDeadzone).toBe(0.45);
    expect(sanitized.controllerSettings.steeringSensitivity).toBe(0.5);
    expect(sanitized.controllerSettings.autoAccelerate).toBe(false);
    expect(sanitized.controllerSettings.rumbleEnabled).toBe(true);
    expect(sanitized.controllerSettings.touchControlsMode).toBe('auto');
    expect(sanitized.controllerSettings.touchLayout).toBe('buttons');
    expect(sanitized.controllerSettings.touchAutoGas).toBe(true);
    expect(sanitized.controllerSettings.touchpadSteer).toBe('auto');
    expect(
      sanitizeControllerSettings({ stickDeadzone: 0.001, steeringSensitivity: 9.5 })
    ).toMatchObject({
      stickDeadzone: 0.05,
      steeringSensitivity: 2.0,
    });
    expect(
      sanitizeControllerSettings({ stickDeadzone: Number.NaN, steeringSensitivity: Infinity })
    ).toEqual(DEFAULT_CONTROLLER_SETTINGS);
    expect(sanitized.cupTrophies['cup-vr-meloon_2_N']).toBe('gold');
    expect(sanitized.cupTrophies['badKey']).toBeUndefined();
    expect(sanitized.missionMedals['mission-01']).toBe('master');
    expect(sanitized.missionMedals['badMission']).toBeUndefined();
    expect(Object.keys(sanitized.ghosts)).toHaveLength(0);
    expect(sanitized.totalRacesCompleted).toBe(0);
    expect(sanitized.totalBattleWins).toBe(0);
  });

  it('tracks cup trophies, track records, mission medals, ghost storage, and character unlocks', () => {
    const sm = new SaveManager();

    // 1. Cup trophies never downgrade and trigger cup-specific unlocks
    expect(sm.getCupTrophy('cup-vr-meloon', 2, false)).toBe('none');
    const cupUnlocks = sm.recordCupTrophy('cup-vr-meloon', 2, false, 'gold');
    expect(sm.getCupTrophy('cup-vr-meloon', 2, false)).toBe('gold');
    expect(cupUnlocks).toContain('racer-11'); // Josh 2 unlocked by cup-vr-meloon!
    expect(sm.isCharacterUnlocked('racer-11')).toBe(true);

    // Lower trophy must NOT overwrite higher trophy; higher trophy DOES upgrade
    sm.recordCupTrophy('cup-vr-meloon', 2, false, 'bronze');
    expect(sm.getCupTrophy('cup-vr-meloon', 2, false)).toBe('gold');
    sm.recordCupTrophy('cup-vr-meloon', 2, false, 'master');
    expect(sm.getCupTrophy('cup-vr-meloon', 2, false)).toBe('master');
    // Mirror mode has separate trophy key
    expect(sm.getCupTrophy('cup-vr-meloon', 2, true)).toBe('none');

    // 2. Mission medals unlock mission-count gated racers (2 missions -> racer-23)
    sm.recordMissionMedal(MISSIONS[0].id, 'silver');
    expect(sm.isCharacterUnlocked('racer-23')).toBe(false);
    const missionUnlocks = sm.recordMissionMedal(MISSIONS[1].id, 'gold');
    expect(missionUnlocks).toContain('racer-23');
    expect(sm.isCharacterUnlocked('racer-23')).toBe(true);

    // 3. Trophy count milestone unlock (8 trophies -> racer-27)
    for (let i = 0; i < 7; i++) {
      sm.recordCupTrophy(`cup-vr-pangapple`, (i % 4) as 0 | 1 | 2 | 3, i >= 4, 'gold');
    }
    expect(sm.isCharacterUnlocked('racer-27')).toBe(true);

    // 4. Track records keep best race/lap times and sticky milestone flags
    const trackId = TRACKS[0].id;
    const r1 = sm.recordTrackResult({
      trackId,
      mirror: false,
      characterId: 'racer-01',
      finishTimeSec: 72.5,
      bestLapSec: 23.8,
      rank: 2,
      rings: 12,
      ringQuota: 10,
      goldenShrooms: 0,
      shroomQuota: 1,
    });
    expect(r1).toEqual({ isNewBestRace: true, isNewBestLap: true });

    const r2 = sm.recordTrackResult({
      trackId,
      mirror: false,
      characterId: 'racer-02',
      finishTimeSec: 78.0, // slower race
      bestLapSec: 22.1, // faster lap!
      rank: 1,
      rings: 0,
      ringQuota: 10,
      goldenShrooms: 1,
      shroomQuota: 1,
    });
    expect(r2).toEqual({ isNewBestRace: false, isNewBestLap: true });

    const rec = sm.getTrackRecord(trackId, false)!;
    expect(rec.bestRaceSec).toBe(72.5);
    expect(rec.bestLapSec).toBe(22.1);
    expect(rec.bestCharacterId).toBe('racer-01');
    expect(rec.ringGoalMet).toBe(true);
    expect(rec.shroomGoalMet).toBe(true);
    expect(rec.firstPlaceMet).toBe(true);
    expect(sm.getData().totalRacesCompleted).toBe(2);

    // 5. Ghost storage saves faster tapes and rejects slower tapes, surviving reload
    const makeTape = (finishTimeSec: number): GhostTape => ({
      trackId,
      mirror: false,
      characterId: 'racer-01',
      finishTimeSec,
      bestLapSec: finishTimeSec / 3,
      sampleIntervalTicks: 3,
      frames: [
        { tick: 0, x: 0, y: 0, z: 0, yaw: 0, driftTier: 0, boostTier: 0 },
        { tick: 3, x: 0, y: 0, z: 4, yaw: 0, driftTier: 1, boostTier: 0 },
      ],
    });
    expect(sm.saveGhost(makeTape(70.0))).toBe(true);
    expect(sm.saveGhost(makeTape(74.0))).toBe(false);
    expect(sm.saveGhost(makeTape(66.5))).toBe(true);

    const reloaded = new SaveManager();
    const persistedGhost = reloaded.getGhost(trackId, false);
    expect(persistedGhost).not.toBeNull();
    expect(persistedGhost!.finishTimeSec).toBe(66.5);
    expect(persistedGhost!.frames).toHaveLength(2);

    // 6. Reset clears progress cleanly
    reloaded.reset();
    expect(reloaded.getGhost(trackId, false)).toBeNull();
    expect(reloaded.getTrackRecord(trackId, false)).toBeNull();
    expect(reloaded.getCupTrophy('cup-vr-meloon', 2, false)).toBe('none');
  });

  it('preserves all previously saved ghosts and returns false when localStorage quota fills during saveGhost', () => {
    let maxBytes = Number.POSITIVE_INFINITY;
    const quotaStorage = new MemoryStorage();
    const origSetItem = quotaStorage.setItem.bind(quotaStorage);
    quotaStorage.setItem = (key: string, value: string): void => {
      if (value.length > maxBytes) {
        throw new Error('QuotaExceededError');
      }
      origSetItem(key, value);
    };
    g.window = { localStorage: quotaStorage };

    const makeHeavyTape = (idx: number): GhostTape => ({
      trackId: TRACKS[idx].id,
      mirror: false,
      characterId: 'racer-02',
      finishTimeSec: 65 + idx * 0.1,
      bestLapSec: 21.5,
      sampleIntervalTicks: 3,
      frames: Array.from({ length: 40 }, (_, f) => ({
        tick: f * 3,
        x: f * 1.25,
        y: 0,
        z: f * 2.5,
        yaw: 0.1,
        driftTier: 0,
        boostTier: 0,
      })),
    });

    const sm = new SaveManager();
    for (let i = 0; i < 20; i++) {
      expect(sm.saveGhost(makeHeavyTape(i))).toBe(true);
    }

    const persistedBytesFor20 = quotaStorage.getItem(SAVE_KEY)!.length;
    expect(Object.keys(new SaveManager().getData().ghosts)).toHaveLength(20);

    // Cap storage so a 21st ghost overflows quota, while existing 20 ghosts fit
    maxBytes = persistedBytesFor20 + 200;
    expect(sm.saveGhost(makeHeavyTape(20))).toBe(false);

    // All 20 previously saved ghosts MUST remain intact in both memory and localStorage
    expect(Object.keys(sm.getData().ghosts)).toHaveLength(20);
    expect(sm.getGhost(TRACKS[20].id, false)).toBeNull();
    const reloaded = new SaveManager();
    expect(Object.keys(reloaded.getData().ghosts)).toHaveLength(20);
    for (let i = 0; i < 20; i++) {
      expect(reloaded.getGhost(TRACKS[i].id, false)).not.toBeNull();
    }

    // Core non-ghost progress save at tight quota evicts only the fewest heaviest ghosts needed (never wipes all 20)
    maxBytes = persistedBytesFor20;
    sm.recordCupTrophy('cup-vr-meloon', 2, false, 'gold');
    const afterCoreSave = new SaveManager();
    expect(afterCoreSave.getCupTrophy('cup-vr-meloon', 2, false)).toBe('gold');
    expect(Object.keys(afterCoreSave.getData().ghosts).length).toBeGreaterThanOrEqual(19);
  });

  it('falls back cleanly to Built-In provider in PackManager when Custom Pack is missing or partial', async () => {
    const builtinSprite1 = { id: 'builtin-sprite-1' } as unknown as PackVisualAsset;
    const builtinSprite2 = { id: 'builtin-sprite-2' } as unknown as PackVisualAsset;
    const builtinPal1 = { id: 'builtin-pal-1' } as unknown as PackVisualAsset;
    const builtinPal2 = { id: 'builtin-pal-2' } as unknown as PackVisualAsset;
    const builtinManifest: PackManifest = {
      version: 1,
      mode: 'builtin',
      generatedAt: '2026-01-01T00:00:00Z',
      sprites: {},
      palettes: {},
      audio: {},
    };

    // 1. Missing Custom Pack -> setMode('custom') falls back to 'builtin' cleanly
    g.fetch = async () => ({
      ok: false,
      headers: { get: () => 'text/plain' },
      json: async () => ({}),
    });

    const pmMissing = createPackManager({ fresh: true });
    pmMissing.registerBuiltinProvider({
      getSprite: (k) => (k === 'kart/racer-01' ? builtinSprite1 : builtinSprite2),
      getPalette: (k) => (k === 'palette/racer-01' ? builtinPal1 : builtinPal2),
      getAudioUrl: (k) => `builtin://${k}`,
      getManifest: () => builtinManifest,
    });

    const probe = await pmMissing.probeCustomPack();
    expect(probe.customAvailable).toBe(false);
    expect(probe.customSource).toBe('none');

    const modeAfterFail = await pmMissing.setMode('custom');
    expect(modeAfterFail).toBe('builtin');
    expect(pmMissing.getStatus().error).toBeTruthy();
    expect(pmMissing.getSpriteCanvasOrImage('kart/racer-01')).toBe(builtinSprite1);
    expect(pmMissing.getPaletteCanvasOrImage('palette/racer-01')).toBe(builtinPal1);
    expect(pmMissing.getAudioUrl('sfx/hop')).toBe('builtin://sfx/hop');
    pmMissing.dispose();

    // 2. Partial Custom Pack via dev middleware -> uses custom where present & falls back to Built-In for absent/fallback keys
    const partialManifest: PackManifest = {
      version: 1,
      mode: 'custom',
      generatedAt: '2026-01-01T00:00:00Z',
      sprites: {
        'kart/racer-01': { path: 'sprites/racer-01.png', width: 512, height: 512 },
      },
      palettes: {
        'palette/racer-01': { path: 'palettes/racer-01.png', width: 8, height: 8 },
      },
      audio: {
        'sfx/boost': { path: 'audio/boost.wav', format: 'wav', fallback: false },
        'sfx/legacy': { path: 'audio/legacy.fsb', format: 'fsb5', fallback: true },
      },
    };

    class MockImage {
      complete = false;
      naturalWidth = 0;
      crossOrigin = '';
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      get src(): string {
        return this._src;
      }
      set src(val: string) {
        this._src = val;
        this.complete = true;
        this.naturalWidth = 512;
        queueMicrotask(() => this.onload?.());
      }
    }
    g.Image = MockImage;
    g.fetch = async (url: string) => {
      if (url === '/__custom_pack__/status') {
        return {
          ok: true,
          headers: { get: () => 'application/json' },
          json: async () => ({ available: true, manifestUrl: '/__custom_pack__/manifest.json' }),
        };
      }
      if (url === '/__custom_pack__/manifest.json') {
        return {
          ok: true,
          headers: { get: () => 'application/json' },
          json: async () => partialManifest,
        };
      }
      return { ok: false, headers: { get: () => '' }, json: async () => ({}) };
    };

    const pmPartial = createPackManager({ fresh: true });
    pmPartial.registerBuiltinProvider({
      getSprite: (k) => (k === 'kart/racer-01' ? builtinSprite1 : builtinSprite2),
      getPalette: (k) => (k === 'palette/racer-01' ? builtinPal1 : builtinPal2),
      getAudioUrl: (k) => `builtin://${k}`,
      getManifest: () => builtinManifest,
    });

    const notifications: string[] = [];
    const unsubscribe = pmPartial.subscribe((st) => notifications.push(st.mode));

    const modeCustom = await pmPartial.setMode('custom');
    expect(modeCustom).toBe('custom');
    expect(pmPartial.getMode()).toBe('custom');
    expect(pmPartial.getStatus().customAvailable).toBe(true);
    expect(pmPartial.getStatus().customSource).toBe('dev-middleware');

    // Present keys resolve from Custom Pack
    expect(pmPartial.getSpriteCanvasOrImage('kart/racer-01')).not.toBe(builtinSprite1);
    expect(pmPartial.getPaletteCanvasOrImage('palette/racer-01')).not.toBe(builtinPal1);
    expect(pmPartial.getAudioUrl('sfx/boost')).toBe('/__custom_pack__/audio/boost.wav');

    // Missing or fallback:true keys resolve cleanly from Built-In provider
    expect(pmPartial.getSpriteCanvasOrImage('kart/racer-02')).toBe(builtinSprite2);
    expect(pmPartial.getPaletteCanvasOrImage('palette/racer-02')).toBe(builtinPal2);
    expect(pmPartial.getAudioUrl('sfx/legacy')).toBe('builtin://sfx/legacy');
    expect(pmPartial.getAudioUrl('sfx/missing')).toBe('builtin://sfx/missing');

    // Toggle cleanly back to Built-In
    const modeBuiltin = await pmPartial.setMode('builtin');
    expect(modeBuiltin).toBe('builtin');
    expect(pmPartial.getSpriteCanvasOrImage('kart/racer-01')).toBe(builtinSprite1);
    expect(pmPartial.getPaletteCanvasOrImage('palette/racer-01')).toBe(builtinPal1);
    expect(pmPartial.getAudioUrl('sfx/boost')).toBe('builtin://sfx/boost');
    expect(notifications).toContain('custom');
    expect(notifications).toContain('builtin');

    unsubscribe();
    pmPartial.dispose();
  });

  it('supports 90 FPS targetFps persistence and backward-compatible showControlHints saves', () => {
    const sm = new SaveManager();
    sm.updateRenderSettings({ targetFps: 90, showControlHints: false });

    const reloaded = new SaveManager().getData();
    expect(reloaded.renderSettings.targetFps).toBe(90);
    expect(reloaded.renderSettings.showControlHints).toBe(false);

    // All 4 valid FPS caps persist cleanly
    for (const fps of [30, 60, 90, 120] as const) {
      const sanitized = sanitizeSaveData({ renderSettings: { targetFps: fps } });
      expect(sanitized.renderSettings.targetFps).toBe(fps);
    }

    // Legacy v1 save missing showControlHints safely defaults to true
    const legacy = sanitizeSaveData({
      version: 1,
      renderSettings: { targetFps: 90, showMinimap: true },
    });
    expect(legacy.renderSettings.targetFps).toBe(90);
    expect(legacy.renderSettings.showControlHints).toBe(true);
  });

  it('defaults kartStyle to 3d Arcade, sanitizes bad values, and persists a 2d Retro choice across reloads', () => {
    expect(createDefaultSaveData().renderSettings.kartStyle).toBe('3d');

    // Legacy saves written before the Kart Style toggle existed load as 3D Arcade
    const legacy = sanitizeSaveData({ version: 1, renderSettings: { targetFps: 60, showMinimap: true } });
    expect(legacy.renderSettings.kartStyle).toBe('3d');
    expect(legacy.renderSettings.targetFps).toBe(60);

    expect(sanitizeSaveData({ renderSettings: { kartStyle: '2d' } }).renderSettings.kartStyle).toBe('2d');
    expect(sanitizeSaveData({ renderSettings: { kartStyle: 'bogus' } }).renderSettings.kartStyle).toBe('3d');
    expect(sanitizeSaveData({ renderSettings: { kartStyle: 3 } }).renderSettings.kartStyle).toBe('3d');

    const sm = new SaveManager();
    expect(sm.updateRenderSettings({ kartStyle: '2d' }).kartStyle).toBe('2d');
    const reloaded = new SaveManager().getData();
    expect(reloaded.renderSettings.kartStyle).toBe('2d');
    // Unrelated render settings are untouched by the toggle
    expect(reloaded.renderSettings.cameraMode).toBe('chase');
  });

  it('enforces strict trackside scenery clearance outside drivable road/shoulder across all 48 tracks & 4 eras', () => {
    let checkedProps = 0;
    for (const track of TRACKS) {
      for (const mirror of [false, true]) {
        const compiled = compileTrackSpline(track, mirror, 256);
        for (const sc of track.scenery) {
          if (sc.kind === 'arch' || sc.kind === 'ringGate') continue;
          const placed = resolveSafeSceneryPlacement(compiled, sc);
          if (!placed) continue;
          checkedProps++;
          const sm = placed.sample;
          const propRadius = getSceneryHorizontalRadius(sc.kind) * (sc.scale ?? 1.0);
          const hasWall = placed.lateralMeters < 0 ? sm.wallLeft : sm.wallRight;
          const drivableCorridor = hasWall
            ? sm.halfWidth + 2.0
            : sm.halfWidth + Math.max(4.5, sm.offroadMargin);
          // Prop inner edge MUST remain strictly outside drivable road/shoulder + safety buffer!
          const innerEdge = Math.abs(placed.lateralMeters) - propRadius;
          expect(innerEdge).toBeGreaterThanOrEqual(drivableCorridor + 2.4);
        }
      }
    }
    expect(checkedProps).toBeGreaterThan(500);
  });

  it('plants the start/finish gantry towers outside every barrier near the line and clear of the arch rule on all tracks (normal + mirror)', () => {
    const TOWER_HALF = 0.7;
    const CAMERA_MARGIN = 1.6;
    for (const track of TRACKS) {
      for (const mirror of [false, true]) {
        const compiled = compileTrackSpline(track, mirror, 256);
        const offset = computeGantryTowerOffset(compiled);
        const L = compiled.totalLength;
        let checked = 0;
        for (const sm of compiled.samples) {
          const distM = Math.min(sm.s, 1 - sm.s) * L;
          if (distM > 14) continue;
          checked++;
          for (const wall of [sm.wallLeft, sm.wallRight]) {
            // Inner guardrail (0.48 thick) or outer shoulder boundary wall (0.6 thick)
            const barrierOuter = sm.halfWidth + 1.35 + (wall ? 0.48 : sm.offroadMargin + 0.6);
            expect(offset).toBeGreaterThanOrEqual(barrierOuter + TOWER_HALF + CAMERA_MARGIN);
          }
        }
        expect(checked).toBeGreaterThan(0);
        const s0 = compiled.samples[0];
        const archHalfSpan = s0.halfWidth + Math.min(8, Math.max(3.5, s0.offroadMargin * 0.6)) + 1.5;
        expect(offset).toBeGreaterThanOrEqual(archHalfSpan + TOWER_HALF);
      }
    }
  });
});
