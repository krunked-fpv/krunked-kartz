// ============================================================================
// KRUNKED KARTZ — UI MANAGER
// Coordinates Styles, Racing HUD, Touch Controls Overlay, All Menu Screens,
// Hot-Plug Controller Toasts, and the F9 Playtest Drawer.
// ============================================================================

import { icon } from './icons.js';
import type {
  ArenaDef,
  CharacterDef,
  ControllerSettings,
  DriftTier,
  GamepadGlyphFamily,
  InputDeviceStatus,
  InputFrame,
  MenuNavAction,
  PowerupId,
  RenderSettings,
  SaveData,
  SimState,
  TrackDef,
  UiScreenId,
} from '../contracts/index.js';
import type { CompiledTrack } from '../contracts/splineMath.js';
import type { BuiltinAssetPack } from '../assets/builtinPack.js';
import type { PackManager, PackManagerStatus } from '../assets/packManager.js';
import { injectArcadeStyles } from './styles.js';
import { HudManager } from './hud.js';
import {
  MenusManager,
  type MenuCallbacks,
  type RaceFinishSummary,
} from './menus.js';
import {
  PlaytestDrawer,
  type PlaytestDrawerCallbacks,
  type PlaytestTelemetry,
} from './playtestDrawer.js';
import {
  TouchControlsOverlay,
  type TouchControlsCallbacks,
} from './touchControls.js';

const NOOP_TOUCH_CALLBACKS: TouchControlsCallbacks = {
  onTouchStateChange: () => {},
  onUseItemTap: () => {},
  onHopTap: () => {},
  onPauseTap: () => {},
  onCameraToggleTap: () => {},
  onFullscreenTap: () => {},
  onTouchActivity: () => {},
};

export class UiManager {
  private readonly uiRoot: HTMLDivElement;
  private readonly hud: HudManager;
  private readonly touchControls: TouchControlsOverlay;
  private readonly menus: MenusManager;
  private readonly toastEl: HTMLDivElement;
  private readonly drawer: PlaytestDrawer;
  private toastHideTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    mountEl: HTMLElement,
    packManager: PackManager,
    builtinPack: BuiltinAssetPack,
    menuCallbacks: MenuCallbacks,
    playtestCallbacks: PlaytestDrawerCallbacks,
    touchCallbacks: TouchControlsCallbacks = NOOP_TOUCH_CALLBACKS
  ) {
    injectArcadeStyles();

    this.uiRoot = document.createElement('div');
    this.uiRoot.className = 'kk-ui-root';
    mountEl.appendChild(this.uiRoot);

    this.hud = new HudManager(this.uiRoot, packManager);
    this.touchControls = new TouchControlsOverlay(this.uiRoot, touchCallbacks);
    this.menus = new MenusManager(this.uiRoot, packManager, builtinPack, menuCallbacks);

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'kk-controller-toast';
    this.toastEl.setAttribute('role', 'status');
    this.toastEl.setAttribute('aria-live', 'polite');
    this.uiRoot.appendChild(this.toastEl);

    // Classic 60 Hz Snap is an engine-feel toggle: it lives in the F9 drawer, not
    // the player Options menu, and still saves through the normal settings path.
    this.drawer = new PlaytestDrawer(this.uiRoot, {
      ...playtestCallbacks,
      setClassic60Snap:
        playtestCallbacks.setClassic60Snap ??
        ((classic60Snap) => menuCallbacks.updateRenderSettings({ classic60Snap })),
    });
  }

  private syncDrawerSettings(save: SaveData): void {
    this.drawer.setClassic60Snap(save.renderSettings.classic60Snap);
  }

  getScreen(): UiScreenId {
    return this.menus.getScreen();
  }

  getTrophySelectedCharacterId(): string {
    return this.menus.getTrophySelectedCharacterId();
  }

  isKeyRebinding(): boolean {
    return this.menus.isRebinding();
  }

  showScreen(screen: UiScreenId, save: SaveData, packStatus?: PackManagerStatus, instant = false): void {
    const showHud = screen === 'racing' || screen === 'paused';
    this.hud.setVisible(showHud);
    this.touchControls.setRacingVisible(screen === 'racing');
    if (screen !== 'racing') {
      this.touchControls.resetInput();
    }
    this.hud.setTouchOverlayActive(this.touchControls.isVisible());
    this.menus.showScreen(screen, save, packStatus, instant);
    this.syncDrawerSettings(save);
  }

  refreshMenus(save: SaveData, packStatus: PackManagerStatus): void {
    this.menus.refresh(save, packStatus);
    this.syncDrawerSettings(save);
  }

  syncSavedDataOnly(save: SaveData): void {
    this.menus.syncSavedDataOnly(save);
    this.syncDrawerSettings(save);
  }

  setFinishSummary(summary: RaceFinishSummary | null): void {
    this.menus.setFinishSummary(summary);
  }

  configureTrack(track: TrackDef | null, compiled: CompiledTrack | null): void {
    this.hud.configureTrack(track, compiled);
  }

  configureArena(arena: ArenaDef | null): void {
    this.hud.configureArena(arena);
  }

  updateHud(
    state: SimState,
    characters: Record<string, CharacterDef>,
    settings: RenderSettings,
    humanInputs: readonly InputFrame[]
  ): void {
    this.hud.update(state, characters, settings, humanInputs);
  }

  applyMenuNavActions(actions: readonly MenuNavAction[]): boolean {
    return this.menus.applyNavActions(actions);
  }

  updateInputStatus(status: InputDeviceStatus, autoAccelerate = false): void {
    this.touchControls.setActiveDevice(status.activeDevice);
    const touchVis = this.touchControls.isVisible();
    this.hud.setTouchOverlayActive(touchVis);
    this.hud.setInputStatus(status, autoAccelerate);
    this.menus.updateInputStatus(status);
  }

  showControllerToast(message: string, family: GamepadGlyphFamily = 'generic'): void {
    if (this.toastHideTimer !== null) {
      clearTimeout(this.toastHideTimer);
      this.toastHideTimer = null;
    }

    const familyClass =
      family === 'playstation'
        ? 'kk-glyph--ps'
        : family === 'nintendo'
          ? 'kk-glyph--nintendo'
          : family === 'xbox'
            ? 'kk-glyph--xbox'
            : 'kk-glyph--generic';
    const toastMod =
      family === 'playstation'
        ? 'kk-controller-toast--ps'
        : family === 'nintendo'
          ? 'kk-controller-toast--nintendo'
          : family === 'xbox'
            ? 'kk-controller-toast--xbox'
            : '';


    this.toastEl.className = `kk-controller-toast${toastMod ? ` ${toastMod}` : ''}`;
    this.toastEl.innerHTML = '';
    const badge = document.createElement('span');
    badge.className = `kk-glyph ${familyClass}`;
    badge.innerHTML = icon('pad');
    const text = document.createElement('span');
    text.textContent = message;
    this.toastEl.appendChild(badge);
    this.toastEl.appendChild(text);

    void this.toastEl.offsetWidth;
    this.toastEl.classList.add('is-visible');

    this.toastHideTimer = setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
      this.toastHideTimer = null;
    }, 3200);
  }

  setControllerSettings(settings: ControllerSettings): void {
    this.touchControls.setSettings(settings);
    this.hud.setTouchOverlayActive(this.touchControls.isVisible());
  }

  updateTouchFeedback(params: {
    driftTier: DriftTier;
    heldItem: PowerupId | null;
    isFullscreen: boolean;
    touchpadSteer?: number;
  }): void {
    this.touchControls.updateHudFeedback(params);
  }

  updateFullscreenState(isFullscreen: boolean): void {
    this.menus.updateFullscreenState(isFullscreen);
  }

  resetTouchInput(): void {
    this.touchControls.resetInput();
  }

  isTouchOverlayVisible(): boolean {
    return this.touchControls.isVisible();
  }

  updatePlaytestTelemetry(telemetry: PlaytestTelemetry): void {
    this.drawer.updateTelemetry(telemetry);
  }

  togglePlaytestDrawer(): boolean {
    return this.drawer.toggle();
  }

  setPlaytestDrawerOpen(open: boolean): void {
    this.drawer.setOpen(open);
  }

  isPlaytestDrawerOpen(): boolean {
    return this.drawer.isOpen();
  }

  retriggerControlHints(): void {
    this.hud.retriggerControlHints();
  }

  dispose(): void {
    if (this.toastHideTimer !== null) {
      clearTimeout(this.toastHideTimer);
      this.toastHideTimer = null;
    }
    this.drawer.dispose();
    this.menus.dispose();
    this.touchControls.dispose();
    this.hud.dispose();
    this.toastEl.remove();
    this.uiRoot.remove();
  }
}
