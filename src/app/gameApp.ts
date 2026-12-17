// ============================================================================
// KRUNKED KARTZ — MAIN GAME APPLICATION RUNTIME & DEBUG BRIDGE
// Fixed 60 Hz deterministic accumulator, configurable 30/60/120 FPS renderer,
// live AI attract backdrop, PackManager auto-probe + Built-In fallback,
// Web Audio unlock, full game modes, and complete window.__KRUNKED_DEBUG__.
// ============================================================================

import {
  SIM_DT,
  SIM_HZ,
  type AssetPackMode,
  type BattleModeType,
  type ControllerSettings,
  type DebugBridge,
  type GameMode,
  type GhostTape,
  type GrandPrixSession,
  type InputFrame,
  type KeyBindings,
  type MenuNavAction,
  type PowerupId,
  type QaBridge,
  type QaStateSnapshot,
  type RenderSettings,
  type SpeedClassId,
  type TrophyRank,
  type UiScreenId,
} from '../contracts/index.js';
import {
  ARENAS,
  CHARACTERS,
  CHARACTER_BY_ID,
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
  applyRaceToGrandPrixSession,
  buildGhostTape,
  computeCupStandings,
  computeTrophyRank,
  createSimWorld,
  generateDevGhostTape,
  hashSimState,
  setKartGodMode,
  stepSimWorld,
  triggerDebugIncomingThreat,
  triggerDebugPowerup,
  triggerInstantWin,
  type SimWorld,
} from '../sim/index.js';
import { GameRenderer, resolveEffectiveKartStyle } from '../render/index.js';
import { AudioEngine } from '../audio/index.js';
import { getPackManager, type PackManager } from '../assets/packManager.js';
import { registerBuiltinPack, type BuiltinAssetPack } from '../assets/builtinPack.js';
import { InputManager } from '../input/inputManager.js';
import { SaveManager } from './saveManager.js';
import { UiManager } from '../ui/uiManager.js';
import type { MenuCallbacks, RaceFinishSummary } from '../ui/menus.js';
import type { PlaytestDrawerCallbacks } from '../ui/playtestDrawer.js';
import type { TouchControlsCallbacks } from '../ui/touchControls.js';

interface ActiveLaunchContext {
  mode: GameMode;
  trackId?: string;
  arenaId?: string;
  battleMode?: BattleModeType;
  missionId?: string;
  characterIds: string[];
  speedClass: SpeedClassId;
  mirror: boolean;
  humanCount: number;
  seed?: number;
}

const ATTRACT_CHARACTERS = [
  CHARACTERS[1],
  ...CHARACTERS.filter((_, i) => i !== 1),
];

function buildDefaultSlotCharacters(primaryId: string, count: number): string[] {
  const pool = [primaryId, 'racer-02', 'racer-01', 'racer-03', 'racer-04'];
  const unique: string[] = [];
  for (const id of pool) {
    if (!unique.includes(id)) unique.push(id);
    if (unique.length >= count) break;
  }
  return unique;
}

export class GameApp {
  private readonly mountEl: HTMLElement;
  private readonly canvasHost: HTMLDivElement;
  private readonly saveManager: SaveManager;
  private readonly packManager: PackManager;
  private readonly builtinPack: BuiltinAssetPack;
  private readonly renderer: GameRenderer;
  private readonly audio: AudioEngine;
  private readonly input: InputManager;
  private readonly ui: UiManager;

  private readonly unsubscribePack: () => void;
  private readonly unsubscribeControllerToast: () => void;
  private readonly devGhostCache = new Map<string, GhostTape>();

  private world: SimWorld | null = null;
  private isAttractMode = true;
  private attractTrackCursor = 0;
  private activeMode: GameMode | null = null;
  private activeLaunch: ActiveLaunchContext | null = null;
  private gpSession: GrandPrixSession | null = null;
  private gpSessionBeforeCurrentRace: GrandPrixSession | null = null;
  private finishDelayTicks = -1;
  private finishProcessed = false;
  private godModeEnabled = false;
  private trophySelectedCharId: string;
  private trophyTimeSec = 0;

  // Fixed-step loop & FPS telemetry
  private rafId: number | null = null;
  private lastRafMs = 0;
  private lastRenderMs = 0;
  private accumulator = 0;
  private forceRenderNext = true;
  private latestHumanInputs: InputFrame[] = [];
  private fpsFrameCount = 0;
  private fpsWindowStartMs = 0;
  private currentFps = 60;
  private suppressNextPauseEdge = false;
  private audioUnlocked = false;
  private disposed = false;

  private resizeObserver: ResizeObserver | null = null;
  private readonly onWindowResizeBound: () => void;
  private readonly onFirstGestureBound: () => void;
  private readonly onGlobalCaptureKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onMenuKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onFullscreenChangeBound: () => void;

  constructor(mountEl: HTMLElement) {
    this.mountEl = mountEl;
    this.mountEl.innerHTML = '';

    this.canvasHost = document.createElement('div');
    this.canvasHost.className = 'kk-canvas-host';
    this.mountEl.appendChild(this.canvasHost);

    // 1. Persistence & Asset Pack initialization
    this.saveManager = new SaveManager();
    const initialSave = this.saveManager.getData();
    this.trophySelectedCharId = initialSave.selectedCharacterId;

    this.packManager = getPackManager();
    this.builtinPack = registerBuiltinPack(this.packManager, CHARACTERS);

    // 2. Renderer, Audio, Input
    this.renderer = new GameRenderer(this.canvasHost, this.packManager);
    this.audio = new AudioEngine(this.packManager);
    this.audio.setSettings(initialSave.audioSettings);
    this.input = new InputManager(initialSave.keyBindings, initialSave.controllerSettings);

    // 3. UI Shell (HUD + Touch Controls + Menus + Toasts + F9 Playtest Drawer)
    this.ui = new UiManager(
      this.mountEl,
      this.packManager,
      this.builtinPack,
      this.buildMenuCallbacks(),
      this.buildPlaytestCallbacks(),
      this.buildTouchCallbacks()
    );
    this.ui.setControllerSettings(initialSave.controllerSettings);

    this.unsubscribeControllerToast = this.input.onControllerToast((message, family) => {
      this.ui.showControllerToast(message, family);
      this.audio.playUiSound('toggle');
    });

    this.unsubscribePack = this.packManager.subscribe((status) => {
      this.ui.refreshMenus(this.saveManager.getData(), status);
      this.forceRenderNext = true;
    });

    // 4. Resize & Fullscreen handling
    this.onWindowResizeBound = () => this.handleResize();
    window.addEventListener('resize', this.onWindowResizeBound);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.canvasHost);
    }
    this.handleResize();

    this.onFullscreenChangeBound = () => {
      this.ui.updateFullscreenState(this.isFullscreen());
      this.handleResize();
    };
    document.addEventListener('fullscreenchange', this.onFullscreenChangeBound);
    document.addEventListener('webkitfullscreenchange', this.onFullscreenChangeBound as EventListener);

    // 5. Gesture audio unlock
    this.onFirstGestureBound = () => {
      this.audio.unlock();
      if (!this.audioUnlocked) {
        this.audioUnlocked = true;
        this.syncMusicForCurrentContext();
      }
      window.removeEventListener('pointerdown', this.onFirstGestureBound);
      window.removeEventListener('keydown', this.onFirstGestureBound);
    };
    window.addEventListener('pointerdown', this.onFirstGestureBound, { passive: true });
    window.addEventListener('keydown', this.onFirstGestureBound, { passive: true });

    // 5a. Capture-phase Escape handler for F9 Playtest Drawer:
    // Closes drawer, blurs any focused <select>/<input>/<button> inside it, does NOT pause
    // the game underneath, and keeps live driving input active on frame 1!
    this.onGlobalCaptureKeyDownBound = (e: KeyboardEvent) => this.handleGlobalCaptureKeyDown(e);
    window.addEventListener('keydown', this.onGlobalCaptureKeyDownBound, { capture: true });

    // 5b. Keyboard menu navigation (Arrows / Enter / Escape / [ ])
    this.onMenuKeyDownBound = (e: KeyboardEvent) => this.handleMenuKeyDown(e);
    window.addEventListener('keydown', this.onMenuKeyDownBound);

    // 6. Boot live AI attract race behind Title screen
    this.startAttractRace();
    this.ui.showScreen('title', this.saveManager.getData(), this.packManager.getStatus());
    const initStatus = this.input.getInputStatus();
    this.ui.updateInputStatus(initStatus, initialSave.controllerSettings.autoAccelerate);
    this.input.setTouchOverlayActive(this.ui.isTouchOverlayVisible());

    // 7. Auto-probe Custom Pack & restore saved preference
    void this.probeAndRestorePackMode();

    // 8. Expose full DebugBridge & strictly read-only Hive QA Bridge
    window.__KRUNKED_DEBUG__ = this.createDebugBridge();
    window.__KRUNKED_QA__ = this.createQaBridge();

    // 9. Start main RAF loop
    this.lastRafMs = performance.now();
    this.fpsWindowStartMs = this.lastRafMs;
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.onWindowResizeBound);
    window.removeEventListener('pointerdown', this.onFirstGestureBound);
    window.removeEventListener('keydown', this.onFirstGestureBound);
    window.removeEventListener('keydown', this.onGlobalCaptureKeyDownBound, { capture: true });
    window.removeEventListener('keydown', this.onMenuKeyDownBound);
    document.removeEventListener('fullscreenchange', this.onFullscreenChangeBound);
    document.removeEventListener('webkitfullscreenchange', this.onFullscreenChangeBound as EventListener);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.unsubscribeControllerToast();
    this.unsubscribePack();
    this.input.dispose();
    this.audio.dispose();
    this.ui.dispose();
    this.renderer.dispose();
    if (window.__KRUNKED_DEBUG__) {
      delete window.__KRUNKED_DEBUG__;
    }
    if (window.__KRUNKED_QA__) {
      delete window.__KRUNKED_QA__;
    }
  }

  // ---------------------------------------------------------------------------
  // Pack Boot Probe
  // ---------------------------------------------------------------------------

  private async probeAndRestorePackMode(): Promise<void> {
    const status = await this.packManager.probeCustomPack();
    if (this.disposed) return;
    const preferred = this.saveManager.getData().preferredPackMode;
    if (preferred === 'custom' && status.customAvailable) {
      await this.packManager.setMode('custom');
    }
    if (!this.disposed) {
      this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
      this.forceRenderNext = true;
    }
  }

  // ---------------------------------------------------------------------------
  // World Launchers
  // ---------------------------------------------------------------------------

  private startAttractRace(): void {
    const track = TRACKS[this.attractTrackCursor % TRACKS.length];
    this.attractTrackCursor++;
    this.isAttractMode = true;
    this.activeMode = null;
    this.finishDelayTicks = -1;
    this.finishProcessed = false;

    const world = createSimWorld({
      mode: 'quickRace',
      track,
      speedClass: 2,
      mirror: false,
      humanCount: 0,
      totalKarts: 8,
      characters: ATTRACT_CHARACTERS,
      seed: track.devGhostSeed + this.attractTrackCursor * 37,
    });
    // Skip attract countdown so the live background race is immediately in motion!
    world.state.phase = 'racing';
    world.state.countdownTicks = 0;

    this.world = world;
    this.renderer.loadTrackScene(track, world.compiledTrack!, false);
    this.renderer.prewarmKartModels(world.state, CHARACTER_BY_ID);
    this.ui.configureTrack(track, world.compiledTrack);
    this.input.setRacingMode(false);
    this.audio.pauseEngine();
    this.audio.setMusicContext('title');
    this.forceRenderNext = true;
  }

  private launchTrackMode(params: {
    mode: GameMode;
    trackId: string;
    characterIds: string[];
    speedClass: SpeedClassId;
    mirror: boolean;
    humanCount: number;
    seed?: number;
  }): void {
    const track = getTrackDef(params.trackId);
    const isTT = params.mode === 'timeTrial';
    const humanCount = isTT ? 1 : Math.max(1, Math.min(4, params.humanCount));

    let ghostTape: GhostTape | null = null;
    if (isTT) {
      ghostTape = this.saveManager.getGhost(track.id, params.mirror);
      if (!ghostTape) {
        const cacheKey = `${track.id}_${params.speedClass}_${params.mirror ? 'M' : 'N'}`;
        ghostTape = this.devGhostCache.get(cacheKey) ?? null;
        if (!ghostTape) {
          const devChar = getCharacterDef('racer-02');
          ghostTape = generateDevGhostTape(track, devChar, params.speedClass, params.mirror);
          this.devGhostCache.set(cacheKey, ghostTape);
        }
      }
    }

    const world = createSimWorld({
      mode: params.mode,
      track,
      speedClass: params.speedClass,
      mirror: params.mirror,
      laps: track.laps,
      humanCount,
      totalKarts: isTT ? 1 : 8,
      characters: CHARACTERS,
      selectedCharacterIds: params.characterIds,
      ghostTape,
      seed: params.seed,
    });

    if (this.godModeEnabled) {
      for (const k of world.state.karts) {
        if (k.isHuman) setKartGodMode(world, true, k.slot);
      }
    }

    this.world = world;
    this.isAttractMode = false;
    this.activeMode = params.mode;
    this.finishDelayTicks = -1;
    this.finishProcessed = false;
    this.accumulator = 0;
    this.activeLaunch = {
      mode: params.mode,
      trackId: track.id,
      characterIds: [...params.characterIds],
      speedClass: params.speedClass,
      mirror: params.mirror,
      humanCount,
      seed: params.seed,
    };

    this.renderer.loadTrackScene(track, world.compiledTrack!, params.mirror);
    this.renderer.prewarmKartModels(world.state, CHARACTER_BY_ID);
    this.ui.configureTrack(track, world.compiledTrack);
    this.input.setRacingMode(true);
    this.startSessionMusic(track.musicTrackId);
    this.ui.showScreen('racing', this.saveManager.getData(), this.packManager.getStatus());
    this.forceRenderNext = true;
  }

  private launchGrandPrix(
    cupId: string,
    opts: {
      characterIds: string[];
      speedClass: SpeedClassId;
      mirror: boolean;
      humanCount: number;
    }
  ): void {
    const cup = getCupDef(cupId);
    const firstTrackId = cup.trackIds[0];

    this.launchTrackMode({
      mode: 'grandPrix',
      trackId: firstTrackId,
      characterIds: opts.characterIds,
      speedClass: opts.speedClass,
      mirror: opts.mirror,
      humanCount: opts.humanCount,
      seed: 1000 + cup.cupIndex * 100,
    });

    const karts = this.world?.state.karts ?? [];
    const session: GrandPrixSession = {
      cupId: cup.id,
      speedClass: opts.speedClass,
      mirror: opts.mirror,
      humanCount: opts.humanCount,
      raceIndex: 0,
      pointsBySlot: karts.map(() => 0),
      characterIdsBySlot: karts.map((k) => k.characterId),
      displayNamesBySlot: karts.map((k) => k.displayName),
      completed: false,
    };
    this.gpSession = session;
    this.gpSessionBeforeCurrentRace = session;
  }

  private advanceGrandPrixRace(): void {
    if (!this.gpSession) {
      this.openScreen('title');
      return;
    }
    if (this.gpSession.completed) {
      this.openScreen('cupPodium');
      return;
    }
    const cup = getCupDef(this.gpSession.cupId);
    const idx = Math.min(cup.trackIds.length - 1, this.gpSession.raceIndex);
    const trackId = cup.trackIds[idx];
    this.gpSessionBeforeCurrentRace = this.gpSession;

    this.launchTrackMode({
      mode: 'grandPrix',
      trackId,
      characterIds: this.gpSession.characterIdsBySlot.slice(0, this.gpSession.humanCount),
      speedClass: this.gpSession.speedClass,
      mirror: this.gpSession.mirror,
      humanCount: this.gpSession.humanCount,
      seed: 1000 + cup.cupIndex * 100 + idx * 17,
    });
  }

  private launchBattle(
    arenaId: string,
    opts: { battleMode: BattleModeType; characterIds: string[]; humanCount: number }
  ): void {
    const arena = getArenaDef(arenaId);
    const humanCount = Math.max(1, Math.min(4, opts.humanCount));
    const save = this.saveManager.getData();

    const world = createSimWorld({
      mode: 'battle',
      arena,
      battleMode: opts.battleMode,
      speedClass: save.selectedSpeedClass,
      humanCount,
      totalKarts: 8,
      characters: CHARACTERS,
      selectedCharacterIds: opts.characterIds,
    });

    if (this.godModeEnabled) {
      for (const k of world.state.karts) {
        if (k.isHuman) setKartGodMode(world, true, k.slot);
      }
    }

    this.gpSession = null;
    this.gpSessionBeforeCurrentRace = null;
    this.world = world;
    this.isAttractMode = false;
    this.activeMode = 'battle';
    this.finishDelayTicks = -1;
    this.finishProcessed = false;
    this.accumulator = 0;
    this.activeLaunch = {
      mode: 'battle',
      arenaId: arena.id,
      battleMode: opts.battleMode,
      characterIds: [...opts.characterIds],
      speedClass: save.selectedSpeedClass,
      mirror: false,
      humanCount,
    };

    this.renderer.loadArenaScene(arena);
    this.renderer.prewarmKartModels(world.state, CHARACTER_BY_ID);
    this.ui.configureArena(arena);
    this.input.setRacingMode(true);
    this.startSessionMusic(arena.musicTrackId);
    this.ui.showScreen('racing', this.saveManager.getData(), this.packManager.getStatus());
    this.forceRenderNext = true;
  }

  private launchMission(missionId: string): void {
    const mission = getMissionDef(missionId);
    const track = mission.trackId ? getTrackDef(mission.trackId) : undefined;
    const arena = mission.arenaId ? getArenaDef(mission.arenaId) : undefined;

    const world = createSimWorld({
      mode: 'mission',
      mission,
      track,
      arena,
      speedClass: mission.speedClass,
      mirror: false,
      humanCount: 1,
      characters: CHARACTERS,
      selectedCharacterIds: [mission.characterId],
    });

    if (this.godModeEnabled) {
      setKartGodMode(world, true, 0);
    }

    this.gpSession = null;
    this.gpSessionBeforeCurrentRace = null;
    this.world = world;
    this.isAttractMode = false;
    this.activeMode = 'mission';
    this.finishDelayTicks = -1;
    this.finishProcessed = false;
    this.accumulator = 0;
    this.activeLaunch = {
      mode: 'mission',
      missionId: mission.id,
      trackId: track?.id,
      arenaId: arena?.id,
      characterIds: [mission.characterId],
      speedClass: mission.speedClass,
      mirror: false,
      humanCount: 1,
    };

    if (track && world.compiledTrack) {
      this.renderer.loadTrackScene(track, world.compiledTrack, false);
      this.ui.configureTrack(track, world.compiledTrack);
    } else if (arena) {
      this.renderer.loadArenaScene(arena);
      this.ui.configureArena(arena);
    }
    this.renderer.prewarmKartModels(world.state, CHARACTER_BY_ID);

    this.input.setRacingMode(true);
    this.startSessionMusic('mission');
    this.ui.showScreen('racing', this.saveManager.getData(), this.packManager.getStatus());
    this.forceRenderNext = true;
  }

  private startSessionMusic(trackId: string): void {
    // Same-context sync preserves the playhead. A fresh launch (including
    // Retry) must clear the old phrase and any final-lap or golden handoff.
    this.audio.stopMusic();
    this.audio.setMusicContext(trackId);
  }

  private restartCurrent(): void {
    if (!this.activeLaunch) {
      this.openScreen('title');
      return;
    }
    const ctx = this.activeLaunch;
    if (ctx.mode === 'mission' && ctx.missionId) {
      this.launchMission(ctx.missionId);
    } else if (ctx.mode === 'battle' && ctx.arenaId) {
      this.launchBattle(ctx.arenaId, {
        battleMode: ctx.battleMode ?? 'elimination',
        characterIds: ctx.characterIds,
        humanCount: ctx.humanCount,
      });
    } else if (ctx.trackId) {
      if (ctx.mode === 'grandPrix' && this.gpSessionBeforeCurrentRace) {
        this.gpSession = this.gpSessionBeforeCurrentRace;
      }
      this.launchTrackMode({
        mode: ctx.mode,
        trackId: ctx.trackId,
        characterIds: ctx.characterIds,
        speedClass: ctx.speedClass,
        mirror: ctx.mirror,
        humanCount: ctx.humanCount,
        seed: ctx.seed,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Race / Battle / Mission Completion & Save Persistence
  // ---------------------------------------------------------------------------

  private finalizeFinishedSession(): void {
    if (this.finishProcessed || !this.world || this.isAttractMode) return;
    this.finishProcessed = true;

    const world = this.world;
    const { state } = world;
    const p1 = state.karts[0];
    let isNewBestRace = false;
    let isNewBestLap = false;
    let ghostSaved = false;
    let newlyUnlockedIds: string[] = [];
    let cupTrophyEarned: TrophyRank = 'none';

    if (state.mode === 'battle') {
      const humanWon = state.karts.some((k) => k.isHuman && k.id === state.winnerKartId);
      if (humanWon) {
        this.saveManager.recordBattleWin();
      }
    } else if (state.mode === 'mission') {
      if (state.missionSucceeded && state.missionId && state.missionMedal !== 'none') {
        newlyUnlockedIds = this.saveManager.recordMissionMedal(
          state.missionId,
          state.missionMedal
        );
      }
    } else if (world.track && p1) {
      const bestLap =
        p1.lapTimesSec.length > 0 ? Math.min(...p1.lapTimesSec) : null;
      const rec = this.saveManager.recordTrackResult({
        trackId: world.track.id,
        mirror: state.mirror,
        characterId: p1.characterId,
        finishTimeSec: p1.finishTimeSec || state.raceTicks * SIM_DT,
        bestLapSec: bestLap,
        rank: p1.rank,
        rings: p1.rings,
        ringQuota: world.track.ringQuota,
        goldenShrooms: p1.goldenShrooms,
        shroomQuota: world.track.goldenShroomQuota,
      });
      isNewBestRace = rec.isNewBestRace;
      isNewBestLap = rec.isNewBestLap;

      if (state.mode === 'timeTrial') {
        const tape = buildGhostTape(world, 0);
        if (tape) {
          ghostSaved = this.saveManager.saveGhost(tape);
        }
      }
    }

    if (state.mode === 'grandPrix' && this.gpSession) {
      const baseSession = this.gpSessionBeforeCurrentRace ?? this.gpSession;
      this.gpSessionBeforeCurrentRace = baseSession;
      this.gpSession = applyRaceToGrandPrixSession(baseSession, state);
      if (this.gpSession.completed) {
        const standings = computeCupStandings(this.gpSession);
        const p1Standing = standings.find((s) => s.slot === 0);
        cupTrophyEarned = p1Standing
          ? computeTrophyRank(p1Standing.rank, p1Standing.points)
          : 'none';
        newlyUnlockedIds = this.saveManager.recordCupTrophy(
          this.gpSession.cupId,
          this.gpSession.speedClass,
          this.gpSession.mirror,
          cupTrophyEarned
        );
      }
    }

    const summary: RaceFinishSummary = {
      mode: state.mode,
      state,
      isNewBestRace,
      isNewBestLap,
      ghostSaved,
      newlyUnlockedIds,
      gpSession: this.gpSession,
      cupTrophyEarned,
    };
    this.ui.setFinishSummary(summary);
    this.input.setRacingMode(false);
    this.audio.pauseEngine();

    if (state.mode === 'grandPrix' && this.gpSession?.completed) {
      this.audio.setMusicContext('podium');
      this.ui.showScreen('cupPodium', this.saveManager.getData(), this.packManager.getStatus());
    } else {
      this.ui.showScreen('raceResults', this.saveManager.getData(), this.packManager.getStatus());
    }
    this.forceRenderNext = true;
  }

  // ---------------------------------------------------------------------------
  // Screen Navigation
  // ---------------------------------------------------------------------------

  private openScreen(screen: UiScreenId, instant = false): void {
    const save = this.saveManager.getData();

    if (screen === 'title') {
      this.gpSession = null;
      this.gpSessionBeforeCurrentRace = null;
      if (!this.isAttractMode || !this.world) {
        this.startAttractRace();
      } else {
        this.input.setRacingMode(false);
        this.audio.pauseEngine();
        this.audio.setMusicContext('title');
      }
      this.ui.showScreen('title', save, this.packManager.getStatus(), instant);
      this.forceRenderNext = true;
      return;
    }

    if (screen === 'trophyRoom') {
      this.input.setRacingMode(false);
      this.audio.pauseEngine();
      this.audio.setMusicContext('trophy');
      this.renderer.loadTrophyRoomScene(save.cupTrophies, save.missionMedals);
      this.ui.showScreen('trophyRoom', save, this.packManager.getStatus(), instant);
      this.forceRenderNext = true;
      return;
    }

    if (screen === 'racing') {
      if (!this.world || this.isAttractMode) {
        this.launchTrackMode({
          mode: 'quickRace',
          trackId: TRACKS[0].id,
          characterIds: [save.selectedCharacterId],
          speedClass: save.selectedSpeedClass,
          mirror: false,
          humanCount: 1,
        });
        return;
      }
      this.input.setRacingMode(true);
      this.audio.setGameplayPaused(false);
      this.ui.showScreen('racing', save, this.packManager.getStatus(), instant);
      this.forceRenderNext = true;
      return;
    }

    if (screen === 'paused') {
      this.input.setRacingMode(false);
      this.audio.pauseEngine();
      this.audio.setGameplayPaused(true);
      this.ui.showScreen('paused', save, this.packManager.getStatus(), instant);
      this.forceRenderNext = true;
      return;
    }

    this.input.setRacingMode(false);
    if (!this.isAttractMode) {
      this.audio.pauseEngine();
    }
    this.ui.showScreen(screen, save, this.packManager.getStatus(), instant);
    this.forceRenderNext = true;
  }

  private syncMusicForCurrentContext(): void {
    const screen = this.ui.getScreen();
    if (screen === 'trophyRoom') {
      this.audio.setMusicContext('trophy');
    } else if (screen === 'cupPodium') {
      this.audio.setMusicContext('podium');
    } else if (!this.isAttractMode && this.world) {
      const id =
        this.world.state.mode === 'mission'
          ? 'mission'
          : this.world.track?.musicTrackId ?? this.world.arena?.musicTrackId ?? 'title';
      this.audio.setMusicContext(id);
    } else {
      this.audio.setMusicContext('title');
    }
  }

  // ---------------------------------------------------------------------------
  // Main Fixed-Step 60 Hz Loop + Configurable Render FPS Cap
  // ---------------------------------------------------------------------------

  private loop(nowMs: number): void {
    if (this.disposed) return;

    const frameDt = Math.min(0.1, Math.max(0, (nowMs - this.lastRafMs) / 1000));
    this.lastRafMs = nowMs;

    // 0. Gamepad / controller audio unlock on first button/axis activity (one-shot)
    if (this.input.consumeAudioUnlockActivity() && !this.audioUnlocked) {
      this.audioUnlocked = true;
      this.audio.unlock();
      this.syncMusicForCurrentContext();
    }

    // 1. Edge-triggered global actions (F9 drawer, Pause, Camera toggle)
    const edges = this.input.consumeEdgeActions();
    if (edges.playtestToggle) {
      this.ui.togglePlaytestDrawer();
    }

    const screen = this.ui.getScreen();
    let pauseTransitioned = false;
    const pauseEdge = edges.pause && !this.suppressNextPauseEdge;
    this.suppressNextPauseEdge = false;
    if (pauseEdge) {
      if (this.ui.isPlaytestDrawerOpen()) {
        // Never pause underneath an open F9 drawer; dismiss drawer and blur focus cleanly
        this.ui.setPlaytestDrawerOpen(false);
        this.forceRenderNext = true;
      } else if (screen === 'racing') {
        this.audio.playUiSound('toggle');
        this.openScreen('paused');
        pauseTransitioned = true;
      } else if (screen === 'paused') {
        this.audio.playUiSound('confirm');
        this.openScreen('racing');
        pauseTransitioned = true;
      }
    }
    if (edges.cameraToggle && screen === 'racing') {
      const cur = this.saveManager.getData().renderSettings.cameraMode;
      this.saveManager.updateRenderSettings({
        cameraMode: cur === 'chase' ? 'cockpit' : 'chase',
      });
      this.audio.playUiSound('toggle');
    }

    // 1b. Gamepad menu navigation on all non-racing screens
    const screenAfterEdges = this.ui.getScreen();
    if (screenAfterEdges !== 'racing') {
      const navActions = this.input.consumeMenuNavActions(nowMs);
      if (
        navActions.length > 0 &&
        !pauseTransitioned &&
        !this.ui.isKeyRebinding() &&
        !this.ui.isPlaytestDrawerOpen()
      ) {
        this.applyControllerMenuActions(navActions, screenAfterEdges);
      }
    }

    // 1c. Sync live input status & touch overlay visibility (dirty-tracked in UI)
    const inputStatus = this.input.getInputStatus();
    const ctrlSettings = this.saveManager.getData().controllerSettings;
    this.ui.updateInputStatus(inputStatus, ctrlSettings.autoAccelerate);
    this.input.setTouchOverlayActive(this.ui.isTouchOverlayVisible());

    // 2. Fixed-step 60 Hz simulation accumulator (max 4 substeps)
    const liveScreen = this.ui.getScreen();
    const shouldStepWorld =
      this.world !== null &&
      (liveScreen === 'racing' ||
        (this.isAttractMode &&
          liveScreen !== 'trophyRoom' &&
          liveScreen !== 'paused'));

    if (shouldStepWorld && this.world) {
      this.accumulator += frameDt;
      let steps = 0;
      while (this.accumulator >= SIM_DT && steps < 4) {
        this.stepOneTick();
        this.accumulator -= SIM_DT;
        steps++;
        if (this.ui.getScreen() !== liveScreen) break;
      }
      if (steps >= 4 && this.accumulator > SIM_DT) {
        this.accumulator = SIM_DT;
      }
    } else if (liveScreen === 'trophyRoom') {
      this.trophyTimeSec += frameDt;
    }

    // 3. Configurable Render FPS Cap (30 / 60 / 90 / 120) with clean sub-tick interpolation
    const renderSettings = this.saveManager.getData().renderSettings;
    const minIntervalMs =
      renderSettings.targetFps >= 120 ? 0 : 1000 / renderSettings.targetFps - 1.25;

    if (
      this.forceRenderNext ||
      minIntervalMs <= 0 ||
      nowMs - this.lastRenderMs >= minIntervalMs
    ) {
      this.forceRenderNext = false;
      this.lastRenderMs = nowMs;
      this.renderOnce(renderSettings);

      // Update rolling FPS counter
      this.fpsFrameCount++;
      const elapsed = nowMs - this.fpsWindowStartMs;
      if (elapsed >= 500) {
        this.currentFps = Math.round((this.fpsFrameCount * 1000) / elapsed);
        this.fpsFrameCount = 0;
        this.fpsWindowStartMs = nowMs;
      }
    }

    // 4. Update F9 Playtest Drawer telemetry when open
    if (this.ui.isPlaytestDrawerOpen()) {
      const state = this.world?.state ?? null;
      this.ui.updatePlaytestTelemetry({
        fps: this.currentFps,
        simHz: SIM_HZ,
        karts: state ? state.karts.length : 0,
        projectiles: state ? state.projectiles.filter((p) => p.active).length : 0,
        pickups: state ? state.pickups.filter((p) => p.active).length : 0,
        hash: state ? hashSimState(state) : '00000000',
        packMode: this.packManager.getMode(),
        mode: this.activeMode,
        screen: this.ui.getScreen(),
        speedClass: state?.speedClass ?? this.saveManager.getData().selectedSpeedClass,
        mirror: Boolean(state?.mirror),
        godMode: this.godModeEnabled,
        humanCount: state?.humanCount ?? 1,
        kartStyle: renderSettings.kartStyle,
        effectiveKartStyle: resolveEffectiveKartStyle(renderSettings, this.packManager.getMode()),
      });
    }

    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private stepOneTick(overrideInputs?: Partial<InputFrame>[]): void {
    if (!this.world) return;

    const world = this.world;
    const humanCount = world.state.humanCount;
    const inputs = overrideInputs
      ? overrideInputs
      : !this.isAttractMode && humanCount > 0
        ? this.input.pollInputs(humanCount, world.state.phase === 'countdown')
        : [];

    if (!overrideInputs) {
      this.latestHumanInputs = inputs as InputFrame[];
    }

    const events = stepSimWorld(world, inputs);

    if (!this.isAttractMode) {
      this.audio.updateFromSim(world.state, events);
      if (events.length > 0) {
        const humanKartIds: number[] = [];
        for (let i = 0; i < world.state.karts.length; i++) {
          if (world.state.karts[i].isHuman) {
            humanKartIds.push(world.state.karts[i].id);
          }
        }
        this.input.triggerHapticsForEvents(events, humanKartIds);
      }

      if (world.state.phase === 'finished' && !this.finishProcessed) {
        if (this.finishDelayTicks < 0) {
          this.finishDelayTicks = 66; // ~1.1s victory cruise before results screen
        } else {
          this.finishDelayTicks--;
          if (this.finishDelayTicks <= 0) {
            this.finalizeFinishedSession();
          }
        }
      }
    } else if (world.state.phase === 'finished' || world.state.raceTicks > 60 * 95) {
      // Loop AI attract showcase indefinitely across all eras
      this.startAttractRace();
    }
  }

  private renderOnce(renderSettings: RenderSettings): void {
    const screen = this.ui.getScreen();
    if (screen === 'trophyRoom') {
      const ch = getCharacterDef(this.trophySelectedCharId);
      this.renderer.renderTrophyRoom(this.trophyTimeSec, ch, renderSettings);
      return;
    }

    if (!this.world) return;

    const interpAlpha = renderSettings.classic60Snap
      ? 1
      : Math.max(0, Math.min(1, this.accumulator / SIM_DT));

    const lookBackMask = this.isAttractMode ? 0 : this.input.getLookBackMask(this.world.state.humanCount);

    const effectiveRenderSettings: RenderSettings =
      screen === 'racing' && !this.isAttractMode
        ? renderSettings
        : { ...renderSettings, showRearMirror: false };

    this.renderer.renderFrame(
      this.world.state,
      CHARACTER_BY_ID,
      interpAlpha,
      effectiveRenderSettings,
      lookBackMask
    );

    if (screen === 'racing' || screen === 'paused') {
      this.ui.updateHud(
        this.world.state,
        CHARACTER_BY_ID,
        renderSettings,
        this.latestHumanInputs
      );
      if (screen === 'racing') {
        const p1 =
          this.world.state.karts.find((k) => k.isHuman && k.humanIndex === 0) ??
          this.world.state.karts[0];
        const status = this.input.getInputStatus();
        this.ui.updateTouchFeedback({
          driftTier: p1?.driftTier ?? 0,
          heldItem: p1 ? (p1.trailingItem ?? p1.heldItem) : null,
          isFullscreen: this.isFullscreen(),
          touchpadSteer: status.touchpadSteerValue,
        });
      }
    }
  }

  private handleResize(): void {
    const w = this.canvasHost.clientWidth || window.innerWidth || 1280;
    const h = this.canvasHost.clientHeight || window.innerHeight || 720;
    this.renderer.resize(w, h);
    this.forceRenderNext = true;
  }

  // ---------------------------------------------------------------------------
  // Fullscreen & Menu Navigation Helpers
  // ---------------------------------------------------------------------------

  private isFullscreen(): boolean {
    if (typeof document === 'undefined') return false;
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
  }

  private toggleFullscreen(): void {
    if (typeof document === 'undefined') return;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const host = (this.mountEl || document.documentElement) as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };

    try {
      if (this.isFullscreen()) {
        const exitFn = doc.exitFullscreen?.bind(doc) ?? doc.webkitExitFullscreen?.bind(doc);
        const res = exitFn?.();
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {});
        }
      } else {
        const reqFn =
          host.requestFullscreen?.bind(host) ??
          host.webkitRequestFullscreen?.bind(host) ??
          document.documentElement.requestFullscreen?.bind(document.documentElement);
        const res = reqFn?.();
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {});
        }
      }
    } catch {
      // Gracefully ignore fullscreen errors on restricted browsers (e.g. iOS Safari)
    }

    this.ui.updateFullscreenState(this.isFullscreen());
  }

  private applyControllerMenuActions(
    actions: readonly MenuNavAction[],
    currentScreen: UiScreenId
  ): void {
    for (let i = 0; i < actions.length; i++) {
      const action = actions[i];
      if (action === 'back' && currentScreen === 'paused') {
        this.audio.playUiSound('confirm');
        this.openScreen('racing');
        return;
      }
      if (action === 'start' && currentScreen === 'paused') {
        this.audio.playUiSound('confirm');
        this.openScreen('racing');
        return;
      }
      this.ui.applyMenuNavActions([action]);
      if (this.ui.getScreen() !== currentScreen) {
        return;
      }
    }
  }

  private handleGlobalCaptureKeyDown(e: KeyboardEvent): void {
    if (this.disposed) return;
    if (e.code === 'Escape' && !e.repeat && this.ui.isPlaytestDrawerOpen()) {
      e.preventDefault();
      e.stopPropagation();
      this.ui.setPlaytestDrawerOpen(false);
      this.input.clearPendingPause();
      this.suppressNextPauseEdge = true;
      this.forceRenderNext = true;
    }
  }

  private handleMenuKeyDown(e: KeyboardEvent): void {
    if (this.disposed) return;
    const screen = this.ui.getScreen();
    if (screen === 'racing') return;
    if (this.ui.isKeyRebinding() || this.ui.isPlaytestDrawerOpen()) return;

    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'TEXTAREA' ||
        (target instanceof HTMLInputElement &&
          target.type !== 'range' &&
          target.type !== 'checkbox' &&
          target.type !== 'button' &&
          target.type !== 'submit'))
    ) {
      return;
    }

    let action: MenuNavAction | null = null;
    switch (e.code) {
      case 'ArrowUp':
        action = 'up';
        break;
      case 'ArrowDown':
        action = 'down';
        break;
      case 'ArrowLeft':
        action = 'left';
        break;
      case 'ArrowRight':
        action = 'right';
        break;
      case 'Enter':
        if (e.repeat) return;
        action = 'confirm';
        break;
      case 'Escape':
        if (e.repeat) return;
        // On paused screen, Escape is handled by InputManager edges.pause to resume cleanly once
        if (screen === 'paused') return;
        this.suppressNextPauseEdge = true;
        action = 'back';
        break;
      case 'BracketLeft':
        if (e.repeat) return;
        action = 'tabPrev';
        break;
      case 'BracketRight':
        if (e.repeat) return;
        action = 'tabNext';
        break;
      default:
        return;
    }

    e.preventDefault();
    this.ui.applyMenuNavActions([action]);
  }

  private buildTouchCallbacks(): TouchControlsCallbacks {
    return {
      onTouchStateChange: (snapshot) => {
        this.input.setTouchInputState(snapshot);
      },
      onUseItemTap: () => {
        this.input.triggerTouchUseItemTap();
      },
      onHopTap: () => {
        this.input.triggerTouchHopTap();
      },
      onPauseTap: () => {
        if (this.ui.getScreen() === 'racing') {
          this.audio.playUiSound('toggle');
          this.openScreen('paused');
        }
      },
      onCameraToggleTap: () => {
        if (this.ui.getScreen() === 'racing') {
          const cur = this.saveManager.getData().renderSettings.cameraMode;
          this.saveManager.updateRenderSettings({
            cameraMode: cur === 'chase' ? 'cockpit' : 'chase',
          });
          this.audio.playUiSound('toggle');
        }
      },
      onFullscreenTap: () => {
        this.audio.playUiSound('toggle');
        this.toggleFullscreen();
      },
      onTouchActivity: () => {
        if (!this.audioUnlocked) {
          this.audioUnlocked = true;
          this.audio.unlock();
          this.syncMusicForCurrentContext();
        }
        this.input.notifyTouchActivity();
      },
    };
  }

  // ---------------------------------------------------------------------------
  // UI Callback Builders
  // ---------------------------------------------------------------------------

  private buildMenuCallbacks(): MenuCallbacks {
    return {
      playUiSound: (kind) => this.audio.playUiSound(kind),
      navigate: (screen) => this.openScreen(screen),
      startQuickRace: (trackId, opts) => {
        this.gpSession = null;
        this.gpSessionBeforeCurrentRace = null;
        this.launchTrackMode({
          mode: 'quickRace',
          trackId,
          characterIds: opts.characterIds,
          speedClass: opts.speedClass,
          mirror: opts.mirror,
          humanCount: opts.humanCount,
        });
      },
      startTimeTrial: (trackId, opts) => {
        this.gpSession = null;
        this.gpSessionBeforeCurrentRace = null;
        this.launchTrackMode({
          mode: 'timeTrial',
          trackId,
          characterIds: [opts.characterId],
          speedClass: opts.speedClass,
          mirror: opts.mirror,
          humanCount: 1,
        });
      },
      startGrandPrix: (cupId, opts) => this.launchGrandPrix(cupId, opts),
      startBattle: (arenaId, opts) => this.launchBattle(arenaId, opts),
      startMission: (missionId) => this.launchMission(missionId),
      resumeRace: () => this.openScreen('racing'),
      restartCurrent: () => this.restartCurrent(),
      nextGrandPrixRace: () => this.advanceGrandPrixRace(),
      openCupPodium: () => this.openScreen('cupPodium'),
      quitToTitle: () => this.openScreen('title'),
      selectCharacter: (characterId) => {
        this.saveManager.setSelectedCharacter(characterId);
      },
      selectSpeedClass: (speedClass) => {
        this.saveManager.setSelectedSpeedClass(speedClass);
      },
      selectTrophyCharacter: (characterId) => {
        this.trophySelectedCharId = characterId;
        // The room updates the selected rig in place. Only entering rebuilds the gallery.
        this.forceRenderNext = true;
      },
      updateRenderSettings: (patch) => {
        this.saveManager.updateRenderSettings(patch);
        this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
        this.forceRenderNext = true;
      },
      updateAudioSettings: (patch, opts) => {
        const next = this.saveManager.updateAudioSettings(patch);
        this.audio.setSettings(next);
        if (opts?.skipRefresh) {
          this.ui.syncSavedDataOnly(this.saveManager.getData());
        } else {
          this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
        }
      },
      onUpdateControllerSettings: (patch: Partial<ControllerSettings>, opts) => {
        const next = this.saveManager.updateControllerSettings(patch);
        this.input.setControllerSettings(next);
        this.ui.setControllerSettings(next);
        if (opts?.skipRefresh) {
          this.ui.syncSavedDataOnly(this.saveManager.getData());
        } else {
          this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
        }
      },
      onResetControllerSettings: () => {
        const reset = this.saveManager.resetControllerSettings();
        this.input.setControllerSettings(reset);
        this.ui.setControllerSettings(reset);
        this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
      },
      onToggleFullscreen: () => {
        this.toggleFullscreen();
      },
      isFullscreen: () => this.isFullscreen(),
      onUiNavSound: (kind) => this.audio.playUiSound(kind),
      startKeyRebind: (action: keyof KeyBindings, onCaptured: () => void) => {
        this.input.startKeyCapture((code) => {
          const updated = this.saveManager.updateKeyBindings({ [action]: code });
          this.input.setKeyBindings(updated);
          this.audio.playUiSound('confirm');
          this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
          onCaptured();
        });
      },
      resetKeyBindings: () => {
        const reset = this.saveManager.resetKeyBindings();
        this.input.setKeyBindings(reset);
        this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
      },
      setPackMode: async (mode: AssetPackMode) => {
        const active = await this.packManager.setMode(mode);
        this.saveManager.setPreferredPackMode(active);
        this.renderer.refreshAssets();
        this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
        this.forceRenderNext = true;
      },
      importCustomPackFolder: async (files: FileList) => {
        const status = await this.packManager.importCustomPackFolder(files, { activate: true });
        this.saveManager.setPreferredPackMode(status.mode);
        this.renderer.refreshAssets();
        this.ui.refreshMenus(this.saveManager.getData(), status);
        this.forceRenderNext = true;
      },
      clearCustomPack: async () => {
        const status = await this.packManager.clearCustomPack();
        this.saveManager.setPreferredPackMode(status.mode);
        this.renderer.refreshAssets();
        this.ui.refreshMenus(this.saveManager.getData(), status);
        this.forceRenderNext = true;
      },
      retriggerControlHints: () => {
        this.ui.retriggerControlHints();
      },
      resetSave: () => {
        const fresh = this.saveManager.reset();
        this.input.setKeyBindings(fresh.keyBindings);
        this.input.setControllerSettings(fresh.controllerSettings);
        this.ui.setControllerSettings(fresh.controllerSettings);
        this.audio.setSettings(fresh.audioSettings);
        this.ui.refreshMenus(fresh, this.packManager.getStatus());
      },
    };
  }

  private buildPlaytestCallbacks(): PlaytestDrawerCallbacks {
    return {
      warpTrack: (trackId) => {
        const save = this.saveManager.getData();
        this.gpSession = null;
        this.gpSessionBeforeCurrentRace = null;
        this.launchTrackMode({
          mode: 'quickRace',
          trackId,
          characterIds: [save.selectedCharacterId],
          speedClass: save.selectedSpeedClass,
          mirror: Boolean(this.world?.state.mirror),
          humanCount: Math.max(1, this.world?.state.humanCount || 1),
        });
      },
      warpArena: (arenaId, battleMode) => {
        const save = this.saveManager.getData();
        const humanCount = Math.max(1, this.world?.state.humanCount || 1);
        this.launchBattle(arenaId, {
          battleMode,
          characterIds: buildDefaultSlotCharacters(save.selectedCharacterId, Math.max(4, humanCount)),
          humanCount,
        });
      },
      startMission: (missionId) => this.launchMission(missionId),
      forcePowerup: (powerupId) => {
        if (!this.world) return;
        triggerDebugPowerup(this.world, powerupId, 0);
        this.forceRenderNext = true;
      },
      setSpeedClass: (speedClass) => {
        this.saveManager.setSelectedSpeedClass(speedClass);
        if (this.world) {
          this.world.state.speedClass = speedClass;
        }
        if (this.activeLaunch) {
          this.activeLaunch.speedClass = speedClass;
        }
      },
      setMirror: (mirror) => {
        if (this.activeLaunch && this.activeLaunch.trackId && !this.isAttractMode) {
          this.launchTrackMode({
            mode: this.activeLaunch.mode,
            trackId: this.activeLaunch.trackId,
            characterIds: this.activeLaunch.characterIds,
            speedClass: this.activeLaunch.speedClass,
            mirror,
            humanCount: this.activeLaunch.humanCount,
          });
        } else if (this.world) {
          this.world.state.mirror = mirror;
        }
      },
      setSplitPlayers: (players) => {
        const save = this.saveManager.getData();
        const chars = buildDefaultSlotCharacters(save.selectedCharacterId, players);
        if (this.activeLaunch?.mode === 'battle' && this.activeLaunch.arenaId) {
          this.launchBattle(this.activeLaunch.arenaId, {
            battleMode: this.activeLaunch.battleMode ?? 'elimination',
            characterIds: chars,
            humanCount: players,
          });
        } else {
          const trackId = this.activeLaunch?.trackId ?? TRACKS[0].id;
          this.gpSession = null;
          this.gpSessionBeforeCurrentRace = null;
          this.launchTrackMode({
            mode: 'quickRace',
            trackId,
            characterIds: chars,
            speedClass: save.selectedSpeedClass,
            mirror: Boolean(this.activeLaunch?.mirror),
            humanCount: players,
          });
        }
      },
      setGodMode: (enabled) => {
        this.godModeEnabled = enabled;
        if (this.world) {
          for (const k of this.world.state.karts) {
            if (k.isHuman) setKartGodMode(this.world, enabled, k.slot);
          }
        }
      },
      instantWin: () => {
        if (!this.world || this.isAttractMode) return;
        triggerInstantWin(this.world);
        this.finalizeFinishedSession();
      },
      step60Ticks: () => this.stepDeterministicTicks(60),
      togglePackMode: async () => {
        const next: AssetPackMode =
          this.packManager.getMode() === 'custom' ? 'builtin' : 'custom';
        const active = await this.packManager.setMode(next);
        this.saveManager.setPreferredPackMode(active);
        this.renderer.refreshAssets();
        this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
        this.forceRenderNext = true;
      },
      setKartStyle: (kartStyle) => {
        // Live hot-swap: the renderer picks the active kart path every frame, so no reload
        this.saveManager.updateRenderSettings({ kartStyle });
        this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
        this.forceRenderNext = true;
      },
      spawnIncomingThreat: () => {
        if (!this.world) return;
        triggerDebugIncomingThreat(this.world, 'loconut', 0);
        this.forceRenderNext = true;
      },
    };
  }

  private stepDeterministicTicks(
    count: number,
    inputs?: Partial<InputFrame>[]
  ): string {
    if (!this.world) return '00000000';
    const steps = Math.max(0, Math.min(6000, Math.floor(count)));
    for (let i = 0; i < steps; i++) {
      const events = stepSimWorld(this.world, inputs ?? []);
      if (!this.isAttractMode) {
        this.audio.updateFromSim(this.world.state, events);
      }
    }
    this.renderOnce(this.saveManager.getData().renderSettings);
    return hashSimState(this.world.state);
  }

  // ---------------------------------------------------------------------------
  // window.__KRUNKED_DEBUG__ (Complete DebugBridge Implementation)
  // ---------------------------------------------------------------------------

  private createDebugBridge(): DebugBridge {
    return {
      getState: () => this.world?.state ?? null,
      getHash: () => (this.world ? hashSimState(this.world.state) : '00000000'),
      getFps: () => this.currentFps,
      getSimHz: () => SIM_HZ,
      getEntityCounts: () => {
        const st = this.world?.state;
        if (!st) return { karts: 0, projectiles: 0, pickups: 0 };
        return {
          karts: st.karts.length,
          projectiles: st.projectiles.filter((p) => p.active).length,
          pickups: st.pickups.filter((p) => p.active).length,
        };
      },
      getMode: () => this.activeMode,
      getScreen: () => this.ui.getScreen(),
      getPackMode: () => this.packManager.getMode(),
      warpTrack: (trackId, opts) => {
        const save = this.saveManager.getData();
        const mode = opts?.mode ?? 'quickRace';
        const humanCount = opts?.humanCount ?? 1;
        const chars = buildDefaultSlotCharacters(save.selectedCharacterId, Math.max(1, humanCount));
        this.gpSession = null;
        this.gpSessionBeforeCurrentRace = null;
        this.launchTrackMode({
          mode,
          trackId,
          characterIds: chars,
          speedClass: opts?.speedClass ?? save.selectedSpeedClass,
          mirror: opts?.mirror ?? false,
          humanCount,
        });
      },
      warpArena: (arenaId, battleMode = 'elimination', humanCount = 1) => {
        const save = this.saveManager.getData();
        const chars = buildDefaultSlotCharacters(save.selectedCharacterId, Math.max(1, humanCount));
        this.launchBattle(arenaId, {
          battleMode,
          characterIds: chars,
          humanCount,
        });
      },
      startMission: (missionId) => {
        this.launchMission(missionId);
      },
      startGrandPrix: (cupId, speedClass, mirror = false, humanCount = 1) => {
        const save = this.saveManager.getData();
        const chars = buildDefaultSlotCharacters(save.selectedCharacterId, Math.max(1, humanCount));
        this.launchGrandPrix(cupId, {
          characterIds: chars,
          speedClass: speedClass ?? save.selectedSpeedClass,
          mirror,
          humanCount,
        });
      },
      startSplitScreen: (players, trackId, battleArenaId) => {
        const save = this.saveManager.getData();
        const chars = buildDefaultSlotCharacters(save.selectedCharacterId, players);
        if (battleArenaId) {
          this.launchBattle(battleArenaId, {
            battleMode: 'elimination',
            characterIds: chars,
            humanCount: players,
          });
        } else {
          this.gpSession = null;
          this.gpSessionBeforeCurrentRace = null;
          this.launchTrackMode({
            mode: 'quickRace',
            trackId: trackId ?? TRACKS[0].id,
            characterIds: chars,
            speedClass: save.selectedSpeedClass,
            mirror: false,
            humanCount: players,
          });
        }
      },
      openScreen: (screen) => {
        this.openScreen(screen, true);
      },
      forcePowerup: (powerupId: PowerupId, kartSlot = 0) => {
        if (!this.world) return;
        triggerDebugPowerup(this.world, powerupId, kartSlot);
        this.forceRenderNext = true;
      },
      setSpeedClass: (speedClass: SpeedClassId) => {
        this.saveManager.setSelectedSpeedClass(speedClass);
        if (this.world) this.world.state.speedClass = speedClass;
        if (this.activeLaunch) this.activeLaunch.speedClass = speedClass;
      },
      setMirror: (mirror: boolean) => {
        if (this.activeLaunch?.trackId && !this.isAttractMode) {
          this.launchTrackMode({
            mode: this.activeLaunch.mode,
            trackId: this.activeLaunch.trackId,
            characterIds: this.activeLaunch.characterIds,
            speedClass: this.activeLaunch.speedClass,
            mirror,
            humanCount: this.activeLaunch.humanCount,
          });
        } else if (this.world) {
          this.world.state.mirror = mirror;
        }
      },
      setGodMode: (enabled: boolean) => {
        this.godModeEnabled = enabled;
        if (this.world) {
          for (const k of this.world.state.karts) {
            if (k.isHuman) setKartGodMode(this.world, enabled, k.slot);
          }
        }
      },
      instantWin: () => {
        if (!this.world || this.isAttractMode) return;
        triggerInstantWin(this.world);
        this.finalizeFinishedSession();
      },
      stepTicks: (count, inputs) => this.stepDeterministicTicks(count, inputs),
      setPackMode: async (mode: AssetPackMode) => {
        const active = await this.packManager.setMode(mode);
        this.saveManager.setPreferredPackMode(active);
        this.renderer.refreshAssets();
        this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
        this.forceRenderNext = true;
      },
      setRenderSettings: (patch: Partial<RenderSettings>) => {
        this.saveManager.updateRenderSettings(patch);
        this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
        this.forceRenderNext = true;
      },
      getKartRenderInfo: () => {
        const rs = this.saveManager.getData().renderSettings;
        return {
          kartStyle: rs.kartStyle,
          effectiveKartStyle: resolveEffectiveKartStyle(rs, this.packManager.getMode()),
          renderedKartStyle: this.renderer.getActiveKartStyle(),
          ...this.renderer.getRenderInfo(),
        };
      },
      getInputStatus: () => this.input.getInputStatus(),
      setControllerSettings: (patch: Partial<ControllerSettings>) => {
        const next = this.saveManager.updateControllerSettings(patch);
        this.input.setControllerSettings(next);
        this.ui.setControllerSettings(next);
        this.ui.refreshMenus(this.saveManager.getData(), this.packManager.getStatus());
      },
      spawnIncomingThreat: (kind: 'loconut' | 'pumpking' | 'greenMelon' = 'loconut') => {
        if (!this.world) return false;
        const ok = triggerDebugIncomingThreat(this.world, kind, 0);
        this.forceRenderNext = true;
        return ok;
      },
      resetSave: () => {
        const fresh = this.saveManager.reset();
        this.input.setKeyBindings(fresh.keyBindings);
        this.input.setControllerSettings(fresh.controllerSettings);
        this.ui.setControllerSettings(fresh.controllerSettings);
        this.audio.setSettings(fresh.audioSettings);
        this.ui.refreshMenus(fresh, this.packManager.getStatus());
      },
    };
  }

  // ---------------------------------------------------------------------------
  // window.__KRUNKED_QA__ (Strictly Read-Only Hive QA State Bridge)
  // ---------------------------------------------------------------------------

  private createQaBridge(): QaBridge {
    const getState = (): QaStateSnapshot => {
      const screen = this.ui.getScreen();
      const world = this.world;
      const st = world?.state ?? null;
      const p1 = st
        ? (st.karts.find((k) => k.isHuman && k.humanIndex === 0) ?? st.karts[0] ?? null)
        : null;
      const maxLaps = st?.laps ?? 0;
      const lap = st && p1 ? Math.min(maxLaps, p1.lap + 1) : 0;
      const trickPhase: 'none' | 'window' | 'tricking' =
        !p1
          ? 'none'
          : p1.trickAnimTimer > 0
            ? 'tricking'
            : p1.trickWindowTimer > 0
              ? 'window'
              : 'none';

      const trickState = Object.freeze({
        phase: trickPhase,
        windowSec: p1 ? Math.round(p1.trickWindowTimer * 1000) / 1000 : 0,
        animSec: p1 ? Math.round(p1.trickAnimTimer * 1000) / 1000 : 0,
        landingBoostPending: Boolean(p1?.trickLandingBoostPending),
        trickCount: p1?.trickCount ?? 0,
      });

      const incomingThreat = p1?.incomingThreat
        ? Object.freeze({ ...p1.incomingThreat })
        : null;

      const pos = Object.freeze({
        x: p1 ? Math.round(p1.x * 100) / 100 : 0,
        y: p1 ? Math.round(p1.y * 100) / 100 : 0,
        z: p1 ? Math.round(p1.z * 100) / 100 : 0,
      });

      return Object.freeze({
        screen,
        mode: this.activeMode,
        era: world?.era ?? null,
        trackId: st?.trackId ?? null,
        lap,
        maxLaps,
        rank: p1?.rank ?? 0,
        speed: p1 ? Math.round(p1.forwardSpeed * 100) / 100 : 0,
        gear: p1 ? p1.gear + 1 : 0,
        driftTier: p1?.driftTier ?? 0,
        boostLife: p1 ? Math.round(p1.boostTimer * 1000) / 1000 : 0,
        trickState,
        incomingThreat,
        pos,
        hp: p1?.hp ?? 0,
        paused: screen === 'paused',
        simTick: st?.tick ?? 0,
        stateHash: st ? hashSimState(st) : '0000000000000000',
        fps: this.currentFps,
        targetFps: this.saveManager.getData().renderSettings.targetFps,
      });
    };

    return Object.freeze({ getState });
  }
}

// Keep unused imports guard-free for clarity (ARENAS / CUPS / MISSIONS validated at runtime)
void ARENAS;
void CUPS;
void MISSIONS;
