// ============================================================================
// KRUNKED KARTZ — INPUT MANAGER
// Rebindable P1 Keyboard + 1P Ergonomic Aliases + Local 2P-4P Keyboard
// + Full Standard Gamepad API (Players 1-4) + One-Shot Edge Actions.
// ============================================================================

import {
  DEFAULT_KEY_BINDINGS,
  MAX_LOCAL_PLAYERS,
  createEmptyInput,
  type InputFrame,
  type KeyBindings,
} from '../contracts/index.js';

export interface EdgeActions {
  pause: boolean;
  cameraToggle: boolean;
  playtestToggle: boolean;
}

interface PlayerKeyMap {
  accelerate: readonly string[];
  brake: readonly string[];
  steerLeft: readonly string[];
  steerRight: readonly string[];
  hopDrift: readonly string[];
  useItem: readonly string[];
  aimBackward: readonly string[];
  lookBack: readonly string[];
}

const P2_KEYMAP: PlayerKeyMap = {
  accelerate: ['ArrowUp'],
  brake: ['ArrowDown'],
  steerLeft: ['ArrowLeft'],
  steerRight: ['ArrowRight'],
  hopDrift: ['ShiftRight', 'NumpadDecimal'],
  useItem: ['Slash', 'Numpad0', 'Period'],
  aimBackward: ['ControlRight', 'Comma'],
  lookBack: ['Backslash', 'NumpadEnter'],
};

const P3_KEYMAP: PlayerKeyMap = {
  accelerate: ['KeyI'],
  brake: ['KeyK'],
  steerLeft: ['KeyJ'],
  steerRight: ['KeyL'],
  hopDrift: ['KeyN', 'KeyM'],
  useItem: ['KeyO', 'KeyU'],
  aimBackward: ['KeyH'],
  lookBack: ['KeyY'],
};

const P4_KEYMAP: PlayerKeyMap = {
  accelerate: ['Numpad8'],
  brake: ['Numpad5'],
  steerLeft: ['Numpad4'],
  steerRight: ['Numpad6'],
  hopDrift: ['NumpadAdd', 'Numpad2'],
  useItem: ['Numpad9', 'Numpad7'],
  aimBackward: ['Numpad1'],
  lookBack: ['Numpad3'],
};

const GAME_PREVENT_CODES = new Set<string>([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Tab',
]);

const STICK_DEADZONE = 0.18;

export function formatKeyCodeLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `NUM ${code.slice(6)}`;
  switch (code) {
    case 'Space':
      return 'SPACE';
    case 'ArrowUp':
      return 'UP';
    case 'ArrowDown':
      return 'DOWN';
    case 'ArrowLeft':
      return 'LEFT';
    case 'ArrowRight':
      return 'RIGHT';
    case 'ShiftLeft':
      return 'L-SHIFT';
    case 'ShiftRight':
      return 'R-SHIFT';
    case 'ControlLeft':
      return 'L-CTRL';
    case 'ControlRight':
      return 'R-CTRL';
    case 'Escape':
      return 'ESC';
    case 'Tab':
      return 'TAB';
    case 'Enter':
      return 'ENTER';
    case 'Slash':
      return '/';
    case 'Backslash':
      return '\\';
    case 'Period':
      return '.';
    case 'Comma':
      return ',';
    default:
      return code.toUpperCase();
  }
}

export class InputManager {
  private bindings: KeyBindings;
  private readonly keysDown = new Set<string>();
  private mouseLeftDown = false;
  private mouseRightDown = false;

  private captureMode = false;
  private racingMode = false;
  private keyCaptureCallback: ((code: string) => void) | null = null;

  // Edge latches consumed once per simulation/frame cycle
  private pendingPause = false;
  private pendingCameraToggle = false;
  private pendingPlaytestToggle = false;

  // Per-player previous button states + sub-tick tap latches (prevents dropped quick taps!)
  private readonly prevUseItemHeld: boolean[] = [false, false, false, false];
  private readonly pendingUseItemTap: boolean[] = [false, false, false, false];
  private readonly pendingHopTap: boolean[] = [false, false, false, false];
  private readonly prevGamepadPause: boolean[] = [false, false, false, false];
  private readonly prevGamepadCam: boolean[] = [false, false, false, false];

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onMouseDownBound: (e: MouseEvent) => void;
  private readonly onMouseUpBound: (e: MouseEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(initialBindings: KeyBindings = DEFAULT_KEY_BINDINGS) {
    this.bindings = { ...initialBindings };

    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onMouseDownBound = (e) => this.handleMouseDown(e);
    this.onMouseUpBound = (e) => this.handleMouseUp(e);
    this.onContextMenuBound = (e) => {
      if (this.racingMode) e.preventDefault();
    };
    this.onBlurBound = () => this.clearAllHeld();

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDownBound, { passive: false });
      window.addEventListener('keyup', this.onKeyUpBound);
      window.addEventListener('mousedown', this.onMouseDownBound);
      window.addEventListener('mouseup', this.onMouseUpBound);
      window.addEventListener('contextmenu', this.onContextMenuBound);
      window.addEventListener('blur', this.onBlurBound);
    }
  }

  setKeyBindings(bindings: KeyBindings): void {
    this.bindings = { ...bindings };
  }

  getKeyBindings(): KeyBindings {
    return { ...this.bindings };
  }

  setRacingMode(isRacing: boolean): void {
    this.racingMode = isRacing;
    if (!isRacing) {
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
    }
  }

  startKeyCapture(callback: (code: string) => void): void {
    this.captureMode = true;
    this.keyCaptureCallback = callback;
    this.clearAllHeld();
  }

  cancelKeyCapture(): void {
    this.captureMode = false;
    this.keyCaptureCallback = null;
  }

  clearAllHeld(): void {
    this.keysDown.clear();
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
  }

  consumeEdgeActions(): EdgeActions {
    this.pollGamepadMetaEdges();
    const out: EdgeActions = {
      pause: this.pendingPause,
      cameraToggle: this.pendingCameraToggle,
      playtestToggle: this.pendingPlaytestToggle,
    };
    this.pendingPause = false;
    this.pendingCameraToggle = false;
    this.pendingPlaytestToggle = false;
    return out;
  }

  /**
   * Polls live InputFrames for local human players (1..4).
   * Call once per fixed 60 Hz sim tick.
   */
  pollInputs(humanCount: number): InputFrame[] {
    const count = Math.max(0, Math.min(MAX_LOCAL_PLAYERS, humanCount));
    const frames: InputFrame[] = new Array(count);
    const pads = this.getConnectedGamepads();

    for (let p = 0; p < count; p++) {
      if (this.captureMode) {
        frames[p] = createEmptyInput();
        this.prevUseItemHeld[p] = false;
        continue;
      }

      const kb = this.pollKeyboardForPlayer(p, count);
      const pad = count === 1 ? this.pollAnyGamepad(pads) : this.pollGamepad(pads[p] ?? null);

      const steer = Math.max(-1, Math.min(1, kb.steer + pad.steer));
      const throttle = Math.max(kb.throttle, pad.throttle);
      const brake = Math.max(kb.brake, pad.brake);
      const hopTap = this.pendingHopTap[p];
      this.pendingHopTap[p] = false;
      const hopDrift = kb.hopDrift || pad.hopDrift || hopTap;
      const itemTap = this.pendingUseItemTap[p];
      this.pendingUseItemTap[p] = false;
      const useItemHeld = kb.useItemHeld || pad.useItemHeld || itemTap;
      const useItem = (useItemHeld && !this.prevUseItemHeld[p]) || itemTap;
      this.prevUseItemHeld[p] = kb.useItemHeld || pad.useItemHeld;

      frames[p] = {
        steer,
        throttle,
        brake,
        hopDrift,
        useItem,
        useItemHeld,
        aimBackward: kb.aimBackward || pad.aimBackward,
        lookBack: kb.lookBack || pad.lookBack,
        cameraToggle: false,
      };
    }

    return frames;
  }

  dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDownBound);
      window.removeEventListener('keyup', this.onKeyUpBound);
      window.removeEventListener('mousedown', this.onMouseDownBound);
      window.removeEventListener('mouseup', this.onMouseUpBound);
      window.removeEventListener('contextmenu', this.onContextMenuBound);
      window.removeEventListener('blur', this.onBlurBound);
    }
    this.clearAllHeld();
  }

  // ---------------------------------------------------------------------------
  // DOM Event Handlers
  // ---------------------------------------------------------------------------

  private handleKeyDown(e: KeyboardEvent): void {
    const code = e.code;
    if (!code) return;

    if (this.captureMode && this.keyCaptureCallback) {
      e.preventDefault();
      e.stopPropagation();
      const cb = this.keyCaptureCallback;
      this.captureMode = false;
      this.keyCaptureCallback = null;
      cb(code);
      return;
    }

    // Ignore typing inside form inputs / selects unless it's Escape or F9
    const target = e.target as HTMLElement | null;
    const isFormControl =
      target !== null &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA');

    if (code === 'F9') {
      e.preventDefault();
      if (!e.repeat) {
        this.pendingPlaytestToggle = true;
      }
      return;
    }

    if (isFormControl && code !== 'Escape') {
      return;
    }

    if (this.racingMode && (GAME_PREVENT_CODES.has(code) || code === this.bindings.lookBack)) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (code === this.bindings.pause || code === 'Escape') {
        this.pendingPause = true;
      }
      if (code === this.bindings.cameraToggle) {
        this.pendingCameraToggle = true;
      }
      // Sub-tick action latches so quick key taps between 60 Hz steps NEVER drop!
      if (
        code === this.bindings.useItem ||
        code === 'KeyJ' ||
        code === 'Enter' ||
        code === 'KeyX'
      ) {
        this.pendingUseItemTap[0] = true;
      }
      if (
        code === this.bindings.hopDrift ||
        code === 'ShiftLeft' ||
        code === 'ShiftRight' ||
        code === 'KeyZ'
      ) {
        this.pendingHopTap[0] = true;
      }
      if (P2_KEYMAP.useItem.includes(code)) this.pendingUseItemTap[1] = true;
      if (P2_KEYMAP.hopDrift.includes(code)) this.pendingHopTap[1] = true;
      if (P3_KEYMAP.useItem.includes(code)) this.pendingUseItemTap[2] = true;
      if (P3_KEYMAP.hopDrift.includes(code)) this.pendingHopTap[2] = true;
      if (P4_KEYMAP.useItem.includes(code)) this.pendingUseItemTap[3] = true;
      if (P4_KEYMAP.hopDrift.includes(code)) this.pendingHopTap[3] = true;
    }

    this.keysDown.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    if (e.code) {
      this.keysDown.delete(e.code);
    }
  }

  private handleMouseDown(e: MouseEvent): void {
    if (!this.racingMode || this.captureMode) return;
    // Ignore clicks on interactive HUD / drawer buttons
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, input, select, .kk-drawer, .kk-menu-overlay')) {
      return;
    }
    if (e.button === 0) {
      this.mouseLeftDown = true;
      this.pendingUseItemTap[0] = true;
    }
    if (e.button === 2) {
      this.mouseRightDown = true;
      this.pendingHopTap[0] = true;
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 0) this.mouseLeftDown = false;
    if (e.button === 2) this.mouseRightDown = false;
  }

  // ---------------------------------------------------------------------------
  // Keyboard Polling
  // ---------------------------------------------------------------------------

  private anyKeyDown(codes: readonly string[]): boolean {
    for (let i = 0; i < codes.length; i++) {
      if (this.keysDown.has(codes[i])) return true;
    }
    return false;
  }

  private pollKeyboardForPlayer(playerIdx: number, humanCount: number): InputFrame {
    if (playerIdx === 0) {
      const b = this.bindings;
      const single = humanCount === 1;

      const accel =
        this.keysDown.has(b.accelerate) || (single && this.keysDown.has('ArrowUp'));
      const brake =
        this.keysDown.has(b.brake) || (single && this.keysDown.has('ArrowDown'));
      const left =
        this.keysDown.has(b.steerLeft) || (single && this.keysDown.has('ArrowLeft'));
      const right =
        this.keysDown.has(b.steerRight) || (single && this.keysDown.has('ArrowRight'));
      const hop =
        this.keysDown.has(b.hopDrift) ||
        (single && (this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight')));
      const itemHeld =
        this.keysDown.has(b.useItem) ||
        (single &&
          (this.keysDown.has('KeyJ') ||
            this.keysDown.has('Enter') ||
            this.mouseLeftDown));
      const aimBack =
        this.keysDown.has(b.aimBackward) || (single && this.mouseRightDown);
      const lookBack = this.keysDown.has(b.lookBack);

      return {
        steer: (right ? 1 : 0) - (left ? 1 : 0),
        throttle: accel ? 1 : 0,
        brake: brake ? 1 : 0,
        hopDrift: hop,
        useItem: false,
        useItemHeld: itemHeld,
        aimBackward: aimBack,
        lookBack,
        cameraToggle: false,
      };
    }

    const map =
      playerIdx === 1 ? P2_KEYMAP : playerIdx === 2 ? P3_KEYMAP : P4_KEYMAP;

    const left = this.anyKeyDown(map.steerLeft);
    const right = this.anyKeyDown(map.steerRight);

    return {
      steer: (right ? 1 : 0) - (left ? 1 : 0),
      throttle: this.anyKeyDown(map.accelerate) ? 1 : 0,
      brake: this.anyKeyDown(map.brake) ? 1 : 0,
      hopDrift: this.anyKeyDown(map.hopDrift),
      useItem: false,
      useItemHeld: this.anyKeyDown(map.useItem),
      aimBackward: this.anyKeyDown(map.aimBackward),
      lookBack: this.anyKeyDown(map.lookBack),
      cameraToggle: false,
    };
  }

  // ---------------------------------------------------------------------------
  // Standard Gamepad API Polling (Players 1-4)
  // ---------------------------------------------------------------------------

  private getConnectedGamepads(): Array<Gamepad | null> {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return [];
    }
    try {
      const raw = navigator.getGamepads();
      const out: Array<Gamepad | null> = [];
      for (let i = 0; i < raw.length && i < MAX_LOCAL_PLAYERS; i++) {
        const g = raw[i];
        out.push(g && g.connected ? g : null);
      }
      return out;
    } catch {
      return [];
    }
  }

  private pollGamepadMetaEdges(): void {
    const pads = this.getConnectedGamepads();
    for (let i = 0; i < MAX_LOCAL_PLAYERS; i++) {
      const g = pads[i];
      const pausePressed = Boolean(g?.buttons[9]?.pressed);
      const camPressed = Boolean(g?.buttons[8]?.pressed);
      if (pausePressed && !this.prevGamepadPause[i]) {
        this.pendingPause = true;
      }
      if (camPressed && !this.prevGamepadCam[i]) {
        this.pendingCameraToggle = true;
      }
      this.prevGamepadPause[i] = pausePressed;
      this.prevGamepadCam[i] = camPressed;
    }
  }

  private pollAnyGamepad(pads: Array<Gamepad | null>): InputFrame {
    const merged = createEmptyInput();
    for (let i = 0; i < pads.length; i++) {
      const g = pads[i];
      if (!g) continue;
      const f = this.pollGamepad(g);
      if (Math.abs(f.steer) > Math.abs(merged.steer)) merged.steer = f.steer;
      merged.throttle = Math.max(merged.throttle, f.throttle);
      merged.brake = Math.max(merged.brake, f.brake);
      merged.hopDrift = merged.hopDrift || f.hopDrift;
      merged.useItemHeld = merged.useItemHeld || f.useItemHeld;
      merged.aimBackward = merged.aimBackward || f.aimBackward;
      merged.lookBack = merged.lookBack || f.lookBack;
    }
    return merged;
  }

  private pollGamepad(g: Gamepad | null): InputFrame {
    if (!g) return createEmptyInput();

    const btnVal = (idx: number): number => g.buttons[idx]?.value ?? 0;
    const btnDown = (idx: number): boolean => Boolean(g.buttons[idx]?.pressed || btnVal(idx) > 0.35);

    // Analog left stick X with deadzone + D-pad left/right
    const rawX = g.axes[0] ?? 0;
    let steer = Math.abs(rawX) > STICK_DEADZONE
      ? Math.sign(rawX) * ((Math.abs(rawX) - STICK_DEADZONE) / (1 - STICK_DEADZONE))
      : 0;
    if (btnDown(14)) steer = -1;
    if (btnDown(15)) steer = 1;

    const throttle = Math.max(btnVal(7), btnDown(0) ? 1 : 0);
    const brake = Math.max(btnVal(6), btnDown(1) ? 1 : 0);
    const hopDrift = btnDown(5) || btnDown(2);
    const useItemHeld = btnDown(4) || btnDown(3);
    const aimBackward = btnDown(13) || (g.axes[1] ?? 0) > 0.65;
    const lookBack = btnDown(10) || btnDown(11);

    return {
      steer: Math.max(-1, Math.min(1, steer)),
      throttle: Math.max(0, Math.min(1, throttle)),
      brake: Math.max(0, Math.min(1, brake)),
      hopDrift,
      useItem: false,
      useItemHeld,
      aimBackward,
      lookBack,
      cameraToggle: false,
    };
  }
}
