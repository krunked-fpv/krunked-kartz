// ============================================================================
// KRUNKED KARTZ — FULL ARCADE MENUS, RESULTS, PODIUM & TROPHY ROOM OVERLAY
// Zero external CDN links. Live Built-In <-> Custom Pack sprite previews with
// automatic RGBA + pmap/LUT decoding, accessible focus states, zero clipping.
// ============================================================================

import { arenaMapSvg, cupPreviewSrc, icon, modeEmblem } from './icons.js';
import {
  CUP_POINTS,
  DEFAULT_CONTROLLER_SETTINGS,
  SIM_DT,
  SPEED_CLASSES,
  SPRITESHEET_CONFIG,
  type ArenaLayoutKind,
  type AssetPackMode,
  type AudioSettings,
  type BattleModeType,
  type CameraViewMode,
  type CharacterDef,
  type ControllerSettings,
  type EraId,
  type GameMode,
  type GamepadGlyphFamily,
  type GamepadPreset,
  type GrandPrixSession,
  type InputDeviceStatus,
  type KartStyle,
  type KeyBindings,
  type ManifoldShape,
  type MenuNavAction,
  type MissionType,
  type RenderSettings,
  type ResolutionMode,
  type SaveData,
  type SimState,
  type SpeedClassId,
  type TargetFps,
  type TouchControlsMode,
  type TouchLayoutStyle,
  type TouchpadSteerMode,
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
import type { PodiumRacer } from '../render/kartTurntable.js';
import { KartTurntable, inspectSpritesheetAsset, resolveEffectiveKartStyle } from '../render/index.js';
import { HERO_TIER_NAMES, heroSlugForSlot, heroTierForSlot } from '../render/kartGlbLoader.js';
import type { BuiltinAssetPack } from '../assets/builtinPack.js';
import type { PackManager, PackManagerStatus } from '../assets/packManager.js';
import type { UiSoundKind } from '../audio/index.js';
import { formatKeyCodeLabel } from '../input/inputManager.js';
import { cupTrophyKey, trackRecordKey } from '../app/saveManager.js';
import { formatOrdinal, formatRaceTime } from './hud.js';
import {
  GamepadNavigator,
  renderPromptBarHtml,
  type PromptBarOptions,
} from './gamepadNav.js';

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
  updateAudioSettings: (patch: Partial<AudioSettings>, opts?: { skipRefresh?: boolean }) => void;
  onUpdateControllerSettings: (
    patch: Partial<ControllerSettings>,
    opts?: { skipRefresh?: boolean }
  ) => void;
  onResetControllerSettings: () => void;
  onToggleFullscreen: () => void;
  isFullscreen?: () => boolean;
  onUiNavSound: (kind: UiSoundKind) => void;
  startKeyRebind: (action: keyof KeyBindings, onCaptured: () => void) => void;
  resetKeyBindings: () => void;
  setPackMode: (mode: AssetPackMode) => Promise<void>;
  importCustomPackFolder: (files: FileList) => Promise<void>;
  clearCustomPack: () => Promise<void>;
  retriggerControlHints?: () => void;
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

const ARENA_SHAPE_LABELS: Record<ManifoldShape, string> = {
  flat: 'OPEN FLOOR',
  sphere: 'SPHERE CAGE',
  cube: 'CUBE CAGE',
  donut: 'RING CAGE',
};

const ARENA_LAYOUT_ORDER: readonly ArenaLayoutKind[] = [
  'ultra3d',
  'super16',
  'cageManifold',
];

const BATTLE_MODE_SPECS: ReadonlyArray<{
  id: BattleModeType;
  label: string;
  icon: 'target' | 'crown' | 'burst';
  rules: string;
}> = [
  {
    id: 'elimination',
    label: 'CLASSIC ELIMINATION',
    icon: 'target',
    rules: 'Classic Elimination: 3 HP Balloons, Best of 3',
  },
  {
    id: 'relic',
    label: 'RELIC KEEP-AWAY',
    icon: 'crown',
    rules: 'Relic Keep-Away: Hold the Golden Orb to score — tackle to steal!',
  },
  {
    id: 'gloveKO',
    label: 'POWER-GLOVE KO',
    icon: 'burst',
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
  { key: 'aimBackward', label: 'Aim Item Behind' },
  { key: 'lookBack', label: 'Look Behind' },
  { key: 'cameraToggle', label: 'Camera View' },
  { key: 'pause', label: 'Pause Menu' },
];

const GAMEPAD_PRESET_DESCRIPTIONS: Record<GamepadPreset, string> = {
  arcade: 'RT / A Gas • LT / B Brake • RB / X Hop-Drift • LB / Y Item • L3 / R3 Look Back',
  classic: 'A Gas • B Brake • RT / RB Hop-Drift • LT / LB / X Item • Y Look Back',
  onehand: 'Left or Right Stick Steer • Any Shoulder / Trigger / Face Action • Great with Auto-Gas',
};

const DEFAULT_INPUT_STATUS: InputDeviceStatus = {
  activeDevice: 'keyboard',
  activeGlyphFamily: 'generic',
  isTouchCapable: false,
  isTeslaBrowser: false,
  connectedControllers: [],
  touchOverlayActive: false,
  touchpadSteerValue: 0,
};

function formatGamepadButtonName(idx: number, family: GamepadGlyphFamily): string {
  if (family === 'playstation') {
    const names: Record<number, string> = {
      0: '✕', 1: '○', 2: '□', 3: '△',
      4: 'L1', 5: 'R1', 6: 'L2', 7: 'R2',
      8: 'SHARE', 9: 'OPT', 10: 'L3', 11: 'R3',
      12: 'D-UP', 13: 'D-DN', 14: 'D-LT', 15: 'D-RT',
    };
    return names[idx] ?? `B${idx}`;
  }
  if (family === 'nintendo') {
    const names: Record<number, string> = {
      0: 'B', 1: 'A', 2: 'Y', 3: 'X',
      4: 'L', 5: 'R', 6: 'ZL', 7: 'ZR',
      8: '−', 9: '+', 10: 'LS', 11: 'RS',
      12: 'D-UP', 13: 'D-DN', 14: 'D-LT', 15: 'D-RT',
    };
    return names[idx] ?? `B${idx}`;
  }
  const names: Record<number, string> = {
    0: 'A', 1: 'B', 2: 'X', 3: 'Y',
    4: 'LB', 5: 'RB', 6: 'LT', 7: 'RT',
    8: 'VIEW', 9: 'MENU', 10: 'LS', 11: 'RS',
    12: 'D-UP', 13: 'D-DN', 14: 'D-LT', 15: 'D-RT',
  };
  return names[idx] ?? `B${idx}`;
}

function formatInputBadgeSummary(status: InputDeviceStatus): { label: string; styleClass: string } {
  const count = status.connectedControllers.length;
  if (count > 0) {
    const suffix = count > 1 ? ` (${count}P)` : '';
    return { label: `${icon('pad')} Gamepad Ready${suffix}`, styleClass: 'kk-pill-super16' };
  }
  if (status.activeDevice === 'touch') {
    return { label: `${icon('touch')} Touch Controls Ready`, styleClass: 'kk-pill-ultra64' };
  }
  if (status.activeDevice === 'touchpad') {
    return { label: `${icon('touch')} Touchpad Steer Ready`, styleClass: 'kk-pill-advance' };
  }
  return { label: `${icon('keys')} Keyboard &amp; Gamepad Ready`, styleClass: '' };
}

function fullscreenLabel(active: boolean): string {
  return active ? `${icon('exit')} EXIT FULLSCREEN` : `${icon('full')} FULLSCREEN`;
}

interface ControllerTesterRefs {
  listEl: HTMLDivElement;
  deviceTagEl: HTMLSpanElement;
  lsDot: HTMLDivElement;
  lsDeadzone: HTMLDivElement;
  lsVal: HTMLDivElement;
  rsDot: HTMLDivElement;
  rsVal: HTMLDivElement;
  ltFill: HTMLDivElement;
  rtFill: HTMLDivElement;
  steerFill: HTMLDivElement;
  steerVal: HTMLSpanElement;
  buttonsEl: HTMLDivElement;
}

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
    out += `<span class="kk-star${i <= rating ? ' is-filled' : ''}" style="--star-i:${i - 1};"></span>`;
  }
  out += '</div>';
  return out;
}

/** Snaps a non-scrolling stage element back to its origin. */
function pinStageScroll(stage: HTMLElement): void {
  if (stage.scrollTop !== 0 || stage.scrollLeft !== 0) {
    stage.scrollTop = 0;
    stage.scrollLeft = 0;
  }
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
  const ctx = out.getContext('2d', { willReadFrequently: true });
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
        const pCtx = palCanvas.getContext('2d', { willReadFrequently: true });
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
  private readonly curtain: HTMLDivElement;
  private readonly stage: HTMLDivElement;
  private titleFocus: string | null = null;
  private readonly overlay: HTMLDivElement;
  private readonly folderInput: HTMLInputElement;
  private readonly packManager: PackManager;
  private readonly builtinPack: BuiltinAssetPack;
  private readonly cb: MenuCallbacks;
  private readonly nav: GamepadNavigator;

  private currentScreen: UiScreenId = 'title';
  private returnScreenFromOptions: UiScreenId = 'title';

  // Selection flow state
  private destination: PendingDestination = 'quickRace';
  private splitHumanCount = 1;
  private activePickerSlot = 0;
  private selectedCharactersBySlot: string[] = ['racer-02', 'racer-01', 'racer-03', 'racer-04'];
  private selectedMirror = false;
  private cupEraFilter: EraId | 'all' = 'all';
  private trackEraFilter: EraId | 'all' = 'all';
  private arenaLayoutFilter: ArenaLayoutKind | 'all' = 'all';
  private missionTypeFilter: MissionType | 'all' = 'all';
  private selectedBattleMode: BattleModeType = 'elimination';
  private battlePlayers = 1;
  private trophySelectedCharId = 'racer-02';
  private rebindingAction: keyof KeyBindings | null = null;
  private confirmResetSave = false;
  private titlePackDrawerOpen = false;

  private lastSave: SaveData | null = null;
  private lastPackStatus: PackManagerStatus;
  private lastFinishSummary: RaceFinishSummary | null = null;
  private lastInputStatus: InputDeviceStatus = { ...DEFAULT_INPUT_STATUS };
  private previewCacheKey = '';
  private readonly previewCache = new Map<string, HTMLCanvasElement>();

  // Live DOM references updated in-place without tearing down focus
  private promptBarEl: HTMLDivElement | null = null;
  private promptBarOpts: PromptBarOptions = {};
  private lastPromptKey = '';
  private titleDeviceBadgeEl: HTMLSpanElement | null = null;
  private lastTitleBadgeKey = '';
  private fullscreenBtns: HTMLButtonElement[] = [];
  private ctrlTesterRefs: ControllerTesterRefs | null = null;
  private lastCtrlListKey = '';
  private lastCtrlButtonsKey = '';
  private animateNextRender = false;
  private turntableRafId: number | null = null;
  private turntableAngle = 15;
  private turntableLastStepMs = 0;
  /** Lazily created 3D Arcade showcase renderer, reused across Character Select visits. */
  private kartTurntable: KartTurntable | null = null;
  private confettiRafId: number | null = null;
  private confettiCanvas: HTMLCanvasElement | null = null;
  private readonly onOverlayPointerDownBound: (e: PointerEvent) => void;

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
    this.stage = document.createElement('div');
    this.stage.className = 'kk-menu-stage';
    this.curtain = document.createElement('div');
    this.curtain.className = 'kk-entry-curtain';
    this.overlay.append(this.stage, this.curtain);
    container.appendChild(this.overlay);
    this.overlay.addEventListener('focusin', e => {
      const target = e.target as HTMLElement;
      if (target !== this.nav.getFocusedElement()) this.nav.setFocusedElement(target, { scroll: false });
    });

    // The overlay and its host are fixed stages, never scrollers. scrollIntoView
    // and native focus can still scroll overflow:hidden boxes, and that offset
    // survived screen changes, pushing title plates off the top. Pin both at 0.
    for (const stage of [this.overlay, container]) {
      stage.addEventListener('scroll', () => pinStageScroll(stage), { passive: true });
    }

    this.nav = new GamepadNavigator(this.overlay, {
      onMove: () => this.cb.onUiNavSound('move'),
      onConfirm: () => this.cb.onUiNavSound('confirm'),
      onBack: () => this.cb.onUiNavSound('back'),
      onTab: () => this.cb.onUiNavSound('toggle'),
      onUnhandledBack: () => {
        if (this.currentScreen === 'paused') {
          this.cb.playUiSound('confirm');
          this.cb.resumeRace();
        }
      },
    });

    this.onOverlayPointerDownBound = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const focusable = target?.closest<HTMLElement>(
        'button:not(:disabled), select:not(:disabled), input:not(:disabled):not([type="hidden"]):not([type="file"]), [tabindex="0"]'
      );
      if (focusable && this.overlay.contains(focusable)) {
        this.nav.setFocusedElement(focusable, { scroll: false });
      }
    };
    this.overlay.addEventListener('pointerdown', this.onOverlayPointerDownBound);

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

  isRebinding(): boolean {
    return this.rebindingAction !== null;
  }

  setFinishSummary(summary: RaceFinishSummary | null): void {
    this.lastFinishSummary = summary;
  }

  showScreen(screen: UiScreenId, save: SaveData, packStatus?: PackManagerStatus, instant = false): void {
    if (screen !== 'title' && this.currentScreen === 'title' && !this.titlePackDrawerOpen) {
      this.titleFocus = this.nav.captureFocusKey();
    }
    const isScreenChange = screen !== this.currentScreen ||
      (screen === 'title' && this.titlePackDrawerOpen !== this.curtain.inert);
    if (screen === 'modeSelect') {
      this.splitHumanCount = Math.max(2, this.splitHumanCount);
      if (this.destination === 'timeTrial') this.destination = 'quickRace';
    }
    const preserveKey = isScreenChange ? null : this.nav.captureFocusKey();

    if (screen === 'options' && this.currentScreen !== 'options') {
      this.returnScreenFromOptions = this.currentScreen;
    }
    this.currentScreen = screen;
    this.lastSave = save;
    if (packStatus) this.lastPackStatus = packStatus;
    this.confirmResetSave = false;
    this.rebindingAction = null;
    if (screen !== 'title') {
      this.titlePackDrawerOpen = false;
    }

    if (this.selectedCharactersBySlot[0] !== save.selectedCharacterId) {
      const prev0 = this.selectedCharactersBySlot[0];
      const dupIdx = this.selectedCharactersBySlot.indexOf(save.selectedCharacterId);
      if (dupIdx > 0) {
        this.selectedCharactersBySlot[dupIdx] = prev0;
      }
      this.selectedCharactersBySlot[0] = save.selectedCharacterId;
    }

    this.resetLiveDomRefs();

    const showTitle = screen === 'title' && !this.titlePackDrawerOpen;
    this.setCurtain(showTitle, instant || screen === 'racing');
    if (screen === 'racing') {
      this.nav.clearFocus();
      this.overlay.classList.remove('is-visible');
      this.stage.innerHTML = '';
      return;
    }

    this.overlay.className = 'kk-menu-overlay is-visible';
    this.overlay.dataset.screen = screen;
    if (showTitle) {
      this.overlay.classList.add('kk-title-backdrop');
    } else if (screen === 'trophyRoom') {
      this.overlay.classList.add('kk-trophy-overlay');
    } else {
      this.overlay.classList.add('kk-menu-backdrop');
    }

    this.animateNextRender = isScreenChange && !instant;
    this.renderCurrent(save);
    this.animateNextRender = false;
    this.nav.syncFocus({
      preferPrimary: isScreenChange,
      preserveKey: showTitle && (isScreenChange || !preserveKey) ? this.titleFocus : preserveKey,
      // On a short touch screen the primary button can be below the
      // fold. Keep the race name and rules visible when opening a list.
      scroll: isScreenChange && this.lastInputStatus.activeDevice !== 'touch',
    });
    pinStageScroll(this.overlay);
    this.updateInputStatus(this.lastInputStatus);
  }

  // Keep the same composited layer through both directions, even on a quick Back.
  private setCurtain(visible: boolean, instant: boolean): void {
    const inactive = visible ? this.stage : this.curtain;
    if (inactive.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.stage.inert = visible;
    this.stage.setAttribute('aria-hidden', String(visible));
    this.curtain.inert = !visible;
    this.curtain.setAttribute('aria-hidden', String(!visible));
    this.curtain.style.pointerEvents = visible ? 'auto' : 'none';
    if (instant) this.curtain.style.transition = 'none';
    this.curtain.classList.toggle('is-rolled-up', !visible);
    if (instant) {
      void this.curtain.offsetWidth;
      this.curtain.style.removeProperty('transition');
    }
    if (visible) {
      const clear = () => { if (this.stage.inert) this.stage.replaceChildren(); };
      const roll = this.curtain.getAnimations().find(a => a instanceof CSSTransition);
      if (roll) void roll.finished.then(clear, clear);
      else clear();
    }
  }

  refresh(save: SaveData, packStatus: PackManagerStatus): void {
    this.lastSave = save;
    this.lastPackStatus = packStatus;
    if (this.currentScreen !== 'racing') {
      this.rerenderPreservingFocus(save);
    }
  }

  syncSavedDataOnly(save: SaveData): void {
    this.lastSave = save;
    this.syncDeadzoneRingSize();
  }

  applyNavActions(actions: readonly MenuNavAction[]): boolean {
    if (this.currentScreen === 'racing' || this.rebindingAction !== null) {
      return false;
    }
    let handled = false;
    const startScreen = this.currentScreen;
    for (let i = 0; i < actions.length; i++) {
      if (this.nav.handleAction(actions[i])) {
        handled = true;
      }
      if (this.currentScreen !== startScreen) break;
    }
    return handled;
  }

  updateFullscreenState(isFullscreen: boolean): void {
    const label = isFullscreen ? 'EXIT FULLSCREEN' : 'FULLSCREEN';
    for (let i = 0; i < this.fullscreenBtns.length; i++) {
      const btn = this.fullscreenBtns[i];
      if (btn.isConnected && btn.textContent?.trim() !== label) {
        btn.innerHTML = fullscreenLabel(isFullscreen);
      }
    }
  }

  updateInputStatus(status: InputDeviceStatus): void {
    this.lastInputStatus = status;
    if (this.currentScreen === 'racing') return;

    // 1. Contextual Prompt Bar (dirty-tracked)
    this.refreshPromptBar();

    // 2. Title screen connected controller badge (dirty-tracked)
    if (this.titleDeviceBadgeEl && this.titleDeviceBadgeEl.isConnected) {
      const badge = formatInputBadgeSummary(status);
      const isConn = status.connectedControllers.length > 0;
      const badgeKey = `${badge.label}|${badge.styleClass}|${isConn ? 1 : 0}`;
      if (badgeKey !== this.lastTitleBadgeKey) {
        this.lastTitleBadgeKey = badgeKey;
        this.titleDeviceBadgeEl.className = `kk-prompt-badge${isConn ? ' is-connected' : ''}`;
        this.titleDeviceBadgeEl.innerHTML = badge.label;
      }
    }

    // 3. Options screen live controller tester (in-place DOM updates only!)
    const t = this.ctrlTesterRefs;
    if (t && t.listEl.isConnected) {
      const pad = status.connectedControllers[0] ?? null;
      const activeText = `ACTIVE: ${status.activeDevice.toUpperCase()}${
        pad ? ` • P${pad.slot + 1}` : ''
      }`;
      if (t.deviceTagEl.textContent !== activeText) {
        t.deviceTagEl.textContent = activeText;
      }

      // Connected controllers list (dirty-checked)
      const listKey =
        status.connectedControllers.length === 0
          ? `none:${status.isTouchCapable ? 1 : 0}:${status.isTeslaBrowser ? 1 : 0}`
          : status.connectedControllers
              .map((c) => `${c.slot}:${c.label}:${c.family}:${c.isStandardMapping ? 1 : 0}`)
              .join('|');
      if (listKey !== this.lastCtrlListKey) {
        this.lastCtrlListKey = listKey;
        if (status.connectedControllers.length === 0) {
          t.listEl.innerHTML = `<div class="kk-ctrl-device-item"><span style="display:inline-flex;align-items:center;"><span class="kk-ctrl-led"></span>No gamepad active — press a button on a connected pad</span></div>`;
        } else {
          t.listEl.innerHTML = status.connectedControllers
            .map(
              (c) =>
                `<div class="kk-ctrl-device-item">` +
                `<span style="display:inline-flex;align-items:center;"><span class="kk-ctrl-led is-connected"></span><strong style="color:var(--kk-gold);margin-right:6px;">P${c.slot + 1}</strong> Gamepad</span>` +
                `<span class="kk-pill" style="font-size:9px;padding:1px 6px;">${c.isStandardMapping ? 'STANDARD' : 'CALIBRATED'}</span>` +
                `</div>`
            )
            .join('');
        }
      }

      // Live stick dots & readouts
      const lx = pad ? Math.max(-1, Math.min(1, pad.axes[0] ?? 0)) : 0;
      const ly = pad ? Math.max(-1, Math.min(1, pad.axes[1] ?? 0)) : 0;
      const rx = pad ? Math.max(-1, Math.min(1, pad.axes[2] ?? 0)) : 0;
      const ry = pad ? Math.max(-1, Math.min(1, pad.axes[3] ?? 0)) : 0;

      t.lsDot.style.transform = `translate(${(lx * 26).toFixed(1)}px, ${(ly * 26).toFixed(1)}px)`;
      t.lsVal.textContent = `LS ${lx >= 0 ? '+' : ''}${lx.toFixed(2)}, ${ly >= 0 ? '+' : ''}${ly.toFixed(2)}`;
      t.rsDot.style.transform = `translate(${(rx * 26).toFixed(1)}px, ${(ry * 26).toFixed(1)}px)`;
      t.rsVal.textContent = `RS ${rx >= 0 ? '+' : ''}${rx.toFixed(2)}, ${ry >= 0 ? '+' : ''}${ry.toFixed(2)}`;

      // Trigger bars & touchpad steer bar
      const ltActive = pad ? pad.activeButtons.includes(6) : false;
      const rtActive = pad ? pad.activeButtons.includes(7) : false;
      t.ltFill.style.width = ltActive ? '100%' : '0%';
      t.rtFill.style.width = rtActive ? '100%' : '0%';

      const steerVal =
        Math.abs(status.touchpadSteerValue) > 0.01 ? status.touchpadSteerValue : lx;
      const clampedSteer = Math.max(-1, Math.min(1, steerVal));
      const pct = Math.abs(clampedSteer) * 50;
      t.steerFill.style.left = clampedSteer >= 0 ? '50%' : `${(50 - pct).toFixed(1)}%`;
      t.steerFill.style.width = `${pct.toFixed(1)}%`;
      t.steerVal.textContent = `${clampedSteer >= 0 ? '+' : ''}${Math.round(clampedSteer * 100)}%`;

      // Active buttons readout
      const family = pad?.family ?? status.activeGlyphFamily;
      const btnKey = pad ? `${family}:${pad.activeButtons.join(',')}` : 'idle';
      if (btnKey !== this.lastCtrlButtonsKey) {
        this.lastCtrlButtonsKey = btnKey;
        if (!pad || pad.activeButtons.length === 0) {
          t.buttonsEl.innerHTML = `<span class="kk-ctrl-btn-chip">IDLE — PRESS BUTTONS OR MOVE STICKS TO TEST</span>`;
        } else {
          t.buttonsEl.innerHTML = pad.activeButtons
            .slice(0, 12)
            .map(
              (b) =>
                `<span class="kk-ctrl-btn-chip is-pressed">${escapeHtml(formatGamepadButtonName(b, family))}</span>`
            )
            .join('');
        }
      }
    }
  }

  dispose(): void {
    this.stopTurntable();
    this.kartTurntable?.dispose();
    this.kartTurntable = null;
    this.stopConfetti();
    this.overlay.removeEventListener('pointerdown', this.onOverlayPointerDownBound);
    this.nav.clearFocus();
    this.overlay.remove();
    this.folderInput.remove();
    this.previewCache.clear();
  }

  private stopTurntable(): void {
    if (this.turntableRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.turntableRafId);
      }
      this.turntableRafId = null;
    }
  }

  private stopConfetti(): void {
    if (this.confettiRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.confettiRafId);
      }
      this.confettiRafId = null;
    }
    if (this.confettiCanvas) {
      this.confettiCanvas.remove();
      this.confettiCanvas = null;
    }
  }

  private resetLiveDomRefs(): void {
    this.stopTurntable();
    this.stopConfetti();
    this.promptBarEl = null;
    this.promptBarOpts = {};
    this.lastPromptKey = '';
    this.titleDeviceBadgeEl = null;
    this.lastTitleBadgeKey = '';
    this.fullscreenBtns = [];
    this.ctrlTesterRefs = null;
    this.lastCtrlListKey = '';
    this.lastCtrlButtonsKey = '';
  }

  private rerenderPreservingFocus(save: SaveData): void {
    this.lastSave = save;
    const preserveKey = this.nav.captureFocusKey();
    // Settings, roster and horizontal filters are rebuilt on selection.
    // Keep the control under the thumb instead of jumping back to the top.
    const scrollers = ['.kk-options-body', '.kk-char-grid', '.kk-char-detail',
      '.kk-race-settings', '.kk-battle-filters', '.kk-screen-shell > .kk-tabs'];
    const positions = scrollers.map(selector => {
      const target = this.overlay.querySelector(selector);
      return target && (target.scrollTop || target.scrollLeft)
        ? { selector, left: target.scrollLeft, top: target.scrollTop } : null;
    });
    this.resetLiveDomRefs();
    this.renderCurrent(save);
    this.nav.syncFocus({ preferPrimary: false, preserveKey, scroll: false });
    this.updateInputStatus(this.lastInputStatus);
    for (const pos of positions) {
      if (!pos) continue;
      const target = this.overlay.querySelector(pos.selector);
      target?.scrollTo(pos.left, pos.top);
    }
  }

  private createPromptBar(opts: PromptBarOptions): HTMLDivElement {
    const bar = document.createElement('div');
    bar.className = 'kk-prompt-bar';
    this.promptBarEl = bar;
    this.promptBarOpts = opts;
    this.lastPromptKey = '';
    this.refreshPromptBar();
    return bar;
  }

  private refreshPromptBar(): void {
    if (!this.promptBarEl || !this.promptBarEl.isConnected) return;
    const status = this.lastInputStatus;
    const key = `${status.activeDevice}:${status.activeGlyphFamily}`;
    if (key === this.lastPromptKey) return;
    this.lastPromptKey = key;
    this.promptBarEl.innerHTML = renderPromptBarHtml(
      status.activeGlyphFamily,
      status.activeDevice,
      this.promptBarOpts
    );
  }

  private createFullscreenButton(navId: string, small = true): HTMLButtonElement {
    const isFs = this.cb.isFullscreen?.() ?? false;
    const btn = document.createElement('button');
    btn.className = `kk-btn${small ? ' kk-btn-sm' : ''}`;
    btn.setAttribute('data-nav-id', navId);
    btn.innerHTML = fullscreenLabel(isFs);
    btn.onclick = () => {
      this.cb.playUiSound('toggle');
      this.cb.onToggleFullscreen();
    };
    this.fullscreenBtns.push(btn);
    return btn;
  }

  private syncDeadzoneRingSize(): void {
    if (!this.ctrlTesterRefs || !this.lastSave) return;
    const dz = this.lastSave.controllerSettings?.stickDeadzone ?? DEFAULT_CONTROLLER_SETTINGS.stickDeadzone;
    const pct = Math.max(10, Math.min(90, Math.round(dz * 100)));
    this.ctrlTesterRefs.lsDeadzone.style.width = `${pct}%`;
    this.ctrlTesterRefs.lsDeadzone.style.height = `${pct}%`;
  }

  // ---------------------------------------------------------------------------
  // Preview Cache, 360° Turntable & Celebration Confetti
  // ---------------------------------------------------------------------------

  private getCachedPreviewCanvas(char: CharacterDef, angleIndex = 16): HTMLCanvasElement {
    const key = `${this.lastPackStatus.mode}:${this.lastPackStatus.loadedSpriteCount}:${this.lastPackStatus.loadedPaletteCount}`;
    if (key !== this.previewCacheKey) {
      this.previewCache.clear();
      this.previewCacheKey = key;
    }
    const clamped =
      ((Math.floor(angleIndex) % SPRITESHEET_CONFIG.angleSlices) +
        SPRITESHEET_CONFIG.angleSlices) %
      SPRITESHEET_CONFIG.angleSlices;
    const cacheId = `${char.id}_${clamped}`;
    let cached = this.previewCache.get(cacheId);
    if (!cached) {
      cached = renderCharacterPreviewCanvas(char, this.packManager, this.builtinPack, clamped);
      this.previewCache.set(cacheId, cached);
    }
    return cached;
  }

  private getPreviewClone(char: CharacterDef, angleIndex = 16): HTMLCanvasElement {
    const cached = this.getCachedPreviewCanvas(char, angleIndex);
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

  private createRosterPreview(char: CharacterDef, save: SaveData): HTMLElement {
    if (resolveEffectiveKartStyle(save.renderSettings, this.packManager.getMode()) !== '3d') {
      return this.getPreviewClone(char);
    }

    const frame = document.createElement('div');
    frame.className = 'kk-char-portrait';
    frame.style.setProperty('--racer', char.palette.primary);
    const tier = heroTierForSlot(char.slotIndex);
    if (tier) {
      frame.dataset.edition = String(tier + 1);
      frame.setAttribute('aria-label', HERO_TIER_NAMES[tier]);
      frame.setAttribute('role', 'img');
    }
    const image = document.createElement('img');
    image.alt = '';
    image.draggable = false;
    image.onerror = () => frame.replaceWith(this.getPreviewClone(char));
    image.src = `portraits/${heroSlugForSlot(char.slotIndex)}.webp`;
    frame.appendChild(image);
    return frame;
  }

  /** Character Select and the podium share one renderer, even across pack switches. */
  private activeTurntable(save: SaveData): KartTurntable | null {
    if (resolveEffectiveKartStyle(save.renderSettings, this.packManager.getMode()) !== '3d' ||
        typeof requestAnimationFrame !== 'function' || typeof performance === 'undefined') return null;
    return this.kartTurntable ??= new KartTurntable();
  }

  /**
   * Drives the selected character's 360° showcase in the ACTIVE kart style: the
   * real toon-shaded 3D rig in 3D Arcade, or a lightweight zero-GC 25-angle sprite
   * loop in 2D Retro / Custom Pack mode (cached decoded canvases across both
   * Built-In RGBA and Custom Pack pmap+LUT sheets).
   */
  private startCharacterTurntable(char: CharacterDef, canvas: HTMLCanvasElement, save: SaveData): void {
    this.stopTurntable();
    const turntable = this.activeTurntable(save);
    if (turntable && this.start3dTurntable(turntable, char, canvas)) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    const drawAngle = (angleIdx: number): void => {
      const frame = this.getCachedPreviewCanvas(char, angleIdx);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
    };

    // Immediately blit current angle so frame 0 is never blank
    drawAngle(this.turntableAngle);

    if (typeof requestAnimationFrame !== 'function') return;

    const STEP_INTERVAL_MS = 92; // ~11 slices/sec => smooth 2.3s full 360° rotation
    this.turntableLastStepMs = typeof performance !== 'undefined' ? performance.now() : 0;

    const tick = (now: number): void => {
      if (this.currentScreen !== 'characterSelect' || !canvas.isConnected) {
        this.stopTurntable();
        return;
      }
      if (now - this.turntableLastStepMs >= STEP_INTERVAL_MS) {
        const steps = Math.max(1, Math.min(3, Math.floor((now - this.turntableLastStepMs) / STEP_INTERVAL_MS)));
        this.turntableLastStepMs = now;
        this.turntableAngle = (this.turntableAngle + steps) % SPRITESHEET_CONFIG.angleSlices;
        drawAngle(this.turntableAngle);
      }
      this.turntableRafId = requestAnimationFrame(tick);
    };

    this.turntableRafId = requestAnimationFrame(tick);
  }

  /** Swaps the sprite canvas for the shared 3D showcase canvas; false = keep the 2D loop. */
  private start3dTurntable(turntable: KartTurntable, char: CharacterDef, spriteCanvas: HTMLCanvasElement): boolean {
    const glCanvas = turntable.getCanvas();
    if (!glCanvas) return false;
    glCanvas.className = 'kk-turntable-canvas kk-turntable-3d';
    spriteCanvas.replaceWith(glCanvas);
    turntable.resize(glCanvas.clientWidth || 112);
    turntable.render(char, 1 / 60);

    let lastMs = performance.now();
    const tick = (now: number): void => {
      if (this.currentScreen !== 'characterSelect' || !glCanvas.isConnected) {
        this.stopTurntable();
        return;
      }
      // The hero stage is fluid (vh / column based): keep the buffer crisp on resize.
      turntable.resize(glCanvas.clientWidth || 112);
      turntable.render(char, (now - lastMs) / 1000);
      lastMs = now;
      this.turntableRafId = requestAnimationFrame(tick);
    };
    this.turntableRafId = requestAnimationFrame(tick);
    return true;
  }

  /**
   * Renders a lightweight pre-allocated HTML5 Canvas Confetti Rain behind
   * Podium and celebratory Race Results screens (cleaned up automatically on
   * screen transition or dispose).
   */
  private startConfetti(festiveLevel: 'normal' | 'grand' = 'normal'): void {
    this.stopConfetti();
    if (typeof document === 'undefined') return;

    const canvas = document.createElement('canvas');
    canvas.className = 'kk-confetti-canvas';
    const initW = Math.max(320, this.overlay.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280));
    const initH = Math.max(240, this.overlay.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720));
    canvas.width = initW;
    canvas.height = initH;
    this.stage.prepend(canvas);
    this.confettiCanvas = canvas;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const COLORS = ['#ffd43b', '#00e5ff', '#ff2bd6', '#38ff7a', '#ff8c24', '#ffffff'] as const;
    const count = festiveLevel === 'grand' ? 115 : 78;

    interface ConfettiPiece {
      x: number;
      y: number;
      vx: number;
      vy: number;
      w: number;
      h: number;
      rot: number;
      vrot: number;
      flip: number;
      vflip: number;
      swayAmp: number;
      swayPhase: number;
      color: string;
    }

    const pieces: ConfettiPiece[] = [];
    for (let i = 0; i < count; i++) {
      // Deterministic-feeling spread with immediate visual presence across upper 65%
      const r1 = Math.random();
      const r2 = Math.random();
      const r3 = Math.random();
      pieces.push({
        x: r1 * initW,
        y: r2 * initH * 0.78 - initH * 0.14,
        vx: (r3 - 0.5) * 42,
        vy: 56 + Math.random() * 98,
        w: 6 + Math.random() * 7,
        h: 4 + Math.random() * 5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 5.2,
        flip: Math.random() * Math.PI * 2,
        vflip: 3.4 + Math.random() * 4.8,
        swayAmp: 14 + Math.random() * 24,
        swayPhase: Math.random() * Math.PI * 2,
        color: COLORS[i % COLORS.length],
      });
    }

    const drawFrame = (dt: number, elapsedSec: number): void => {
      const targetW = Math.max(320, this.overlay.clientWidth || canvas.width);
      const targetH = Math.max(240, this.overlay.clientHeight || canvas.height);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        p.x += (p.vx + Math.sin(elapsedSec * 2.1 + p.swayPhase) * p.swayAmp) * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;
        p.flip += p.vflip * dt;

        if (p.y > canvas.height + 16) {
          p.y = -14;
          p.x = Math.random() * canvas.width;
        } else if (p.x < -20) {
          p.x = canvas.width + 16;
        } else if (p.x > canvas.width + 20) {
          p.x = -16;
        }

        const scaleY = Math.cos(p.flip);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(1, Math.abs(scaleY) < 0.14 ? 0.14 : scaleY);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
        ctx.restore();
      }
    };

    // Paint initial frame immediately
    drawFrame(0.016, 0);

    if (typeof requestAnimationFrame !== 'function') return;

    let lastTime = typeof performance !== 'undefined' ? performance.now() : 0;
    const startTime = lastTime;

    const tick = (now: number): void => {
      if (
        !canvas.isConnected ||
        (this.currentScreen !== 'cupPodium' && this.currentScreen !== 'raceResults')
      ) {
        this.stopConfetti();
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;
      drawFrame(dt, (now - startTime) * 0.001);
      this.confettiRafId = requestAnimationFrame(tick);
    };

    this.confettiRafId = requestAnimationFrame(tick);
  }

  // ---------------------------------------------------------------------------
  // Render Dispatcher
  // ---------------------------------------------------------------------------

  private renderCurrent(save: SaveData): void {
    switch (this.currentScreen) {
      case 'title':
        if (this.titlePackDrawerOpen) this.renderPackSettings(save);
        else this.renderTitle(save);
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
    const header = this.stage.querySelector('.kk-screen-header');
    const back = this.stage.querySelector<HTMLButtonElement>('.kk-screen-footer [data-nav-back]');
    if (header && back && this.currentScreen !== 'raceResults' && this.currentScreen !== 'cupPodium') {
      back.classList.remove('kk-btn-primary');
      back.innerHTML = icon('left') + ' BACK';
      header.prepend(back);
      if (!header.querySelector('.kk-tabs, .kk-pill')) {
        const status = document.createElement('span');
        status.className = 'kk-pill kk-session';
        status.textContent = this.currentScreen === 'options' ? 'AUTO SAVE' : this.splitHumanCount + 'P';
        header.appendChild(status);
      }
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
    this.curtain.innerHTML = '';
    const hero = document.createElement('div');
    hero.className = 'kk-stadium';
    const image = document.createElement('img');
    image.alt = 'KRUNKED KARTZ — Violet, krunked, Mowissa and Ozias';
    image.fetchPriority = 'high';
    image.draggable = false;
    image.onerror = () => {
      const fallback = document.createElement('h1');
      fallback.textContent = 'KRUNKED KARTZ';
      image.replaceWith(fallback);
    };
    image.src = 'ui/title-banner.webp';
    hero.appendChild(image);

    const trophies = Object.values(save.cupTrophies).filter(t => t !== 'none').length;
    const medals = Object.values(save.missionMedals).filter(m => m !== 'none').length;
    const stats = document.createElement('div');
    stats.className = 'kk-entry-stats';
    stats.innerHTML = `
      <span>${icon('cup')} ${trophies}/${CUPS.length * SPEED_CLASSES.length * 2} Cups</span>
      <span>${icon('star')} ${medals}/${MISSIONS.length} Missions</span>
      <span>${icon('kart')} ${save.unlockedCharacters.length}/${CHARACTERS.length} Racers</span>`;
    const system = document.createElement('div');
    system.className = 'kk-entry-system';
    this.titleDeviceBadgeEl = document.createElement('span');
    system.append(this.titleDeviceBadgeEl, this.createFullscreenButton('title-fullscreen'));
    hero.append(stats, system);

    const dock = document.createElement('div');
    dock.className = 'kk-dock';
    const modes = document.createElement('div');
    modes.className = 'kk-modes';
    const tools = document.createElement('div');
    tools.className = 'kk-utilities';
    const button = (parent: HTMLElement, id: string, label: string, action: () => void) => {
      const btn = document.createElement('button');
      btn.className = 'kk-btn';
      btn.setAttribute('data-nav-id', 'title-' + id);
      btn.innerHTML = label;
      btn.onclick = () => {
        if (this.nav.getFocusedElement() !== btn) this.nav.setFocusedElement(btn, { scroll: false });
        this.cb.playUiSound('confirm');
        action();
      };
      parent.appendChild(btn);
      return btn;
    };
    const pick = (destination: PendingDestination) => {
      this.destination = destination;
      this.activePickerSlot = 0;
      if (destination === 'timeTrial') this.splitHumanCount = 1;
      this.battlePlayers = this.splitHumanCount;
      this.cb.navigate(destination === 'battle' ? 'battleSelect' : 'characterSelect');
    };
    button(modes, 'gp', modeEmblem('cup') + 'GRAND PRIX', () => pick('grandPrix'))
      .setAttribute('data-nav-primary', 'true');
    button(modes, 'tt', modeEmblem('clock') + 'TIME TRIALS', () => pick('timeTrial'));
    button(modes, 'battle', modeEmblem('burst') + 'BATTLE MANIA', () => pick('battle'));
    button(modes, 'missions', modeEmblem('target') + 'MISSION MANIA', () => this.cb.navigate('missionSelect'));

    button(tools, 'quick', icon('flag') + 'QUICK RACE', () => pick('quickRace'));
    button(tools, 'trophy', icon('hall') + 'TROPHY ROOM', () => {
      this.trophySelectedCharId = save.selectedCharacterId;
      this.cb.selectTrophyCharacter(this.trophySelectedCharId);
      this.cb.navigate('trophyRoom');
    });
    button(tools, 'options', icon('gear') + 'OPTIONS', () => this.cb.navigate('options'));

    const pack = this.lastPackStatus;
    const custom = pack.mode === 'custom';
    const packLabel = custom ? 'USE BUILT-IN ART' : pack.customAvailable ? 'USE CUSTOM PACK' : 'LOAD CUSTOM PACK';
    button(tools, 'art-pack', icon('pack') + packLabel, () => {
      if (custom || pack.customAvailable) void this.cb.setPackMode(custom ? 'builtin' : 'custom');
      else this.folderInput.click();
    }).disabled = pack.loading;
    const manage = button(tools, 'manage', icon('right'), () => {
      this.titleFocus = this.nav.captureFocusKey();
      this.titlePackDrawerOpen = true;
      this.showScreen('title', save);
    });
    manage.title = 'Manage Art Packs';
    manage.setAttribute('aria-label', manage.title);

    button(tools, 'split', icon('pad') + 'SPLIT-SCREEN', () => {
      this.cb.navigate('modeSelect');
    });
    const players = document.createElement('div');
    players.className = 'kk-player-count';
    players.setAttribute('data-nav-tabs', 'true');
    for (const n of [1, 2, 3, 4]) {
      const btn = button(players, 'p-' + n, n + 'P', () => {
        this.splitHumanCount = this.battlePlayers = n;
        this.rerenderPreservingFocus(save);
      });
      btn.setAttribute('aria-pressed', String(this.splitHumanCount === n));
      if (this.splitHumanCount === n) btn.classList.add('kk-btn-active');
    }
    tools.appendChild(players);
    dock.append(modes, tools, this.createPromptBar({ hasBack: false, hasTabs: true,
      tabsLabel: 'Players', confirmLabel: 'Open Mode', startLabel: 'Start' }));
    this.curtain.append(hero, dock);
  }

  private renderPackSettings(save: SaveData): void {
    this.stage.innerHTML = '';
    const panel = document.createElement('div');
    panel.className = 'kk-modal-center kk-pack-settings';
    panel.innerHTML = '<h2 class="kk-screen-title">ART PACKS</h2>';
    const back = document.createElement('button');
    back.className = 'kk-btn';
    back.innerHTML = icon('left') + ' BACK';
    back.setAttribute('data-nav-back', 'true');
    back.onclick = () => {
      this.cb.playUiSound('back');
      this.titlePackDrawerOpen = false;
      this.showScreen('title', save);
    };
    panel.append(this.buildPackBarElement(), back);
    this.stage.appendChild(panel);
  }

  // ---------------------------------------------------------------------------
  // 2. SPLIT-SCREEN SETUP (modeSelect)
  // ---------------------------------------------------------------------------

  private renderSplitScreenSetup(save: SaveData): void {
    this.stage.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = `kk-screen-shell${this.animateNextRender ? ' is-entering' : ''}`;

    shell.innerHTML = `
      <div class="kk-screen-header">
        <div>
          <h2 class="kk-screen-title">SPLIT-SCREEN MULTIPLAYER</h2>
          <div class="kk-screen-sub">2P–4P local keyboard + Standard Gamepad API (plug in up to 4 controllers!)</div>
        </div>
      </div>
    `;

    const body = document.createElement('div');
    body.className = 'kk-screen-body kk-split-settings';

    const leftCard = document.createElement('div');
    leftCard.className = 'kk-opt-section';
    leftCard.innerHTML = `<h3>SESSION CONFIGURATION</h3>`;

    // Player count
    const pRow = document.createElement('div');
    pRow.className = 'kk-opt-row';
    pRow.innerHTML = `<span>Local Players</span>`;
    const pBtns = document.createElement('div');
    pBtns.className = 'kk-tabs';
    pBtns.setAttribute('data-nav-tabs', 'true');
    for (const count of [2, 3, 4] as const) {
      const b = document.createElement('button');
      b.className = `kk-btn kk-btn-sm${this.splitHumanCount === count ? ' kk-btn-active' : ''}`;
      b.setAttribute('data-nav-id', `split-p-${count}`);
      b.textContent = `${count}P`;
      b.onclick = () => {
        this.cb.playUiSound('toggle');
        this.splitHumanCount = count;
        this.battlePlayers = count;
        this.rerenderPreservingFocus(save);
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
    aBtns.setAttribute('data-nav-tabs', 'true');
    const acts: Array<{ id: PendingDestination; label: string }> = [
      { id: 'quickRace', label: 'QUICK RACE' },
      { id: 'grandPrix', label: 'GRAND PRIX' },
      { id: 'battle', label: 'BATTLE MANIA' },
    ];
    for (const act of acts) {
      const b = document.createElement('button');
      b.className = `kk-btn kk-btn-sm${this.destination === act.id ? ' kk-btn-active' : ''}`;
      b.setAttribute('data-nav-id', `split-act-${act.id}`);
      b.textContent = act.label;
      b.onclick = () => {
        this.cb.playUiSound('toggle');
        this.destination = act.id;
        this.rerenderPreservingFocus(save);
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
    sBtns.setAttribute('data-nav-tabs', 'true');
    for (const sc of SPEED_CLASSES) {
      const b = document.createElement('button');
      b.className = `kk-btn kk-btn-sm${save.selectedSpeedClass === sc.id ? ' kk-btn-active' : ''}`;
      b.setAttribute('data-nav-id', `split-sc-${sc.id}`);
      b.textContent = sc.label;
      b.onclick = () => {
        this.cb.playUiSound('toggle');
        this.cb.selectSpeedClass(sc.id);
        this.rerenderPreservingFocus({ ...save, selectedSpeedClass: sc.id });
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
    mBtn.setAttribute('data-nav-id', 'split-mirror');
    mBtn.textContent = this.selectedMirror ? 'MIRROR: ON' : 'MIRROR: OFF';
    mBtn.onclick = () => {
      this.cb.playUiSound('toggle');
      this.selectedMirror = !this.selectedMirror;
      this.rerenderPreservingFocus(save);
    };
    mRow.appendChild(mBtn);
    leftCard.appendChild(mRow);

    const rightCard = document.createElement('div');
    rightCard.className = 'kk-opt-section';
    rightCard.innerHTML = `
      <h3>LOCAL CONTROLS REFERENCE</h3>
      <div class="kk-card-meta" style="gap:7px;">
        <div><strong style="color:#ffd43b;">P1:</strong> WASD • ${escapeHtml(formatKeyCodeLabel(save.keyBindings.hopDrift))} (Drift) • ${escapeHtml(formatKeyCodeLabel(save.keyBindings.useItem))} (Item) • ${escapeHtml(formatKeyCodeLabel(save.keyBindings.lookBack))} (Look Behind) • Gamepad #1</div>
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
    backBtn.setAttribute('data-nav-back', 'true');
    backBtn.setAttribute('data-nav-id', 'split-back');
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('title');
    };

    const nextBtn = document.createElement('button');
    nextBtn.className = 'kk-btn kk-btn-primary';
    nextBtn.setAttribute('data-nav-primary', 'true');
    nextBtn.setAttribute('data-nav-start', 'true');
    nextBtn.setAttribute('data-nav-id', 'split-next');
    nextBtn.textContent = 'NEXT: SELECT RACERS →';
    nextBtn.onclick = () => {
      this.cb.playUiSound('confirm');
      this.activePickerSlot = 0;
      this.battlePlayers = this.splitHumanCount;
      this.cb.navigate('characterSelect');
    };

    footer.appendChild(backBtn);
    footer.appendChild(
      this.createPromptBar({
        hasBack: true,
        hasTabs: true,
        tabsLabel: 'Option',
        startLabel: 'Continue',
      })
    );
    footer.appendChild(nextBtn);

    shell.appendChild(body);
    shell.appendChild(footer);
    this.stage.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 3. CHARACTER SELECT
  // ---------------------------------------------------------------------------

  private renderCharacterSelect(save: SaveData): void {
    this.stage.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = `kk-screen-shell${this.animateNextRender ? ' is-entering' : ''}`;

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
      slotTabs.setAttribute('data-nav-tabs', 'true');
      for (let p = 0; p < this.splitHumanCount; p++) {
        const chosen = getCharacterDef(this.selectedCharactersBySlot[p] ?? CHARACTERS[p].id);
        const btn = document.createElement('button');
        btn.className = `kk-btn kk-btn-sm${this.activePickerSlot === p ? ' kk-btn-active' : ''}`;
        btn.setAttribute('data-nav-id', `char-slot-${p}`);
        btn.textContent = `P${p + 1}: ${chosen.displayName}`;
        btn.onclick = () => {
          this.cb.playUiSound('move');
          this.activePickerSlot = p;
          this.rerenderPreservingFocus(save);
        };
        slotTabs.appendChild(btn);
      }
      header.appendChild(slotTabs);
    }

    const body = document.createElement('div');
    body.className = 'kk-screen-body';
    const charLayout = document.createElement('div');
    charLayout.className = 'kk-char-layout';

    // Left: roster in the same style and slot order as the showcase
    const grid = document.createElement('div');
    grid.className = 'kk-char-grid';
    const activeCharId =
      this.selectedCharactersBySlot[this.activePickerSlot] ?? save.selectedCharacterId;

    for (const ch of CHARACTERS) {
      const unlocked = save.unlockedCharacters.includes(ch.id);
      const selected = ch.id === activeCharId;
      const tile = document.createElement('button');
      tile.className = `kk-char-tile${selected ? ' is-selected' : ''}${unlocked ? '' : ' is-locked'}`;
      tile.setAttribute('data-nav-id', `char-${ch.id}`);
      tile.title = unlocked ? `${ch.displayName} (${ch.archetype})` : `Locked: ${describeUnlock(ch)}`;

      tile.appendChild(this.createRosterPreview(ch, save));

      const name = document.createElement('div');
      name.className = 'kk-char-tile-name';
      name.textContent = ch.displayName;
      tile.appendChild(name);

      if (!unlocked) {
        const lock = document.createElement('span');
        lock.className = 'kk-char-lock';
        lock.innerHTML = icon('lock');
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
        this.rerenderPreservingFocus(
          this.activePickerSlot === 0 ? { ...save, selectedCharacterId: ch.id } : save
        );
      };
      grid.appendChild(tile);
    }

    // Right: Live 360° Turntable Showcase & Speed Class / Mirror controls
    const selectedChar = getCharacterDef(activeCharId);
    const detail = document.createElement('div');
    detail.className = 'kk-char-detail';

    const showcase = document.createElement('div');
    showcase.className = 'kk-char-showcase';

    const turntableStage = document.createElement('div');
    turntableStage.className = 'kk-turntable-stage';
    const turntableRing = document.createElement('div');
    turntableRing.className = 'kk-turntable-ring';
    const turntableTag = document.createElement('span');
    turntableTag.className = 'kk-turntable-tag';
    const tier = heroTierForSlot(selectedChar.slotIndex);
    turntableTag.textContent = tier && resolveEffectiveKartStyle(save.renderSettings, this.packManager.getMode()) === '3d'
      ? HERO_TIER_NAMES[tier] : '360°';
    const turntableCanvas = document.createElement('canvas');
    turntableCanvas.width = SPRITESHEET_CONFIG.cellSize;
    turntableCanvas.height = SPRITESHEET_CONFIG.cellSize;
    turntableCanvas.className = 'kk-pixel kk-turntable-canvas';
    turntableStage.appendChild(turntableRing);
    turntableStage.appendChild(turntableCanvas);
    turntableStage.appendChild(turntableTag);
    showcase.appendChild(turntableStage);

    const showName = document.createElement('div');
    showName.className = 'kk-char-showname';
    showName.textContent = selectedChar.displayName;
    const archPill = document.createElement('span');
    archPill.className = 'kk-pill kk-pill-ultra64';
    archPill.textContent = selectedChar.archetype;
    showcase.appendChild(showName);
    showcase.appendChild(archPill);
    detail.appendChild(showcase);

    const statsBlock = document.createElement('div');
    statsBlock.className = 'kk-stat-block';
    statsBlock.innerHTML = `
      <div class="kk-stat-row"><span>TOP SPEED</span>${renderStarsHtml(selectedChar.stats.topSpeed)}</div>
      <div class="kk-stat-row"><span>ACCEL</span>${renderStarsHtml(selectedChar.stats.accel)}</div>
      <div class="kk-stat-row"><span>HANDLING</span>${renderStarsHtml(selectedChar.stats.handling)}</div>
    `;
    detail.appendChild(statsBlock);

    // Speed Class pills
    const scLabel = document.createElement('div');
    scLabel.className = 'kk-detail-label';
    scLabel.textContent = 'Speed class';
    detail.appendChild(scLabel);

    detail.appendChild(this.raceSettings(save, 'char'));

    charLayout.appendChild(grid);
    charLayout.appendChild(detail);
    body.appendChild(charLayout);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';
    const backBtn = document.createElement('button');
    backBtn.className = 'kk-btn';
    backBtn.setAttribute('data-nav-back', 'true');
    backBtn.setAttribute('data-nav-id', 'char-back');
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate(this.splitHumanCount > 1 ? 'modeSelect' : 'title');
    };

    const nextBtn = document.createElement('button');
    nextBtn.className = 'kk-btn kk-btn-primary';
    nextBtn.setAttribute('data-nav-primary', 'true');
    nextBtn.setAttribute('data-nav-start', 'true');
    nextBtn.setAttribute('data-nav-id', 'char-next');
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
    footer.appendChild(
      this.createPromptBar({
        hasBack: true,
        hasTabs: true,
        tabsLabel: 'Speed Class',
        startLabel: 'Continue',
      })
    );
    footer.appendChild(nextBtn);

    shell.appendChild(header);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.stage.appendChild(shell);

    // Start live 360° 25-angle turntable AFTER canvas is mounted in DOM
    this.startCharacterTurntable(selectedChar, turntableCanvas, save);
  }

  // ---------------------------------------------------------------------------
  // 4. CUP SELECT (with Live Era Filter Counts)
  // ---------------------------------------------------------------------------

  private raceSettings(save: SaveData, prefix: 'char' | 'cup' | 'track'): HTMLDivElement {
    const settings = document.createElement('div');
    settings.className = 'kk-race-settings';
    const group = (label: string) => {
      const tabs = document.createElement('div');
      tabs.className = 'kk-tabs';
      tabs.setAttribute('role', 'group');
      tabs.setAttribute('aria-label', label);
      tabs.setAttribute('data-nav-tabs', 'true');
      settings.appendChild(tabs);
      return tabs;
    };
    const choice = (tabs: HTMLElement, id: string, label: string, active: boolean, select: () => void) => {
      const btn = document.createElement('button');
      btn.className = 'kk-btn kk-btn-sm' + (active ? ' kk-btn-active' : '');
      btn.setAttribute('data-nav-id', prefix + '-' + id);
      btn.setAttribute('aria-pressed', String(active));
      btn.textContent = label;
      btn.onclick = () => {
        this.cb.playUiSound('toggle');
        select();
      };
      tabs.appendChild(btn);
    };
    const speeds = group('Speed class');
    for (const sc of SPEED_CLASSES) {
      choice(speeds, 'sc-' + sc.id, sc.label, save.selectedSpeedClass === sc.id, () => {
        this.cb.selectSpeedClass(sc.id);
        this.rerenderPreservingFocus({ ...save, selectedSpeedClass: sc.id });
      });
    }
    const direction = group('Direction');
    for (const mirror of [false, true]) {
      const label = mirror ? 'Mirror' : 'Normal';
      choice(direction, label.toLowerCase(), label, this.selectedMirror === mirror, () => {
        this.selectedMirror = mirror;
        this.rerenderPreservingFocus(save);
      });
    }
    return settings;
  }

  private renderCupSelect(save: SaveData): void {
    this.stage.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = `kk-screen-shell${this.animateNextRender ? ' is-entering' : ''}`;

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
    tabs.setAttribute('data-nav-tabs', 'true');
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
      btn.setAttribute('data-nav-id', `cup-era-${f.id}`);
      btn.style.whiteSpace = 'nowrap';
      btn.textContent = `${f.label} (${f.count})`;
      btn.onclick = () => {
        this.cb.playUiSound('move');
        this.cupEraFilter = f.id;
        this.rerenderPreservingFocus(save);
      };
      tabs.appendChild(btn);
    }
    const filters = this.raceSettings(save, 'cup');
    filters.prepend(tabs);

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
      showAllBtn.setAttribute('data-nav-primary', 'true');
      showAllBtn.textContent = `SHOW ALL (${CUPS.length})`;
      showAllBtn.onclick = () => {
        this.cb.playUiSound('move');
        this.cupEraFilter = 'all';
        this.rerenderPreservingFocus(save);
      };
      empty.appendChild(showAllBtn);
      grid.appendChild(empty);
    }

    for (let ci = 0; ci < filteredCups.length; ci++) {
      const cup = filteredCups[ci];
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
        .map((tid) => `<li><span>${escapeHtml(getTrackDef(tid).name)}</span></li>`)
        .join('');
      const modeName = `${scLabel} ${this.selectedMirror ? 'Mirror' : 'Standard'}`;
      // Small corner medal, only once this cup is won in the selected class.
      const medal =
        trophy === 'none'
          ? ''
          : `<span class="kk-cup-medal kk-medal-${trophy}" title="${modeName}: ${formatTrophyLabel(trophy)} trophy" aria-label="${formatTrophyLabel(trophy)} trophy won">${icon('cup')}</span>`;
      const previewSrc = cupPreviewSrc(cup.id);
      const preview = previewSrc
        ? `<img class="kk-cup-preview" src="${previewSrc}" alt="" width="640" height="360" decoding="async" draggable="false">`
        : '';

      const card = document.createElement('div');
      card.className = `kk-card kk-cup-card kk-era-${cup.era}`;
      card.innerHTML = `
        <div class="kk-cup-hero">${preview}<span class="kk-pill kk-pill-${cup.era} kk-cup-era">${ERA_LABELS[cup.era]}</span>${medal}</div>
        <div class="kk-card-head">
          <h3 class="kk-card-title">${escapeHtml(cup.name)}</h3>
        </div>
        <ol class="kk-cup-tracks">${trackListHtml}</ol>
        <div class="kk-cup-foot">
          <strong>${modeName}</strong>
          <span class="kk-pill" title="Trophies won across all ${SPEED_CLASSES.length} speed classes, standard and mirror">${icon('star')} ${earnedClassCount}/${classesPerCup} trophies</span>
        </div>
      `;

      const startBtn = document.createElement('button');
      startBtn.className = 'kk-btn kk-btn-primary kk-race-btn';
      startBtn.setAttribute('data-nav-id', `cup-${cup.id}`);
      startBtn.setAttribute('aria-label', `Race the ${cup.name}`);
      if (ci === 0) {
        startBtn.setAttribute('data-nav-primary', 'true');
      }
      startBtn.innerHTML = `${icon('flag')} RACE!`;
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
    backBtn.setAttribute('data-nav-back', 'true');
    backBtn.setAttribute('data-nav-id', 'cup-back');
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('characterSelect');
    };
    footer.appendChild(backBtn);
    footer.appendChild(
      this.createPromptBar({
        hasBack: true,
        hasTabs: true,
        tabsLabel: 'Era Filter',
        confirmLabel: 'Race',
      })
    );

    shell.append(header, filters);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.stage.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 5. TRACK SELECT (Quick Race & Time Trials, with Live Era Filter Counts)
  // ---------------------------------------------------------------------------

  private renderTrackSelect(save: SaveData): void {
    this.stage.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = `kk-screen-shell${this.animateNextRender ? ' is-entering' : ''}`;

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
        ? [...TRACKS]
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
    tabs.setAttribute('data-nav-tabs', 'true');
    const trackFilters: Array<{ id: EraId | 'all'; label: string; count: number }> = [
      { id: 'all', label: 'ALL', count: TRACKS.length },
      ...ERA_ORDER.map((era) => ({
        id: era as EraId | 'all',
        label: ERA_LABELS[era],
        count: trackEraCounts[era],
      })),
    ];
    for (const f of trackFilters) {
      const btn = document.createElement('button');
      btn.className = `kk-btn kk-btn-sm${this.trackEraFilter === f.id ? ' kk-btn-active' : ''}`;
      btn.setAttribute('data-nav-id', `track-era-${f.id}`);
      btn.style.whiteSpace = 'nowrap';
      btn.textContent = `${f.label} (${f.count})`;
      btn.onclick = () => {
        this.cb.playUiSound('move');
        this.trackEraFilter = f.id;
        this.rerenderPreservingFocus(save);
      };
      tabs.appendChild(btn);
    }
    const filters = this.raceSettings(save, 'track');
    filters.prepend(tabs);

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
      showAllBtn.setAttribute('data-nav-primary', 'true');
      showAllBtn.textContent = `SHOW ALL (${TRACKS.length})`;
      showAllBtn.onclick = () => {
        this.cb.playUiSound('move');
        this.trackEraFilter = 'all';
        this.rerenderPreservingFocus(save);
      };
      empty.appendChild(showAllBtn);
      grid.appendChild(empty);
    }

    filtered.sort((a, b) => ERA_ORDER.indexOf(a.era) - ERA_ORDER.indexOf(b.era));
    for (let ti = 0; ti < filtered.length; ti++) {
      const tr = filtered[ti];
      const recKey = trackRecordKey(tr.id, this.selectedMirror);
      const rec = save.trackRecords[recKey];
      const hasGhost = Boolean(save.ghosts[recKey]);
      const parBeat =
        rec?.bestRaceSec !== null &&
        rec?.bestRaceSec !== undefined &&
        rec.bestRaceSec <= tr.parTimeSec;
      const cupName = getCupDef(tr.cupId).name;

      const card = document.createElement('div');
      card.className = `kk-card kk-track-card kk-era-${tr.era}`;
      if (!ti || filtered[ti - 1].era !== tr.era) {
        const divider = document.createElement('h3');
        divider.className = 'kk-era-heading kk-era-' + tr.era;
        divider.textContent = ERA_LABELS[tr.era];
        grid.appendChild(divider);
      }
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
          <div class="kk-records">
            <span>Best Race<strong>${rec?.bestRaceSec ? formatRaceTime(rec.bestRaceSec) : '--:--.--'}</strong></span>
            <span>Best Lap<strong>${rec?.bestLapSec ? formatRaceTime(rec.bestLapSec) : '--:--.--'}</strong></span>
          </div>
          <div>Par <strong>${formatRaceTime(tr.parTimeSec)}</strong>
            ${isTT ? `<span class="kk-pill ${hasGhost ? 'kk-pill-ultra64' : 'kk-medal-none'}">${icon('ghost')} ${hasGhost ? 'GHOST READY' : 'NO GHOST'}</span>` : ''}
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:2px;">
            <span class="kk-pill${rec?.firstPlaceMet ? ' kk-medal-gold' : ' kk-medal-none'}">${rec?.firstPlaceMet ? '1ST ✓' : '1ST'}</span>
            <span class="kk-pill${parBeat ? ' kk-medal-gold' : ' kk-medal-none'}">${parBeat ? 'PAR ✓' : 'PAR'}</span>
            <span class="kk-pill${rec?.ringGoalMet ? ' kk-medal-gold' : ' kk-medal-none'}">RINGS ${tr.ringQuota}${rec?.ringGoalMet ? ' ✓' : ''}</span>
            <span class="kk-pill${rec?.shroomGoalMet ? ' kk-medal-gold' : ' kk-medal-none'}">SHROOMS ${tr.goldenShroomQuota}${rec?.shroomGoalMet ? ' ✓' : ''}</span>
          </div>
        </div>
      `;

      const goBtn = document.createElement('button');
      goBtn.className = 'kk-btn kk-btn-primary';
      goBtn.setAttribute('data-nav-id', `track-${tr.id}`);
      if (ti === 0) {
        goBtn.setAttribute('data-nav-primary', 'true');
      }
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
    backBtn.setAttribute('data-nav-back', 'true');
    backBtn.setAttribute('data-nav-id', 'track-back');
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('characterSelect');
    };
    footer.appendChild(backBtn);
    footer.appendChild(
      this.createPromptBar({
        hasBack: true,
        hasTabs: true,
        tabsLabel: 'Era Filter',
        confirmLabel: isTT ? 'Start Trial' : 'Start Race',
      })
    );

    shell.append(header, filters);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.stage.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 6. BATTLE SELECT (Mode Rules Tooltips + Arena Layout Filter Tabs)
  // ---------------------------------------------------------------------------

  private renderBattleSelect(save: SaveData): void {
    this.stage.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = `kk-screen-shell${this.animateNextRender ? ' is-entering' : ''}`;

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
    pTabs.setAttribute('data-nav-tabs', 'true');
    for (const p of [1, 2, 3, 4] as const) {
      const b = document.createElement('button');
      b.className = `kk-btn kk-btn-sm${this.battlePlayers === p ? ' kk-btn-active' : ''}`;
      b.setAttribute('data-nav-id', `battle-p-${p}`);
      b.textContent = `${p}P`;
      b.onclick = () => {
        this.cb.playUiSound('toggle');
        this.battlePlayers = p;
        this.splitHumanCount = p;
        this.rerenderPreservingFocus(save);
      };
      pTabs.appendChild(b);
    }
    header.appendChild(pTabs);

    // Controls Bar: Battle Mode selector + Arena Layout filter tabs
    const controlsBar = document.createElement('div');
    controlsBar.className = 'kk-battle-filters';

    const modeTabs = document.createElement('div');
    modeTabs.className = 'kk-tabs kk-mode-tabs';
    modeTabs.setAttribute('data-nav-tabs', 'true');
    for (const m of BATTLE_MODE_SPECS) {
      const btn = document.createElement('button');
      btn.className = `kk-btn${this.selectedBattleMode === m.id ? ' kk-btn-active' : ''}`;
      btn.setAttribute('data-nav-id', `battle-mode-${m.id}`);
      btn.style.whiteSpace = 'nowrap';
      btn.innerHTML = `${icon(m.icon)} ${m.label}`;
      btn.title = m.rules;
      btn.setAttribute('aria-label', `${m.label} — ${m.rules}`);
      btn.onclick = () => {
        this.cb.playUiSound('toggle');
        this.selectedBattleMode = m.id;
        this.rerenderPreservingFocus(save);
      };
      modeTabs.appendChild(btn);
    }

    const layoutTabs = document.createElement('div');
    layoutTabs.className = 'kk-tabs';
    layoutTabs.setAttribute('data-nav-tabs', 'true');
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
      btn.setAttribute('data-nav-id', `battle-layout-${f.id}`);
      btn.style.whiteSpace = 'nowrap';
      if (f.count === 0 && f.id !== 'all') {
        btn.style.opacity = '0.58';
      }
      btn.textContent = `${f.label} (${f.count})`;
      btn.onclick = () => {
        this.cb.playUiSound('move');
        this.arenaLayoutFilter = f.id;
        this.rerenderPreservingFocus(save);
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
    descBar.className = 'kk-rules-bubble';
    descBar.innerHTML = `${icon(activeSpec.icon)}<span><strong>Rules</strong> ${escapeHtml(activeSpec.rules)}</span>`;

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
      showAllBtn.setAttribute('data-nav-primary', 'true');
      showAllBtn.textContent = `SHOW ALL ARENAS (${ARENAS.length})`;
      showAllBtn.onclick = () => {
        this.cb.playUiSound('move');
        this.arenaLayoutFilter = 'all';
        this.rerenderPreservingFocus(save);
      };
      empty.appendChild(showAllBtn);
      grid.appendChild(empty);
    }

    for (let ai = 0; ai < filteredArenas.length; ai++) {
      const arena = filteredArenas[ai];
      const card = document.createElement('div');
      card.className = `kk-card kk-arena-card kk-era-${arena.era}`;
      card.innerHTML = `
        <div class="kk-arena-preview">${arenaMapSvg(arena)}</div>
        <div class="kk-card-head">
          <h3 class="kk-card-title">${escapeHtml(arena.name)}</h3>
          <span class="kk-pill kk-pill-${arena.era}">${ERA_LABELS[arena.era]}</span>
        </div>
        <div class="kk-arena-tags">
          <span class="kk-pill">${ARENA_LAYOUT_LABELS[arena.layoutKind]}</span>
          <span class="kk-pill">${ARENA_SHAPE_LABELS[arena.manifoldShape]}</span>
        </div>
      `;

      const launchBtn = document.createElement('button');
      launchBtn.className = 'kk-btn kk-btn-primary kk-race-btn';
      launchBtn.setAttribute('data-nav-id', `arena-${arena.id}`);
      launchBtn.setAttribute('aria-label', `Battle in ${arena.name}, ${this.battlePlayers} player${this.battlePlayers > 1 ? 's' : ''}`);
      if (ai === 0) {
        launchBtn.setAttribute('data-nav-primary', 'true');
      }
      launchBtn.innerHTML = `${icon('burst')} BATTLE! ${this.battlePlayers}P`;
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
    backBtn.setAttribute('data-nav-back', 'true');
    backBtn.setAttribute('data-nav-id', 'battle-back');
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('title');
    };
    const pickRacerBtn = document.createElement('button');
    pickRacerBtn.className = 'kk-btn';
    pickRacerBtn.setAttribute('data-nav-id', 'battle-pick-racer');
    pickRacerBtn.textContent = 'CHANGE RACERS';
    pickRacerBtn.onclick = () => {
      this.cb.playUiSound('move');
      this.destination = 'battle';
      this.splitHumanCount = this.battlePlayers;
      this.activePickerSlot = 0;
      this.cb.navigate('characterSelect');
    };
    footer.appendChild(backBtn);
    footer.appendChild(
      this.createPromptBar({
        hasBack: true,
        hasTabs: true,
        tabsLabel: 'Mode / Filter',
        confirmLabel: 'Launch Battle',
      })
    );
    footer.appendChild(pickRacerBtn);

    shell.appendChild(header);
    shell.appendChild(controlsBar);
    shell.appendChild(descBar);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.stage.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 7. MISSION SELECT (Mission Type Filter Tabs & Colored Badges)
  // ---------------------------------------------------------------------------

  private renderMissionSelect(save: SaveData): void {
    this.stage.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = `kk-screen-shell${this.animateNextRender ? ' is-entering' : ''}`;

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
        <span class="kk-pill kk-pill-ultra64">${icon('star')} ${earnedMedals} / ${MISSIONS.length} MEDALS</span>
        ${masterMedals > 0 ? `<span class="kk-pill kk-medal-master">✦ ${masterMedals} MASTER</span>` : ''}
      </div>
    `;

    // Mission Type Filter Bar
    const filterTabs = document.createElement('div');
    filterTabs.className = 'kk-tabs';
    filterTabs.setAttribute('data-nav-tabs', 'true');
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
      btn.setAttribute('data-nav-id', `mission-filter-${f.id}`);
      btn.style.whiteSpace = 'nowrap';
      if (f.count === 0 && f.id !== 'all') {
        btn.style.opacity = '0.55';
      }
      btn.textContent = `${f.label} (${f.count})`;
      btn.onclick = () => {
        this.cb.playUiSound('move');
        this.missionTypeFilter = f.id;
        this.rerenderPreservingFocus(save);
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
      showAllBtn.setAttribute('data-nav-primary', 'true');
      showAllBtn.textContent = `SHOW ALL MISSIONS (${MISSIONS.length})`;
      showAllBtn.onclick = () => {
        this.cb.playUiSound('move');
        this.missionTypeFilter = 'all';
        this.rerenderPreservingFocus(save);
      };
      empty.appendChild(showAllBtn);
      grid.appendChild(empty);
    }

    for (let mi = 0; mi < filteredMissions.length; mi++) {
      const m = filteredMissions[mi];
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
      card.className = 'kk-card kk-mission-card';
      card.style.setProperty('--era-a', typeStyle.border);
      const medals = ['bronze', 'silver', 'gold', 'master'] as const;

      const head = document.createElement('div');
      head.className = 'kk-card-head';
      const left = document.createElement('div');
      left.style.display = 'flex';
      left.style.flexDirection = 'column';
      left.style.gap = '4px';
      left.innerHTML = `
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span style="font-size:11px;font-weight:900;color:var(--kk-cyan);">MISSION #${String(m.index + 1).padStart(2, '0')}</span>
          <span class="kk-pill" style="font-size:10px;padding:2px 7px;--edge:${typeStyle.border};color:${typeStyle.color};background:${typeStyle.bg};">${icon(m.missionType === 'bossFight' ? 'crown' : 'target')} ${typeLabel}</span>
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
        <div>Driver: <strong>${escapeHtml(ch.displayName)}</strong> • Target: <strong>${escapeHtml(targetText)}</strong></div>
        <span class="kk-pill kk-target-time">${icon('clock')} Time limit ${m.timeLimitSec}s</span>
        <div class="kk-medal-slots">${medals.map(rank =>
          `<span class="kk-medal-${rank}${rank === medal ? ' is-earned' : ''}">${rank === medal ? icon('star') : ''}${rank}<b>≤${m.medalTimesSec[rank]}s</b></span>`
        ).join('')}</div>
      `;

      const startBtn = document.createElement('button');
      startBtn.className = 'kk-btn kk-btn-primary';
      startBtn.setAttribute('data-nav-id', `mission-${m.id}`);
      if (mi === 0) {
        startBtn.setAttribute('data-nav-primary', 'true');
      }
      startBtn.innerHTML = icon('play') + ' LAUNCH';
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
    backBtn.setAttribute('data-nav-back', 'true');
    backBtn.setAttribute('data-nav-id', 'mission-back');
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('title');
    };
    footer.appendChild(backBtn);
    footer.appendChild(
      this.createPromptBar({
        hasBack: true,
        hasTabs: true,
        tabsLabel: 'Type Filter',
        confirmLabel: 'Start Mission',
      })
    );

    shell.appendChild(header);
    shell.appendChild(filterTabs);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.stage.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 8. PAUSE OVERLAY
  // ---------------------------------------------------------------------------

  private renderPaused(): void {
    this.stage.innerHTML = '';
    const modal = document.createElement('div');
    modal.className = `kk-modal-center${this.animateNextRender ? ' is-entering' : ''}`;
    modal.innerHTML = `
      <h2 class="kk-screen-title" style="margin:0;">PAUSED</h2>
      <div class="kk-screen-sub">${this.lastInputStatus.touchOverlayActive || this.lastInputStatus.activeDevice === 'touch'
        ? 'Hold Drift to slide. Tap off a ramp to trick.<br>Tap Item to fire or hold to trail a shield.'
        : 'Press ESC or B to resume'}</div>
    `;

    const actions: Array<{
      id: string;
      label: string;
      cls: string;
      primary?: boolean;
      back?: boolean;
      fn: () => void;
    }> = [
      {
        id: 'pause-resume',
        label: `${icon('play')} RESUME RACE`,
        cls: 'kk-btn kk-btn-primary',
        primary: true,
        back: true,
        fn: () => this.cb.resumeRace(),
      },
      { id: 'pause-restart', label: `${icon('restart')} RESTART`, cls: 'kk-btn', fn: () => this.cb.restartCurrent() },
      { id: 'pause-options', label: `${icon('gear')} OPTIONS & CONTROLS`, cls: 'kk-btn', fn: () => this.cb.navigate('options') },
      {
        id: 'pause-hints',
        label: `${icon('keys')} SHOW CONTROL HINTS`,
        cls: 'kk-btn',
        fn: () => {
          this.cb.updateRenderSettings({ showControlHints: true });
          this.cb.retriggerControlHints?.();
          this.cb.resumeRace();
        },
      },
      { id: 'pause-quit', label: `${icon('home')} QUIT TO MENU`, cls: 'kk-btn kk-btn-danger', fn: () => this.cb.quitToTitle() },
    ];

    for (const a of actions) {
      const b = document.createElement('button');
      b.className = a.cls;
      b.setAttribute('data-nav-id', a.id);
      if (a.primary) {
        b.setAttribute('data-nav-primary', 'true');
        b.setAttribute('data-nav-start', 'true');
      }
      if (a.back) {
        b.setAttribute('data-nav-back', 'true');
      }
      b.innerHTML = a.label;
      b.onclick = () => {
        this.cb.playUiSound('confirm');
        a.fn();
      };
      modal.appendChild(b);
    }

    const fsBtn = this.createFullscreenButton('pause-fullscreen', false);
    modal.appendChild(fsBtn);

    modal.appendChild(
      this.createPromptBar({
        hasBack: true,
        backLabel: 'Resume',
        confirmLabel: 'Select',
      })
    );

    this.stage.appendChild(modal);
  }

  // ---------------------------------------------------------------------------
  // 9. OPTIONS OVERLAY (Controller / Touch / Touchpad Hub + Video + Audio + Keys)
  // ---------------------------------------------------------------------------

  private renderOptions(save: SaveData): void {
    this.stage.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = `kk-screen-shell${this.animateNextRender ? ' is-entering' : ''}`;

    shell.innerHTML = `
      <div class="kk-screen-header">
        <div>
          <h2 class="kk-screen-title">OPTIONS &amp; CONTROLS</h2>
          <div class="kk-screen-sub">All gamepad, touch, touchpad, video, audio &amp; keyboard settings save automatically</div>
        </div>
      </div>
    `;

    const body = document.createElement('div');
    body.className = 'kk-screen-body kk-options-body';
    const grid = document.createElement('div');
    grid.className = 'kk-options-grid';

    const makeChoiceRow = <T extends string | number>(
      label: string,
      navPrefix: string,
      choices: Array<{ value: T; label: string }>,
      active: T,
      onPick: (val: T) => void,
      opts?: { primary?: boolean }
    ): HTMLDivElement => {
      const row = document.createElement('div');
      row.className = 'kk-opt-row';
      row.innerHTML = `<span>${label}</span>`;
      const wrap = document.createElement('div');
      wrap.className = 'kk-tabs';
      wrap.setAttribute('data-nav-tabs', 'true');
      for (let i = 0; i < choices.length; i++) {
        const ch = choices[i];
        const b = document.createElement('button');
        b.className = `kk-btn kk-btn-sm${ch.value === active ? ' kk-btn-active' : ''}`;
        b.setAttribute('data-nav-id', `${navPrefix}-${String(ch.value)}`);
        if (opts?.primary && ch.value === active) {
          b.setAttribute('data-nav-primary', 'true');
        }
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
      navId: string,
      active: boolean,
      onToggle: (next: boolean) => void,
      hint?: string
    ): HTMLDivElement => {
      const row = document.createElement('div');
      row.className = 'kk-opt-row';
      const lblWrap = document.createElement('div');
      lblWrap.style.display = 'flex';
      lblWrap.style.flexDirection = 'column';
      lblWrap.style.gap = '2px';
      lblWrap.innerHTML = `<span>${label}</span>${
        hint ? `<span style="font-size:10px;font-weight:600;color:var(--kk-muted);">${escapeHtml(hint)}</span>` : ''
      }`;
      const b = document.createElement('button');
      b.className = `kk-btn kk-btn-sm${active ? ' kk-btn-active' : ''}`;
      b.setAttribute('data-nav-id', navId);
      b.textContent = active ? 'ON' : 'OFF';
      b.onclick = () => {
        this.cb.playUiSound('toggle');
        onToggle(!active);
      };
      row.appendChild(lblWrap);
      row.appendChild(b);
      return row;
    };

    // -------------------------------------------------------------------------
    // Section 0: CONTROLLER, TOUCH & TOUCHPAD (full width top hub)
    // -------------------------------------------------------------------------
    const cs: ControllerSettings = save.controllerSettings ?? { ...DEFAULT_CONTROLLER_SETTINGS };
    const ctrlSec = document.createElement('div');
    ctrlSec.className = 'kk-opt-section kk-opt-section--wide';

    const ctrlHead = document.createElement('div');
    ctrlHead.style.display = 'flex';
    ctrlHead.style.justifyContent = 'space-between';
    ctrlHead.style.alignItems = 'center';
    ctrlHead.style.flexWrap = 'wrap';
    ctrlHead.style.gap = '8px';
    ctrlHead.innerHTML = `<h3>${icon('pad')} CONTROLLER, TOUCH &amp; TOUCHPAD</h3>`;

    const ctrlActions = document.createElement('div');
    ctrlActions.className = 'kk-tabs';
    ctrlActions.appendChild(this.createFullscreenButton('opt-fullscreen', true));

    const resetCtrlBtn = document.createElement('button');
    resetCtrlBtn.className = 'kk-btn kk-btn-sm';
    resetCtrlBtn.setAttribute('data-nav-id', 'opt-reset-ctrl');
    resetCtrlBtn.textContent = 'RESET CONTROLLER DEFAULTS';
    resetCtrlBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.onResetControllerSettings();
    };
    ctrlActions.appendChild(resetCtrlBtn);
    ctrlHead.appendChild(ctrlActions);
    ctrlSec.appendChild(ctrlHead);

    // Live Controller Status & Stick/Trigger Tester (.kk-ctrl-tester)
    const tester = document.createElement('div');
    tester.className = 'kk-ctrl-tester';

    const testerTopRow = document.createElement('div');
    testerTopRow.style.display = 'flex';
    testerTopRow.style.alignItems = 'center';
    testerTopRow.style.justifyContent = 'space-between';
    testerTopRow.style.gap = '8px';
    testerTopRow.style.flexWrap = 'wrap';

    const connTitle = document.createElement('span');
    connTitle.style.fontSize = '11px';
    connTitle.style.fontWeight = '900';
    connTitle.style.color = 'var(--kk-cyan)';
    connTitle.style.letterSpacing = '0.07em';
    connTitle.textContent = 'CONNECTED CONTROLLERS & LIVE TESTER';

    const deviceTagEl = document.createElement('span');
    deviceTagEl.className = 'kk-prompt-badge';
    deviceTagEl.style.fontSize = '10px';
    deviceTagEl.textContent = `ACTIVE: ${this.lastInputStatus.activeDevice.toUpperCase()}`;

    testerTopRow.appendChild(connTitle);
    testerTopRow.appendChild(deviceTagEl);

    const listEl = document.createElement('div');
    listEl.className = 'kk-ctrl-device-list';

    const testerGrid = document.createElement('div');
    testerGrid.className = 'kk-ctrl-tester-grid';

    const makeStickBox = (
      title: string,
      withDeadzone: boolean
    ): { wrap: HTMLDivElement; dot: HTMLDivElement; dz: HTMLDivElement; val: HTMLDivElement } => {
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.flexDirection = 'column';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '4px';

      const pad = document.createElement('div');
      pad.className = 'kk-ctrl-stick-pad';

      const dz = document.createElement('div');
      dz.className = 'kk-ctrl-stick-deadzone';
      const dzPct = Math.max(10, Math.min(90, Math.round(cs.stickDeadzone * 100)));
      dz.style.width = `${dzPct}%`;
      dz.style.height = `${dzPct}%`;
      dz.style.display = withDeadzone ? 'block' : 'none';
      pad.appendChild(dz);

      const dot = document.createElement('div');
      dot.className = 'kk-ctrl-stick-dot';
      if (!withDeadzone) {
        dot.style.background = '#ff2bd6';
        dot.style.boxShadow = '0 0 10px rgba(255, 43, 214, 0.9)';
      }
      pad.appendChild(dot);

      const val = document.createElement('div');
      val.style.fontFamily = 'var(--kk-font-mono)';
      val.style.fontSize = '10px';
      val.style.color = 'var(--kk-muted)';
      val.textContent = `${title} +0.00, +0.00`;

      wrap.appendChild(pad);
      wrap.appendChild(val);
      return { wrap, dot, dz, val };
    };

    const lsBox = makeStickBox('LS', true);
    const rsBox = makeStickBox('RS', false);

    const metersCol = document.createElement('div');
    metersCol.className = 'kk-ctrl-meters';

    const makeMeterRow = (label: string, color: string): { row: HTMLDivElement; fill: HTMLDivElement } => {
      const row = document.createElement('div');
      row.className = 'kk-ctrl-meter-row';
      const lbl = document.createElement('span');
      lbl.className = 'kk-ctrl-meter-label';
      lbl.textContent = label;
      const track = document.createElement('div');
      track.className = 'kk-ctrl-meter-track';
      const fill = document.createElement('div');
      fill.className = 'kk-ctrl-meter-fill';
      fill.style.background = color;
      track.appendChild(fill);
      row.appendChild(lbl);
      row.appendChild(track);
      return { row, fill };
    };

    const rtMeter = makeMeterRow('RT/GAS', 'linear-gradient(90deg, #38ff7a, #ffd43b)');
    const ltMeter = makeMeterRow('LT/BRK', 'linear-gradient(90deg, #ff8c24, #ff3b5c)');

    // Centered Steer / Touchpad bipolar meter
    const steerRow = document.createElement('div');
    steerRow.className = 'kk-ctrl-meter-row';
    const steerLbl = document.createElement('span');
    steerLbl.className = 'kk-ctrl-meter-label';
    steerLbl.textContent = 'STEER';
    const steerTrack = document.createElement('div');
    steerTrack.className = 'kk-ctrl-meter-track';
    const steerCenter = document.createElement('div');
    steerCenter.style.position = 'absolute';
    steerCenter.style.left = '50%';
    steerCenter.style.top = '0';
    steerCenter.style.bottom = '0';
    steerCenter.style.width = '1px';
    steerCenter.style.background = 'rgba(255, 255, 255, 0.45)';
    const steerFill = document.createElement('div');
    steerFill.className = 'kk-ctrl-meter-fill';
    steerFill.style.left = '50%';
    steerFill.style.width = '0%';
    steerFill.style.background = '#00e5ff';
    steerTrack.appendChild(steerCenter);
    steerTrack.appendChild(steerFill);
    const steerVal = document.createElement('span');
    steerVal.style.minWidth = '38px';
    steerVal.style.textAlign = 'right';
    steerVal.textContent = '+0%';
    steerRow.appendChild(steerLbl);
    steerRow.appendChild(steerTrack);
    steerRow.appendChild(steerVal);

    metersCol.appendChild(rtMeter.row);
    metersCol.appendChild(ltMeter.row);
    metersCol.appendChild(steerRow);

    const buttonsEl = document.createElement('div');
    buttonsEl.className = 'kk-ctrl-buttons-row';

    testerGrid.appendChild(lsBox.wrap);
    testerGrid.appendChild(rsBox.wrap);
    testerGrid.appendChild(metersCol);

    tester.appendChild(testerTopRow);
    tester.appendChild(listEl);
    tester.appendChild(testerGrid);
    tester.appendChild(buttonsEl);
    ctrlSec.appendChild(tester);

    this.ctrlTesterRefs = {
      listEl,
      deviceTagEl,
      lsDot: lsBox.dot,
      lsDeadzone: lsBox.dz,
      lsVal: lsBox.val,
      rsDot: rsBox.dot,
      rsVal: rsBox.val,
      ltFill: ltMeter.fill,
      rtFill: rtMeter.fill,
      steerFill,
      steerVal,
      buttonsEl,
    };

    // Preset selector row + description
    ctrlSec.appendChild(
      makeChoiceRow<GamepadPreset>(
        'Gamepad Preset',
        'opt-preset',
        [
          { value: 'arcade', label: 'ARCADE (RT/A GAS)' },
          { value: 'classic', label: 'CLASSIC KART (A GAS, RT DRIFT)' },
          { value: 'onehand', label: 'ONE-HAND / AUTO-GAS' },
        ],
        cs.gamepadPreset,
        (gamepadPreset) => this.cb.onUpdateControllerSettings({ gamepadPreset })
      )
    );

    const presetDesc = document.createElement('div');
    presetDesc.style.fontSize = '11px';
    presetDesc.style.color = 'var(--kk-muted)';
    presetDesc.style.marginTop = '-4px';
    presetDesc.textContent = GAMEPAD_PRESET_DESCRIPTIONS[cs.gamepadPreset];
    ctrlSec.appendChild(presetDesc);

    // 2-Column settings inner grid for Controller & Touch options
    const ctrlCols = document.createElement('div');
    ctrlCols.style.display = 'grid';
    ctrlCols.style.gridTemplateColumns = 'repeat(auto-fit, minmax(290px, 1fr))';
    ctrlCols.style.gap = '10px 18px';

    const colLeft = document.createElement('div');
    colLeft.style.display = 'flex';
    colLeft.style.flexDirection = 'column';
    colLeft.style.gap = '9px';

    const colRight = document.createElement('div');
    colRight.style.display = 'flex';
    colRight.style.flexDirection = 'column';
    colRight.style.gap = '9px';

    // Stick Deadzone slider (5% - 45%)
    const dzRow = document.createElement('div');
    dzRow.className = 'kk-opt-row';
    const dzPctInit = Math.round(cs.stickDeadzone * 100);
    const dzLbl = document.createElement('span');
    dzLbl.textContent = `Stick Deadzone (${dzPctInit}%)`;
    const dzInput = document.createElement('input');
    dzInput.type = 'range';
    dzInput.className = 'kk-range';
    dzInput.setAttribute('data-nav-id', 'opt-deadzone');
    dzInput.setAttribute('data-nav-step', '2');
    dzInput.min = '5';
    dzInput.max = '45';
    dzInput.step = '1';
    dzInput.value = String(dzPctInit);
    dzInput.oninput = () => {
      const pct = Number(dzInput.value);
      dzLbl.textContent = `Stick Deadzone (${pct}%)`;
      this.cb.onUpdateControllerSettings({ stickDeadzone: pct / 100 }, { skipRefresh: true });
    };
    dzRow.appendChild(dzLbl);
    dzRow.appendChild(dzInput);
    colLeft.appendChild(dzRow);

    // Steering Sensitivity slider (0.5x - 2.0x)
    const sensRow = document.createElement('div');
    sensRow.className = 'kk-opt-row';
    const sensPctInit = Math.round(cs.steeringSensitivity * 100);
    const sensLbl = document.createElement('span');
    sensLbl.textContent = `Steering Sensitivity (${cs.steeringSensitivity.toFixed(2)}×)`;
    const sensInput = document.createElement('input');
    sensInput.type = 'range';
    sensInput.className = 'kk-range';
    sensInput.setAttribute('data-nav-id', 'opt-sensitivity');
    sensInput.setAttribute('data-nav-step', '10');
    sensInput.min = '50';
    sensInput.max = '200';
    sensInput.step = '5';
    sensInput.value = String(sensPctInit);
    sensInput.oninput = () => {
      const val = Number(sensInput.value) / 100;
      sensLbl.textContent = `Steering Sensitivity (${val.toFixed(2)}×)`;
      this.cb.onUpdateControllerSettings({ steeringSensitivity: val }, { skipRefresh: true });
    };
    sensRow.appendChild(sensLbl);
    sensRow.appendChild(sensInput);
    colLeft.appendChild(sensRow);

    // Auto-Accelerate toggle
    colLeft.appendChild(
      makeToggleRow(
        'Auto-Accelerate',
        'opt-auto-accel',
        cs.autoAccelerate,
        (autoAccelerate) => this.cb.onUpdateControllerSettings({ autoAccelerate }),
        'Keyboard and gamepad driving'
      )
    );

    // Rumble / Haptics toggle
    colLeft.appendChild(
      makeToggleRow(
        'Rumble / Haptics',
        'opt-rumble',
        cs.rumbleEnabled,
        (rumbleEnabled) => this.cb.onUpdateControllerSettings({ rumbleEnabled }),
        'Controller dual-rumble & mobile vibration'
      )
    );

    // Touch Controls Mode
    colRight.appendChild(
      makeChoiceRow<TouchControlsMode>(
        'Touch Controls',
        'opt-touch-mode',
        [
          { value: 'auto', label: 'AUTO' },
          { value: 'on', label: 'ALWAYS ON' },
          { value: 'off', label: 'OFF' },
        ],
        cs.touchControlsMode,
        (touchControlsMode) => this.cb.onUpdateControllerSettings({ touchControlsMode })
      )
    );

    colRight.appendChild(
      makeToggleRow(
        'Touch Auto-Gas',
        'opt-touch-auto-gas',
        cs.touchAutoGas,
        (touchAutoGas) => this.cb.onUpdateControllerSettings({ touchAutoGas }),
        'Accelerate after GO. Brake to slow or reverse.'
      )
    );

    // Touch Layout
    colRight.appendChild(
      makeChoiceRow<TouchLayoutStyle>(
        'Touch Layout',
        'opt-touch-layout',
        [
          { value: 'stick', label: 'VIRTUAL STICK' },
          { value: 'buttons', label: 'STEER BUTTONS' },
        ],
        cs.touchLayout,
        (touchLayout) => this.cb.onUpdateControllerSettings({ touchLayout })
      )
    );

    // Touchpad Steer
    colRight.appendChild(
      makeChoiceRow<TouchpadSteerMode>(
        'Touchpad Steer',
        'opt-touchpad',
        [
          { value: 'auto', label: 'AUTO (SWIPE & DRAG)' },
          { value: 'on', label: 'ALWAYS ON' },
          { value: 'off', label: 'OFF' },
        ],
        cs.touchpadSteer,
        (touchpadSteer) => this.cb.onUpdateControllerSettings({ touchpadSteer })
      )
    );

    ctrlCols.appendChild(colLeft);
    ctrlCols.appendChild(colRight);
    ctrlSec.appendChild(ctrlCols);

    // Section 1: Display & Performance
    const dispSec = document.createElement('div');
    dispSec.className = 'kk-opt-section';
    dispSec.innerHTML = `<h3>DISPLAY &amp; PERFORMANCE</h3>`;

    const rs = save.renderSettings;
    dispSec.appendChild(
      makeChoiceRow<TargetFps>(
        'Target FPS Cap',
        'opt-fps',
        [
          { value: 30, label: '30 FPS' },
          { value: 60, label: '60 FPS' },
          { value: 90, label: '90 FPS' },
          { value: 120, label: '120 FPS' },
        ],
        rs.targetFps,
        (targetFps) => this.cb.updateRenderSettings({ targetFps }),
        { primary: true }
      )
    );
    dispSec.appendChild(
      makeChoiceRow<ResolutionMode>(
        'Resolution Mode',
        'opt-res',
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
        'opt-cam',
        [
          { value: 'chase', label: 'CHASE' },
          { value: 'cockpit', label: 'COCKPIT' },
        ],
        rs.cameraMode,
        (cameraMode) => this.cb.updateRenderSettings({ cameraMode })
      )
    );
    dispSec.appendChild(
      makeChoiceRow<KartStyle>(
        this.packManager.getMode() === 'custom'
          ? 'Kart Style <small class="kk-pack-note">Custom Pack active · 2D only</small>'
          : 'Kart Style',
        'opt-kart-style',
        [
          { value: '3d', label: '3D ARCADE' },
          { value: '2d', label: '2D RETRO' },
        ],
        rs.kartStyle,
        (kartStyle) => this.cb.updateRenderSettings({ kartStyle })
      )
    );
    dispSec.appendChild(
      makeToggleRow('Rear-View Mirror', 'opt-mirror', rs.showRearMirror, (showRearMirror) =>
        this.cb.updateRenderSettings({ showRearMirror })
      )
    );
    dispSec.appendChild(
      makeToggleRow('Track Minimap', 'opt-minimap', rs.showMinimap, (showMinimap) =>
        this.cb.updateRenderSettings({ showMinimap })
      )
    );
    dispSec.appendChild(
      makeToggleRow(
        'Control Hint Bar (Auto-Fade)',
        'opt-hints',
        rs.showControlHints,
        (showControlHints) => {
          this.cb.updateRenderSettings({ showControlHints });
          if (showControlHints) {
            this.cb.retriggerControlHints?.();
          }
        }
      )
    );

    // Section 2: Audio
    const audSec = document.createElement('div');
    audSec.className = 'kk-opt-section';
    audSec.innerHTML = `<h3>AUDIO MIXER</h3>`;

    const makeSliderRow = (
      label: string,
      navId: string,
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
      input.setAttribute('data-nav-id', navId);
      input.setAttribute('data-nav-step', '5');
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
      makeSliderRow('Master Volume', 'opt-vol-master', as.masterVolume, (masterVolume) =>
        this.cb.updateAudioSettings({ masterVolume }, { skipRefresh: true })
      )
    );
    audSec.appendChild(
      makeSliderRow('Music Volume', 'opt-vol-music', as.musicVolume, (musicVolume) =>
        this.cb.updateAudioSettings({ musicVolume }, { skipRefresh: true })
      )
    );
    audSec.appendChild(
      makeSliderRow('SFX & Engine', 'opt-vol-sfx', as.sfxVolume, (sfxVolume) =>
        this.cb.updateAudioSettings({ sfxVolume }, { skipRefresh: true })
      )
    );
    audSec.appendChild(
      makeToggleRow('Mute All Audio', 'opt-mute', as.muted, (muted) =>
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
    kbHeader.style.flexWrap = 'wrap';
    kbHeader.style.gap = '8px';
    kbHeader.innerHTML = `<h3>PLAYER 1 CONTROLS</h3>`;

    const kbBtnWrap = document.createElement('div');
    kbBtnWrap.className = 'kk-tabs';
    const resetKbBtn = document.createElement('button');
    resetKbBtn.className = 'kk-btn kk-btn-sm';
    resetKbBtn.setAttribute('data-nav-id', 'opt-reset-kb');
    resetKbBtn.textContent = 'RESET DEFAULTS';
    resetKbBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.rebindingAction = null;
      this.cb.resetKeyBindings();
    };
    kbBtnWrap.appendChild(resetKbBtn);

    const resetSaveBtn = document.createElement('button');
    resetSaveBtn.className = 'kk-btn kk-btn-sm kk-btn-danger';
    resetSaveBtn.setAttribute('data-nav-id', 'opt-reset-save');
    resetSaveBtn.textContent = this.confirmResetSave ? 'CLICK AGAIN TO WIPE SAVE!' : 'RESET SAVE DATA';
    resetSaveBtn.onclick = () => {
      if (!this.confirmResetSave) {
        this.confirmResetSave = true;
        this.cb.playUiSound('toggle');
        this.rerenderPreservingFocus(save);
      } else {
        this.confirmResetSave = false;
        this.cb.playUiSound('back');
        this.cb.resetSave();
      }
    };
    kbBtnWrap.appendChild(resetSaveBtn);
    kbHeader.appendChild(kbBtnWrap);
    kbSec.appendChild(kbHeader);

    // Quick reference with the player's real bindings as key caps.
    const keyRef = document.createElement('div');
    keyRef.className = 'kk-key-ref';
    const kb = save.keyBindings;
    const cap = (code: string): string => `<span class="kk-keycap">${escapeHtml(formatKeyCodeLabel(code))}</span>`;
    keyRef.innerHTML = [
      `${cap(kb.accelerate)}${cap(kb.brake)}${cap(kb.steerLeft)}${cap(kb.steerRight)} Drive`,
      `${cap(kb.hopDrift)} Hop / Drift`,
      `${cap(kb.useItem)} Use Item`,
      `${cap(kb.lookBack)}${Object.values(kb).includes('KeyX') ? '' : cap('KeyX')} Look Behind`,
      `${cap(kb.cameraToggle)} Camera`,
    ]
      .map((item) => `<span class="kk-key-ref-item">${item}</span>`)
      .join('');
    kbSec.appendChild(keyRef);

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
      btn.setAttribute('data-nav-id', `opt-kb-${item.key}`);
      btn.textContent = listening ? 'PRESS KEY...' : formatKeyCodeLabel(save.keyBindings[item.key]);
      btn.onclick = () => {
        this.cb.playUiSound('toggle');
        this.rebindingAction = item.key;
        this.rerenderPreservingFocus(save);
        this.cb.startKeyRebind(item.key, () => {
          this.rebindingAction = null;
          if (this.lastSave) this.rerenderPreservingFocus(this.lastSave);
        });
      };
      row.appendChild(labelEl);
      row.appendChild(btn);
      kbGrid.appendChild(row);
    }
    kbSec.appendChild(kbGrid);

    grid.appendChild(dispSec);
    grid.appendChild(audSec);
    kbSec.classList.add('kk-opt-section--wide');
    grid.appendChild(kbSec);
    grid.appendChild(ctrlSec);
    body.appendChild(grid);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';
    const backBtn = document.createElement('button');
    backBtn.className = 'kk-btn kk-btn-primary';
    backBtn.setAttribute('data-nav-back', 'true');
    backBtn.setAttribute('data-nav-id', 'opt-done');
    backBtn.textContent = '← DONE';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate(this.returnScreenFromOptions);
    };
    footer.appendChild(backBtn);
    footer.appendChild(
      this.createPromptBar({
        hasBack: true,
        hasTabs: true,
        tabsLabel: 'Setting',
        backLabel: 'Done',
        extraHint: 'Left/Right adjusts sliders',
      })
    );

    shell.appendChild(body);
    shell.appendChild(footer);
    this.stage.appendChild(shell);
  }

  // ---------------------------------------------------------------------------
  // 10. RACE / BATTLE / MISSION RESULTS
  // ---------------------------------------------------------------------------

  private renderRaceResults(save: SaveData): void {
    this.stage.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = `kk-screen-shell${this.animateNextRender ? ' is-entering' : ''}`;

    const sum = this.lastFinishSummary;
    if (!sum) {
      shell.innerHTML = `<div class="kk-modal-center"><h2 class="kk-screen-title">RESULTS</h2></div>`;
      this.stage.appendChild(shell);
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
      sub = `${tr.name}${sum.isNewBestRace ? ' • NEW BEST RECORD!' : ''}${sum.ghostSaved ? ' • GHOST SAVED' : ''}`;
    } else if (mode === 'grandPrix' && gpSession) {
      const cup = getCupDef(gpSession.cupId);
      title = `RACE ${gpSession.raceIndex}/4 COMPLETE`;
      sub = `${cup.name} • ${SPEED_CLASSES[gpSession.speedClass].label}${gpSession.mirror ? ' Mirror' : ''}`;
    } else {
      const tr = state.trackId ? getTrackDef(state.trackId) : TRACKS[0];
      title = 'FINISH!';
      sub = `${tr.name}${sum.isNewBestRace ? ' • NEW TRACK RECORD!' : ''}`;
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
          ? `<span class="kk-pill kk-medal-${state.missionMedal}${state.missionMedal !== 'none' ? ' kk-trophy-gleam' : ''}" style="font-size:14px;padding:6px 14px;">${icon('star')} ${formatTrophyLabel(state.missionMedal)}</span>`
          : ''
      }
    `;

    const body = document.createElement('div');
    body.className = 'kk-screen-body';

    // Gleaming Celebration Badge Bursts (NEW RECORD!, NEW BEST LAP!, GHOST SAVED!, UNLOCKED RACER!)
    const bursts: Array<{ label: string; mod?: string }> = [];
    if (sum.isNewBestRace) {
      bursts.push({ label: `${icon('star')} NEW RECORD!` });
    }
    if (sum.isNewBestLap) {
      bursts.push({ label: `${icon('bolt')} NEW BEST LAP!`, mod: 'kk-badge-burst--cyan' });
    }
    if (sum.ghostSaved) {
      bursts.push({ label: `${icon('ghost')} GHOST SAVED!`, mod: 'kk-badge-burst--cyan' });
    }
    if (sum.newlyUnlockedIds.length > 0) {
      const names = sum.newlyUnlockedIds.map((id) => getCharacterDef(id).displayName).join(', ');
      bursts.push({ label: `${icon('star')} UNLOCKED RACER: ${escapeHtml(names)}!`, mod: 'kk-badge-burst--magenta' });
    }
    if (bursts.length > 0) {
      const burstRow = document.createElement('div');
      burstRow.className = 'kk-badge-burst-row';
      for (let bi = 0; bi < bursts.length; bi++) {
        const b = bursts[bi];
        const chip = document.createElement('span');
        chip.className = `kk-badge-burst${b.mod ? ` ${b.mod}` : ''}`;
        chip.style.setProperty('--burst-i', String(bi));
        chip.innerHTML = b.label;
        burstRow.appendChild(chip);
      }
      body.appendChild(burstRow);
    }

    // Leaderboard ribbons: rank badge, inked portrait, name, result and points.
    const sorted = [...state.karts].sort((a, b) => a.rank - b.rank);
    const standings = document.createElement('ol');
    standings.className = 'kk-standings';
    standings.setAttribute('aria-label', 'Final standings');

    const isBattle = mode === 'battle';
    sorted.forEach((k, i) => {
      const ord = formatOrdinal(k.rank);
      const rankClass = k.rank <= 3 ? ` rank-${k.rank}` : '';
      const row = document.createElement('li');
      row.className = `kk-standing${rankClass}${k.isHuman ? ' is-human' : ''}`;
      row.style.setProperty('--i', String(i));
      const result = isBattle
        ? state.battleMode === 'elimination'
          ? `${k.hp}/${k.maxHp} HP${k.battleEliminated ? ' KO' : ''}`
          : `${k.battleScore} PTS`
        : formatRaceTime(k.finishTimeSec || state.raceTicks * SIM_DT);
      const points =
        mode === 'grandPrix'
          ? `<span class="kk-standing-points">+${CUP_POINTS[Math.max(0, Math.min(CUP_POINTS.length - 1, k.rank - 1))]} <small>${gpSession?.pointsBySlot[k.slot] ?? 0} pts</small></span>`
          : `<span class="kk-standing-points is-plain">${icon('ring')} ${k.rings} ${icon('star')} ${k.goldenShrooms}</span>`;
      row.innerHTML = `
        <span class="kk-rank-badge${rankClass}" aria-label="${ord.num}${ord.suffix} place"><b>${ord.num}</b><i>${ord.suffix}</i></span>
        <span class="kk-standing-portrait"></span>
        <span class="kk-standing-name">${escapeHtml(k.displayName)}${k.isHuman ? ` <span class="kk-pill kk-medal-gold">P${k.humanIndex + 1}</span>` : ''}</span>
        <span class="kk-standing-stat">${result}</span>
        ${points}
      `;
      row.querySelector('.kk-standing-portrait')!.appendChild(
        this.createRosterPreview(getCharacterDef(k.characterId), save)
      );
      standings.appendChild(row);
    });

    body.appendChild(standings);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';

    const menuBtn = document.createElement('button');
    menuBtn.className = 'kk-btn';
    menuBtn.setAttribute('data-nav-back', 'true');
    menuBtn.setAttribute('data-nav-id', 'results-menu');
    menuBtn.innerHTML = `${icon('home')} MAIN MENU`;
    menuBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.quitToTitle();
    };

    const rightBtns = document.createElement('div');
    rightBtns.className = 'kk-tabs';

    const isGp = mode === 'grandPrix' && Boolean(gpSession);
    const retryBtn = document.createElement('button');
    retryBtn.className = isGp ? 'kk-btn' : 'kk-btn kk-btn-primary';
    retryBtn.setAttribute('data-nav-id', 'results-retry');
    if (!isGp) {
      retryBtn.setAttribute('data-nav-primary', 'true');
      retryBtn.setAttribute('data-nav-start', 'true');
    }
    retryBtn.innerHTML = `${icon('restart')} RETRY`;
    retryBtn.onclick = () => {
      this.cb.playUiSound('confirm');
      this.cb.restartCurrent();
    };
    rightBtns.appendChild(retryBtn);

    if (mode === 'grandPrix' && gpSession) {
      const nextBtn = document.createElement('button');
      nextBtn.className = 'kk-btn kk-btn-primary';
      nextBtn.setAttribute('data-nav-primary', 'true');
      nextBtn.setAttribute('data-nav-start', 'true');
      nextBtn.setAttribute('data-nav-id', 'results-next');
      if (gpSession.completed) {
        nextBtn.innerHTML = `${icon('cup')} PODIUM CEREMONY →`;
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
    footer.appendChild(
      this.createPromptBar({
        hasBack: true,
        backLabel: 'Main Menu',
        confirmLabel: isGp ? 'Continue' : 'Retry',
      })
    );
    footer.appendChild(rightBtns);

    shell.appendChild(header);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.stage.appendChild(shell);

    // Trigger celebratory confetti canvas for top-3 race finishes, Time Trials, Battle wins, and Mission Complete!
    const humanTop3 = state.karts.some((k) => k.isHuman && k.rank <= 3);
    const battleHumanWon =
      mode === 'battle' &&
      Boolean(state.karts.find((k) => k.id === state.winnerKartId && k.isHuman));
    const shouldCelebrate =
      (mode === 'mission' && state.missionSucceeded) ||
      battleHumanWon ||
      mode === 'timeTrial' ||
      ((mode === 'quickRace' || mode === 'grandPrix') && humanTop3);
    if (shouldCelebrate) {
      this.startConfetti(sum.isNewBestRace || sum.newlyUnlockedIds.length > 0 ? 'grand' : 'normal');
    }
  }

  // ---------------------------------------------------------------------------
  // 11. GRAND PRIX PODIUM CEREMONY
  // ---------------------------------------------------------------------------

  private renderCupPodium(save: SaveData): void {
    this.stage.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = `kk-screen-shell${this.animateNextRender ? ' is-entering' : ''}`;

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
        <h2 class="kk-screen-title">${escapeHtml(cup.name.toUpperCase())} PODIUM</h2>
        <div class="kk-screen-sub">Final Championship Standings • Trophy Awarded: ${formatTrophyLabel(trophy)}</div>
      </div>
      <span class="kk-pill kk-medal-${trophy}${trophy !== 'none' ? ' kk-trophy-gleam' : ''}" style="font-size:15px;padding:7px 16px;">${icon('cup')} ${formatTrophyLabel(trophy)} CUP</span>
    `;

    const body = document.createElement('div');
    body.className = 'kk-screen-body';

    if (sum && sum.newlyUnlockedIds.length > 0) {
      const names = sum.newlyUnlockedIds.map((id) => getCharacterDef(id).displayName).join(', ');
      const burstRow = document.createElement('div');
      burstRow.className = 'kk-badge-burst-row';
      burstRow.style.justifyContent = 'center';
      const chip = document.createElement('span');
      chip.className = 'kk-badge-burst kk-badge-burst--magenta';
      chip.innerHTML = `${icon('star')} UNLOCKED RACER: ${escapeHtml(names)}!`;
      burstRow.appendChild(chip);
      body.appendChild(burstRow);
    }

    // Animated staggered 3-step podium (2nd - 1st - 3rd visual layout; rises 3rd -> 2nd -> 1st!)
    const stage = document.createElement('div');
    stage.className = 'kk-podium-stage';
    const racers: PodiumRacer[] = [];
    const turntable = this.activeTurntable(save);
    const stageCanvas = standings.length ? turntable?.getCanvas() : null;
    const order = [standings[1], standings[0], standings[2]];
    const blockClasses = ['p2', 'p1', 'p3'];
    const labels = ['2ND', '1ST', '3RD'];

    for (let i = 0; i < 3; i++) {
      const entry = order[i];
      if (!entry) continue;
      const slot = document.createElement('div');
      slot.className = `kk-podium-slot slot-${blockClasses[i]}`;
      const ch = getCharacterDef(entry.characterId);
      if (stageCanvas) {
        const anchor = document.createElement('div');
        anchor.className = 'kk-podium-anchor';
        slot.appendChild(anchor);
        racers.push({ character: ch, rank: entry.rank, anchor });
      } else {
        const canvas = this.getPreviewClone(ch, 16);
        canvas.style.animationDelay = `${i * 0.22}s`;
        slot.appendChild(canvas);
      }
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

    // Full championship standings as leaderboard ribbons
    const list = document.createElement('ol');
    list.className = 'kk-standings is-compact';
    list.setAttribute('aria-label', 'Championship standings');
    standings.forEach((e, i) => {
      const ord = formatOrdinal(e.rank);
      const rankClass = e.rank <= 3 ? ` rank-${e.rank}` : '';
      const row = document.createElement('li');
      row.className = `kk-standing${rankClass}${e.isHuman ? ' is-human' : ''}`;
      row.style.setProperty('--i', String(i));
      row.innerHTML = `
        <span class="kk-rank-badge${rankClass}" aria-label="${ord.num}${ord.suffix} place"><b>${ord.num}</b><i>${ord.suffix}</i></span>
        <span class="kk-standing-portrait"></span>
        <span class="kk-standing-name">${escapeHtml(e.displayName)}${e.isHuman ? ` <span class="kk-pill kk-medal-gold">P${e.slot + 1}</span>` : ''}</span>
        <span class="kk-standing-stat"></span>
        <span class="kk-standing-points">${e.points} <small>pts</small></span>
      `;
      row.querySelector('.kk-standing-portrait')!.appendChild(
        this.createRosterPreview(getCharacterDef(e.characterId), save)
      );
      list.appendChild(row);
    });
    body.appendChild(list);

    const footer = document.createElement('div');
    footer.className = 'kk-screen-footer';
    const menuBtn = document.createElement('button');
    menuBtn.className = 'kk-btn';
    menuBtn.setAttribute('data-nav-back', 'true');
    menuBtn.setAttribute('data-nav-id', 'podium-menu');
    menuBtn.innerHTML = `${icon('home')} MAIN MENU`;
    menuBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.quitToTitle();
    };

    const right = document.createElement('div');
    right.className = 'kk-tabs';
    const trophyBtn = document.createElement('button');
    trophyBtn.className = 'kk-btn kk-btn-cyan';
    trophyBtn.setAttribute('data-nav-id', 'podium-trophy');
    trophyBtn.innerHTML = `${icon('hall')} TROPHY ROOM`;
    trophyBtn.onclick = () => {
      this.cb.playUiSound('confirm');
      this.cb.navigate('trophyRoom');
    };
    const againBtn = document.createElement('button');
    againBtn.className = 'kk-btn kk-btn-primary';
    againBtn.setAttribute('data-nav-primary', 'true');
    againBtn.setAttribute('data-nav-start', 'true');
    againBtn.setAttribute('data-nav-id', 'podium-again');
    againBtn.innerHTML = `${icon('cup')} ANOTHER CUP`;
    againBtn.onclick = () => {
      this.cb.playUiSound('confirm');
      this.cb.navigate('cupSelect');
    };
    right.appendChild(trophyBtn);
    right.appendChild(againBtn);

    footer.appendChild(menuBtn);
    footer.appendChild(
      this.createPromptBar({
        hasBack: true,
        backLabel: 'Main Menu',
        confirmLabel: 'Select',
      })
    );
    footer.appendChild(right);

    shell.appendChild(header);
    shell.appendChild(body);
    shell.appendChild(footer);
    this.stage.appendChild(shell);

    if (turntable && stageCanvas && racers.length) {
      stageCanvas.className = 'kk-podium-model';
      stage.appendChild(stageCanvas);
      let lastMs = performance.now();
      const tick = (now: number): void => {
        if (!stageCanvas.isConnected || this.currentScreen !== 'cupPodium') return;
        turntable.renderPodium(racers, (now - lastMs) / 1000);
        lastMs = now;
        this.turntableRafId = requestAnimationFrame(tick);
      };
      tick(lastMs);
    }
    this.startConfetti(trophy !== 'none' ? 'grand' : 'normal');
  }

  // ---------------------------------------------------------------------------
  // 12. 3D TROPHY ROOM OVERLAY
  // ---------------------------------------------------------------------------

  private renderTrophyRoom(save: SaveData): void {
    this.stage.innerHTML = '';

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
      this.rerenderPreservingFocus(save);
    };

    const topBar = document.createElement('div');
    topBar.className = 'kk-trophy-bar';
    topBar.innerHTML = `
      <div>
        <h2 class="kk-screen-title" style="margin:0;">${icon('hall')} 3D TROPHY ROOM</h2>
        <div class="kk-screen-sub">Turntable Showcase: <strong style="color:#ffd43b;">${escapeHtml(selectedChar.displayName)}</strong> (${selectedChar.archetype}) • Racer #${selectedChar.slotIndex + 1}/${CHARACTERS.length}</div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
        <span class="kk-pill kk-medal-gold" title="Across ${CUPS.length} Cups × ${SPEED_CLASSES.length} Speed Classes × Normal/Mirror">${icon('cup')} ${cupCount} / ${maxCupTrophies} CUP TROPHIES</span>
        <span class="kk-pill kk-pill-ultra64">${icon('star')} ${missionCount} / ${MISSIONS.length} MISSIONS</span>
        <span class="kk-pill kk-pill-super16">${icon('kart')} ${unlockedCount} / ${CHARACTERS.length} RACERS</span>
        <span class="kk-pill">${icon('flag')} ${save.totalRacesCompleted} RACES</span>
        <span class="kk-pill">${icon('burst')} ${save.totalBattleWins} WINS</span>
      </div>
    `;

    const backBtn = document.createElement('button');
    backBtn.className = 'kk-btn';
    backBtn.setAttribute('data-nav-back', 'true');
    backBtn.setAttribute('data-nav-id', 'trophy-back');
    backBtn.textContent = '← BACK';
    backBtn.onclick = () => {
      this.cb.playUiSound('back');
      this.cb.navigate('title');
    };
    topBar.prepend(backBtn);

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
    prevBtn.setAttribute('data-nav-id', 'trophy-prev');
    prevBtn.innerHTML = `${icon('left')} PREV`;
    prevBtn.disabled = unlockedChars.length <= 1;
    prevBtn.onclick = () => stepUnlocked(-1);

    const nextBtn = document.createElement('button');
    nextBtn.className = 'kk-btn kk-btn-sm';
    nextBtn.setAttribute('data-nav-id', 'trophy-next');
    nextBtn.innerHTML = `NEXT ${icon('right')}`;
    nextBtn.disabled = unlockedChars.length <= 1;
    nextBtn.onclick = () => stepUnlocked(1);

    stepWrap.appendChild(prevBtn);
    stepWrap.appendChild(nextBtn);
    switcherHead.appendChild(stepWrap);
    bottom.appendChild(switcherHead);

    const strip = document.createElement('div');
    strip.className = 'kk-trophy-strip';
    strip.setAttribute('data-nav-tabs', 'true');
    let activeStripBtn: HTMLButtonElement | null = null;
    for (const ch of CHARACTERS) {
      const unlocked = save.unlockedCharacters.includes(ch.id);
      const isSelected = ch.id === this.trophySelectedCharId;
      const btn = document.createElement('button');
      btn.className = `kk-btn kk-btn-sm${isSelected ? ' kk-btn-active' : ''}`;
      btn.setAttribute('data-nav-id', `trophy-char-${ch.id}`);
      if (isSelected && unlocked) {
        btn.setAttribute('data-nav-primary', 'true');
      }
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
      if (!unlocked) nameSpan.innerHTML = icon('lock');
      nameSpan.append(ch.displayName);
      btn.appendChild(nameSpan);

      btn.onclick = () => switchTurntableCharacter(ch.id);
      if (isSelected) activeStripBtn = btn;
      strip.appendChild(btn);
    }

    bottom.appendChild(strip);
    bottom.appendChild(
      this.createPromptBar({
        hasBack: true,
        hasTabs: true,
        tabsLabel: 'Switch Racer',
        confirmLabel: 'Showcase',
      })
    );

    this.stage.appendChild(topBar);
    this.stage.appendChild(bottom);

    if (activeStripBtn && typeof activeStripBtn.scrollIntoView === 'function') {
      activeStripBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
}
