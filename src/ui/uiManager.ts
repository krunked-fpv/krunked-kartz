// ============================================================================
// KRUNKED KARTZ — UI MANAGER
// Coordinates Styles, Racing HUD, All Menu Screens, and the F9 Playtest Drawer.
// ============================================================================

import type {
  ArenaDef,
  CharacterDef,
  InputFrame,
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

export class UiManager {
  private readonly uiRoot: HTMLDivElement;
  private readonly hud: HudManager;
  private readonly menus: MenusManager;
  private readonly drawer: PlaytestDrawer;

  constructor(
    mountEl: HTMLElement,
    packManager: PackManager,
    builtinPack: BuiltinAssetPack,
    menuCallbacks: MenuCallbacks,
    playtestCallbacks: PlaytestDrawerCallbacks
  ) {
    injectArcadeStyles();

    this.uiRoot = document.createElement('div');
    this.uiRoot.className = 'kk-ui-root';
    mountEl.appendChild(this.uiRoot);

    this.hud = new HudManager(this.uiRoot, packManager);
    this.menus = new MenusManager(this.uiRoot, packManager, builtinPack, menuCallbacks);
    this.drawer = new PlaytestDrawer(this.uiRoot, playtestCallbacks);
  }

  getScreen(): UiScreenId {
    return this.menus.getScreen();
  }

  getTrophySelectedCharacterId(): string {
    return this.menus.getTrophySelectedCharacterId();
  }

  showScreen(screen: UiScreenId, save: SaveData, packStatus?: PackManagerStatus): void {
    const showHud = screen === 'racing' || screen === 'paused';
    this.hud.setVisible(showHud);
    this.menus.showScreen(screen, save, packStatus);
  }

  refreshMenus(save: SaveData, packStatus: PackManagerStatus): void {
    this.menus.refresh(save, packStatus);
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

  updatePlaytestTelemetry(telemetry: PlaytestTelemetry): void {
    this.drawer.updateTelemetry(telemetry);
  }

  togglePlaytestDrawer(): boolean {
    return this.drawer.toggle();
  }

  isPlaytestDrawerOpen(): boolean {
    return this.drawer.isOpen();
  }

  dispose(): void {
    this.drawer.dispose();
    this.menus.dispose();
    this.hud.dispose();
    this.uiRoot.remove();
  }
}
