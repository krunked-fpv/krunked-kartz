// ============================================================================
// KRUNKED KARTZ — FULL ARCADE MENUS, RESULTS, PODIUM & TROPHY ROOM OVERLAY
// Zero external CDN links. Live Built-In <-> Custom Pack sprite previews with
// automatic RGBA + pmap/LUT decoding, accessible focus states, zero clipping.
// ============================================================================

import {
  CUP_POINTS,
  SIM_DT,
  SPEED_CLASSES,
  SPRITESHEET_CONFIG,
  type ArenaLayoutKind,
  type AssetPackMode,
  type AudioSettings,
  type BattleModeType,
  type CameraViewMode,
  type CharacterDef,
  type EraId,
  type GameMode,
  type GrandPrixSession,
  type KeyBindings,
  type MissionType,
  type RenderSettings,
  type ResolutionMode,
  type SaveData,
  type SimState,
  type SpeedClassId,
  type TargetFps,
  type TrophyRank,
  type UiScreenId,
} from '../contracts/index.js';
import {
  ARENAS,
  CHARACTERS,
  CUPS,
  MISSIONS,
  TRACKS,
  getArenaDef,
  getCharacterDef,
  getCupDef,
  getMissionDef,
  getTrackDef,
} from '../data/index.js';
import {
  computeCupStandings,
  computeTrophyRank,
} from '../sim/index.js';
import { inspectSpritesheetAsset } from '../render/index.js';
import type { BuiltinAssetPack } from '../assets/builtinPack.js';
import type { PackManager, PackManagerStatus } from '../assets/packManager.js';
import type { UiSoundKind } from '../audio/index.js';
import { formatKeyCodeLabel } from '../input/inputManager.js';
import { cupTrophyKey, trackRecordKey } from '../app/saveManager.js';
import { formatOrdinal, formatRaceTime } from './hud.js';

export type PendingDestination =
  | 'grandPrix'
  | 'quickRace'
  | 'timeTrial'
  | 'battle';

export interface RaceFinishSummary {
  mode: GameMode;
  state: SimState;
  isNewBestRace: boolean;
  isNewBestLap: boolean;
  ghostSaved: boolean;
  newlyUnlockedIds: string[];
  gpSession: GrandPrixSession | null;
  cupTrophyEarned: TrophyRank;
}

export interface MenuCallbacks {
  playUiSound: (kind: UiSoundKind) => void;
  navigate: (screen: UiScreenId) => void;
  startQuickRace: (trackId: string, opts: { characterIds: string[]; speedClass: SpeedClassId; mirror: boolean; humanCount: number }) => void;
  startTimeTrial: (trackId: string, opts: { characterId: string; speedClass: SpeedClassId; mirror: boolean }) => void;
  startGrandPrix: (cupId: string, opts: { characterIds: string[]; speedClass: SpeedClassId; mirror: boolean; humanCount: number }) => void;
  startBattle: (arenaId: string, opts: { battleMode: BattleModeType; characterIds: string[]; humanCount: number }) => void;
  startMission: (missionId: string) => void;
  resumeRace: () => void;
  restartCurrent: () => void;
  nextGrandPrixRace: () => void;
  openCupPodium: () => void;
  quitToTitle: () => void;
  selectCharacter: (characterId: string) => void;
  selectSpeedClass: (speedClass: SpeedClassId) => void;
  selectTrophyCharacter: (characterId: string) => void;
  updateRenderSettings: (patch: Partial<RenderSettings>) => void;
  updateAudioSettings: (patch: Partial<AudioSettings>) => void;
  startKeyRebind: (action: keyof KeyBindings, onCaptured: () => void) => void;
  resetKeyBindings: () => void;
  setPackMode: (mode: AssetPackMode) => Promise<void>;
  importCustomPackFolder: (files: FileList) => Promise<void>;
  clearCustomPack: () => Promise<void>;
  resetSave: () => void;
}

const ERA_LABELS: Record<EraId, string> = {
  vr: 'VR',
  super16: 'SUPER 16-BIT',
  advance: 'ADVANCE',
  ultra64: 'ULTRA 64',
};

const ERA_ORDER: readonly EraId[] = ['vr', 'super16', 'advance', 'ultra64'];

const ARENA_LAYOUT_LABELS: Record<ArenaLayoutKind, string> = {
  ultra3d: 'ULTRA 3D',
  super16: 'SUPER 16-BIT',
  cageManifold: 'CAGE MANIFOLD',
};

const ARENA_LAYOUT_ORDER: readonly ArenaLayoutKind[] = [
  'ultra3d',
  'super16',
  'cageManifold',
];

const BATTLE_MODE_SPECS: ReadonlyArray<{
  id: BattleModeType;
  label: string;
  rules: string;
}> = [
  {
    id: 'elimination',
    label: 'CLASSIC ELIMINATION',
    rules: 'Classic Elimination: 3 HP Balloons, Best of 3',
  },
  {
    id: 'relic',
    label: 'RELIC KEEP-AWAY',
    rules: 'Relic Keep-Away: Hold the Golden Orb to score — tackle to steal!',
  },
  {
    id: 'gloveKO',
    label: 'POWER-GLOVE KO',
    rules: 'Power-Glove KO: Charge & punch rivals for knockouts!',
  },
];

const MISSION_TYPE_LABELS: Record<MissionType, string> = {
  gates: 'GATES',
  driftgates: 'DRIFT GATES',
  jewels: 'JEWELS',
  driftboosts: 'DRIFT BOOSTS',
  enemies: 'ENEMIES',
  avoidShards: 'AVOID SHARDS',
  race: 'RACE',
  bossFight: 'BOSS FIGHT',
};

const MISSION_TYPE_ORDER: readonly MissionType[] = [
  'gates',
  'driftgates',
  'jewels',
  'driftboosts',
  'enemies',
  'avoidShards',
  'race',
  'bossFight',
];

const MISSION_TYPE_STYLES: Record<
  MissionType,
  { border: string; color: string; bg: string }
> = {
  gates: { border: '#00e5ff', color: '#7af2ff', bg: 'rgba(8, 44, 68, 0.84)' },
  driftgates: { border: '#ff2bd6', color: '#ff8ef0', bg: 'rgba(68, 12, 62, 0.84)' },
  jewels: { border: '#38ff7a', color: '#85ffb0', bg: 'rgba(10, 58, 28, 0.84)' },
  driftboosts: { border: '#ffd43b', color: '#ffe47a', bg: 'rgba(72, 52, 8, 0.84)' },
  enemies: { border: '#ff7b29', color: '#ffb57d', bg: 'rgba(70, 28, 10, 0.84)' },
  avoidShards: { border: '#a864ff', color: '#d4b0ff', bg: 'rgba(42, 16, 76, 0.84)' },
  race: { border: '#38b6ff', color: '#8fd8ff', bg: 'rgba(10, 42, 74, 0.84)' },
  bossFight: { border: '#ff3b5c', color: '#ff8da1', bg: 'rgba(82, 12, 28, 0.90)' },
};

const KEYBIND_LABELS: Array<{ key: keyof KeyBindings; label: string }> = [
  { key: 'accelerate', label: 'Accelerate' },
  { key: 'brake', label: 'Brake / Reverse' },
  { key: 'steerLeft', label: 'Steer Left' },
  { key: 'steerRight', label: 'Steer Right' },
  { key: 'hopDrift', label: 'Hop / Drift' },
  { key: 'useItem', label: 'Use / Trail Item' },
  { key: 'aimBackward', label: 'Aim Backward' },
  { key: 'lookBack', label: 'Look Back' },
  { key: 'cameraToggle', label: 'Camera View' },
  { key: 'pause', label: 'Pause Menu' },
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderStarsHtml(rating: number): string {
  let out = '<div class="kk-stars">';
  for (let i = 1; i <= 5; i++) {
    out += `<span class="kk-star${i <= rating ? ' is-filled' : ''}"></span>`;
  }
  out += '</div>';
  return out;
}

function formatTrophyLabel(rank: TrophyRank): string {
  if (rank === 'none') return 'NONE';
  return rank.toUpperCase();
}

function describeUnlock(char: CharacterDef): string {
  const c = char.unlockCondition;
  if (c.type === 'default') return 'Unlocked';
  if (c.type === 'cup') return `Win ${getCupDef(c.cupId).name}`;
  if (c.type === 'missions') return `Complete ${c.count} Missions`;
  return `Earn ${c.count} Cup Trophies`;
}

/**
 * Renders a crisp 64x64 preview cell for a racer from the active PackManager
 * (automatically handling both Built-In RGBA sheets and Custom Pack indexed pmap+LUT sheets).
 */
export function renderCharacterPreviewCanvas(
  char: CharacterDef,
  packManager: PackManager,
  builtinPack: BuiltinAssetPack,
  angleIndex = 16
): HTMLCanvasElement {
  const cell = SPRITESHEET_CONFIG.cellSize;
  const out = document.createElement('canvas');
  out.width = cell;
  out.height = cell;
  out.className = 'kk-pixel';
  const ctx = out.getContext('2d');
  if (!ctx) return out;
  ctx.imageSmoothingEnabled = false;

  const sheet = packManager.getSpriteCanvasOrImage(char.spriteKey);
  if (!sheet) {
    const fallback = builtinPack.getCharacterPreviewCanvas(char.id, angleIndex);
    if (fallback) ctx.drawImage(fallback, 0, 0);
    return out;
  }

  const sw = sheet instanceof HTMLCanvasElement ? sheet.width : sheet.naturalWidth || sheet.width;
  const sh = sheet instanceof HTMLCanvasElement ? sheet.height : sheet.naturalHeight || sheet.height;
  const cellW = Math.max(1, Math.floor(sw / SPRITESHEET_CONFIG.gridCols));
  const cellH = Math.max(1, Math.floor(sh / SPRITESHEET_CONFIG.gridRows));
  const clamped = Math.max(0, Math.min(SPRITESHEET_CONFIG.angleSlices - 1, angleIndex));
  const col = clamped % SPRITESHEET_CONFIG.gridCols;
  const row = Math.floor(clamped / SPRITESHEET_CONFIG.gridCols);

  ctx.drawImage(sheet, col * cellW, row * cellH, cellW, cellH, 0, 0, cell, cell);

  // If Custom Pack uses indexed grayscale/RG pmap, remap pixels through the racer's 8x8 palette LUT
  if (packManager.getMode() === 'custom' && packManager.hasCustomAsset('sprite', char.spriteKey)) {
    const meta = inspectSpritesheetAsset(sheet);
    if (meta.spriteMode > 0) {
      const palAsset = packManager.getPaletteCanvasOrImage(char.paletteKey);
      if (palAsset) {
        const palCanvas = document.createElement('canvas');
        palCanvas.width = SPRITESHEET_CONFIG.lutSize;
        palCanvas.height = SPRITESHEET_CONFIG.lutSize;
        const pCtx = palCanvas.getContext('2d');
        if (pCtx) {
          pCtx.imageSmoothingEnabled = false;
          pCtx.drawImage(palAsset, 0, 0, SPRITESHEET_CONFIG.lutSize, SPRITESHEET_CONFIG.lutSize);
          try {
            const palData = pCtx.getImageData(0, 0, 8, 8).data;
            const imgData = ctx.getImageData(0, 0, cell, cell);
            const d = imgData.data;
            for (let i = 0; i < d.length; i += 4) {
              if (d[i + 3] < 90) {
                d[i + 3] = 0;
                continue;
              }
              let lutIdx = 0;
              if (meta.spriteMode === 1) {
                const rawIdx = (d[i] / 255) * meta.pmapScale;
                lutIdx = Math.max(0, Math.min(63, Math.floor(rawIdx + 0.25)));
              } else {
                // Retail RG pmap: R = col 0..7, G = OpenGL bottom-up row (239/255 -> top PNG row 0)
                const cIdx = Math.max(0, Math.min(7, Math.floor((d[i] / 255) * 7.999)));
                const rIdx = 7 - Math.max(0, Math.min(7, Math.floor((d[i + 1] / 255) * 7.999)));
                lutIdx = rIdx * 8 + cIdx;
              }
              const pOff = lutIdx * 4;
              const palAlpha = palData[pOff + 3];
              if (palAlpha < 128) {
                d[i] = 0;
                d[i + 1] = 0;
                d[i + 2] = 0;
                d[i + 3] = 0;
              } else {
                d[i] = palData[pOff];
                d[i + 1] = palData[pOff + 1];
                d[i + 2] = palData[pOff + 2];
                d[i + 3] = 255;
              }
            }
            ctx.putImageData(imgData, 0, 0);
          } catch {
            // Keep raw cell if canvas readback restricted
          }
        }
      }
    }
  }

  return out;
}

export class MenusManager {
  private readonly overlay: HTMLDivElement;
  private readonly folderInput: HTMLInputElement;
  private readonly packManager: PackManager;
  private readonly builtinPack: BuiltinAssetPack;
  private readonly cb: MenuCallbacks;

  private currentScreen: UiScreenId = 'title';
  private returnScreenFromOptions: UiScreenId = 'title';

  // Selection flow state
  private destination: PendingDestination = 'quickRace';
  private splitHumanCount = 1;
  private activePickerSlot = 0;
  private selectedCharactersBySlot: string[] = ['racer-01', 'racer-02', 'racer-03', 'racer-04'];
  private selectedMirror = false;
  private cupEraFilter: EraId | 'all' = 'all';
  private trackEraFilter: EraId | 'all' = 'all';
  private arenaLayoutFilter: ArenaLayoutKind | 'all' = 'all';
  private missionTypeFilter: MissionType | 'all' = 'all';
  private selectedBattleMode: BattleModeType = 'elimination';
  private battlePlayers = 1;
  private trophySelectedCharId = 'racer-01';
  private rebindingAction: keyof KeyBindings | null = null;
  private confirmResetSave = false;

  private lastSave: SaveData | null = null;
  private lastPackStatus: PackManagerStatus;
  private lastFinishSummary: RaceFinishSummary | null = null;
  private previewCacheKey = '';
  private readonly previewCache = new Map<string, HTMLCanvasElement>();

  constructor(
    container: HTMLElement,
    packManager: PackManager,
    builtinPack: BuiltinAssetPack,
    callbacks: MenuCallbacks
  ) {
    this.packManager = packManager;
    this.builtinPack = builtinPack;
    this.cb = callbacks;
    this.lastPackStatus = packManager.getStatus();

    this.overlay = document.createElement('div');
    this.overlay.className = 'kk-menu-overlay is-visible kk-title-backdrop';
    container.appendChild(this.overlay);

    // Hidden folder picker for Load Custom Pack
    this.folderInput = document.createElement('input');
    this.folderInput.type = 'file';
    this.folderInput.multiple = true;
    this.folderInput.setAttribute('webkitdirectory', '');
    this.folderInput.setAttribute('directory', '');
    this.folderInput.style.display = 'none';
    this.folderInput.addEventListener('change', () => {
      const files = this.folderInput.files;
      if (files && files.length > 0) {
        void this.cb.importCustomPackFolder(files);
      }
      this.folderInput.value = '';
    });
    container.appendChild(this.folderInput);
  }

  getScreen(): UiScreenId {
    return this.currentScreen;
  }

  getTrophySelectedCharacterId(): string {
    return this.trophySelectedCharId;
  }

  setFinishSummary(summary: RaceFinishSummary | null): void {
    this.lastFinishSummary = summary;
  }

  showScreen(screen: UiScreenId, save: SaveData, packStatus?: PackManagerStatus): void {
    if (screen === 'options' && this.currentScreen !== 'options') {
      this.returnScreenFromOptions = this.currentScreen;
    }
    this.currentScreen = screen;
    this.lastSave = save;
    if (packStatus) this.lastPackStatus = packStatus;
    this.confirmResetSave = false;
    this.rebindingAction = null;

    if (this.selectedCharactersBySlot[0] !== save.selectedCharacterId) {
      this.selectedCharactersBySlot[0] = save.selectedCharacterId;
    }

    if (screen === 'racing') {
      this.overlay.classList.remove('is-visible');
      this.overlay.innerHTML = '';
      return;
    }

    this.overlay.className = 'kk-menu-overlay is-visible';
    if (screen === 'title') {
      this.overlay.classList.add('kk-title-backdrop');
    } else if (screen === 'trophyRoom') {
      this.overlay.classList.add('kk-trophy-overlay');
    } else {
      this.overlay.classList.add('kk-menu-backdrop');
    }

    this.renderCurrent(save);
  }

  refresh(save: SaveData, packStatus: PackManagerStatus): void {
    this.lastSave = save;
    this.lastPackStatus = packStatus;
    if (this.currentScreen !== 'racing') {
      this.renderCurrent(save);
    }
  }

  dispose(): void {
    this.overlay.remove();
    this.folderInput.remove();
    this.previewCache.clear();
  }

  // ---------------------------------------------------------------------------
  // Preview Cache
  // ---------------------------------------------------------------------------

  private getPreviewClone(char: CharacterDef, angleIndex = 16): HTMLCanvasElement {
    const key = `${this.lastPackStatus.mode}:${this.lastPackStatus.loadedSpriteCount}:${this.lastPackStatus.loadedPaletteCount}`;
    if (key !== this.previewCacheKey) {
      this.previewCache.clear();
      this.previewCacheKey = key;
    }
    const cacheId = `${char.id}_${angleIndex}`;
    let cached = this.previewCache.get(cacheId);
    if (!cached) {
      cached = renderCharacterPreviewCanvas(char, this.packManager, this.builtinPack, angleIndex);
      this.previewCache.set(cacheId, cached);
    }
    const clone = document.createElement('canvas');
    clone.width = cached.width;
    clone.height = cached.height;
    clone.className = 'kk-pixel';
    const ctx = clone.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(cached, 0, 0);
    }
    return clone;
  }

  // ---------------------------------------------------------------------------
  // Render Dispatcher
  // ---------------------------------------------------------------------------

  private renderCurrent(save: SaveData): void {
    switch (this.currentScreen) {
      case 'title':
        this.renderTitle(save);
        break;
      case 'modeSelect':
        this.renderSplitScreenSetup(save);
        break;
      case 'characterSelect':
        this.renderCharacterSelect(save);
        break;
      case 'cupSelect':
        this.renderCupSelect(save);
        break;
      case 'trackSelect':
        this.renderTrackSelect(save);
        break;
      case 'battleSelect':
        this.renderBattleSelect(save);
        break;
      case 'missionSelect':
        this.renderMissionSelect(save);
        break;
      case 'paused':
        this.renderPaused();
        break;
      case 'options':
        this.renderOptions(save);
        break;
      case 'raceResults':
        this.renderRaceResults(save);
        break;
      case 'cupPodium':
        this.renderCupPodium(save);
        break;
      case 'trophyRoom':
        this.renderTrophyRoom(save);
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Asset Pack Bar Builder (shared by Title & Options)
  // ---------------------------------------------------------------------------

  private buildPackBarElement(): HTMLDivElement {
    const status = this.lastPackStatus;
    const bar = document.createElement('div');
    bar.className = 'kk-pack-bar';

    const info = document.createElement('div');
    info.className = 'kk-pack-info';

    const badge = document.createElement('span');
    badge.className = `kk-pack-badge ${status.mode === 'custom' ? 'is-custom' : 'is-builtin'}`;
    badge.textContent =
      status.mode === 'custom' ? 'CUSTOM PACK ACTIVE' : 'BUILT-IN KRUNKED ART';

    const meta = document.createElement('span');
    meta.className = 'kk-pack-meta';
    if (status.loading) {
      meta.textContent = 'Loading asset pack...';
    } else if (status.mode === 'custom') {
      meta.textContent = `${status.loadedSpriteCount} sprites • ${status.loadedPaletteCount} palettes • ${status.audioCount} audio (${status.customSource})`;
    } else if (status.customAvailable) {
      meta.textContent = `Custom Pack ready (${status.spriteCount} sprites detected via ${status.customSource})`;
    } else {
      meta.textContent = 'Procedural 16-bit/32-bit sprites + Web Audio synth';
    }

    info.appendChild(badge);
    info.appendChild(meta);

    if (status.error) {
      const err = document.createElement('span');
      err.className = 'kk-pack-error';
      err.textContent = status.error;
      info.appendChild(err);
    }

    const actions = document.createElement('div');
    actions.className = 'kk-pack-actions';

    const btnBuiltin = document.createElement('button');
    btnBuiltin.className = `kk-btn kk-btn-sm${status.mode === 'builtin' ? ' kk-btn-active' : ''}`;
    btnBuiltin.textContent = 'USE BUILT-IN ART';
    btnBuiltin.disabled = status.loading;
    btnBuiltin.onclick = () => {
      this.cb.playUiSound('toggle');
      void this.cb.setPackMode('builtin');
    };

    const btnCustom = document.createElement('button');
    btnCustom.className = `kk-btn kk-btn-sm${status.mode === 'custom' ? ' kk-btn-active' : ''}`;
    btnCustom.textContent = 'USE CUSTOM PACK';
    btnCustom.disabled = status.loading || !status.customAvailable;
    btnCustom.title = status.customAvailable
      ? 'Switch live to Custom Pack art & audio'
      : 'Import a Custom Pack folder first';
    btnCustom.onclick = () => {
      this.cb.playUiSound('toggle');
      void this.cb.setPackMode('custom');
    };

    const btnLoad = document.createElement('button');
    btnLoad.className = 'kk-btn kk-btn-sm kk-btn-cyan';
    btnLoad.textContent = 'LOAD CUSTOM PACK';
    btnLoad.disabled = status.loading;
    btnLoad.onclick = () => {
      this.cb.playUiSound('confirm');
      this.folderInput.click();
    };

    const btnClear = document.createElement('button');
    btnClear.className = 'kk-btn kk-btn-sm kk-btn-danger';
    btnClear.textContent = 'CLEAR';
    btnClear.disabled = status.loading || (!status.indexedDbAvailable && status.mode !== 'custom');
    btnClear.onclick = () => {
      this.cb.playUiSound('back');
      void this.cb.clearCustomPack();
    };

    actions.appendChild(btnBuiltin);
    actions.appendChild(btnCustom);
    actions.appendChild(btnLoad);
    actions.appendChild(btnClear);

    bar.appendChild(info);
    bar.appendChild(actions);
    return bar;
  }

  // ---------------------------------------------------------------------------
  // 1. TITLE SCREEN
  // ---------------------------------------------------------------------------

  private renderTitle(save: SaveData): void {
    const trophies = Object.values(save.cupTrophies).filter((t) => t !== 'none').length;
    const maxCupTrophies = CUPS.length * SPEED_CLASSES.length * 2;
    const medals = Object.values(save.missionMedals).filter((m) => m !== 'none').length;

    this.overlay.innerHTML = '';
    const layout = document.createElement('div');
    layout.className = 'kk-title-layout';

    const top = document.createElement('div');
    top.className = 'kk-title-top';
    top.innerHTML = `
      <div class="kk-logo-wrap">
        <div class="kk-logo-kicker"><span>MULTI-ERA RETRO 3D ARCADE RACER</span><span>•</span><span>60 HZ SIM</span></div>
        <h1 class="kk-logo-title">KRUNKED KARTZ</h1>
        <div class="kk-logo-sub">${CUPS.length} Cups • ${TRACKS.length} Tracks • ${ARENAS.length} Arenas • ${MISSIONS.length} Missions • ${CHARACTERS.length} Racers • 1P–4P Split-Screen</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
        <span class="kk-pill kk-medal-gold">🏆 ${trophies}/${maxCupTrophies} CUPS</span>
        <span class="kk-pill kk-pill-ultra64">★ ${medals}/${MISSIONS.length} MISSIONS</span>
        <span class="kk-pill">${save.unlockedCharacters.length}/${CHARACTERS.length} RACERS</span>
      </div>
    `;

    const center = document.createElement('div');
    center.className = 'kk-title-center';

    const nav = document.createElement('div');
    nav.className = 'kk-title-nav';

    const menuItems: Array<{ label: string; primary?: boolean; action: () => void }> = [
      {
        label: '🏆 GRAND PRIX',
        primary: true,
        action: () => {
          this.destination = 'grandPrix';
          this.splitHumanCount = 1;
          this.activePickerSlot = 0;
          this.cb.navigate('characterSelect');
        },
      },
      {
        label: '🏁 QUICK RACE',
        action: () => {
          this.destination = 'quickRace';
          this.splitHumanCount = 1;
          this.activePickerSlot = 0;
          this.cb.navigate('characterSelect');
        },
      },
      {
        label: '⏱ TIME TRIALS',
        action: () => {
          this.destination = 'timeTrial';
          this.splitHumanCount = 1;
          this.activePickerSlot = 0;
          this.cb.navigate('characterSelect');
        },
      },
      {
        label: '💥 BATTLE MANIA',
        action: () => {
          this.destination = 'battle';
          this.splitHumanCount = 1;
          this.battlePlayers = 1;
          this.activePickerSlot = 0;
          this.cb.navigate('battleSelect');
        },
      },
      {
        label: '🎯 MISSION MANIA',
        action: () => this.cb.navigate('missionSelect'),
      },
      {
        label: '🎮 SPLIT-SCREEN',
        action: () => {
          this.splitHumanCount = Math.max(2, this.splitHumanCount);
          this.cb.navigate('modeSelect');
        },
      },
      {
        label: '🏛 TROPHY ROOM',
        action: () => {
          this.trophySelectedCharId = save.selectedCharacterId;
          this.cb.selectTrophyCharacter(this.trophySelectedCharId);
          this.cb.navigate('trophyRoom');
        },
      },
      {
        label: '⚙ OPTIONS',
        action: () => this.cb.navigate('options'),
      },
    ];

    for (const item of menuItems) {
      const btn = document.createElement('button');
      btn.className = `kk-btn${item.primary ? ' kk-btn-primary' : ''}`;
      btn.textContent = item.label;
      btn.onclick = () => {
        this.cb.playUiSound('confirm');
        item.action();
      };
      nav.appendChild(btn);
    }

    center.appendChild(nav);

    layout.appendChild(top);
    layout.appendChild(center);
    layout.appendChild(this.buildPackBarElement());
    this.overlay.appendChild(layout);
  }

  // ---------------------------------------------------------------------------
  // 2. SPLIT-SCREEN SETUP (modeSelect)
  // ---------------------------------------------------------------------------

  private renderSplitScreenSetup(save: SaveData): void {
    this.overlay.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = 'kk-screen-shell';

    shell.innerHTML = `
      <div class="kk-screen-header">
        <div>
          <h2 class="kk-screen-title">SPLIT-SCREEN MULTIPLAYER</h2>
          <div class="kk-screen-sub">2P–4P local keyboard + Standard Gamepad API (plug in up to 4 controllers!)</div>
        </div>
      </div>
    `;

    const body = document.createElement('div');
    body.className = 'kk-screen-body';
    body.style.display = 'grid';
    body.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
    body.style.gap = '14px';
    body.style.alignContent = 'start';

    const leftCard = document.createElement('div');
    leftCard.className = 'kk-opt-section';
    leftCard.innerHTML = `<h3>SESSION CONFIGURATION</h3>`;

    // Player count
    const pRow = document.createElement('div');
    pRow.className = 'kk-opt-row';
    pRow.innerHTML = `<span>Local Players</span>`;
    const pBtns = document.createElement('div');
    pBtns.className = 'kk-tabs';
    for (const count of [2, 3, 4] as const) {
      const b = document.createElement('button');
      b.className = `kk-btn kk-btn-sm${this.splitHumanCount === count ? ' kk-btn-active' : ''}`;
      b.textContent = `${count}P`;
      b.onclick = () => {
        this.cb.playUiSound('toggle');
        this.splitHumanCount = count;
        this.battlePlayers = count;
        this.renderSplitScreenSetup(save);
      };
      pBtns.appendChild(b);
    }
    pRow.appendChild(pBtns);
    leftCard.appendChild(pRow);

    // Activity
    const aRow = document.createElement('div');
    aRow.className = 'kk-opt-row';
    aRow.innerHTML = `<span>Activity</span>`;
    const aBtns = document.createElement('div');
    aBtns.className = 'kk-tabs';
    const acts: Array<{ id: PendingDestination; label: string }> = [
      { id: 'quickRace', label: 'QUICK RACE' },
      { id: 'grandPrix', label: 'GRAND PRIX' },
      { id: 'battle', label: 'BATTLE MANIA' },
    ];
    for (const act of acts) {
      const b = document.createElement('button');
      b.className = `kk-btn kk-btn-sm${this.destination === act.id ? ' kk-btn-active' : ''}`;
      b.textContent = act.label;
      b.onclick = () => {
        this.cb.playUiSound('toggle');
        this.destination = act.id;
        this.renderSplitScreenSetup(save);
      };
      aBtns.appendChild(b);
    }
    aRow.appendChild(aBtns);
    leftCard.appendChild(aRow);

    // Speed Class
    const sRow = document.createElement('div');
    sRow.className = 'kk-opt-row';
    sRow.innerHTML = `<span>Speed Class</span>`;
    const sBtns = document.createElement('div');
    sBtns.className = 'kk-tabs';
    for (const sc of SPEED_CLASSES) {
      const b = document.createElement('button');
      b.className = `kk-btn kk-btn-sm${save.selectedSpeedClass === sc.id ? ' kk-btn-active' : ''}`;
      b.textContent = sc.label;
      b.onclick = () => {
        this.cb.playUiSound('toggle');
        this.cb.selectSpeedClass(sc.id);
        this.renderSplitScreenSetup({ ...save, selectedSpeedClass: sc.id });
      };
      sBtns.appendChild(b);
    }
    sRow.appendChild(sBtns);
    leftCard.appendChild(sRow);

    // Mirror
    const mRow = document.createElement('div');
    mRow.className = 'kk-opt-row';
    mRow.innerHTML = `<span>Mirror Tracks</span>`;
    const mBtn = document.createElement('button');
    mBtn.className = `kk-btn kk-btn-sm${this.selectedMirror ? ' kk-btn-active' : ''}`;
    mBtn.textContent = this.selectedMirror ? 'MIRROR: ON' : 'MIRROR: OFF';
    mBtn.onclick = () => {
      this.cb.playUiSound('toggle');
      this.selectedMirror = !this.selectedMirror;
      this.renderSplitScreenSetup(save);
    };
    mRow.appendChild(mBtn);
    leftCard.appendChild(mRow);

    const rightCard = document.createElement('div');
    rightCard.className = 'kk-opt-section';
    rightCard.innerHTML = `
      <h3>LOCAL CONTROLS REFERENCE</h3>
      <div class="kk-card-meta" style="gap:7px;">
        <div><strong style="color:#ffd43b;">P1:</strong> WASD • SPACE (Drift) • E (Item) • Q (Rear) • Gamepad #1</div>
        <div><strong style="color:#00e5ff;">P2:</strong> Arrow Keys • R-Shift (Drift) • / or NUM 0 (Item) • Gamepad #2</div>
        <div><strong style="color:#38ff7a;">P3:</strong> I/J/K/L • N/M (Drift) • O/U (Item) • Gamepad #3</div>
        <div><strong style="color:#ff2bd6;">P4:</strong> Numpad 8/4/5/6 • NUM + (Drift) • NUM 9/7 (Item) • Gamepad #4</div>
      </div>
    `;

    body.appendChild(leftCard);
    body.appendChild(rightCard);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';
    const backBtn = document.createElement('button');
    backBtn.className = 'kk-btn';
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('title');
    };

    const nextBtn = document.createElement('button');
    nextBtn.className = 'kk-btn kk-btn-primary';
    nextBtn.textContent = 'NEXT: SELECT RACERS →';
    nextBtn.onclick = () => {
      this.cb.playUiSound('confirm');
      this.activePickerSlot = 0;
      this.battlePlayers = this.splitHumanCount;
      this.cb.navigate('characterSelect');
    };

    footer.appendChild(backBtn);
    footer.appendChild(nextBtn);

    shell.appendChild(body);
    shell.appendChild(footer);
    this.overlay.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 3. CHARACTER SELECT
  // ---------------------------------------------------------------------------

  private renderCharacterSelect(save: SaveData): void {
    this.overlay.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = 'kk-screen-shell';

    const destTitle: Record<PendingDestination, string> = {
      grandPrix: 'GRAND PRIX — SELECT RACER',
      quickRace: 'QUICK RACE — SELECT RACER',
      timeTrial: 'TIME TRIAL — SELECT RACER',
      battle: 'BATTLE MANIA — SELECT RACER',
    };

    const header = document.createElement('div');
    header.className = 'kk-screen-header';
    const titleWrap = document.createElement('div');
    titleWrap.innerHTML = `
      <h2 class="kk-screen-title">${destTitle[this.destination]}</h2>
      <div class="kk-screen-sub">Pick your driver, Speed Class, and Mirror setting (${save.unlockedCharacters.length}/${CHARACTERS.length} unlocked)</div>
    `;
    header.appendChild(titleWrap);

    if (this.splitHumanCount > 1) {
      const slotTabs = document.createElement('div');
      slotTabs.className = 'kk-tabs';
      for (let p = 0; p < this.splitHumanCount; p++) {
        const chosen = getCharacterDef(this.selectedCharactersBySlot[p] ?? CHARACTERS[p].id);
        const btn = document.createElement('button');
        btn.className = `kk-btn kk-btn-sm${this.activePickerSlot === p ? ' kk-btn-active' : ''}`;
        btn.textContent = `P${p + 1}: ${chosen.displayName}`;
        btn.onclick = () => {
          this.cb.playUiSound('move');
          this.activePickerSlot = p;
          this.renderCharacterSelect(save);
        };
        slotTabs.appendChild(btn);
      }
      header.appendChild(slotTabs);
    }

    const body = document.createElement('div');
    body.className = 'kk-screen-body';
    const charLayout = document.createElement('div');
    charLayout.className = 'kk-char-layout';

    // Left: 64x64 sprite preview grid
    const grid = document.createElement('div');
    grid.className = 'kk-char-grid';
    const activeCharId =
      this.selectedCharactersBySlot[this.activePickerSlot] ?? save.selectedCharacterId;

    for (const ch of CHARACTERS) {
      const unlocked = save.unlockedCharacters.includes(ch.id);
      const selected = ch.id === activeCharId;
      const tile = document.createElement('button');
      tile.className = `kk-char-tile${selected ? ' is-selected' : ''}${unlocked ? '' : ' is-locked'}`;
      tile.title = unlocked ? `${ch.displayName} (${ch.archetype})` : `Locked: ${describeUnlock(ch)}`;

      tile.appendChild(this.getPreviewClone(ch, 16));

      const name = document.createElement('div');
      name.className = 'kk-char-tile-name';
      name.textContent = ch.displayName;
      tile.appendChild(name);

      if (!unlocked) {
        const lock = document.createElement('span');
        lock.className = 'kk-char-lock';
        lock.textContent = '🔒';
        tile.appendChild(lock);
      }

      tile.onclick = () => {
        if (!unlocked) {
          this.cb.playUiSound('back');
          return;
        }
        this.cb.playUiSound('move');
        this.selectedCharactersBySlot[this.activePickerSlot] = ch.id;
        if (this.activePickerSlot === 0) {
          this.cb.selectCharacter(ch.id);
        }
        this.renderCharacterSelect(
          this.activePickerSlot === 0 ? { ...save, selectedCharacterId: ch.id } : save
        );
      };
      grid.appendChild(tile);
    }

    // Right: Showcase & Speed Class / Mirror controls
    const selectedChar = getCharacterDef(activeCharId);
    const detail = document.createElement('div');
    detail.className = 'kk-char-detail';

    const showcase = document.createElement('div');
    showcase.className = 'kk-char-showcase';
    showcase.appendChild(this.getPreviewClone(selectedChar, 15));
    const showName = document.createElement('div');
    showName.style.fontSize = '20px';
    showName.style.fontWeight = '900';
    showName.style.color = '#ffd43b';
    showName.textContent = selectedChar.displayName;
    const archPill = document.createElement('span');
    archPill.className = 'kk-pill kk-pill-ultra64';
    archPill.textContent = selectedChar.archetype;
    showcase.appendChild(showName);
    showcase.appendChild(archPill);
    detail.appendChild(showcase);

    const statsBlock = document.createElement('div');
    statsBlock.style.display = 'flex';
    statsBlock.style.flexDirection = 'column';
    statsBlock.style.gap = '7px';
    statsBlock.innerHTML = `
      <div class="kk-stat-row"><span>TOP SPEED</span>${renderStarsHtml(selectedChar.stats.topSpeed)}</div>
      <div class="kk-stat-row"><span>ACCEL</span>${renderStarsHtml(selectedChar.stats.accel)}</div>
      <div class="kk-stat-row"><span>HANDLING</span>${renderStarsHtml(selectedChar.stats.handling)}</div>
    `;
    detail.appendChild(statsBlock);

    // Speed Class pills
    const scLabel = document.createElement('div');
    scLabel.style.fontSize = '11px';
    scLabel.style.fontWeight = '900';
    scLabel.style.color = 'var(--kk-cyan)';
    scLabel.style.marginTop = '4px';
    scLabel.textContent = 'SPEED CLASS';
    detail.appendChild(scLabel);

    const scTabs = document.createElement('div');
    scTabs.className = 'kk-tabs';
    for (const sc of SPEED_CLASSES) {
      const btn = document.createElement('button');
      btn.className = `kk-btn kk-btn-sm${save.selectedSpeedClass === sc.id ? ' kk-btn-active' : ''}`;
      btn.textContent = sc.label;
      btn.onclick = () => {
        this.cb.playUiSound('toggle');
        this.cb.selectSpeedClass(sc.id);
        this.renderCharacterSelect({ ...save, selectedSpeedClass: sc.id });
      };
      scTabs.appendChild(btn);
    }
    detail.appendChild(scTabs);

    // Mirror Mode toggle
    const mirrorBtn = document.createElement('button');
    mirrorBtn.className = `kk-btn kk-btn-sm${this.selectedMirror ? ' kk-btn-active' : ''}`;
    mirrorBtn.style.marginTop = '4px';
    mirrorBtn.textContent = this.selectedMirror ? '⇄ MIRROR MODE: ON' : '⇄ MIRROR MODE: OFF';
    mirrorBtn.onclick = () => {
      this.cb.playUiSound('toggle');
      this.selectedMirror = !this.selectedMirror;
      this.renderCharacterSelect(save);
    };
    detail.appendChild(mirrorBtn);

    charLayout.appendChild(grid);
    charLayout.appendChild(detail);
    body.appendChild(charLayout);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';
    const backBtn = document.createElement('button');
    backBtn.className = 'kk-btn';
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate(this.splitHumanCount > 1 ? 'modeSelect' : 'title');
    };

    const nextBtn = document.createElement('button');
    nextBtn.className = 'kk-btn kk-btn-primary';
    nextBtn.textContent =
      this.destination === 'grandPrix'
        ? 'NEXT: SELECT CUP →'
        : this.destination === 'battle'
          ? 'NEXT: SELECT ARENA →'
          : 'NEXT: SELECT TRACK →';
    nextBtn.onclick = () => {
      this.cb.playUiSound('confirm');
      if (this.destination === 'grandPrix') {
        this.cb.navigate('cupSelect');
      } else if (this.destination === 'battle') {
        this.cb.navigate('battleSelect');
      } else {
        this.cb.navigate('trackSelect');
      }
    };

    footer.appendChild(backBtn);
    footer.appendChild(nextBtn);

    shell.appendChild(header);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.overlay.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 4. CUP SELECT (with Live Era Filter Counts)
  // ---------------------------------------------------------------------------

  private renderCupSelect(save: SaveData): void {
    this.overlay.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = 'kk-screen-shell';

    const scLabel = SPEED_CLASSES[save.selectedSpeedClass]?.label ?? '100cc';
    const cupEraCounts: Record<EraId, number> = {
      vr: 0,
      super16: 0,
      advance: 0,
      ultra64: 0,
    };
    for (const c of CUPS) {
      cupEraCounts[c.era]++;
    }

    const filteredCups =
      this.cupEraFilter === 'all'
        ? CUPS
        : CUPS.filter((c) => c.era === this.cupEraFilter);

    const header = document.createElement('div');
    header.className = 'kk-screen-header';
    header.innerHTML = `
      <div>
        <h2 class="kk-screen-title">GRAND PRIX — SELECT CUP</h2>
        <div class="kk-screen-sub">4-Race Championship • ${scLabel} • ${this.selectedMirror ? 'Mirror Mode' : 'Standard'} • ${this.splitHumanCount}P • ${filteredCups.length}/${CUPS.length} Cups</div>
      </div>
    `;

    const tabs = document.createElement('div');
    tabs.className = 'kk-tabs';
    const cupFilters: Array<{ id: EraId | 'all'; label: string; count: number }> = [
      { id: 'all', label: 'ALL', count: CUPS.length },
      ...ERA_ORDER.map((era) => ({
        id: era as EraId | 'all',
        label: ERA_LABELS[era],
        count: cupEraCounts[era],
      })),
    ];

    for (const f of cupFilters) {
      const btn = document.createElement('button');
      btn.className = `kk-btn kk-btn-sm${this.cupEraFilter === f.id ? ' kk-btn-active' : ''}`;
      btn.style.whiteSpace = 'nowrap';
      btn.textContent = `${f.label} (${f.count})`;
      btn.onclick = () => {
        this.cb.playUiSound('move');
        this.cupEraFilter = f.id;
        this.renderCupSelect(save);
      };
      tabs.appendChild(btn);
    }
    header.appendChild(tabs);

    const body = document.createElement('div');
    body.className = 'kk-screen-body';
    const grid = document.createElement('div');
    grid.className = 'kk-cards-grid';

    const classesPerCup = SPEED_CLASSES.length * 2;
    if (filteredCups.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'kk-card';
      empty.style.gridColumn = '1 / -1';
      empty.style.alignItems = 'center';
      empty.style.textAlign = 'center';
      empty.innerHTML = `<div class="kk-card-meta">No cups available in this era filter.</div>`;
      const showAllBtn = document.createElement('button');
      showAllBtn.className = 'kk-btn kk-btn-sm kk-btn-primary';
      showAllBtn.textContent = `SHOW ALL (${CUPS.length})`;
      showAllBtn.onclick = () => {
        this.cb.playUiSound('move');
        this.cupEraFilter = 'all';
        this.renderCupSelect(save);
      };
      empty.appendChild(showAllBtn);
      grid.appendChild(empty);
    }

    for (const cup of filteredCups) {
      const trophy =
        save.cupTrophies[cupTrophyKey(cup.id, save.selectedSpeedClass, this.selectedMirror)] ??
        'none';

      let earnedClassCount = 0;
      for (const sc of SPEED_CLASSES) {
        if ((save.cupTrophies[cupTrophyKey(cup.id, sc.id, false)] ?? 'none') !== 'none') {
          earnedClassCount++;
        }
        if ((save.cupTrophies[cupTrophyKey(cup.id, sc.id, true)] ?? 'none') !== 'none') {
          earnedClassCount++;
        }
      }

      const trackListHtml = cup.trackIds
        .map(
          (tid, idx) =>
            `<div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${idx + 1}. ${escapeHtml(getTrackDef(tid).name)}</div>`
        )
        .join('');

      const card = document.createElement('div');
      card.className = 'kk-card';
      card.innerHTML = `
        <div class="kk-swatch-bar">
          <span style="background:${cup.badgeColor};"></span>
          <span style="background:${cup.accentColor};"></span>
        </div>
        <div class="kk-card-head">
          <h3 class="kk-card-title">${escapeHtml(cup.name)}</h3>
          <span class="kk-pill kk-pill-${cup.era}" style="white-space:nowrap;">${ERA_LABELS[cup.era]}</span>
        </div>
        <div class="kk-card-meta">${trackListHtml}</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;flex-wrap:wrap;">
          <span class="kk-pill kk-medal-${trophy}" title="${scLabel} ${this.selectedMirror ? 'Mirror' : 'Standard'} Trophy">🏆 ${formatTrophyLabel(trophy)}</span>
          <span class="kk-pill" style="font-size:10px;opacity:0.88;" title="Earned across all ${SPEED_CLASSES.length} Speed Classes × Normal/Mirror">${earnedClassCount}/${classesPerCup} CLASSES</span>
        </div>
      `;

      const startBtn = document.createElement('button');
      startBtn.className = 'kk-btn kk-btn-primary';
      startBtn.textContent = 'START CUP';
      startBtn.onclick = () => {
        this.cb.playUiSound('confirm');
        this.cb.startGrandPrix(cup.id, {
          characterIds: this.selectedCharactersBySlot.slice(0, this.splitHumanCount),
          speedClass: save.selectedSpeedClass,
          mirror: this.selectedMirror,
          humanCount: this.splitHumanCount,
        });
      };
      card.appendChild(startBtn);
      grid.appendChild(card);
    }

    body.appendChild(grid);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';
    const backBtn = document.createElement('button');
    backBtn.className = 'kk-btn';
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('characterSelect');
    };
    footer.appendChild(backBtn);

    shell.appendChild(header);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.overlay.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 5. TRACK SELECT (Quick Race & Time Trials, with Live Era Filter Counts)
  // ---------------------------------------------------------------------------

  private renderTrackSelect(save: SaveData): void {
    this.overlay.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = 'kk-screen-shell';

    const isTT = this.destination === 'timeTrial';
    const scLabel = SPEED_CLASSES[save.selectedSpeedClass]?.label ?? '100cc';

    const trackEraCounts: Record<EraId, number> = {
      vr: 0,
      super16: 0,
      advance: 0,
      ultra64: 0,
    };
    for (const tr of TRACKS) {
      trackEraCounts[tr.era]++;
    }

    const filtered =
      this.trackEraFilter === 'all'
        ? TRACKS
        : TRACKS.filter((t) => t.era === this.trackEraFilter);

    const header = document.createElement('div');
    header.className = 'kk-screen-header';
    header.innerHTML = `
      <div>
        <h2 class="kk-screen-title">${isTT ? 'TIME TRIALS — SELECT TRACK' : 'QUICK RACE — SELECT TRACK'}</h2>
        <div class="kk-screen-sub">${scLabel} • ${this.selectedMirror ? 'Mirror' : 'Standard'}${isTT ? ' • Ghost Racing Enabled' : ` • ${this.splitHumanCount}P`} • ${filtered.length}/${TRACKS.length} Tracks</div>
      </div>
    `;

    const tabs = document.createElement('div');
    tabs.className = 'kk-tabs';
    const filters: Array<{ id: EraId | 'all'; label: string; count: number }> = [
      { id: 'all', label: 'ALL', count: TRACKS.length },
      ...ERA_ORDER.map((era) => ({
        id: era as EraId | 'all',
        label: ERA_LABELS[era],
        count: trackEraCounts[era],
      })),
    ];
    for (const f of filters) {
      const btn = document.createElement('button');
      btn.className = `kk-btn kk-btn-sm${this.trackEraFilter === f.id ? ' kk-btn-active' : ''}`;
      btn.style.whiteSpace = 'nowrap';
      btn.textContent = `${f.label} (${f.count})`;
      btn.onclick = () => {
        this.cb.playUiSound('move');
        this.trackEraFilter = f.id;
        this.renderTrackSelect(save);
      };
      tabs.appendChild(btn);
    }
    header.appendChild(tabs);

    const body = document.createElement('div');
    body.className = 'kk-screen-body';
    const grid = document.createElement('div');
    grid.className = 'kk-cards-grid';

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'kk-card';
      empty.style.gridColumn = '1 / -1';
      empty.style.alignItems = 'center';
      empty.style.textAlign = 'center';
      empty.innerHTML = `<div class="kk-card-meta">No tracks available in this era filter.</div>`;
      const showAllBtn = document.createElement('button');
      showAllBtn.className = 'kk-btn kk-btn-sm kk-btn-primary';
      showAllBtn.textContent = `SHOW ALL (${TRACKS.length})`;
      showAllBtn.onclick = () => {
        this.cb.playUiSound('move');
        this.trackEraFilter = 'all';
        this.renderTrackSelect(save);
      };
      empty.appendChild(showAllBtn);
      grid.appendChild(empty);
    }

    for (const tr of filtered) {
      const recKey = trackRecordKey(tr.id, this.selectedMirror);
      const rec = save.trackRecords[recKey];
      const hasGhost = Boolean(save.ghosts[recKey]);
      const parBeat =
        rec?.bestRaceSec !== null &&
        rec?.bestRaceSec !== undefined &&
        rec.bestRaceSec <= tr.parTimeSec;
      const cupName = getCupDef(tr.cupId).name;

      const card = document.createElement('div');
      card.className = 'kk-card';
      card.innerHTML = `
        <div class="kk-swatch-bar">
          <span style="background:${tr.theme.skyTop};"></span>
          <span style="background:${tr.theme.roadColor};"></span>
          <span style="background:${tr.theme.curbA};"></span>
          <span style="background:${tr.theme.accentGlow};"></span>
        </div>
        <div class="kk-card-head">
          <div style="min-width:0;">
            <h3 class="kk-card-title">${escapeHtml(tr.name)}</h3>
            <div style="font-size:11px;color:var(--kk-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(cupName)} • ${tr.laps} Laps</div>
          </div>
          <span class="kk-pill kk-pill-${tr.era}" style="white-space:nowrap;">${ERA_LABELS[tr.era]}</span>
        </div>
        <div class="kk-card-meta">
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <span>Par: <strong style="font-family:var(--kk-font-mono);color:#ffd43b;">${formatRaceTime(tr.parTimeSec)}</strong></span>
            <span>Best: <strong style="font-family:var(--kk-font-mono);color:#ffffff;">${rec?.bestRaceSec ? formatRaceTime(rec.bestRaceSec) : '--:--.--'}</strong></span>
          </div>
          <div>Best Lap: <strong style="font-family:var(--kk-font-mono);color:#8beeff;">${rec?.bestLapSec ? formatRaceTime(rec.bestLapSec) : '--:--.--'}</strong></div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:2px;">
            <span class="kk-pill${rec?.firstPlaceMet ? ' kk-medal-gold' : ' kk-medal-none'}">${rec?.firstPlaceMet ? '1ST ✓' : '1ST'}</span>
            <span class="kk-pill${parBeat ? ' kk-medal-gold' : ' kk-medal-none'}">${parBeat ? 'PAR ✓' : 'PAR'}</span>
            <span class="kk-pill${rec?.ringGoalMet ? ' kk-medal-gold' : ' kk-medal-none'}">RINGS ${tr.ringQuota}${rec?.ringGoalMet ? ' ✓' : ''}</span>
            <span class="kk-pill${rec?.shroomGoalMet ? ' kk-medal-gold' : ' kk-medal-none'}">SHROOMS ${tr.goldenShroomQuota}${rec?.shroomGoalMet ? ' ✓' : ''}</span>
            ${isTT && hasGhost ? '<span class="kk-pill kk-pill-ultra64">GHOST ✓</span>' : ''}
          </div>
        </div>
      `;

      const goBtn = document.createElement('button');
      goBtn.className = 'kk-btn kk-btn-primary';
      goBtn.textContent = isTT ? 'START TIME TRIAL' : 'START RACE';
      goBtn.onclick = () => {
        this.cb.playUiSound('confirm');
        if (isTT) {
          this.cb.startTimeTrial(tr.id, {
            characterId: this.selectedCharactersBySlot[0] ?? save.selectedCharacterId,
            speedClass: save.selectedSpeedClass,
            mirror: this.selectedMirror,
          });
        } else {
          this.cb.startQuickRace(tr.id, {
            characterIds: this.selectedCharactersBySlot.slice(0, this.splitHumanCount),
            speedClass: save.selectedSpeedClass,
            mirror: this.selectedMirror,
            humanCount: this.splitHumanCount,
          });
        }
      };
      card.appendChild(goBtn);
      grid.appendChild(card);
    }

    body.appendChild(grid);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';
    const backBtn = document.createElement('button');
    backBtn.className = 'kk-btn';
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('characterSelect');
    };
    footer.appendChild(backBtn);

    shell.appendChild(header);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.overlay.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 6. BATTLE SELECT (Mode Rules Tooltips + Arena Layout Filter Tabs)
  // ---------------------------------------------------------------------------

  private renderBattleSelect(save: SaveData): void {
    this.overlay.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = 'kk-screen-shell';

    const layoutCounts: Record<ArenaLayoutKind, number> = {
      ultra3d: 0,
      super16: 0,
      cageManifold: 0,
    };
    for (const a of ARENAS) {
      layoutCounts[a.layoutKind]++;
    }

    const filteredArenas =
      this.arenaLayoutFilter === 'all'
        ? ARENAS
        : ARENAS.filter((a) => a.layoutKind === this.arenaLayoutFilter);

    const header = document.createElement('div');
    header.className = 'kk-screen-header';
    header.innerHTML = `
      <div>
        <h2 class="kk-screen-title">BATTLE MANIA</h2>
        <div class="kk-screen-sub">Choose battle rules, local players (1P–4P), and arena • ${filteredArenas.length}/${ARENAS.length} Arenas</div>
      </div>
    `;

    // Player Count Selector
    const pTabs = document.createElement('div');
    pTabs.className = 'kk-tabs';
    for (const p of [1, 2, 3, 4] as const) {
      const b = document.createElement('button');
      b.className = `kk-btn kk-btn-sm${this.battlePlayers === p ? ' kk-btn-active' : ''}`;
      b.textContent = `${p}P`;
      b.onclick = () => {
        this.cb.playUiSound('toggle');
        this.battlePlayers = p;
        this.splitHumanCount = p;
        this.renderBattleSelect(save);
      };
      pTabs.appendChild(b);
    }
    header.appendChild(pTabs);

    // Controls Bar: Battle Mode selector + Arena Layout filter tabs
    const controlsBar = document.createElement('div');
    controlsBar.style.display = 'flex';
    controlsBar.style.flexWrap = 'wrap';
    controlsBar.style.alignItems = 'center';
    controlsBar.style.justifyContent = 'space-between';
    controlsBar.style.gap = '10px';
    controlsBar.style.flexShrink = '0';

    const modeTabs = document.createElement('div');
    modeTabs.className = 'kk-tabs';
    for (const m of BATTLE_MODE_SPECS) {
      const btn = document.createElement('button');
      btn.className = `kk-btn kk-btn-sm${this.selectedBattleMode === m.id ? ' kk-btn-active' : ''}`;
      btn.style.whiteSpace = 'nowrap';
      btn.textContent = m.label;
      btn.title = m.rules;
      btn.setAttribute('aria-label', `${m.label} — ${m.rules}`);
      btn.onclick = () => {
        this.cb.playUiSound('toggle');
        this.selectedBattleMode = m.id;
        this.renderBattleSelect(save);
      };
      modeTabs.appendChild(btn);
    }

    const layoutTabs = document.createElement('div');
    layoutTabs.className = 'kk-tabs';
    const layoutFilters: Array<{
      id: ArenaLayoutKind | 'all';
      label: string;
      count: number;
    }> = [
      { id: 'all', label: 'ALL', count: ARENAS.length },
      ...ARENA_LAYOUT_ORDER.map((kind) => ({
        id: kind as ArenaLayoutKind | 'all',
        label: ARENA_LAYOUT_LABELS[kind],
        count: layoutCounts[kind],
      })),
    ];

    for (const f of layoutFilters) {
      const btn = document.createElement('button');
      btn.className = `kk-btn kk-btn-sm${this.arenaLayoutFilter === f.id ? ' kk-btn-active' : ''}`;
      btn.style.whiteSpace = 'nowrap';
      if (f.count === 0 && f.id !== 'all') {
        btn.style.opacity = '0.58';
      }
      btn.textContent = `${f.label} (${f.count})`;
      btn.onclick = () => {
        this.cb.playUiSound('move');
        this.arenaLayoutFilter = f.id;
        this.renderBattleSelect(save);
      };
      layoutTabs.appendChild(btn);
    }

    controlsBar.appendChild(modeTabs);
    controlsBar.appendChild(layoutTabs);

    // Crisp one-line rules tooltip bar for the active Battle Mode
    const activeSpec =
      BATTLE_MODE_SPECS.find((m) => m.id === this.selectedBattleMode) ??
      BATTLE_MODE_SPECS[0];
    const descBar = document.createElement('div');
    descBar.style.display = 'flex';
    descBar.style.alignItems = 'center';
    descBar.style.justifyContent = 'space-between';
    descBar.style.gap = '10px';
    descBar.style.flexWrap = 'wrap';
    descBar.style.padding = '7px 12px';
    descBar.style.borderRadius = '8px';
    descBar.style.background = 'rgba(8, 16, 38, 0.85)';
    descBar.style.border = '1px solid rgba(0, 229, 255, 0.34)';
    descBar.style.fontSize = '12px';
    descBar.style.color = '#e6f0ff';
    descBar.style.flexShrink = '0';
    descBar.innerHTML = `
      <span><strong style="color:var(--kk-gold);">RULES:</strong> ${escapeHtml(activeSpec.rules)}</span>
      <span style="font-size:11px;color:var(--kk-muted);">Hover any mode tab to preview its rules</span>
    `;

    const body = document.createElement('div');
    body.className = 'kk-screen-body';
    const grid = document.createElement('div');
    grid.className = 'kk-cards-grid';

    if (filteredArenas.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'kk-card';
      empty.style.gridColumn = '1 / -1';
      empty.style.alignItems = 'center';
      empty.style.textAlign = 'center';
      const layoutName =
        this.arenaLayoutFilter === 'all'
          ? 'ALL'
          : ARENA_LAYOUT_LABELS[this.arenaLayoutFilter];
      empty.innerHTML = `<div class="kk-card-meta">No arenas in the <strong>${escapeHtml(layoutName)}</strong> layout filter yet.</div>`;
      const showAllBtn = document.createElement('button');
      showAllBtn.className = 'kk-btn kk-btn-sm kk-btn-primary';
      showAllBtn.textContent = `SHOW ALL ARENAS (${ARENAS.length})`;
      showAllBtn.onclick = () => {
        this.cb.playUiSound('move');
        this.arenaLayoutFilter = 'all';
        this.renderBattleSelect(save);
      };
      empty.appendChild(showAllBtn);
      grid.appendChild(empty);
    }

    for (const arena of filteredArenas) {
      const card = document.createElement('div');
      card.className = 'kk-card';
      card.innerHTML = `
        <div class="kk-swatch-bar">
          <span style="background:${arena.theme.skyTop};"></span>
          <span style="background:${arena.theme.roadColor};"></span>
          <span style="background:${arena.theme.curbA};"></span>
          <span style="background:${arena.theme.wallAccent};"></span>
        </div>
        <div class="kk-card-head">
          <h3 class="kk-card-title">${escapeHtml(arena.name)}</h3>
          <span class="kk-pill kk-pill-${arena.era}" style="white-space:nowrap;">${ERA_LABELS[arena.era]}</span>
        </div>
        <div class="kk-card-meta">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <span class="kk-pill kk-pill-ultra64">${ARENA_LAYOUT_LABELS[arena.layoutKind]}</span>
            <span class="kk-pill">${arena.manifoldShape.toUpperCase()}</span>
          </div>
          <div>Size: <strong>${arena.halfSize * 2}m × ${arena.halfSize * 2}m</strong> • Obstacles: <strong>${arena.obstacles.length}</strong> • Pads: <strong>${arena.itemPadCoords.length}</strong></div>
        </div>
      `;

      const launchBtn = document.createElement('button');
      launchBtn.className = 'kk-btn kk-btn-primary';
      launchBtn.textContent = `LAUNCH BATTLE (${this.battlePlayers}P)`;
      launchBtn.onclick = () => {
        this.cb.playUiSound('confirm');
        this.cb.startBattle(arena.id, {
          battleMode: this.selectedBattleMode,
          characterIds: this.selectedCharactersBySlot.slice(0, this.battlePlayers),
          humanCount: this.battlePlayers,
        });
      };
      card.appendChild(launchBtn);
      grid.appendChild(card);
    }

    body.appendChild(grid);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';
    const backBtn = document.createElement('button');
    backBtn.className = 'kk-btn';
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('title');
    };
    const pickRacerBtn = document.createElement('button');
    pickRacerBtn.className = 'kk-btn';
    pickRacerBtn.textContent = 'CHANGE RACERS';
    pickRacerBtn.onclick = () => {
      this.cb.playUiSound('move');
      this.destination = 'battle';
      this.splitHumanCount = this.battlePlayers;
      this.activePickerSlot = 0;
      this.cb.navigate('characterSelect');
    };
    footer.appendChild(backBtn);
    footer.appendChild(pickRacerBtn);

    shell.appendChild(header);
    shell.appendChild(controlsBar);
    shell.appendChild(descBar);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.overlay.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 7. MISSION SELECT (Mission Type Filter Tabs & Colored Badges)
  // ---------------------------------------------------------------------------

  private renderMissionSelect(save: SaveData): void {
    this.overlay.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = 'kk-screen-shell';

    const typeCounts: Record<MissionType, number> = {
      gates: 0,
      driftgates: 0,
      jewels: 0,
      driftboosts: 0,
      enemies: 0,
      avoidShards: 0,
      race: 0,
      bossFight: 0,
    };
    for (const m of MISSIONS) {
      typeCounts[m.missionType]++;
    }

    const earnedMedals = Object.values(save.missionMedals).filter(
      (r) => r !== 'none'
    ).length;
    const masterMedals = Object.values(save.missionMedals).filter(
      (r) => r === 'master'
    ).length;

    const filteredMissions =
      this.missionTypeFilter === 'all'
        ? MISSIONS
        : MISSIONS.filter((m) => m.missionType === this.missionTypeFilter);

    const header = document.createElement('div');
    header.className = 'kk-screen-header';
    header.innerHTML = `
      <div>
        <h2 class="kk-screen-title">MISSION MANIA</h2>
        <div class="kk-screen-sub">Beat target times to earn Bronze, Silver, Gold, and Master medals • ${filteredMissions.length}/${MISSIONS.length} Missions</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
        <span class="kk-pill kk-pill-ultra64">★ ${earnedMedals} / ${MISSIONS.length} MEDALS</span>
        ${masterMedals > 0 ? `<span class="kk-pill kk-medal-master">✦ ${masterMedals} MASTER</span>` : ''}
      </div>
    `;

    // Mission Type Filter Bar
    const filterTabs = document.createElement('div');
    filterTabs.className = 'kk-tabs';
    filterTabs.style.flexShrink = '0';

    const missionFilters: Array<{
      id: MissionType | 'all';
      label: string;
      count: number;
    }> = [
      { id: 'all', label: 'ALL', count: MISSIONS.length },
      ...MISSION_TYPE_ORDER.map((mt) => ({
        id: mt as MissionType | 'all',
        label: MISSION_TYPE_LABELS[mt],
        count: typeCounts[mt],
      })),
    ];

    for (const f of missionFilters) {
      const btn = document.createElement('button');
      btn.className = `kk-btn kk-btn-sm${this.missionTypeFilter === f.id ? ' kk-btn-active' : ''}`;
      btn.style.whiteSpace = 'nowrap';
      if (f.count === 0 && f.id !== 'all') {
        btn.style.opacity = '0.55';
      }
      btn.textContent = `${f.label} (${f.count})`;
      btn.onclick = () => {
        this.cb.playUiSound('move');
        this.missionTypeFilter = f.id;
        this.renderMissionSelect(save);
      };
      filterTabs.appendChild(btn);
    }

    const body = document.createElement('div');
    body.className = 'kk-screen-body';
    const grid = document.createElement('div');
    grid.className = 'kk-cards-grid';

    if (filteredMissions.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'kk-card';
      empty.style.gridColumn = '1 / -1';
      empty.style.alignItems = 'center';
      empty.style.textAlign = 'center';
      const label =
        this.missionTypeFilter === 'all'
          ? 'ALL'
          : MISSION_TYPE_LABELS[this.missionTypeFilter];
      empty.innerHTML = `<div class="kk-card-meta">No <strong>${escapeHtml(label)}</strong> missions in this catalog yet.</div>`;
      const showAllBtn = document.createElement('button');
      showAllBtn.className = 'kk-btn kk-btn-sm kk-btn-primary';
      showAllBtn.textContent = `SHOW ALL MISSIONS (${MISSIONS.length})`;
      showAllBtn.onclick = () => {
        this.cb.playUiSound('move');
        this.missionTypeFilter = 'all';
        this.renderMissionSelect(save);
      };
      empty.appendChild(showAllBtn);
      grid.appendChild(empty);
    }

    for (const m of filteredMissions) {
      const medal = save.missionMedals[m.id] ?? 'none';
      const ch = getCharacterDef(m.characterId);
      const typeLabel = MISSION_TYPE_LABELS[m.missionType];
      const typeStyle = MISSION_TYPE_STYLES[m.missionType];
      const scLabel = SPEED_CLASSES[m.speedClass]?.label ?? '100cc';
      const venueName = m.trackId
        ? getTrackDef(m.trackId).name
        : m.arenaId
          ? getArenaDef(m.arenaId).name
          : 'Championship Venue';
      const targetText =
        m.missionType === 'bossFight' && m.bossHp
          ? `${m.bossHp} Boss HP`
          : `${m.targetCount}`;

      const card = document.createElement('div');
      card.className = 'kk-card';

      const head = document.createElement('div');
      head.className = 'kk-card-head';
      const left = document.createElement('div');
      left.style.display = 'flex';
      left.style.flexDirection = 'column';
      left.style.gap = '4px';
      left.innerHTML = `
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span style="font-size:11px;font-weight:900;color:var(--kk-cyan);">MISSION #${String(m.index + 1).padStart(2, '0')}</span>
          <span class="kk-pill" style="font-size:10px;padding:2px 7px;border-color:${typeStyle.border};color:${typeStyle.color};background:${typeStyle.bg};">${typeLabel}</span>
        </div>
        <h3 class="kk-card-title">${escapeHtml(m.title)}</h3>
      `;
      const preview = this.getPreviewClone(ch, 16);
      preview.style.width = '48px';
      preview.style.height = '48px';
      preview.style.flexShrink = '0';
      head.appendChild(left);
      head.appendChild(preview);

      const meta = document.createElement('div');
      meta.className = 'kk-card-meta';
      meta.innerHTML = `
        <div>${escapeHtml(m.description)}</div>
        <div>Venue: <strong>${escapeHtml(venueName)}</strong> • <strong>${scLabel}</strong></div>
        <div>Driver: <strong>${escapeHtml(ch.displayName)}</strong> • Target: <strong>${escapeHtml(targetText)}</strong> • Limit: <strong>${m.timeLimitSec}s</strong></div>
        <div style="font-size:11px;font-family:var(--kk-font-mono);color:#c4d4f5;">BRZ ≤${m.medalTimesSec.bronze}s • SLV ≤${m.medalTimesSec.silver}s • GLD ≤${m.medalTimesSec.gold}s • MST ≤${m.medalTimesSec.master}s</div>
        <div style="margin-top:2px;"><span class="kk-pill kk-medal-${medal}">★ MEDAL: ${formatTrophyLabel(medal)}</span></div>
      `;

      const startBtn = document.createElement('button');
      startBtn.className = 'kk-btn kk-btn-primary';
      startBtn.textContent = 'START MISSION';
      startBtn.onclick = () => {
        this.cb.playUiSound('confirm');
        this.cb.startMission(m.id);
      };

      card.appendChild(head);
      card.appendChild(meta);
      card.appendChild(startBtn);
      grid.appendChild(card);
    }

    body.appendChild(grid);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';
    const backBtn = document.createElement('button');
    backBtn.className = 'kk-btn';
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('title');
    };
    footer.appendChild(backBtn);

    shell.appendChild(header);
    shell.appendChild(filterTabs);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.overlay.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 8. PAUSE OVERLAY
  // ---------------------------------------------------------------------------

  private renderPaused(): void {
    this.overlay.innerHTML = '';
    const modal = document.createElement('div');
    modal.className = 'kk-modal-center';
    modal.innerHTML = `
      <h2 class="kk-screen-title" style="margin:0;">PAUSED</h2>
      <div class="kk-screen-sub">Take a breather — press ESC to resume</div>
    `;

    const actions: Array<{ label: string; cls: string; fn: () => void }> = [
      { label: '▶ RESUME RACE', cls: 'kk-btn kk-btn-primary', fn: () => this.cb.resumeRace() },
      { label: '↻ RESTART', cls: 'kk-btn', fn: () => this.cb.restartCurrent() },
      { label: '⚙ OPTIONS', cls: 'kk-btn', fn: () => this.cb.navigate('options') },
      { label: '⌂ QUIT TO MENU', cls: 'kk-btn kk-btn-danger', fn: () => this.cb.quitToTitle() },
    ];

    for (const a of actions) {
      const b = document.createElement('button');
      b.className = a.cls;
      b.textContent = a.label;
      b.onclick = () => {
        this.cb.playUiSound('confirm');
        a.fn();
      };
      modal.appendChild(b);
    }

    this.overlay.appendChild(modal);
  }

  // ---------------------------------------------------------------------------
  // 9. OPTIONS OVERLAY
  // ---------------------------------------------------------------------------

  private renderOptions(save: SaveData): void {
    this.overlay.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = 'kk-screen-shell';

    shell.innerHTML = `
      <div class="kk-screen-header">
        <div>
          <h2 class="kk-screen-title">OPTIONS &amp; CONTROLS</h2>
          <div class="kk-screen-sub">All settings save automatically to local storage</div>
        </div>
      </div>
    `;

    const body = document.createElement('div');
    body.className = 'kk-screen-body';
    const grid = document.createElement('div');
    grid.className = 'kk-options-grid';

    // Section 1: Display & Performance
    const dispSec = document.createElement('div');
    dispSec.className = 'kk-opt-section';
    dispSec.innerHTML = `<h3>DISPLAY &amp; PERFORMANCE</h3>`;

    const makeChoiceRow = <T extends string | number>(
      label: string,
      choices: Array<{ value: T; label: string }>,
      active: T,
      onPick: (val: T) => void
    ): HTMLDivElement => {
      const row = document.createElement('div');
      row.className = 'kk-opt-row';
      row.innerHTML = `<span>${label}</span>`;
      const wrap = document.createElement('div');
      wrap.className = 'kk-tabs';
      for (const ch of choices) {
        const b = document.createElement('button');
        b.className = `kk-btn kk-btn-sm${ch.value === active ? ' kk-btn-active' : ''}`;
        b.textContent = ch.label;
        b.onclick = () => {
          this.cb.playUiSound('toggle');
          onPick(ch.value);
        };
        wrap.appendChild(b);
      }
      row.appendChild(wrap);
      return row;
    };

    const makeToggleRow = (
      label: string,
      active: boolean,
      onToggle: (next: boolean) => void
    ): HTMLDivElement => {
      const row = document.createElement('div');
      row.className = 'kk-opt-row';
      row.innerHTML = `<span>${label}</span>`;
      const b = document.createElement('button');
      b.className = `kk-btn kk-btn-sm${active ? ' kk-btn-active' : ''}`;
      b.textContent = active ? 'ON' : 'OFF';
      b.onclick = () => {
        this.cb.playUiSound('toggle');
        onToggle(!active);
      };
      row.appendChild(b);
      return row;
    };

    const rs = save.renderSettings;
    dispSec.appendChild(
      makeChoiceRow<TargetFps>(
        'Target FPS Cap',
        [
          { value: 30, label: '30 FPS' },
          { value: 60, label: '60 FPS' },
          { value: 120, label: '120 FPS' },
        ],
        rs.targetFps,
        (targetFps) => this.cb.updateRenderSettings({ targetFps })
      )
    );
    dispSec.appendChild(
      makeToggleRow('Classic 60 Hz Snap', rs.classic60Snap, (classic60Snap) =>
        this.cb.updateRenderSettings({ classic60Snap })
      )
    );
    dispSec.appendChild(
      makeChoiceRow<ResolutionMode>(
        'Resolution Mode',
        [
          { value: 'native', label: 'NATIVE' },
          { value: 'retro320', label: '320P' },
          { value: 'retro240', label: '240P' },
        ],
        rs.resolutionMode,
        (resolutionMode) => this.cb.updateRenderSettings({ resolutionMode })
      )
    );
    dispSec.appendChild(
      makeChoiceRow<CameraViewMode>(
        'Camera Mode',
        [
          { value: 'chase', label: 'CHASE' },
          { value: 'cockpit', label: 'COCKPIT' },
        ],
        rs.cameraMode,
        (cameraMode) => this.cb.updateRenderSettings({ cameraMode })
      )
    );
    dispSec.appendChild(
      makeToggleRow('Rear-View Mirror', rs.showRearMirror, (showRearMirror) =>
        this.cb.updateRenderSettings({ showRearMirror })
      )
    );
    dispSec.appendChild(
      makeToggleRow('Track Minimap', rs.showMinimap, (showMinimap) =>
        this.cb.updateRenderSettings({ showMinimap })
      )
    );

    // Section 2: Audio
    const audSec = document.createElement('div');
    audSec.className = 'kk-opt-section';
    audSec.innerHTML = `<h3>AUDIO MIXER</h3>`;

    const makeSliderRow = (
      label: string,
      value: number,
      onChange: (v: number) => void
    ): HTMLDivElement => {
      const row = document.createElement('div');
      row.className = 'kk-opt-row';
      const lbl = document.createElement('span');
      lbl.textContent = `${label} (${Math.round(value * 100)}%)`;
      const input = document.createElement('input');
      input.type = 'range';
      input.className = 'kk-range';
      input.min = '0';
      input.max = '100';
      input.value = String(Math.round(value * 100));
      input.oninput = () => {
        const next = Number(input.value) / 100;
        lbl.textContent = `${label} (${Math.round(next * 100)}%)`;
        onChange(next);
      };
      row.appendChild(lbl);
      row.appendChild(input);
      return row;
    };

    const as = save.audioSettings;
    audSec.appendChild(
      makeSliderRow('Master Volume', as.masterVolume, (masterVolume) =>
        this.cb.updateAudioSettings({ masterVolume })
      )
    );
    audSec.appendChild(
      makeSliderRow('Music Volume', as.musicVolume, (musicVolume) =>
        this.cb.updateAudioSettings({ musicVolume })
      )
    );
    audSec.appendChild(
      makeSliderRow('SFX & Engine', as.sfxVolume, (sfxVolume) =>
        this.cb.updateAudioSettings({ sfxVolume })
      )
    );
    audSec.appendChild(
      makeToggleRow('Mute All Audio', as.muted, (muted) =>
        this.cb.updateAudioSettings({ muted })
      )
    );

    // Asset pack compact controls inside Audio/Pack column
    const packHeading = document.createElement('h3');
    packHeading.style.marginTop = '6px';
    packHeading.textContent = 'ASSET PACK';
    audSec.appendChild(packHeading);
    audSec.appendChild(this.buildPackBarElement());

    // Section 3: Keybind Remapper (spans full width)
    const kbSec = document.createElement('div');
    kbSec.className = 'kk-opt-section';
    kbSec.style.gridColumn = '1 / -1';
    const kbHeader = document.createElement('div');
    kbHeader.style.display = 'flex';
    kbHeader.style.justifyContent = 'space-between';
    kbHeader.style.alignItems = 'center';
    kbHeader.innerHTML = `<h3 style="border:none;padding:0;">PLAYER 1 KEYBOARD BINDINGS</h3>`;

    const kbBtnWrap = document.createElement('div');
    kbBtnWrap.className = 'kk-tabs';
    const resetKbBtn = document.createElement('button');
    resetKbBtn.className = 'kk-btn kk-btn-sm';
    resetKbBtn.textContent = 'RESET DEFAULTS';
    resetKbBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.rebindingAction = null;
      this.cb.resetKeyBindings();
    };
    kbBtnWrap.appendChild(resetKbBtn);

    const resetSaveBtn = document.createElement('button');
    resetSaveBtn.className = 'kk-btn kk-btn-sm kk-btn-danger';
    resetSaveBtn.textContent = this.confirmResetSave ? 'CLICK AGAIN TO WIPE SAVE!' : 'RESET SAVE DATA';
    resetSaveBtn.onclick = () => {
      if (!this.confirmResetSave) {
        this.confirmResetSave = true;
        this.cb.playUiSound('toggle');
        this.renderOptions(save);
      } else {
        this.confirmResetSave = false;
        this.cb.playUiSound('back');
        this.cb.resetSave();
      }
    };
    kbBtnWrap.appendChild(resetSaveBtn);
    kbHeader.appendChild(kbBtnWrap);
    kbSec.appendChild(kbHeader);

    const kbGrid = document.createElement('div');
    kbGrid.className = 'kk-keybind-grid';
    for (const item of KEYBIND_LABELS) {
      const row = document.createElement('div');
      row.className = 'kk-keybind-item';
      const labelEl = document.createElement('span');
      labelEl.textContent = item.label;
      const btn = document.createElement('button');
      const listening = this.rebindingAction === item.key;
      btn.className = `kk-btn kk-btn-sm${listening ? ' kk-btn-active' : ''}`;
      btn.textContent = listening ? 'PRESS KEY...' : formatKeyCodeLabel(save.keyBindings[item.key]);
      btn.onclick = () => {
        this.cb.playUiSound('toggle');
        this.rebindingAction = item.key;
        this.renderOptions(save);
        this.cb.startKeyRebind(item.key, () => {
          this.rebindingAction = null;
          if (this.lastSave) this.renderOptions(this.lastSave);
        });
      };
      row.appendChild(labelEl);
      row.appendChild(btn);
      kbGrid.appendChild(row);
    }
    kbSec.appendChild(kbGrid);

    grid.appendChild(dispSec);
    grid.appendChild(audSec);
    grid.appendChild(kbSec);
    body.appendChild(grid);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';
    const backBtn = document.createElement('button');
    backBtn.className = 'kk-btn kk-btn-primary';
    backBtn.textContent = '← DONE';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate(this.returnScreenFromOptions);
    };
    footer.appendChild(backBtn);

    shell.appendChild(body);
    shell.appendChild(footer);
    this.overlay.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 10. RACE / BATTLE / MISSION RESULTS
  // ---------------------------------------------------------------------------

  private renderRaceResults(_save: SaveData): void {
    this.overlay.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = 'kk-screen-shell';

    const sum = this.lastFinishSummary;
    if (!sum) {
      shell.innerHTML = `<div class="kk-modal-center"><h2 class="kk-screen-title">RESULTS</h2></div>`;
      this.overlay.appendChild(shell);
      return;
    }

    const { state, mode, gpSession } = sum;
    let title = 'RACE RESULTS';
    let sub = '';

    if (mode === 'mission') {
      const mDef = state.missionId ? getMissionDef(state.missionId) : MISSIONS[0];
      title = state.missionSucceeded ? 'MISSION COMPLETE!' : 'MISSION FAILED';
      sub = `${mDef.title} • Medal: ${formatTrophyLabel(state.missionMedal)} • Progress: ${state.missionProgress}/${state.missionTarget}`;
    } else if (mode === 'battle') {
      const winner = state.karts.find((k) => k.id === state.winnerKartId) ?? state.karts[0];
      title = 'BATTLE COMPLETE!';
      sub = `Winner: ${winner?.displayName ?? 'Racer'} • Mode: ${(state.battleMode ?? 'elimination').toUpperCase()}`;
    } else if (mode === 'timeTrial') {
      const tr = state.trackId ? getTrackDef(state.trackId) : TRACKS[0];
      title = 'TIME TRIAL COMPLETE';
      sub = `${tr.name}${sum.isNewBestRace ? ' • ★ NEW BEST RECORD!' : ''}${sum.ghostSaved ? ' • GHOST SAVED' : ''}`;
    } else if (mode === 'grandPrix' && gpSession) {
      const cup = getCupDef(gpSession.cupId);
      title = `RACE ${gpSession.raceIndex}/4 COMPLETE`;
      sub = `${cup.name} • ${SPEED_CLASSES[gpSession.speedClass].label}${gpSession.mirror ? ' Mirror' : ''}`;
    } else {
      const tr = state.trackId ? getTrackDef(state.trackId) : TRACKS[0];
      title = 'FINISH!';
      sub = `${tr.name}${sum.isNewBestRace ? ' • ★ NEW TRACK RECORD!' : ''}`;
    }

    const header = document.createElement('div');
    header.className = 'kk-screen-header';
    header.innerHTML = `
      <div>
        <h2 class="kk-screen-title">${escapeHtml(title)}</h2>
        <div class="kk-screen-sub">${escapeHtml(sub)}</div>
      </div>
      ${
        mode === 'mission'
          ? `<span class="kk-pill kk-medal-${state.missionMedal}" style="font-size:14px;padding:6px 14px;">★ ${formatTrophyLabel(state.missionMedal)}</span>`
          : ''
      }
    `;

    const body = document.createElement('div');
    body.className = 'kk-screen-body';

    const sorted = [...state.karts].sort((a, b) => a.rank - b.rank);
    const table = document.createElement('table');
    table.className = 'kk-results-table';

    const isBattle = mode === 'battle';
    table.innerHTML = `
      <thead>
        <tr>
          <th>POS</th>
          <th>RACER</th>
          <th>${isBattle ? 'SCORE / HP' : 'FINISH TIME'}</th>
          <th>${mode === 'grandPrix' ? 'CUP PTS' : 'RINGS / SHROOMS'}</th>
        </tr>
      </thead>
      <tbody></tbody>
    `;

    const tbody = table.querySelector('tbody')!;
    for (const k of sorted) {
      const ord = formatOrdinal(k.rank);
      const tr = document.createElement('tr');
      if (k.isHuman) tr.className = 'is-human';
      const col3 = isBattle
        ? state.battleMode === 'elimination'
          ? `${k.hp}/${k.maxHp} HP${k.battleEliminated ? ' (KO)' : ''}`
          : `${k.battleScore} PTS`
        : formatRaceTime(k.finishTimeSec || state.raceTicks * SIM_DT);
      const col4 =
        mode === 'grandPrix'
          ? `+${CUP_POINTS[Math.max(0, Math.min(CUP_POINTS.length - 1, k.rank - 1))]} (${gpSession?.pointsBySlot[k.slot] ?? 0} total)`
          : `${k.rings} ◎  /  ${k.goldenShrooms} ★`;
      tr.innerHTML = `
        <td style="font-weight:900;color:${k.rank === 1 ? '#ffd43b' : '#fff'};">${ord.num}${ord.suffix}</td>
        <td>${escapeHtml(k.displayName)}${k.isHuman ? ` <span class="kk-pill" style="margin-left:6px;">P${k.humanIndex + 1}</span>` : ''}</td>
        <td style="font-family:var(--kk-font-mono);">${col3}</td>
        <td>${col4}</td>
      `;
      tbody.appendChild(tr);
    }

    body.appendChild(table);

    if (sum.newlyUnlockedIds.length > 0) {
      const names = sum.newlyUnlockedIds.map((id) => getCharacterDef(id).displayName).join(', ');
      const unlockBanner = document.createElement('div');
      unlockBanner.className = 'kk-pack-bar';
      unlockBanner.style.marginTop = '12px';
      unlockBanner.style.borderColor = '#ffd43b';
      unlockBanner.innerHTML = `<strong style="color:#ffd43b;">★ NEW RACER UNLOCKED: ${escapeHtml(names)}!</strong>`;
      body.appendChild(unlockBanner);
    }

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';

    const menuBtn = document.createElement('button');
    menuBtn.className = 'kk-btn';
    menuBtn.textContent = '⌂ MAIN MENU';
    menuBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.quitToTitle();
    };

    const rightBtns = document.createElement('div');
    rightBtns.className = 'kk-tabs';

    const retryBtn = document.createElement('button');
    retryBtn.className = 'kk-btn';
    retryBtn.textContent = '↻ RETRY';
    retryBtn.onclick = () => {
      this.cb.playUiSound('confirm');
      this.cb.restartCurrent();
    };
    rightBtns.appendChild(retryBtn);

    if (mode === 'grandPrix' && gpSession) {
      const nextBtn = document.createElement('button');
      nextBtn.className = 'kk-btn kk-btn-primary';
      if (gpSession.completed) {
        nextBtn.textContent = '🏆 PODIUM CEREMONY →';
        nextBtn.onclick = () => {
          this.cb.playUiSound('confirm');
          this.cb.openCupPodium();
        };
      } else {
        nextBtn.textContent = `NEXT RACE (${gpSession.raceIndex + 1}/4) →`;
        nextBtn.onclick = () => {
          this.cb.playUiSound('confirm');
          this.cb.nextGrandPrixRace();
        };
      }
      rightBtns.appendChild(nextBtn);
    }

    footer.appendChild(menuBtn);
    footer.appendChild(rightBtns);

    shell.appendChild(header);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.overlay.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 11. GRAND PRIX PODIUM CEREMONY
  // ---------------------------------------------------------------------------

  private renderCupPodium(_save: SaveData): void {
    this.overlay.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = 'kk-screen-shell';

    const sum = this.lastFinishSummary;
    const gp = sum?.gpSession;
    const standings = gp ? computeCupStandings(gp) : [];
    const cup = gp ? getCupDef(gp.cupId) : CUPS[0];
    const p1Entry = standings.find((e) => e.slot === 0);
    const trophy =
      sum?.cupTrophyEarned ??
      (p1Entry ? computeTrophyRank(p1Entry.rank, p1Entry.points) : 'none');

    const header = document.createElement('div');
    header.className = 'kk-screen-header';
    header.innerHTML = `
      <div>
        <h2 class="kk-screen-title">🏆 GRAND PRIX PODIUM — ${escapeHtml(cup.name)}</h2>
        <div class="kk-screen-sub">Final Championship Standings • Trophy Awarded: ${formatTrophyLabel(trophy)}</div>
      </div>
      <span class="kk-pill kk-medal-${trophy}" style="font-size:15px;padding:7px 16px;">🏆 ${formatTrophyLabel(trophy)} CUP</span>
    `;

    const body = document.createElement('div');
    body.className = 'kk-screen-body';

    // Animated 3-step podium (2nd - 1st - 3rd visual layout)
    const stage = document.createElement('div');
    stage.className = 'kk-podium-stage';
    const order = [standings[1], standings[0], standings[2]];
    const blockClasses = ['p2', 'p1', 'p3'];
    const labels = ['2ND', '1ST', '3RD'];

    for (let i = 0; i < 3; i++) {
      const entry = order[i];
      if (!entry) continue;
      const slot = document.createElement('div');
      slot.className = 'kk-podium-slot';
      const ch = getCharacterDef(entry.characterId);
      const canvas = this.getPreviewClone(ch, 16);
      canvas.style.animationDelay = `${i * 0.22}s`;
      slot.appendChild(canvas);
      const block = document.createElement('div');
      block.className = `kk-podium-block ${blockClasses[i]}`;
      block.innerHTML = `
        <div style="font-size:20px;">${labels[i]}</div>
        <div style="font-size:13px;">${escapeHtml(entry.displayName)}</div>
        <div style="font-size:12px;opacity:0.85;">${entry.points} PTS</div>
      `;
      slot.appendChild(block);
      stage.appendChild(slot);
    }
    body.appendChild(stage);

    // Full standings table
    const table = document.createElement('table');
    table.className = 'kk-results-table';
    table.innerHTML = `
      <thead><tr><th>RANK</th><th>RACER</th><th>TOTAL POINTS</th></tr></thead>
      <tbody></tbody>
    `;
    const tbody = table.querySelector('tbody')!;
    for (const e of standings) {
      const ord = formatOrdinal(e.rank);
      const tr = document.createElement('tr');
      if (e.isHuman) tr.className = 'is-human';
      tr.innerHTML = `
        <td style="font-weight:900;">${ord.num}${ord.suffix}</td>
        <td>${escapeHtml(e.displayName)}</td>
        <td style="font-family:var(--kk-font-mono);font-weight:900;color:#ffd43b;">${e.points} PTS</td>
      `;
      tbody.appendChild(tr);
    }
    body.appendChild(table);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';
    const menuBtn = document.createElement('button');
    menuBtn.className = 'kk-btn';
    menuBtn.textContent = '⌂ MAIN MENU';
    menuBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.quitToTitle();
    };

    const right = document.createElement('div');
    right.className = 'kk-tabs';
    const trophyBtn = document.createElement('button');
    trophyBtn.className = 'kk-btn kk-btn-cyan';
    trophyBtn.textContent = '🏛 TROPHY ROOM';
    trophyBtn.onclick = () => {
      this.cb.playUiSound('confirm');
      this.cb.navigate('trophyRoom');
    };
    const againBtn = document.createElement('button');
    againBtn.className = 'kk-btn kk-btn-primary';
    againBtn.textContent = '🏆 ANOTHER CUP';
    againBtn.onclick = () => {
      this.cb.playUiSound('confirm');
      this.cb.navigate('cupSelect');
    };
    right.appendChild(trophyBtn);
    right.appendChild(againBtn);

    footer.appendChild(menuBtn);
    footer.appendChild(right);

    shell.appendChild(header);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.overlay.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 12. 3D TROPHY ROOM OVERLAY
  // ---------------------------------------------------------------------------

  private renderTrophyRoom(save: SaveData): void {
    this.overlay.innerHTML = '';

    const maxCupTrophies = CUPS.length * SPEED_CLASSES.length * 2;
    const cupCount = Object.values(save.cupTrophies).filter((r) => r !== 'none').length;
    const missionCount = Object.values(save.missionMedals).filter((r) => r !== 'none').length;
    const unlockedCount = save.unlockedCharacters.length;

    const unlockedChars = CHARACTERS.filter((c) =>
      save.unlockedCharacters.includes(c.id)
    );
    if (
      unlockedChars.length > 0 &&
      !unlockedChars.some((c) => c.id === this.trophySelectedCharId)
    ) {
      this.trophySelectedCharId = unlockedChars[0].id;
      this.cb.selectTrophyCharacter(this.trophySelectedCharId);
    }
    const selectedChar = getCharacterDef(this.trophySelectedCharId);

    const switchTurntableCharacter = (charId: string): void => {
      this.cb.playUiSound('move');
      this.trophySelectedCharId = charId;
      this.cb.selectTrophyCharacter(charId);
      this.renderTrophyRoom(save);
    };

    const topBar = document.createElement('div');
    topBar.className = 'kk-trophy-bar';
    topBar.innerHTML = `
      <div>
        <h2 class="kk-screen-title" style="margin:0;">🏛 3D TROPHY ROOM</h2>
        <div class="kk-screen-sub">Turntable Showcase: <strong style="color:#ffd43b;">${escapeHtml(selectedChar.displayName)}</strong> (${selectedChar.archetype}) • Racer #${selectedChar.slotIndex + 1}/${CHARACTERS.length}</div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
        <span class="kk-pill kk-medal-gold" title="Across ${CUPS.length} Cups × ${SPEED_CLASSES.length} Speed Classes × Normal/Mirror">🏆 ${cupCount} / ${maxCupTrophies} CUP TROPHIES</span>
        <span class="kk-pill kk-pill-ultra64">★ ${missionCount} / ${MISSIONS.length} MISSIONS</span>
        <span class="kk-pill kk-pill-super16">🏎 ${unlockedCount} / ${CHARACTERS.length} RACERS</span>
        <span class="kk-pill">🏁 ${save.totalRacesCompleted} RACES</span>
        <span class="kk-pill">💥 ${save.totalBattleWins} WINS</span>
      </div>
    `;

    const backBtn = document.createElement('button');
    backBtn.className = 'kk-btn';
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('title');
    };
    topBar.appendChild(backBtn);

    const bottom = document.createElement('div');
    bottom.className = 'kk-trophy-bottom';

    const switcherHead = document.createElement('div');
    switcherHead.style.display = 'flex';
    switcherHead.style.alignItems = 'center';
    switcherHead.style.justifyContent = 'space-between';
    switcherHead.style.gap = '10px';
    switcherHead.style.flexWrap = 'wrap';
    switcherHead.innerHTML = `
      <div style="font-size:11px;font-weight:900;letter-spacing:0.08em;color:var(--kk-cyan);">
        3D TURNTABLE RACER SWITCHER • ${unlockedCount}/${CHARACTERS.length} UNLOCKED
      </div>
    `;

    const stepWrap = document.createElement('div');
    stepWrap.className = 'kk-tabs';

    const stepUnlocked = (delta: number): void => {
      if (unlockedChars.length <= 1) return;
      const curIdx = Math.max(
        0,
        unlockedChars.findIndex((c) => c.id === this.trophySelectedCharId)
      );
      const nextIdx =
        (curIdx + delta + unlockedChars.length) % unlockedChars.length;
      switchTurntableCharacter(unlockedChars[nextIdx].id);
    };

    const prevBtn = document.createElement('button');
    prevBtn.className = 'kk-btn kk-btn-sm';
    prevBtn.textContent = '◀ PREV';
    prevBtn.disabled = unlockedChars.length <= 1;
    prevBtn.onclick = () => stepUnlocked(-1);

    const nextBtn = document.createElement('button');
    nextBtn.className = 'kk-btn kk-btn-sm';
    nextBtn.textContent = 'NEXT ▶';
    nextBtn.disabled = unlockedChars.length <= 1;
    nextBtn.onclick = () => stepUnlocked(1);

    stepWrap.appendChild(prevBtn);
    stepWrap.appendChild(nextBtn);
    switcherHead.appendChild(stepWrap);
    bottom.appendChild(switcherHead);

    const strip = document.createElement('div');
    strip.className = 'kk-trophy-strip';
    let activeStripBtn: HTMLButtonElement | null = null;
    for (const ch of CHARACTERS) {
      const unlocked = save.unlockedCharacters.includes(ch.id);
      const isSelected = ch.id === this.trophySelectedCharId;
      const btn = document.createElement('button');
      btn.className = `kk-btn kk-btn-sm${isSelected ? ' kk-btn-active' : ''}`;
      btn.style.flexShrink = '0';
      btn.style.whiteSpace = 'nowrap';
      btn.style.gap = '6px';
      btn.style.padding = '4px 10px';
      btn.disabled = !unlocked;
      btn.title = unlocked
        ? `${ch.displayName} (${ch.archetype})`
        : `Locked: ${describeUnlock(ch)}`;

      const thumb = this.getPreviewClone(ch, 16);
      thumb.style.width = '24px';
      thumb.style.height = '24px';
      thumb.style.flexShrink = '0';
      if (!unlocked) thumb.style.filter = 'grayscale(1) brightness(0.55)';
      btn.appendChild(thumb);

      const nameSpan = document.createElement('span');
      nameSpan.textContent = unlocked ? ch.displayName : `🔒 ${ch.displayName}`;
      btn.appendChild(nameSpan);

      btn.onclick = () => switchTurntableCharacter(ch.id);
      if (isSelected) activeStripBtn = btn;
      strip.appendChild(btn);
    }

    bottom.appendChild(strip);

    this.overlay.appendChild(topBar);
    this.overlay.appendChild(bottom);

    if (activeStripBtn && typeof activeStripBtn.scrollIntoView === 'function') {
      activeStripBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
}
