// ============================================================================
// KRUNKED KARTZ — F9 PLAYTEST & QA DEBUG DRAWER
// Starts hidden/collapsed so normal gameplay stays 100% clean.
// Live FPS/SimHz/Entity/Hash telemetry + instant warps, 11 powerups, speed class,
// mirror, split-screen, god mode, instant win, and deterministic +60 tick stepping.
// ============================================================================

import { icon } from './icons.js';
import {
  SPEED_CLASSES,
  type AssetPackMode,
  type BattleModeType,
  type GameMode,
  type KartStyle,
  type PowerupId,
  type SpeedClassId,
  type UiScreenId,
} from '../contracts/index.js';
import {
  ARENAS,
  MISSIONS,
  POWERUPS,
  TRACKS,
} from '../data/index.js';

export interface PlaytestTelemetry {
  fps: number;
  simHz: number;
  karts: number;
  projectiles: number;
  pickups: number;
  hash: string;
  packMode: AssetPackMode;
  mode: GameMode | null;
  screen: UiScreenId;
  speedClass: SpeedClassId;
  mirror: boolean;
  godMode: boolean;
  humanCount: number;
  /** Saved Kart Style preference (what the toggle shows). */
  kartStyle: KartStyle;
  /** Style actually on screen (Custom Pack forces 2D billboards). */
  effectiveKartStyle: KartStyle;
}

export interface PlaytestDrawerCallbacks {
  warpTrack: (trackId: string) => void;
  warpArena: (arenaId: string, battleMode: BattleModeType) => void;
  startMission: (missionId: string) => void;
  forcePowerup: (powerupId: PowerupId) => void;
  setSpeedClass: (speedClass: SpeedClassId) => void;
  setMirror: (mirror: boolean) => void;
  setSplitPlayers: (players: 1 | 2 | 3 | 4) => void;
  setGodMode: (enabled: boolean) => void;
  instantWin: () => void;
  step60Ticks: () => string;
  togglePackMode: () => Promise<void>;
  setKartStyle: (style: KartStyle) => void;
  spawnIncomingThreat?: () => void;
}

export class PlaytestDrawer {
  private readonly root: HTMLElement;
  private readonly statsEl: HTMLDivElement;
  private readonly trackSelect: HTMLSelectElement;
  private readonly arenaSelect: HTMLSelectElement;
  private readonly battleModeSelect: HTMLSelectElement;
  private readonly missionSelect: HTMLSelectElement;
  private readonly speedBtns: HTMLButtonElement[] = [];
  private readonly splitBtns: HTMLButtonElement[] = [];
  private readonly mirrorBtn: HTMLButtonElement;
  private readonly godBtn: HTMLButtonElement;
  private readonly packBtn: HTMLButtonElement;
  private readonly kartStyleBtns: HTMLButtonElement[] = [];
  private readonly kartStyleNoteEl: HTMLDivElement;
  private readonly stepOutEl: HTMLDivElement;

  private open = false;
  private godMode = false;
  private mirror = false;

  constructor(container: HTMLElement, private readonly cb: PlaytestDrawerCallbacks) {
    this.root = document.createElement('aside');
    this.root.className = 'kk-drawer';
    this.root.setAttribute('aria-label', 'Playtest Debug Drawer');
    this.root.setAttribute('aria-hidden', 'true');

    // Header
    const head = document.createElement('div');
    head.className = 'kk-drawer-head';
    head.innerHTML = `<span>${icon('bolt')} PLAYTEST DRAWER (F9)</span>`;
    const closeBtn = document.createElement('button');
    closeBtn.className = 'kk-btn kk-btn-sm';
    closeBtn.textContent = '×';
    closeBtn.onclick = () => this.setOpen(false);
    head.appendChild(closeBtn);
    this.root.appendChild(head);

    const body = document.createElement('div');
    body.className = 'kk-drawer-body';

    // 1. Telemetry
    this.statsEl = document.createElement('div');
    this.statsEl.className = 'kk-drawer-stats';
    body.appendChild(this.statsEl);

    // 1b. Live Kart Style hot-swap (3D Arcade rigs <-> 2D Retro 25-angle billboards)
    const styleSec = this.makeSection('KART STYLE (LIVE)');
    const styleRow = document.createElement('div');
    styleRow.className = 'kk-drawer-row';
    for (const opt of [
      { id: '3d', label: '3D ARCADE' },
      { id: '2d', label: '2D RETRO' },
    ] as const) {
      const b = document.createElement('button');
      b.className = 'kk-btn kk-btn-sm';
      b.textContent = opt.label;
      b.setAttribute('data-kart-style', opt.id);
      b.onclick = () => {
        this.cb.setKartStyle(opt.id);
        for (const other of this.kartStyleBtns) {
          other.classList.toggle('kk-btn-active', other === b);
        }
      };
      this.kartStyleBtns.push(b);
      styleRow.appendChild(b);
    }
    styleSec.appendChild(styleRow);
    this.kartStyleNoteEl = document.createElement('div');
    this.kartStyleNoteEl.style.fontFamily = 'var(--kk-font-mono)';
    this.kartStyleNoteEl.style.fontSize = '10px';
    this.kartStyleNoteEl.style.color = 'var(--kk-muted)';
    styleSec.appendChild(this.kartStyleNoteEl);
    body.appendChild(styleSec);

    // 2. Track Warp
    const trackSec = this.makeSection('TRACK / ERA WARP');
    const trackRow = document.createElement('div');
    trackRow.className = 'kk-drawer-row';
    this.trackSelect = document.createElement('select');
    this.trackSelect.className = 'kk-select';
    for (const tr of TRACKS) {
      const opt = document.createElement('option');
      opt.value = tr.id;
      opt.textContent = `[${tr.era.toUpperCase()}] ${tr.name}`;
      this.trackSelect.appendChild(opt);
    }
    const warpTrackBtn = document.createElement('button');
    warpTrackBtn.className = 'kk-btn kk-btn-sm kk-btn-primary';
    warpTrackBtn.textContent = 'WARP';
    warpTrackBtn.onclick = () => this.cb.warpTrack(this.trackSelect.value);
    trackRow.appendChild(this.trackSelect);
    trackRow.appendChild(warpTrackBtn);
    trackSec.appendChild(trackRow);
    body.appendChild(trackSec);

    // 3. Battle Arena + Mode Warp
    const arenaSec = this.makeSection('BATTLE ARENA WARP');
    const arenaRow1 = document.createElement('div');
    arenaRow1.className = 'kk-drawer-row';
    this.arenaSelect = document.createElement('select');
    this.arenaSelect.className = 'kk-select';
    for (const ar of ARENAS) {
      const opt = document.createElement('option');
      opt.value = ar.id;
      opt.textContent = ar.name;
      this.arenaSelect.appendChild(opt);
    }
    this.battleModeSelect = document.createElement('select');
    this.battleModeSelect.className = 'kk-select';
    for (const bm of [
      { id: 'elimination', label: 'Elimination' },
      { id: 'relic', label: 'Relic' },
      { id: 'gloveKO', label: 'Glove KO' },
    ] as const) {
      const opt = document.createElement('option');
      opt.value = bm.id;
      opt.textContent = bm.label;
      this.battleModeSelect.appendChild(opt);
    }
    const warpArenaBtn = document.createElement('button');
    warpArenaBtn.className = 'kk-btn kk-btn-sm kk-btn-cyan';
    warpArenaBtn.textContent = 'GO';
    warpArenaBtn.onclick = () =>
      this.cb.warpArena(
        this.arenaSelect.value,
        this.battleModeSelect.value as BattleModeType
      );
    arenaRow1.appendChild(this.arenaSelect);
    arenaRow1.appendChild(this.battleModeSelect);
    arenaRow1.appendChild(warpArenaBtn);
    arenaSec.appendChild(arenaRow1);
    body.appendChild(arenaSec);

    // 4. Mission Warp
    const missSec = this.makeSection('MISSION WARP');
    const missRow = document.createElement('div');
    missRow.className = 'kk-drawer-row';
    this.missionSelect = document.createElement('select');
    this.missionSelect.className = 'kk-select';
    for (const m of MISSIONS) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = `#${m.index + 1} ${m.title}`;
      this.missionSelect.appendChild(opt);
    }
    const warpMissBtn = document.createElement('button');
    warpMissBtn.className = 'kk-btn kk-btn-sm kk-btn-cyan';
    warpMissBtn.textContent = 'RUN';
    warpMissBtn.onclick = () => this.cb.startMission(this.missionSelect.value);
    missRow.appendChild(this.missionSelect);
    missRow.appendChild(warpMissBtn);
    missSec.appendChild(missRow);
    body.appendChild(missSec);

    // 5. Force Any of the 11 Powerups
    const pwrSec = this.makeSection('FORCE POWERUP (P1)');
    const pwrGrid = document.createElement('div');
    pwrGrid.className = 'kk-powerup-grid';
    for (const p of POWERUPS) {
      const b = document.createElement('button');
      b.className = 'kk-btn kk-btn-sm';
      b.textContent = p.shortName;
      b.title = `${p.name} (${p.id})`;
      b.onclick = () => this.cb.forcePowerup(p.id);
      pwrGrid.appendChild(b);
    }
    pwrSec.appendChild(pwrGrid);
    body.appendChild(pwrSec);

    // 6. Speed Class & Mirror
    const scSec = this.makeSection('SPEED CLASS & MIRROR');
    const scRow = document.createElement('div');
    scRow.className = 'kk-drawer-row';
    for (const sc of SPEED_CLASSES) {
      const b = document.createElement('button');
      b.className = 'kk-btn kk-btn-sm';
      b.textContent = sc.label;
      b.onclick = () => this.cb.setSpeedClass(sc.id);
      this.speedBtns.push(b);
      scRow.appendChild(b);
    }
    this.mirrorBtn = document.createElement('button');
    this.mirrorBtn.className = 'kk-btn kk-btn-sm';
    this.mirrorBtn.textContent = 'MIRROR';
    this.mirrorBtn.onclick = () => this.cb.setMirror(!this.mirror);
    scRow.appendChild(this.mirrorBtn);
    scSec.appendChild(scRow);
    body.appendChild(scSec);

    // 7. Split-Screen Quick Switch
    const spSec = this.makeSection('SPLIT-SCREEN VIEWPORTS');
    const spRow = document.createElement('div');
    spRow.className = 'kk-drawer-row';
    for (const n of [1, 2, 3, 4] as const) {
      const b = document.createElement('button');
      b.className = 'kk-btn kk-btn-sm';
      b.textContent = `${n}P`;
      b.onclick = () => this.cb.setSplitPlayers(n);
      this.splitBtns.push(b);
      spRow.appendChild(b);
    }
    spSec.appendChild(spRow);
    body.appendChild(spSec);

    // 8. Cheats, Deterministic Stepping & Pack Switch
    const qaSec = this.makeSection('QA & DETERMINISM');
    const qaRow = document.createElement('div');
    qaRow.className = 'kk-drawer-row';

    this.godBtn = document.createElement('button');
    this.godBtn.className = 'kk-btn kk-btn-sm';
    this.godBtn.textContent = 'GOD: OFF';
    this.godBtn.onclick = () => this.cb.setGodMode(!this.godMode);

    const winBtn = document.createElement('button');
    winBtn.className = 'kk-btn kk-btn-sm kk-btn-primary';
    winBtn.textContent = 'INSTANT WIN';
    winBtn.onclick = () => this.cb.instantWin();

    const stepBtn = document.createElement('button');
    stepBtn.className = 'kk-btn kk-btn-sm kk-btn-cyan';
    stepBtn.textContent = 'STEP +60 TICKS';
    stepBtn.onclick = () => {
      const hash = this.cb.step60Ticks();
      this.stepOutEl.textContent = `Stepped +60 → ${hash}`;
    };

    this.packBtn = document.createElement('button');
    this.packBtn.className = 'kk-btn kk-btn-sm';
    this.packBtn.textContent = 'PACK: BUILTIN';
    this.packBtn.onclick = () => {
      void this.cb.togglePackMode();
    };

    const threatBtn = document.createElement('button');
    threatBtn.className = 'kk-btn kk-btn-sm';
    threatBtn.textContent = 'TEST THREAT';
    threatBtn.title = 'Spawn an approaching homing Loconut behind Player 1';
    threatBtn.onclick = () => {
      this.cb.spawnIncomingThreat?.();
    };

    qaRow.appendChild(this.godBtn);
    qaRow.appendChild(winBtn);
    qaRow.appendChild(stepBtn);
    qaRow.appendChild(this.packBtn);
    qaRow.appendChild(threatBtn);

    this.stepOutEl = document.createElement('div');
    this.stepOutEl.style.fontFamily = 'var(--kk-font-mono)';
    this.stepOutEl.style.fontSize = '10px';
    this.stepOutEl.style.color = 'var(--kk-muted)';

    qaSec.appendChild(qaRow);
    qaSec.appendChild(this.stepOutEl);
    body.appendChild(qaSec);

    this.root.appendChild(body);
    container.appendChild(this.root);
  }

  isOpen(): boolean {
    return this.open;
  }

  setOpen(next: boolean): void {
    this.open = next;
    this.root.classList.toggle('is-open', next);
    this.root.setAttribute('aria-hidden', next ? 'false' : 'true');
    if (!next) {
      this.blurFocusedInside();
    }
  }

  private blurFocusedInside(): void {
    if (typeof document === 'undefined') return;
    const active = document.activeElement as HTMLElement | null;
    if (active && this.root.contains(active) && typeof active.blur === 'function') {
      active.blur();
    }
    const controls = this.root.querySelectorAll<HTMLElement>('select, input, button, textarea');
    for (let i = 0; i < controls.length; i++) {
      if (document.activeElement === controls[i]) {
        controls[i].blur();
      }
    }
  }

  toggle(): boolean {
    this.setOpen(!this.open);
    return this.open;
  }

  updateTelemetry(info: PlaytestTelemetry): void {
    if (!this.open) return;

    this.godMode = info.godMode;
    this.mirror = info.mirror;

    this.statsEl.innerHTML = `
      <div>FPS: <strong style="color:#38ff7a;">${info.fps}</strong></div>
      <div>SIM: <strong style="color:#00e5ff;">${info.simHz} Hz</strong></div>
      <div>KARTS: <strong>${info.karts}</strong></div>
      <div>PROJ/PKP: <strong>${info.projectiles}/${info.pickups}</strong></div>
      <div>PACK: <strong style="color:#ffd43b;">${info.packMode.toUpperCase()}</strong></div>
      <div>MODE: <strong>${info.mode ?? 'none'}</strong></div>
      <div style="grid-column:1 / -1;">HASH: <strong style="color:#ff94ec;">${info.hash}</strong></div>
    `;

    for (let i = 0; i < this.speedBtns.length; i++) {
      this.speedBtns[i].classList.toggle('kk-btn-active', info.speedClass === i);
    }
    for (let i = 0; i < this.splitBtns.length; i++) {
      this.splitBtns[i].classList.toggle('kk-btn-active', info.humanCount === i + 1);
    }
    this.mirrorBtn.classList.toggle('kk-btn-active', info.mirror);
    this.mirrorBtn.textContent = info.mirror ? 'MIRROR: ON' : 'MIRROR: OFF';
    this.godBtn.classList.toggle('kk-btn-active', info.godMode);
    this.godBtn.textContent = info.godMode ? 'GOD: ON' : 'GOD: OFF';
    this.packBtn.textContent = `PACK: ${info.packMode.toUpperCase()}`;
    for (const b of this.kartStyleBtns) {
      b.classList.toggle('kk-btn-active', b.getAttribute('data-kart-style') === info.kartStyle);
    }
    this.kartStyleNoteEl.textContent =
      info.effectiveKartStyle !== info.kartStyle
        ? 'Custom Pack active: rendering 25-angle pack billboards'
        : `Rendering: ${info.effectiveKartStyle === '3d' ? '3D Arcade rigs' : '2D Retro billboards'}`;
  }

  dispose(): void {
    this.root.remove();
  }

  private makeSection(title: string): HTMLDivElement {
    const sec = document.createElement('div');
    sec.className = 'kk-drawer-sec';
    const lbl = document.createElement('div');
    lbl.className = 'kk-drawer-sec-title';
    lbl.textContent = title;
    sec.appendChild(lbl);
    return sec;
  }
}
