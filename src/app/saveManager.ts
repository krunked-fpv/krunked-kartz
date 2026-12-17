// ============================================================================
// KRUNKED KARTZ — SAVE MANAGER (localStorage persistence + strict sanitization)
// Zero external dependencies; graceful fallback on corrupt JSON or restricted storage.
// ============================================================================

import {
  DEFAULT_CONTROLLER_SETTINGS,
  DEFAULT_KEY_BINDINGS,
  SAVE_KEY,
  type AssetPackMode,
  type AudioSettings,
  type CameraViewMode,
  type CharacterDef,
  type ControllerSettings,
  type GamepadPreset,
  type GhostTape,
  type KartStyle,
  type KeyBindings,
  type RenderSettings,
  type ResolutionMode,
  type SaveData,
  type SpeedClassId,
  type TargetFps,
  type TouchControlsMode,
  type TouchLayoutStyle,
  type TouchpadSteerMode,
  type TrackRecord,
  type TrophyRank,
} from '../contracts/index.js';
import { CHARACTERS } from '../data/index.js';
import { DEFAULT_AUDIO_SETTINGS } from '../audio/index.js';

export { DEFAULT_CONTROLLER_SETTINGS };

export const SAVE_VERSION = 1 as const;

export const DEFAULT_RENDER_SETTINGS: RenderSettings = {
  targetFps: 120,
  classic60Snap: false,
  resolutionMode: 'native',
  cameraMode: 'chase',
  showRearMirror: true,
  showMinimap: true,
  showControlHints: true,
  kartStyle: '3d',
};

const VALID_KART_STYLES: readonly KartStyle[] = ['3d', '2d'];

const VALID_TROPHY_RANKS: readonly TrophyRank[] = ['none', 'bronze', 'silver', 'gold', 'master'];
const TROPHY_ORDER: Record<TrophyRank, number> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
  master: 4,
};

const VALID_TARGET_FPS: readonly TargetFps[] = [30, 60, 90, 120];
const VALID_RES_MODES: readonly ResolutionMode[] = ['native', 'retro320', 'retro240'];
const VALID_CAM_MODES: readonly CameraViewMode[] = ['chase', 'cockpit'];
const VALID_PACK_MODES: readonly AssetPackMode[] = ['builtin', 'custom'];
const VALID_GAMEPAD_PRESETS: readonly GamepadPreset[] = ['arcade', 'classic', 'onehand'];
const VALID_TOUCH_MODES: readonly TouchControlsMode[] = ['auto', 'on', 'off'];
const VALID_TOUCH_LAYOUTS: readonly TouchLayoutStyle[] = ['stick', 'buttons'];
const VALID_TOUCHPAD_MODES: readonly TouchpadSteerMode[] = ['auto', 'on', 'off'];

export function getDefaultUnlockedCharacterIds(): string[] {
  const defaults = CHARACTERS.filter((c) => c.unlockCondition.type === 'default').map((c) => c.id);
  if (defaults.length > 0) return defaults;
  return CHARACTERS.slice(0, 10).map((c) => c.id);
}

export const DEFAULT_CHARACTER_ID = CHARACTERS[1]?.id ?? 'racer-02';

export function createDefaultSaveData(): SaveData {
  return {
    version: SAVE_VERSION,
    selectedCharacterId: DEFAULT_CHARACTER_ID,
    selectedSpeedClass: 2,
    mirrorUnlocked: true,
    preferredPackMode: 'builtin',
    renderSettings: { ...DEFAULT_RENDER_SETTINGS },
    audioSettings: { ...DEFAULT_AUDIO_SETTINGS },
    keyBindings: { ...DEFAULT_KEY_BINDINGS },
    controllerSettings: { ...DEFAULT_CONTROLLER_SETTINGS },
    cupTrophies: {},
    trackRecords: {},
    missionMedals: {},
    ghosts: {},
    unlockedCharacters: getDefaultUnlockedCharacterIds(),
    totalRacesCompleted: 0,
    totalBattleWins: 0,
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clamp01(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(1, v));
}

function clampRange(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function sanitizeSpeedClass(v: unknown, fallback: SpeedClassId): SpeedClassId {
  if (v === 0 || v === 1 || v === 2 || v === 3) return v;
  return fallback;
}

function sanitizeTrophyRank(v: unknown): TrophyRank {
  if (typeof v === 'string' && (VALID_TROPHY_RANKS as readonly string[]).includes(v)) {
    return v as TrophyRank;
  }
  return 'none';
}

function sanitizeRenderSettings(raw: unknown): RenderSettings {
  const def = DEFAULT_RENDER_SETTINGS;
  if (!isPlainObject(raw)) return { ...def };
  return {
    targetFps: (VALID_TARGET_FPS as readonly number[]).includes(Number(raw.targetFps))
      ? (Number(raw.targetFps) as TargetFps)
      : def.targetFps,
    classic60Snap: typeof raw.classic60Snap === 'boolean' ? raw.classic60Snap : def.classic60Snap,
    resolutionMode:
      typeof raw.resolutionMode === 'string' &&
      (VALID_RES_MODES as readonly string[]).includes(raw.resolutionMode)
        ? (raw.resolutionMode as ResolutionMode)
        : def.resolutionMode,
    cameraMode:
      typeof raw.cameraMode === 'string' &&
      (VALID_CAM_MODES as readonly string[]).includes(raw.cameraMode)
        ? (raw.cameraMode as CameraViewMode)
        : def.cameraMode,
    showRearMirror: typeof raw.showRearMirror === 'boolean' ? raw.showRearMirror : def.showRearMirror,
    showMinimap: typeof raw.showMinimap === 'boolean' ? raw.showMinimap : def.showMinimap,
    showControlHints:
      typeof raw.showControlHints === 'boolean' ? raw.showControlHints : def.showControlHints,
    kartStyle:
      typeof raw.kartStyle === 'string' &&
      (VALID_KART_STYLES as readonly string[]).includes(raw.kartStyle)
        ? (raw.kartStyle as KartStyle)
        : def.kartStyle,
  };
}

function sanitizeAudioSettings(raw: unknown): AudioSettings {
  const def = DEFAULT_AUDIO_SETTINGS;
  if (!isPlainObject(raw)) return { ...def };
  return {
    masterVolume: clamp01(raw.masterVolume, def.masterVolume),
    musicVolume: clamp01(raw.musicVolume, def.musicVolume),
    sfxVolume: clamp01(raw.sfxVolume, def.sfxVolume),
    muted: typeof raw.muted === 'boolean' ? raw.muted : def.muted,
  };
}

function sanitizeKeyBindings(raw: unknown): KeyBindings {
  const def = DEFAULT_KEY_BINDINGS;
  if (!isPlainObject(raw)) return { ...def };
  const pick = (key: keyof KeyBindings): string => {
    const val = raw[key];
    if (typeof val === 'string' && val.trim().length > 0 && val.length <= 32) {
      return val.trim();
    }
    return def[key];
  };
  return {
    accelerate: pick('accelerate'),
    brake: pick('brake'),
    steerLeft: pick('steerLeft'),
    steerRight: pick('steerRight'),
    hopDrift: pick('hopDrift'),
    useItem: pick('useItem'),
    aimBackward: pick('aimBackward'),
    lookBack: pick('lookBack'),
    cameraToggle: pick('cameraToggle'),
    pause: pick('pause'),
  };
}

export function sanitizeControllerSettings(raw: unknown): ControllerSettings {
  const def = DEFAULT_CONTROLLER_SETTINGS;
  if (!isPlainObject(raw)) return { ...def };
  return {
    gamepadPreset:
      typeof raw.gamepadPreset === 'string' &&
      (VALID_GAMEPAD_PRESETS as readonly string[]).includes(raw.gamepadPreset)
        ? (raw.gamepadPreset as GamepadPreset)
        : def.gamepadPreset,
    stickDeadzone: clampRange(raw.stickDeadzone, 0.05, 0.45, def.stickDeadzone),
    steeringSensitivity: clampRange(raw.steeringSensitivity, 0.5, 2.0, def.steeringSensitivity),
    autoAccelerate:
      typeof raw.autoAccelerate === 'boolean' ? raw.autoAccelerate : def.autoAccelerate,
    rumbleEnabled:
      typeof raw.rumbleEnabled === 'boolean' ? raw.rumbleEnabled : def.rumbleEnabled,
    touchAutoGas: typeof raw.touchAutoGas === 'boolean' ? raw.touchAutoGas : def.touchAutoGas,
    touchControlsMode:
      typeof raw.touchControlsMode === 'string' &&
      (VALID_TOUCH_MODES as readonly string[]).includes(raw.touchControlsMode)
        ? (raw.touchControlsMode as TouchControlsMode)
        : def.touchControlsMode,
    touchLayout:
      typeof raw.touchLayout === 'string' &&
      (VALID_TOUCH_LAYOUTS as readonly string[]).includes(raw.touchLayout)
        ? (raw.touchLayout as TouchLayoutStyle)
        : def.touchLayout,
    touchpadSteer:
      typeof raw.touchpadSteer === 'string' &&
      (VALID_TOUCHPAD_MODES as readonly string[]).includes(raw.touchpadSteer)
        ? (raw.touchpadSteer as TouchpadSteerMode)
        : def.touchpadSteer,
  };
}

function sanitizeTrackRecords(raw: unknown): Record<string, TrackRecord> {
  if (!isPlainObject(raw)) return {};
  const out: Record<string, TrackRecord> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!isPlainObject(v)) continue;
    out[k] = {
      bestRaceSec:
        typeof v.bestRaceSec === 'number' && Number.isFinite(v.bestRaceSec) && v.bestRaceSec > 0
          ? v.bestRaceSec
          : null,
      bestLapSec:
        typeof v.bestLapSec === 'number' && Number.isFinite(v.bestLapSec) && v.bestLapSec > 0
          ? v.bestLapSec
          : null,
      bestCharacterId: typeof v.bestCharacterId === 'string' ? v.bestCharacterId : null,
      ringGoalMet: Boolean(v.ringGoalMet),
      shroomGoalMet: Boolean(v.shroomGoalMet),
      firstPlaceMet: Boolean(v.firstPlaceMet),
    };
  }
  return out;
}

function sanitizeGhosts(raw: unknown): Record<string, GhostTape> {
  if (!isPlainObject(raw)) return {};
  const out: Record<string, GhostTape> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!isPlainObject(v)) continue;
    if (
      typeof v.trackId !== 'string' ||
      typeof v.characterId !== 'string' ||
      typeof v.finishTimeSec !== 'number' ||
      !Number.isFinite(v.finishTimeSec) ||
      !Array.isArray(v.frames) ||
      v.frames.length < 2
    ) {
      continue;
    }
    const validFrames = v.frames
      .filter(
        (f): f is GhostTape['frames'][number] =>
          isPlainObject(f) &&
          typeof f.tick === 'number' &&
          typeof f.x === 'number' &&
          typeof f.y === 'number' &&
          typeof f.z === 'number' &&
          typeof f.yaw === 'number'
      )
      .slice(0, 3600)
      .map((f) => ({
        tick: f.tick,
        x: f.x,
        y: f.y,
        z: f.z,
        yaw: f.yaw,
        driftTier: (f.driftTier === 1 || f.driftTier === 2 || f.driftTier === 3 ? f.driftTier : 0) as 0 | 1 | 2 | 3,
        boostTier: (f.boostTier === 1 || f.boostTier === 2 || f.boostTier === 3 ? f.boostTier : 0) as 0 | 1 | 2 | 3,
      }));
    if (validFrames.length < 2) continue;
    out[k] = {
      trackId: v.trackId,
      mirror: Boolean(v.mirror),
      characterId: v.characterId,
      finishTimeSec: v.finishTimeSec,
      bestLapSec:
        typeof v.bestLapSec === 'number' && Number.isFinite(v.bestLapSec)
          ? v.bestLapSec
          : v.finishTimeSec / 3,
      sampleIntervalTicks:
        typeof v.sampleIntervalTicks === 'number' && v.sampleIntervalTicks >= 1
          ? Math.floor(v.sampleIntervalTicks)
          : 4,
      frames: validFrames,
    };
  }
  return out;
}

export function sanitizeSaveData(raw: unknown): SaveData {
  const def = createDefaultSaveData();
  if (!isPlainObject(raw)) return def;

  const validCharIds = new Set(CHARACTERS.map((c) => c.id));
  const selectedCharacterId =
    typeof raw.selectedCharacterId === 'string' && validCharIds.has(raw.selectedCharacterId)
      ? raw.selectedCharacterId
      : def.selectedCharacterId;

  const cupTrophies: Record<string, TrophyRank> = {};
  if (isPlainObject(raw.cupTrophies)) {
    for (const [k, v] of Object.entries(raw.cupTrophies)) {
      const rank = sanitizeTrophyRank(v);
      if (rank !== 'none') cupTrophies[k] = rank;
    }
  }

  const missionMedals: Record<string, TrophyRank> = {};
  if (isPlainObject(raw.missionMedals)) {
    for (const [k, v] of Object.entries(raw.missionMedals)) {
      const rank = sanitizeTrophyRank(v);
      if (rank !== 'none') missionMedals[k] = rank;
    }
  }

  const unlockedSet = new Set<string>(getDefaultUnlockedCharacterIds());
  if (Array.isArray(raw.unlockedCharacters)) {
    for (const id of raw.unlockedCharacters) {
      if (typeof id === 'string' && validCharIds.has(id)) {
        unlockedSet.add(id);
      }
    }
  }

  const preferredPackMode =
    typeof raw.preferredPackMode === 'string' &&
    (VALID_PACK_MODES as readonly string[]).includes(raw.preferredPackMode)
      ? (raw.preferredPackMode as AssetPackMode)
      : def.preferredPackMode;

  return {
    version: SAVE_VERSION,
    selectedCharacterId,
    selectedSpeedClass: sanitizeSpeedClass(raw.selectedSpeedClass, def.selectedSpeedClass),
    mirrorUnlocked: typeof raw.mirrorUnlocked === 'boolean' ? raw.mirrorUnlocked : def.mirrorUnlocked,
    preferredPackMode,
    renderSettings: sanitizeRenderSettings(raw.renderSettings),
    audioSettings: sanitizeAudioSettings(raw.audioSettings),
    keyBindings: sanitizeKeyBindings(raw.keyBindings),
    controllerSettings: sanitizeControllerSettings(raw.controllerSettings),
    cupTrophies,
    trackRecords: sanitizeTrackRecords(raw.trackRecords),
    missionMedals,
    ghosts: sanitizeGhosts(raw.ghosts),
    unlockedCharacters: Array.from(unlockedSet),
    totalRacesCompleted:
      typeof raw.totalRacesCompleted === 'number' &&
      Number.isFinite(raw.totalRacesCompleted) &&
      raw.totalRacesCompleted >= 0
        ? Math.floor(raw.totalRacesCompleted)
        : 0,
    totalBattleWins:
      typeof raw.totalBattleWins === 'number' &&
      Number.isFinite(raw.totalBattleWins) &&
      raw.totalBattleWins >= 0
        ? Math.floor(raw.totalBattleWins)
        : 0,
  };
}

export function cupTrophyKey(cupId: string, speedClass: SpeedClassId, mirror: boolean): string {
  return `${cupId}_${speedClass}_${mirror ? 'M' : 'N'}`;
}

export function trackRecordKey(trackId: string, mirror: boolean): string {
  return `${trackId}_${mirror ? 'M' : 'N'}`;
}

export function isBetterTrophy(next: TrophyRank, current: TrophyRank | undefined): boolean {
  return TROPHY_ORDER[next] > TROPHY_ORDER[current ?? 'none'];
}

export class SaveManager {
  private data: SaveData;

  constructor() {
    this.data = this.load();
  }

  load(): SaveData {
    try {
      if (typeof window === 'undefined' || !window.localStorage) {
        return createDefaultSaveData();
      }
      const raw = window.localStorage.getItem(SAVE_KEY);
      if (!raw) return createDefaultSaveData();
      const parsed: unknown = JSON.parse(raw);
      return sanitizeSaveData(parsed);
    } catch {
      return createDefaultSaveData();
    }
  }

  private tryPersist(data: SaveData): boolean {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    try {
      window.localStorage.setItem(SAVE_KEY, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  }

  save(): boolean {
    if (this.tryPersist(this.data)) return true;

    // Storage quota full: evict only the fewest heaviest ghosts needed to keep
    // core progress saved instead of wiping all previously saved ghosts at once.
    const ghostEntries = Object.entries(this.data.ghosts);
    if (ghostEntries.length === 0) return false;

    const bySizeDesc = ghostEntries
      .map(([key, tape]) => ({ key, size: JSON.stringify(tape).length }))
      .sort((a, b) => b.size - a.size);

    const remaining: Record<string, GhostTape> = { ...this.data.ghosts };
    for (let i = 0; i < bySizeDesc.length; i++) {
      delete remaining[bySizeDesc[i].key];
      const candidate: SaveData = { ...this.data, ghosts: remaining };
      if (this.tryPersist(candidate)) {
        this.data.ghosts = remaining;
        return true;
      }
    }

    return false;
  }

  getData(): SaveData {
    return this.data;
  }

  reset(): SaveData {
    this.data = createDefaultSaveData();
    this.save();
    return this.data;
  }

  setSelectedCharacter(characterId: string): void {
    this.data.selectedCharacterId = characterId;
    this.save();
  }

  setSelectedSpeedClass(speedClass: SpeedClassId): void {
    this.data.selectedSpeedClass = speedClass;
    this.save();
  }

  setPreferredPackMode(mode: AssetPackMode): void {
    this.data.preferredPackMode = mode;
    this.save();
  }

  updateRenderSettings(patch: Partial<RenderSettings>): RenderSettings {
    this.data.renderSettings = sanitizeRenderSettings({
      ...this.data.renderSettings,
      ...patch,
    });
    this.save();
    return this.data.renderSettings;
  }

  updateAudioSettings(patch: Partial<AudioSettings>): AudioSettings {
    this.data.audioSettings = sanitizeAudioSettings({
      ...this.data.audioSettings,
      ...patch,
    });
    this.save();
    return this.data.audioSettings;
  }

  updateKeyBindings(patch: Partial<KeyBindings>): KeyBindings {
    this.data.keyBindings = sanitizeKeyBindings({
      ...this.data.keyBindings,
      ...patch,
    });
    this.save();
    return this.data.keyBindings;
  }

  resetKeyBindings(): KeyBindings {
    this.data.keyBindings = { ...DEFAULT_KEY_BINDINGS };
    this.save();
    return this.data.keyBindings;
  }

  updateControllerSettings(patch: Partial<ControllerSettings>): ControllerSettings {
    this.data.controllerSettings = sanitizeControllerSettings({
      ...this.data.controllerSettings,
      ...patch,
    });
    this.save();
    return this.data.controllerSettings;
  }

  resetControllerSettings(): ControllerSettings {
    this.data.controllerSettings = { ...DEFAULT_CONTROLLER_SETTINGS };
    this.save();
    return this.data.controllerSettings;
  }

  getTrackRecord(trackId: string, mirror: boolean): TrackRecord | null {
    return this.data.trackRecords[trackRecordKey(trackId, mirror)] ?? null;
  }

  recordTrackResult(params: {
    trackId: string;
    mirror: boolean;
    characterId: string;
    finishTimeSec: number;
    bestLapSec: number | null;
    rank: number;
    rings: number;
    ringQuota: number;
    goldenShrooms: number;
    shroomQuota: number;
  }): { isNewBestRace: boolean; isNewBestLap: boolean } {
    const key = trackRecordKey(params.trackId, params.mirror);
    const prev: TrackRecord = this.data.trackRecords[key] ?? {
      bestRaceSec: null,
      bestLapSec: null,
      bestCharacterId: null,
      ringGoalMet: false,
      shroomGoalMet: false,
      firstPlaceMet: false,
    };

    const isNewBestRace =
      params.finishTimeSec > 0 &&
      (prev.bestRaceSec === null || params.finishTimeSec < prev.bestRaceSec);
    const isNewBestLap =
      params.bestLapSec !== null &&
      params.bestLapSec > 0 &&
      (prev.bestLapSec === null || params.bestLapSec < prev.bestLapSec);

    this.data.trackRecords[key] = {
      bestRaceSec: isNewBestRace ? params.finishTimeSec : prev.bestRaceSec,
      bestLapSec: isNewBestLap ? params.bestLapSec : prev.bestLapSec,
      bestCharacterId: isNewBestRace ? params.characterId : prev.bestCharacterId,
      ringGoalMet: prev.ringGoalMet || params.rings >= params.ringQuota,
      shroomGoalMet: prev.shroomGoalMet || params.goldenShrooms >= params.shroomQuota,
      firstPlaceMet: prev.firstPlaceMet || params.rank === 1,
    };
    this.data.totalRacesCompleted++;
    this.save();
    return { isNewBestRace, isNewBestLap };
  }

  getGhost(trackId: string, mirror: boolean): GhostTape | null {
    return this.data.ghosts[trackRecordKey(trackId, mirror)] ?? null;
  }

  saveGhost(tape: GhostTape): boolean {
    const key = trackRecordKey(tape.trackId, tape.mirror);
    const prev = this.data.ghosts[key];
    if (prev && tape.finishTimeSec >= prev.finishTimeSec) {
      return false;
    }

    const nextGhosts: Record<string, GhostTape> = {
      ...this.data.ghosts,
      [key]: tape,
    };
    const nextData: SaveData = {
      ...this.data,
      ghosts: nextGhosts,
    };

    if (!this.tryPersist(nextData)) {
      return false;
    }

    this.data.ghosts = nextGhosts;
    return true;
  }

  getCupTrophy(cupId: string, speedClass: SpeedClassId, mirror: boolean): TrophyRank {
    return this.data.cupTrophies[cupTrophyKey(cupId, speedClass, mirror)] ?? 'none';
  }

  recordCupTrophy(
    cupId: string,
    speedClass: SpeedClassId,
    mirror: boolean,
    rank: TrophyRank
  ): string[] {
    const key = cupTrophyKey(cupId, speedClass, mirror);
    if (isBetterTrophy(rank, this.data.cupTrophies[key])) {
      this.data.cupTrophies[key] = rank;
    }
    if (speedClass === 3 && rank !== 'none') {
      this.data.mirrorUnlocked = true;
    }
    const newlyUnlocked = this.evaluateCharacterUnlocks();
    this.save();
    return newlyUnlocked;
  }

  recordMissionMedal(missionId: string, medal: TrophyRank): string[] {
    if (isBetterTrophy(medal, this.data.missionMedals[missionId])) {
      this.data.missionMedals[missionId] = medal;
    }
    const newlyUnlocked = this.evaluateCharacterUnlocks();
    this.save();
    return newlyUnlocked;
  }

  recordBattleWin(): void {
    this.data.totalBattleWins++;
    this.save();
  }

  isCharacterUnlocked(characterId: string): boolean {
    return this.data.unlockedCharacters.includes(characterId);
  }

  evaluateCharacterUnlocks(characters: readonly CharacterDef[] = CHARACTERS): string[] {
    const unlocked = new Set(this.data.unlockedCharacters);
    const newlyUnlocked: string[] = [];

    const earnedTrophyCount = Object.values(this.data.cupTrophies).filter((r) => r !== 'none').length;
    const earnedMissionCount = Object.values(this.data.missionMedals).filter((r) => r !== 'none').length;
    const wonCupIds = new Set<string>();
    for (const [k, rank] of Object.entries(this.data.cupTrophies)) {
      if (rank !== 'none') {
        const parts = k.split('_');
        if (parts.length >= 3) {
          wonCupIds.add(parts.slice(0, -2).join('_'));
        }
      }
    }

    for (const ch of characters) {
      if (unlocked.has(ch.id)) continue;
      const cond = ch.unlockCondition;
      let met = false;
      if (cond.type === 'default') {
        met = true;
      } else if (cond.type === 'cup') {
        met = wonCupIds.has(cond.cupId);
      } else if (cond.type === 'missions') {
        met = earnedMissionCount >= cond.count;
      } else if (cond.type === 'trophies') {
        met = earnedTrophyCount >= cond.count;
      }
      if (met) {
        unlocked.add(ch.id);
        newlyUnlocked.push(ch.id);
      }
    }

    if (newlyUnlocked.length > 0) {
      this.data.unlockedCharacters = Array.from(unlocked);
    }
    return newlyUnlocked;
  }
}
