// ============================================================================
// KRUNKED KARTZ — RESPONSIVE ARCADE RACING HUD (1P FULL + 2P/3P/4P SPLIT-SCREEN)
// Live roulette strip slicing from PackManager, countdown/banners/wrong-way,
// Battle & Mission gauges, rings + 6-chain, speedometer/gear, drift charge & minimap.
// ============================================================================

import {
  DRIFT_CONFIG,
  GOLDEN_BOOST_LIFE_SEC,
  MAX_LOCAL_PLAYERS,
  RING_CHAIN_POWERUP_THRESHOLD,
  SIM_DT,
  SPRITESHEET_CONFIG,
  type ArenaDef,
  type CharacterDef,
  type InputDeviceStatus,
  type InputFrame,
  type KartState,
  type PowerupId,
  type RenderSettings,
  type SimState,
  type TrackDef,
} from '../contracts/index.js';
import type { CompiledTrack } from '../contracts/splineMath.js';
import { getPowerupDef } from '../data/index.js';
import type { PackManager } from '../assets/packManager.js';
import { MinimapRenderer } from './minimap.js';
import { formatPromptGlyphs, renderGlyphHtml } from './gamepadNav.js';

export function formatRaceTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const centis = Math.floor((safe - Math.floor(safe)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

export function formatOrdinal(rank: number): { num: string; suffix: string } {
  const r = Math.max(1, Math.floor(rank));
  const suffix = r === 1 ? 'ST' : r === 2 ? 'ND' : r === 3 ? 'RD' : 'TH';
  return { num: String(r), suffix };
}

interface PaneRefs {
  root: HTMLDivElement;
  playerTag: HTMLDivElement;
  mirrorFrame: HTMLDivElement;
  itemBox: HTMLDivElement;
  itemCanvas: HTMLCanvasElement;
  itemCtx: CanvasRenderingContext2D | null;
  itemEmpty: HTMLSpanElement;
  itemName: HTMLDivElement;
  badgeTrail: HTMLSpanElement;
  badgeRear: HTMLSpanElement;
  subBar: HTMLDivElement;
  subBarFill: HTMLDivElement;
  orbitPips: HTMLDivElement;
  orbitPipEls: HTMLSpanElement[];
  countdown: HTMLDivElement;
  revMeter: HTMLDivElement;
  revFill: HTMLDivElement;
  wrongWay: HTMLDivElement;
  banner: HTMLDivElement;
  modeHud: HTMLDivElement;
  lapRow: HTMLDivElement;
  lapVal: HTMLSpanElement;
  timerVal: HTMLDivElement;
  ringVal: HTMLSpanElement;
  shroomVal: HTMLSpanElement;
  chainPipEls: HTMLSpanElement[];
  slipBadge: HTMLDivElement;
  posBox: HTMLDivElement;
  posNum: HTMLSpanElement;
  posOrd: HTMLSpanElement;
  posOf: HTMLSpanElement;
  speedNum: HTMLSpanElement;
  gearPill: HTMLSpanElement;
  driftLabel: HTMLSpanElement;
  driftFill: HTMLDivElement;
  koBanner: HTMLDivElement;
  // Dirty-tracking state to avoid DOM thrashing at 120 FPS
  lastDrawnItem: PowerupId | null;
  lastDrawnRevision: number;
  lastLapSeen: number;
  bannerTicksLeft: number;
  bannerText: string;
  bannerFinal: boolean;
  lastCountdownText: string;
  lastModeHtml: string;
}

export class HudManager {
  private readonly root: HTMLDivElement;
  private readonly grid: HTMLDivElement;
  private readonly minimapBox: HTMLDivElement;
  private readonly minimap: MinimapRenderer;
  private readonly controlHintEl: HTMLDivElement;
  private readonly panes: PaneRefs[] = [];
  private readonly spectatorPane: HTMLDivElement;
  private readonly packManager: PackManager;
  private readonly unsubscribePack: () => void;

  private packRevision = 0;
  private activeHumanCount = 1;
  private currentShroomQuota = 4;
  private visible = false;
  private touchOverlayActive = false;
  private lastHintKey = '';
  private lastInputStatus: InputDeviceStatus | null = null;
  private lastAutoAccelerate = false;

  constructor(container: HTMLElement, packManager: PackManager) {
    this.packManager = packManager;

    this.root = document.createElement('div');
    this.root.className = 'kk-hud-root';

    this.grid = document.createElement('div');
    this.grid.className = 'kk-hud-grid players-1';
    this.root.appendChild(this.grid);

    for (let i = 0; i < MAX_LOCAL_PLAYERS; i++) {
      const pane = this.createPane(i);
      this.panes.push(pane);
      this.grid.appendChild(pane.root);
    }

    this.spectatorPane = document.createElement('div');
    this.spectatorPane.className = 'kk-hud-pane';
    this.spectatorPane.style.display = 'none';
    this.spectatorPane.innerHTML = `<div class="kk-hud-player-tag" style="display:inline-flex;border-color:#ffd43b;color:#ffd43b;">LIVE LEADER CAM</div>`;
    this.grid.appendChild(this.spectatorPane);

    this.minimapBox = document.createElement('div');
    this.minimapBox.className = 'kk-minimap-box';
    this.minimap = new MinimapRenderer();
    this.minimapBox.appendChild(this.minimap.canvas);
    this.root.appendChild(this.minimapBox);

    this.controlHintEl = document.createElement('div');
    this.controlHintEl.className = 'kk-hud-control-hint';
    this.controlHintEl.style.position = 'absolute';
    this.controlHintEl.style.bottom = '12px';
    this.controlHintEl.style.left = '50%';
    this.controlHintEl.style.transform = 'translateX(-50%)';
    this.controlHintEl.style.display = 'none';
    this.controlHintEl.style.alignItems = 'center';
    this.controlHintEl.style.gap = '10px';
    this.controlHintEl.style.padding = '4px 12px';
    this.controlHintEl.style.borderRadius = '999px';
    this.controlHintEl.style.background = 'rgba(6, 10, 24, 0.72)';
    this.controlHintEl.style.border = '1px solid rgba(0, 229, 255, 0.28)';
    this.controlHintEl.style.fontSize = '11px';
    this.controlHintEl.style.fontWeight = '700';
    this.controlHintEl.style.color = 'rgba(235, 244, 255, 0.88)';
    this.controlHintEl.style.whiteSpace = 'nowrap';
    this.controlHintEl.style.pointerEvents = 'none';
    this.controlHintEl.style.zIndex = '13';
    this.root.appendChild(this.controlHintEl);

    container.appendChild(this.root);

    this.unsubscribePack = this.packManager.subscribe(() => {
      this.packRevision++;
    });
  }

  setVisible(show: boolean): void {
    this.visible = show;
    this.root.classList.toggle('is-visible', show);
    this.refreshControlHint();
  }

  setTouchOverlayActive(active: boolean): void {
    if (this.touchOverlayActive === active) return;
    this.touchOverlayActive = active;
    this.root.classList.toggle('is-touch-active', active);
    this.root.classList.toggle('has-touch-controls', active);
    this.refreshControlHint();
  }

  setInputStatus(status: InputDeviceStatus, autoAccelerate = false): void {
    this.lastInputStatus = status;
    this.lastAutoAccelerate = autoAccelerate;
    this.refreshControlHint();
  }

  private refreshControlHint(): void {
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 720;
    const shouldShow =
      this.visible &&
      !this.touchOverlayActive &&
      this.activeHumanCount === 1 &&
      winW >= 820 &&
      winH >= 500;

    if (!shouldShow) {
      if (this.controlHintEl.style.display !== 'none') {
        this.controlHintEl.style.display = 'none';
      }
      return;
    }

    const status = this.lastInputStatus;
    const device = status?.activeDevice ?? 'keyboard';
    const family = status?.activeGlyphFamily ?? 'generic';
    const key = `${device}:${family}:${this.lastAutoAccelerate ? 1 : 0}`;
    if (this.controlHintEl.style.display !== 'inline-flex') {
      this.controlHintEl.style.display = 'inline-flex';
    }
    if (this.lastHintKey === key) return;
    this.lastHintKey = key;

    const g = formatPromptGlyphs(family, device);
    const autoBadge = this.lastAutoAccelerate
      ? ` <span class="kk-pill" style="padding:1px 6px;font-size:9px;border-color:#38ff7a;color:#38ff7a;">AUTO-GAS</span>`
      : '';

    if (device === 'gamepad') {
      this.controlHintEl.innerHTML =
        `<span>${renderGlyphHtml(g.gas, g.glyphClass)} Gas</span>` +
        `<span>${renderGlyphHtml(g.drift, g.glyphClass)} Drift</span>` +
        `<span>${renderGlyphHtml(g.item, g.glyphClass)} Item</span>` +
        `<span>${renderGlyphHtml(g.cam, g.glyphClass)} Cam</span>` +
        `<span>${renderGlyphHtml(g.start, g.glyphClass)} Pause</span>` +
        autoBadge;
    } else if (device === 'touchpad') {
      this.controlHintEl.innerHTML =
        `<span>${renderGlyphHtml('SWIPE / DRAG', g.glyphClass)} Steer</span>` +
        `<span>${renderGlyphHtml(g.gas, g.glyphClass)} Gas</span>` +
        `<span>${renderGlyphHtml(g.drift, g.glyphClass)} Drift</span>` +
        `<span>${renderGlyphHtml(g.item, g.glyphClass)} Item</span>` +
        `<span>${renderGlyphHtml(g.back, g.glyphClass)} Pause</span>` +
        autoBadge;
    } else {
      this.controlHintEl.innerHTML =
        `<span>${renderGlyphHtml('WASD / ↑↓←→', g.glyphClass)} Drive</span>` +
        `<span>${renderGlyphHtml(g.drift, g.glyphClass)} Drift</span>` +
        `<span>${renderGlyphHtml(g.item, g.glyphClass)} Item</span>` +
        `<span>${renderGlyphHtml(g.cam, g.glyphClass)} Cam</span>` +
        `<span>${renderGlyphHtml(g.back, g.glyphClass)} Pause</span>` +
        autoBadge;
    }
  }

  configureTrack(track: TrackDef | null, compiled: CompiledTrack | null): void {
    this.currentShroomQuota = track?.goldenShroomQuota ?? 4;
    this.minimap.setTrack(compiled);
    this.resetTransientState();
  }

  configureArena(arena: ArenaDef | null): void {
    this.currentShroomQuota = 4;
    this.minimap.setArena(arena);
    this.resetTransientState();
  }

  resetTransientState(): void {
    for (const p of this.panes) {
      p.lastDrawnItem = null;
      p.lastDrawnRevision = -1;
      p.lastLapSeen = 0;
      p.bannerTicksLeft = 0;
      p.bannerText = '';
      p.bannerFinal = false;
      p.lastCountdownText = '';
      p.lastModeHtml = '';
    }
  }

  update(
    state: SimState,
    characters: Record<string, CharacterDef>,
    settings: RenderSettings,
    humanInputs: readonly InputFrame[]
  ): void {
    if (!this.visible) return;

    const humans = Math.max(1, Math.min(MAX_LOCAL_PLAYERS, state.humanCount || 1));
    if (humans !== this.activeHumanCount) {
      this.applyGridLayout(humans);
    }

    // Match karts to player panes
    for (let p = 0; p < humans; p++) {
      const kart =
        state.karts.find((k) => k.isHuman && k.humanIndex === p) ??
        state.karts[p] ??
        state.karts[0];
      if (!kart) continue;
      this.updatePane(this.panes[p], kart, state, settings, humanInputs[p], humans === 1);
    }

    // Minimap visibility & rendering
    const showMap = settings.showMinimap;
    this.minimapBox.style.display = showMap ? 'block' : 'none';
    if (showMap) {
      this.minimapBox.classList.toggle('is-split', humans > 1);
      this.minimap.render(state, characters, 0);
    }
  }

  dispose(): void {
    this.unsubscribePack();
    this.root.remove();
  }

  // ---------------------------------------------------------------------------
  // Private Helpers
  // ---------------------------------------------------------------------------

  private applyGridLayout(humans: number): void {
    this.activeHumanCount = humans;
    this.grid.className = `kk-hud-grid players-${humans}`;
    for (let i = 0; i < MAX_LOCAL_PLAYERS; i++) {
      this.panes[i].root.style.display = i < humans ? 'block' : 'none';
    }
    this.spectatorPane.style.display = humans === 3 ? 'block' : 'none';
    this.refreshControlHint();
  }

  private createPane(playerIndex: number): PaneRefs {
    const root = document.createElement('div');
    root.className = 'kk-hud-pane';
    root.style.display = playerIndex === 0 ? 'block' : 'none';

    const playerTag = document.createElement('div');
    playerTag.className = 'kk-hud-player-tag';
    playerTag.textContent = `P${playerIndex + 1}`;
    root.appendChild(playerTag);

    const mirrorFrame = document.createElement('div');
    mirrorFrame.className = 'kk-mirror-frame';
    root.appendChild(mirrorFrame);

    // Top-Left: Roulette Item Box
    const tl = document.createElement('div');
    tl.className = 'kk-hud-tl';

    const itemBox = document.createElement('div');
    itemBox.className = 'kk-item-box';

    const itemCanvas = document.createElement('canvas');
    itemCanvas.className = 'kk-item-canvas kk-pixel';
    itemCanvas.width = 32;
    itemCanvas.height = 32;
    itemCanvas.style.display = 'none';
    const itemCtx = itemCanvas.getContext('2d');

    const itemEmpty = document.createElement('span');
    itemEmpty.className = 'kk-item-empty';
    itemEmpty.textContent = '?';

    itemBox.appendChild(itemCanvas);
    itemBox.appendChild(itemEmpty);

    const itemName = document.createElement('div');
    itemName.className = 'kk-item-name';
    itemName.style.display = 'none';

    const badges = document.createElement('div');
    badges.className = 'kk-item-badges';
    const badgeTrail = document.createElement('span');
    badgeTrail.className = 'kk-badge-trail';
    badgeTrail.textContent = 'TRAIL';
    badgeTrail.style.display = 'none';
    const badgeRear = document.createElement('span');
    badgeRear.className = 'kk-badge-rear';
    badgeRear.textContent = 'REAR';
    badgeRear.style.display = 'none';
    badges.appendChild(badgeTrail);
    badges.appendChild(badgeRear);

    const subBar = document.createElement('div');
    subBar.className = 'kk-item-subbar';
    const subBarFill = document.createElement('div');
    subBarFill.className = 'kk-item-subbar-fill';
    subBar.appendChild(subBarFill);

    const orbitPips = document.createElement('div');
    orbitPips.className = 'kk-orbit-pips';
    const orbitPipEls: HTMLSpanElement[] = [];
    for (let i = 0; i < 3; i++) {
      const pip = document.createElement('span');
      pip.className = 'kk-orbit-pip';
      orbitPips.appendChild(pip);
      orbitPipEls.push(pip);
    }

    tl.appendChild(itemBox);
    tl.appendChild(itemName);
    tl.appendChild(badges);
    tl.appendChild(subBar);
    tl.appendChild(orbitPips);
    root.appendChild(tl);

    // Top-Center: Countdown, Rev Gauge, Wrong-Way, Lap Banner, Battle/Mission HUD
    const tc = document.createElement('div');
    tc.className = 'kk-hud-tc';

    const modeHud = document.createElement('div');
    modeHud.className = 'kk-mode-hud';

    const countdown = document.createElement('div');
    countdown.className = 'kk-countdown';

    const revMeter = document.createElement('div');
    revMeter.className = 'kk-rev-meter';
    revMeter.innerHTML = `<div class="kk-rev-label">START BOOST REV</div><div class="kk-rev-track"><div class="kk-rev-sweet"></div><div class="kk-rev-fill"></div></div>`;
    const revFill = revMeter.querySelector('.kk-rev-fill') as HTMLDivElement;

    const wrongWay = document.createElement('div');
    wrongWay.className = 'kk-wrong-way';
    wrongWay.textContent = 'WRONG WAY!';

    const banner = document.createElement('div');
    banner.className = 'kk-banner';

    tc.appendChild(modeHud);
    tc.appendChild(countdown);
    tc.appendChild(revMeter);
    tc.appendChild(wrongWay);
    tc.appendChild(banner);
    root.appendChild(tc);

    // Top-Right: Telemetry
    const tr = document.createElement('div');
    tr.className = 'kk-hud-tr';
    const card = document.createElement('div');
    card.className = 'kk-telemetry-card';

    const lapRow = document.createElement('div');
    lapRow.className = 'kk-lap-row';
    const lapLabel = document.createElement('span');
    lapLabel.className = 'kk-lap-label';
    lapLabel.textContent = 'LAP';
    const lapVal = document.createElement('span');
    lapVal.className = 'kk-lap-val';
    lapVal.textContent = '1 / 3';
    lapRow.appendChild(lapLabel);
    lapRow.appendChild(lapVal);

    const timerVal = document.createElement('div');
    timerVal.className = 'kk-timer-val';
    timerVal.textContent = '00:00.00';

    const collectRow = document.createElement('div');
    collectRow.className = 'kk-collect-row';
    const ringStat = document.createElement('span');
    ringStat.className = 'kk-ring-stat';
    ringStat.innerHTML = `<span>◎</span><span class="kk-ring-num">0</span>`;
    const ringVal = ringStat.querySelector('.kk-ring-num') as HTMLSpanElement;

    const shroomStat = document.createElement('span');
    shroomStat.className = 'kk-shroom-stat';
    shroomStat.innerHTML = `<span>★</span><span class="kk-shroom-num">0/4</span>`;
    const shroomVal = shroomStat.querySelector('.kk-shroom-num') as HTMLSpanElement;

    collectRow.appendChild(ringStat);
    collectRow.appendChild(shroomStat);

    const chainPips = document.createElement('div');
    chainPips.className = 'kk-chain-pips';
    const chainPipEls: HTMLSpanElement[] = [];
    for (let i = 0; i < RING_CHAIN_POWERUP_THRESHOLD; i++) {
      const pip = document.createElement('span');
      pip.className = 'kk-chain-pip';
      chainPips.appendChild(pip);
      chainPipEls.push(pip);
    }

    card.appendChild(lapRow);
    card.appendChild(timerVal);
    card.appendChild(collectRow);
    card.appendChild(chainPips);
    tr.appendChild(card);
    root.appendChild(tr);

    // Bottom-Right: Position, Speedometer, Gear, Drift Charge, Slipstream
    const br = document.createElement('div');
    br.className = 'kk-hud-br';

    const slipBadge = document.createElement('div');
    slipBadge.className = 'kk-slipstream-badge';
    slipBadge.textContent = 'SLIPSTREAM BOOST';

    const row = document.createElement('div');
    row.className = 'kk-pos-speed-row';

    const posBox = document.createElement('div');
    posBox.className = 'kk-pos-box rank-1';
    const posNum = document.createElement('span');
    posNum.className = 'kk-pos-num';
    posNum.textContent = '1';
    const posOrd = document.createElement('span');
    posOrd.className = 'kk-pos-ord';
    posOrd.textContent = 'ST';
    const posOf = document.createElement('span');
    posOf.className = 'kk-pos-of';
    posOf.textContent = '/8';
    posBox.appendChild(posNum);
    posBox.appendChild(posOrd);
    posBox.appendChild(posOf);

    const speedCard = document.createElement('div');
    speedCard.className = 'kk-speed-card';

    const speedTop = document.createElement('div');
    speedTop.className = 'kk-speed-top';
    const speedLeft = document.createElement('div');
    const speedNum = document.createElement('span');
    speedNum.className = 'kk-speed-num';
    speedNum.textContent = '0';
    const speedUnit = document.createElement('span');
    speedUnit.className = 'kk-speed-unit';
    speedUnit.textContent = 'KM/H';
    speedLeft.appendChild(speedNum);
    speedLeft.appendChild(speedUnit);

    const gearPill = document.createElement('span');
    gearPill.className = 'kk-gear-pill';
    gearPill.textContent = 'G1';

    speedTop.appendChild(speedLeft);
    speedTop.appendChild(gearPill);

    const driftWrap = document.createElement('div');
    driftWrap.className = 'kk-drift-wrap';
    const driftHead = document.createElement('div');
    driftHead.className = 'kk-drift-head';
    const driftTxt = document.createElement('span');
    driftTxt.textContent = 'DRIFT';
    const driftLabel = document.createElement('span');
    driftLabel.textContent = '';
    driftHead.appendChild(driftTxt);
    driftHead.appendChild(driftLabel);

    const driftTrack = document.createElement('div');
    driftTrack.className = 'kk-drift-track';
    const driftFill = document.createElement('div');
    driftFill.className = 'kk-drift-fill';
    driftTrack.appendChild(driftFill);

    driftWrap.appendChild(driftHead);
    driftWrap.appendChild(driftTrack);

    speedCard.appendChild(speedTop);
    speedCard.appendChild(driftWrap);

    row.appendChild(posBox);
    row.appendChild(speedCard);
    br.appendChild(slipBadge);
    br.appendChild(row);
    root.appendChild(br);

    const koBanner = document.createElement('div');
    koBanner.className = 'kk-ko-banner';
    koBanner.textContent = 'ELIMINATED!';
    root.appendChild(koBanner);

    return {
      root,
      playerTag,
      mirrorFrame,
      itemBox,
      itemCanvas,
      itemCtx,
      itemEmpty,
      itemName,
      badgeTrail,
      badgeRear,
      subBar,
      subBarFill,
      orbitPips,
      orbitPipEls,
      countdown,
      revMeter,
      revFill,
      wrongWay,
      banner,
      modeHud,
      lapRow,
      lapVal,
      timerVal,
      ringVal,
      shroomVal,
      chainPipEls,
      slipBadge,
      posBox,
      posNum,
      posOrd,
      posOf,
      speedNum,
      gearPill,
      driftLabel,
      driftFill,
      koBanner,
      lastDrawnItem: null,
      lastDrawnRevision: -1,
      lastLapSeen: 0,
      bannerTicksLeft: 0,
      bannerText: '',
      bannerFinal: false,
      lastCountdownText: '',
      lastModeHtml: '',
    };
  }

  private drawRouletteIcon(pane: PaneRefs, itemId: PowerupId | null): void {
    if (!itemId) {
      pane.itemCanvas.style.display = 'none';
      pane.itemEmpty.style.display = 'inline';
      pane.lastDrawnItem = null;
      return;
    }

    pane.itemCanvas.style.display = 'block';
    pane.itemEmpty.style.display = 'none';

    if (pane.lastDrawnItem === itemId && pane.lastDrawnRevision === this.packRevision) {
      return;
    }
    pane.lastDrawnItem = itemId;
    pane.lastDrawnRevision = this.packRevision;

    const ctx = pane.itemCtx;
    if (!ctx) return;

    const strip = this.packManager.getSpriteCanvasOrImage('hud/roulette-strip');
    const def = getPowerupDef(itemId);
    const idx = Math.max(0, Math.min(SPRITESHEET_CONFIG.rouletteItemCount - 1, def.stripIndex));

    ctx.clearRect(0, 0, 32, 32);
    ctx.imageSmoothingEnabled = false;

    if (strip) {
      const sw =
        strip instanceof HTMLCanvasElement ? strip.width : strip.naturalWidth || strip.width;
      const sh =
        strip instanceof HTMLCanvasElement ? strip.height : strip.naturalHeight || strip.height;
      const cellW = Math.max(1, Math.floor(sw / SPRITESHEET_CONFIG.rouletteItemCount));
      ctx.drawImage(strip, idx * cellW, 0, cellW, sh, 0, 0, 32, 32);
    }
  }

  private updatePane(
    pane: PaneRefs,
    kart: KartState,
    state: SimState,
    settings: RenderSettings,
    input: InputFrame | undefined,
    isSinglePlayer: boolean
  ): void {
    // 1. Rear-View Mirror bezel (1P only)
    const showMirror = isSinglePlayer && settings.showRearMirror && !input?.lookBack;
    pane.mirrorFrame.style.display = showMirror ? 'block' : 'none';

    // 2. Roulette Item Box
    const isSpinning = kart.rouletteTimer > 0;
    const shownItem: PowerupId | null = isSpinning
      ? kart.rouletteDisplayItem
      : kart.trailingItem ?? kart.heldItem;

    this.drawRouletteIcon(pane, shownItem);
    pane.itemBox.classList.toggle('is-spinning', isSpinning);
    pane.itemBox.classList.toggle('is-golden', kart.goldenTimer > 0);
    pane.itemBox.classList.toggle('is-shield', kart.shieldActive);

    if (shownItem && !isSpinning) {
      const def = getPowerupDef(shownItem);
      pane.itemName.textContent = def.shortName;
      pane.itemName.style.display = 'block';
    } else if (isSpinning) {
      pane.itemName.textContent = 'ROLLING...';
      pane.itemName.style.display = 'block';
    } else if (kart.tomatoAmmoTimer > 0) {
      pane.itemName.textContent = 'TOMATO!';
      pane.itemName.style.display = 'block';
    } else if (kart.orbitMelons > 0) {
      pane.itemName.textContent = `3x MELON (${kart.orbitMelons})`;
      pane.itemName.style.display = 'block';
    } else if (kart.goldenTimer > 0) {
      pane.itemName.textContent = 'GOLDEN!';
      pane.itemName.style.display = 'block';
    } else {
      pane.itemName.style.display = 'none';
    }

    pane.badgeTrail.style.display = kart.trailingItem ? 'inline-block' : 'none';
    pane.badgeRear.style.display = input?.aimBackward ? 'inline-block' : 'none';

    // Sub-bar: Tomato ammo OR Golden overdrive timer
    if (kart.tomatoAmmoTimer > 0) {
      pane.subBar.style.display = 'block';
      pane.subBarFill.style.width = `${Math.min(100, (kart.tomatoAmmoTimer / 4.0) * 100)}%`;
      pane.subBarFill.style.background = 'linear-gradient(90deg, #ff3b5c, #ff8c24)';
    } else if (kart.goldenTimer > 0) {
      pane.subBar.style.display = 'block';
      pane.subBarFill.style.width = `${Math.min(100, (kart.goldenTimer / GOLDEN_BOOST_LIFE_SEC) * 100)}%`;
      pane.subBarFill.style.background = 'linear-gradient(90deg, #ffd43b, #fff5a8)';
    } else {
      pane.subBar.style.display = 'none';
    }

    // Orbit Melon pips
    pane.orbitPips.style.display = kart.orbitMelons > 0 ? 'flex' : 'none';
    for (let i = 0; i < 3; i++) {
      pane.orbitPipEls[i].style.opacity = i < kart.orbitMelons ? '1' : '0.18';
    }

    // 3. Countdown & Start-Rev Gauge
    let cdText = '';
    let cdIsGo = false;
    if (state.phase === 'countdown') {
      const val = Math.ceil(state.countdownTicks / 60);
      cdText = String(Math.max(1, Math.min(3, val)));
      pane.revMeter.style.display = 'block';
      const revPct = Math.max(0, Math.min(100, (kart.startRevCharge / 1.45) * 100));
      pane.revFill.style.width = `${revPct}%`;
    } else {
      pane.revMeter.style.display = 'none';
      if (state.phase === 'racing' && state.raceTicks <= 52) {
        cdText = 'GO!';
        cdIsGo = true;
      }
    }

    if (cdText) {
      pane.countdown.style.display = 'block';
      pane.countdown.classList.toggle('is-go', cdIsGo);
      if (pane.lastCountdownText !== cdText) {
        pane.lastCountdownText = cdText;
        pane.countdown.textContent = cdText;
        // Retrigger crisp pop animation
        pane.countdown.style.animation = 'none';
        void pane.countdown.offsetWidth;
        pane.countdown.style.animation = '';
      }
    } else {
      pane.countdown.style.display = 'none';
      pane.lastCountdownText = '';
    }

    // 4. Wrong-Way Alert & Lap / Final Lap Banner
    pane.wrongWay.style.display = kart.wrongWay ? 'block' : 'none';

    const isLapMode = state.mode !== 'battle' && (state.mode !== 'mission' || state.missionType === 'race');
    if (isLapMode && state.phase === 'racing' && kart.lap > pane.lastLapSeen) {
      pane.lastLapSeen = kart.lap;
      if (kart.lap < state.laps) {
        const displayLap = kart.lap + 1;
        const isFinal = displayLap === state.laps && state.laps > 1;
        pane.bannerText = isFinal ? 'FINAL LAP!' : `LAP ${displayLap} / ${state.laps}`;
        pane.bannerFinal = isFinal;
        pane.bannerTicksLeft = 115;
      } else if (kart.finished) {
        pane.bannerText = 'FINISH!';
        pane.bannerFinal = false;
        pane.bannerTicksLeft = 140;
      }
    }

    if (pane.bannerTicksLeft > 0) {
      pane.bannerTicksLeft--;
      pane.banner.style.display = 'block';
      pane.banner.textContent = pane.bannerText;
      pane.banner.classList.toggle('is-final', pane.bannerFinal);
    } else {
      pane.banner.style.display = 'none';
    }

    // 5. Battle / Mission Mode HUD strip
    this.updateModeStrip(pane, kart, state);

    // 6. Top-Right Telemetry (Lap, Race Timer, Rings, 6-Chain, Shrooms)
    pane.lapRow.style.display = isLapMode ? 'flex' : 'none';
    if (isLapMode) {
      const shownLap = Math.min(state.laps, kart.lap + 1);
      pane.lapVal.textContent = `${shownLap} / ${state.laps}`;
    }
    pane.timerVal.textContent = formatRaceTime(state.raceTicks * SIM_DT);
    pane.ringVal.textContent = String(kart.rings);
    pane.shroomVal.textContent = `${kart.goldenShrooms}/${this.currentShroomQuota}`;

    const chainLit = kart.ringChain % RING_CHAIN_POWERUP_THRESHOLD;
    for (let i = 0; i < pane.chainPipEls.length; i++) {
      pane.chainPipEls[i].classList.toggle('is-lit', i < chainLit);
    }

    // 7. Bottom-Right Position, Speedometer, Gear, Drift Charge, Slipstream
    const showRank = state.mode !== 'timeTrial' && (state.mode !== 'mission' || state.missionType === 'race');
    pane.posBox.style.display = showRank ? 'flex' : 'none';
    if (showRank) {
      const ord = formatOrdinal(kart.rank);
      pane.posNum.textContent = ord.num;
      pane.posOrd.textContent = ord.suffix;
      pane.posOf.textContent = `/${state.karts.length}`;
      const rankClass =
        kart.rank === 1
          ? 'rank-1'
          : kart.rank === 2
            ? 'rank-2'
            : kart.rank === 3
              ? 'rank-3'
              : 'rank-other';
      pane.posBox.className = `kk-pos-box ${rankClass}`;
    }

    const kmh = Math.round(Math.abs(kart.forwardSpeed) * 3.6);
    pane.speedNum.textContent = String(kmh);
    pane.gearPill.textContent = `G${Math.max(1, Math.min(8, kart.gear + 1))}`;

    const driftPct = Math.max(0, Math.min(100, (kart.driftChargeSec / DRIFT_CONFIG.chargeGoalSec) * 100));
    pane.driftFill.style.width = `${driftPct}%`;
    pane.driftFill.className = `kk-drift-fill${kart.driftTier > 0 ? ` tier-${kart.driftTier}` : ''}`;
    pane.driftLabel.textContent =
      kart.driftTier === 3
        ? 'MAX!'
        : kart.driftTier === 2
          ? 'SUPER'
          : kart.driftTier === 1
            ? 'MINI'
            : '';

    const slipOn = kart.slipstreamActive || kart.slipstreamTimer >= 0.5;
    pane.slipBadge.style.display = slipOn ? 'block' : 'none';
    if (slipOn) {
      pane.slipBadge.textContent = kart.slipstreamActive ? 'SLIPSTREAM BOOST!' : 'DRAFTING...';
    }

    // Eliminated overlay in Battle Elimination
    pane.koBanner.style.display =
      state.mode === 'battle' && kart.battleEliminated ? 'flex' : 'none';
  }

  private updateModeStrip(pane: PaneRefs, kart: KartState, state: SimState): void {
    let html = '';

    if (state.mode === 'battle') {
      if (state.battleMode === 'elimination') {
        let balloons = '';
        for (let i = 0; i < kart.maxHp; i++) {
          balloons += `<span class="kk-balloon${i >= kart.hp ? ' is-lost' : ''}"></span>`;
        }
        const aliveCount = state.karts.filter((k) => k.alive && !k.battleEliminated).length;
        html = `<div class="kk-battle-balloons">${balloons}</div><span style="font-size:12px;font-weight:900;color:#ffd43b;">ALIVE ${aliveCount}/${state.karts.length}</span>`;
      } else if (state.battleMode === 'relic') {
        const pct = Math.min(100, Math.round((kart.battleScore / 60) * 100));
        const holder = state.karts.find((k) => k.hasRelic);
        const crown = kart.hasRelic
          ? `<span style="color:#ffd43b;font-weight:900;">👑 HOLDING RELIC!</span>`
          : `<span style="color:#9eb0d6;font-weight:800;">RELIC: ${holder ? holder.displayName : 'FREE'}</span>`;
        html = `<div class="kk-meter-wrap"><div class="kk-meter-head">${crown}<span>${kart.battleScore}/60</span></div><div class="kk-meter-bar"><div class="kk-meter-fill" style="width:${pct}%;background:linear-gradient(90deg,#ffd43b,#ff8c24);"></div></div></div>`;
      } else if (state.battleMode === 'gloveKO') {
        const energyPct = Math.max(0, Math.min(100, Math.round(kart.gloveEnergy)));
        html = `<div class="kk-meter-wrap"><div class="kk-meter-head"><span style="color:#00e5ff;">GLOVE KO: ${kart.battleScore}</span><span>PWR ${energyPct}%</span></div><div class="kk-meter-bar"><div class="kk-meter-fill" style="width:${energyPct}%;background:linear-gradient(90deg,#ff2bd6,#00e5ff);"></div></div></div>`;
      }
    } else if (state.mode === 'mission') {
      const timeLeft = Math.max(0, state.missionTimeLeftTicks * SIM_DT);
      const urgent = timeLeft <= 10;
      const pct =
        state.missionTarget > 0
          ? Math.min(100, Math.round((state.missionProgress / state.missionTarget) * 100))
          : 0;
      const bossHtml =
        state.bossMaxHp > 0
          ? `<div style="margin-left:8px;color:#ff3b5c;font-weight:900;">BOSS ${state.bossHp}/${state.bossMaxHp}</div>`
          : '';
      html = `<div class="kk-meter-wrap"><div class="kk-meter-head"><span>GOAL ${state.missionProgress}/${state.missionTarget}</span><span style="color:${urgent ? '#ff3b5c' : '#ffd43b'};font-family:var(--kk-font-mono);">${formatRaceTime(timeLeft)}</span></div><div class="kk-meter-bar"><div class="kk-meter-fill" style="width:${pct}%;background:linear-gradient(90deg,#38ff7a,#ffd43b);"></div></div></div>${bossHtml}`;
    }

    if (!html) {
      pane.modeHud.classList.remove('is-visible');
      pane.lastModeHtml = '';
      return;
    }

    pane.modeHud.classList.add('is-visible');
    if (pane.lastModeHtml !== html) {
      pane.lastModeHtml = html;
      pane.modeHud.innerHTML = html;
    }
  }
}
