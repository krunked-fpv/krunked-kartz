// ============================================================================
// KRUNKED KARTZ — UNIVERSAL GAMEPAD MAPPER & MENU NAV REPEATER
// Pure, DOM-independent, unit-testable mapping for Xbox, PlayStation, Nintendo,
// Generic USB/BT, and Linux/Tesla Chromium non-standard HID controllers.
// ============================================================================

import {
  DEFAULT_CONTROLLER_SETTINGS,
  MAX_LOCAL_PLAYERS,
  createEmptyInput,
  type ConnectedControllerInfo,
  type ControllerSettings,
  type GamepadGlyphFamily,
  type InputFrame,
  type MenuNavAction,
} from '../contracts/index.js';

export interface GamepadButtonLike {
  readonly pressed: boolean;
  readonly value: number;
  readonly touched?: boolean;
}

export interface GamepadHapticActuatorLike {
  playEffect?: (
    type: string,
    params: {
      startDelay?: number;
      duration?: number;
      weakMagnitude?: number;
      strongMagnitude?: number;
    }
  ) => Promise<unknown> | unknown;
  pulse?: (value: number, duration: number) => Promise<unknown> | unknown;
}

export interface GamepadLike {
  readonly id: string;
  readonly index: number;
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly buttons: readonly GamepadButtonLike[];
  readonly timestamp?: number;
  readonly vibrationActuator?: GamepadHapticActuatorLike | null;
  readonly hapticActuators?: readonly GamepadHapticActuatorLike[] | null;
}

export interface HatDirection {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export interface NormalizedGamepadState {
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  lt: number;
  rt: number;
  south: boolean; // A / Cross / Nintendo B
  east: boolean; // B / Circle / Nintendo A
  west: boolean; // X / Square / Nintendo Y
  north: boolean; // Y / Triangle / Nintendo X
  lb: boolean;
  rb: boolean;
  back: boolean; // View / Share / Select / Minus
  start: boolean; // Menu / Options / Start / Plus
  l3: boolean;
  r3: boolean;
  dpadUp: boolean;
  dpadDown: boolean;
  dpadLeft: boolean;
  dpadRight: boolean;
  activeButtons: number[];
  axes4: readonly [number, number, number, number];
}

export const MENU_REPEAT_INITIAL_MS = 380;
export const MENU_REPEAT_RATE_MS = 120;

const XBOX_ID_REGEX = /\bxbox\b|xinput|x-box|microsoft|\b045e\b|vendor:\s*045e/i;
const PLAYSTATION_ID_REGEX =
  /dualsense|dualshock|playstation|\bsony\b|\b054c\b|vendor:\s*054c|\bps[45]\b/i;
const NINTENDO_ID_REGEX =
  /nintendo|\bswitch\b|joy-?con|pro controller|\b057e\b|vendor:\s*057e/i;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function finiteOrZero(v: number | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/**
 * Classifies a Gamepad.id string into its button glyph family.
 */
export function detectGamepadFamily(id: string): GamepadGlyphFamily {
  const raw = id ?? '';
  if (XBOX_ID_REGEX.test(raw)) return 'xbox';
  if (PLAYSTATION_ID_REGEX.test(raw)) return 'playstation';
  if (NINTENDO_ID_REGEX.test(raw)) return 'nintendo';
  return 'generic';
}

/**
 * Strips ugly browser Vendor/Product suffixes and returns a clean player-facing name.
 */
export function formatFriendlyGamepadName(
  id: string,
  family: GamepadGlyphFamily = detectGamepadFamily(id)
): string {
  const raw = (id ?? '').trim();
  // Strip Chromium/Firefox metadata like "(STANDARD GAMEPAD Vendor: 045e Product: 0b13)"
  const cleaned = raw
    .replace(/\([^)]*(?:vendor|product|standard gamepad|xinput|hid)[^)]*\)/gi, '')
    .replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (family === 'xbox') {
    if (/elite/i.test(cleaned)) return 'Xbox Elite Controller';
    if (/360/i.test(cleaned)) return 'Xbox 360 Controller';
    if (/wireless/i.test(cleaned)) return 'Xbox Wireless Controller';
    return 'Xbox Controller';
  }
  if (family === 'playstation') {
    if (/dualsense/i.test(raw)) return 'DualSense Controller';
    if (/dualshock\s*4|09cc|05c4/i.test(raw)) return 'DualShock 4 Controller';
    if (/dualshock/i.test(raw)) return 'DualShock Controller';
    return 'PlayStation Controller';
  }
  if (family === 'nintendo') {
    if (/joy-?con/i.test(raw)) return 'Joy-Con Controller';
    if (/pro controller/i.test(raw)) return 'Switch Pro Controller';
    return 'Nintendo Controller';
  }
  if (cleaned.length >= 3 && /[a-zA-Z]{2,}/.test(cleaned)) {
    return cleaned.length > 32 ? `${cleaned.slice(0, 31).trim()}…` : cleaned;
  }
  return 'USB / BT Gamepad';
}

/**
 * Compacts navigator.getGamepads() skipping null and disconnected holes
 * so Players 1-4 stay densely mapped even after disconnects/reconnects.
 */
export function compactConnectedGamepads(
  rawPads: ArrayLike<GamepadLike | null | undefined> | null | undefined,
  maxSlots: number = MAX_LOCAL_PLAYERS
): GamepadLike[] {
  if (!rawPads) return [];
  const out: GamepadLike[] = [];
  const len = rawPads.length ?? 0;
  for (let i = 0; i < len && out.length < maxSlots; i++) {
    const pad = rawPads[i];
    if (pad && pad.connected) {
      out.push(pad);
    }
  }
  return out;
}

/**
 * Decodes W3C / HID Hat-Switch float values (typically axes[9] on non-standard pads).
 * Standard 8 directions sit at -1 + idx * (2/7) for idx = 0..7:
 *   0 (-1.000)=Up, 1 (-0.714)=UR, 2 (-0.429)=Right, 3 (-0.143)=DR,
 *   4 (+0.143)=Down, 5 (+0.429)=DL, 6 (+0.714)=Left, 7 (+1.000)=UL.
 * Neutral/centered is typically > 1.15 (e.g. 3.2857) or exact 0.0 (zero-initialized).
 */
export function decodeHatSwitch(value: number): HatDirection {
  const neutral: HatDirection = { up: false, down: false, left: false, right: false };
  if (!Number.isFinite(value) || value > 1.15 || value < -1.15) {
    return neutral;
  }
  const idx = clamp(Math.round(((value + 1) / 2) * 7), 0, 7);
  const expected = -1 + idx * (2 / 7);
  if (Math.abs(value - expected) > 0.12) {
    return neutral;
  }
  switch (idx) {
    case 0:
      return { up: true, down: false, left: false, right: false };
    case 1:
      return { up: true, down: false, left: false, right: true };
    case 2:
      return { up: false, down: false, left: false, right: true };
    case 3:
      return { up: false, down: true, left: false, right: true };
    case 4:
      return { up: false, down: true, left: false, right: false };
    case 5:
      return { up: false, down: true, left: true, right: false };
    case 6:
      return { up: false, down: false, left: true, right: false };
    case 7:
      return { up: true, down: false, left: true, right: false };
    default:
      return neutral;
  }
}

/**
 * Applies radial deadzone and smooth non-linear response curve scaled by sensitivity.
 */
export function applyStickCurve(
  rawX: number,
  rawY: number,
  deadzone: number = DEFAULT_CONTROLLER_SETTINGS.stickDeadzone,
  sensitivity: number = DEFAULT_CONTROLLER_SETTINGS.steeringSensitivity
): { x: number; y: number } {
  const x = clamp(finiteOrZero(rawX), -1, 1);
  const y = clamp(finiteOrZero(rawY), -1, 1);
  const dz = clamp(Number.isFinite(deadzone) ? deadzone : 0.16, 0.05, 0.45);
  const sens = clamp(Number.isFinite(sensitivity) ? sensitivity : 1.0, 0.5, 2.0);

  const mag = Math.hypot(x, y);
  if (mag <= dz || mag === 0) {
    return { x: 0, y: 0 };
  }

  const norm = Math.min(1, (mag - dz) / (1 - dz));
  // Smooth hybrid linear + quadratic curve: fine center precision, crisp full lock
  const curved = 0.65 * norm + 0.35 * norm * norm;
  const scaled = Math.min(1, curved * sens);

  return {
    x: clamp((x / mag) * scaled, -1, 1),
    y: clamp((y / mag) * scaled, -1, 1),
  };
}

interface AxisCalibrationEntry {
  key: string;
  bipolarTriggerAxes: Set<number>;
  initialAxes: number[];
}

/**
 * Tracks resting-axis baselines per gamepad index/id so non-standard Linux/Tesla/HID
 * triggers resting at -1.0 cleanly map (-1..+1) -> (0..1) and NEVER stick at 50%/100%.
 */
export class GamepadCalibrationCache {
  private readonly entries = new Map<number, AxisCalibrationEntry>();

  observe(pad: GamepadLike): AxisCalibrationEntry {
    const key = `${pad.index}::${pad.id}`;
    let entry = this.entries.get(pad.index);
    if (!entry || entry.key !== key) {
      const initialAxes = Array.from({ length: pad.axes.length }, (_, i) =>
        finiteOrZero(pad.axes[i])
      );
      const bipolarTriggerAxes = new Set<number>();
      if (pad.mapping !== 'standard') {
        // Check common non-standard trigger axis indices (2=LT, 5=RT, 4=RT/LT, 3=LT)
        for (const axisIdx of [2, 3, 4, 5]) {
          if (axisIdx < initialAxes.length && initialAxes[axisIdx] <= -0.75) {
            bipolarTriggerAxes.add(axisIdx);
          }
        }
      }
      entry = { key, bipolarTriggerAxes, initialAxes };
      this.entries.set(pad.index, entry);
      return entry;
    }

    // Handle Linux/evdev quirk where a trigger axis starts at exact 0.0 until first
    // touched, then settles to -1.0 when released.
    if (pad.mapping !== 'standard') {
      for (const axisIdx of [2, 4, 5]) {
        if (axisIdx < pad.axes.length && !entry.bipolarTriggerAxes.has(axisIdx)) {
          const cur = finiteOrZero(pad.axes[axisIdx]);
          const init = entry.initialAxes[axisIdx] ?? 0;
          if (Math.abs(init) < 0.02 && cur <= -0.85) {
            entry.bipolarTriggerAxes.add(axisIdx);
          }
        }
      }
    }

    return entry;
  }

  isBipolarTriggerAxis(pad: GamepadLike, axisIdx: number): boolean {
    return this.observe(pad).bipolarTriggerAxes.has(axisIdx);
  }

  clearIndex(index: number): void {
    this.entries.delete(index);
  }

  clearAll(): void {
    this.entries.clear();
  }
}

function mapBipolarTrigger(raw: number): number {
  const norm = clamp01((finiteOrZero(raw) + 1) * 0.5);
  return norm < 0.04 ? 0 : norm;
}

function buttonValue(pad: GamepadLike, idx: number): number {
  const btn = pad.buttons[idx];
  if (!btn) return 0;
  if (typeof btn.value === 'number' && Number.isFinite(btn.value) && btn.value > 0) {
    return clamp01(btn.value);
  }
  return btn.pressed ? 1 : 0;
}

function buttonPressed(pad: GamepadLike, idx: number, threshold = 0.35): boolean {
  const btn = pad.buttons[idx];
  if (!btn) return false;
  return Boolean(btn.pressed || buttonValue(pad, idx) > threshold);
}

/**
 * Normalizes BOTH `mapping === 'standard'` AND non-standard (`mapping !== 'standard'`)
 * USB/Bluetooth/Linux/Tesla controllers into a uniform representation.
 */
export function normalizeGamepad(
  pad: GamepadLike,
  calibration: GamepadCalibrationCache
): NormalizedGamepadState {
  const isStandard = pad.mapping === 'standard';
  const entry = calibration.observe(pad);

  const lx = clamp(finiteOrZero(pad.axes[0]), -1, 1);
  const ly = clamp(finiteOrZero(pad.axes[1]), -1, 1);

  let rx = 0;
  let ry = 0;
  let lt = 0;
  let rt = 0;

  let south = false;
  let east = false;
  let west = false;
  let north = false;
  let lb = false;
  let rb = false;
  let back = false;
  let start = false;
  let l3 = false;
  let r3 = false;
  let dpadUp = false;
  let dpadDown = false;
  let dpadLeft = false;
  let dpadRight = false;

  if (isStandard) {
    rx = clamp(finiteOrZero(pad.axes[2]), -1, 1);
    ry = clamp(finiteOrZero(pad.axes[3]), -1, 1);

    south = buttonPressed(pad, 0);
    east = buttonPressed(pad, 1);
    west = buttonPressed(pad, 2);
    north = buttonPressed(pad, 3);
    lb = buttonPressed(pad, 4);
    rb = buttonPressed(pad, 5);
    lt = buttonValue(pad, 6);
    rt = buttonValue(pad, 7);
    back = buttonPressed(pad, 8);
    start = buttonPressed(pad, 9);
    l3 = buttonPressed(pad, 10);
    r3 = buttonPressed(pad, 11);
    dpadUp = buttonPressed(pad, 12);
    dpadDown = buttonPressed(pad, 13);
    dpadLeft = buttonPressed(pad, 14);
    dpadRight = buttonPressed(pad, 15);
  } else {
    // Non-standard (Linux evdev / Tesla QtCarBrowser / Android / raw HID)
    const axis2Bipolar = entry.bipolarTriggerAxes.has(2);
    const axis3Bipolar = entry.bipolarTriggerAxes.has(3);
    const axis4Bipolar = entry.bipolarTriggerAxes.has(4);
    const axis5Bipolar = entry.bipolarTriggerAxes.has(5);

    // Calibrated analog trigger axes:
    // Common Linux xpad / DualSense layout: axes[2]=LT, axes[5]=RT, axes[3]=RX, axes[4]=RY
    // Alt HID layout: axes[3]=LT, axes[4]=RT (with axes[2]=RX) or axes[2]=LT, axes[4]=RT
    let axisLt = 0;
    let axisRt = 0;

    if (axis2Bipolar) {
      axisLt = mapBipolarTrigger(pad.axes[2]);
    } else if (axis3Bipolar && axis4Bipolar) {
      axisLt = mapBipolarTrigger(pad.axes[3]);
    }

    if (axis5Bipolar) {
      axisRt = mapBipolarTrigger(pad.axes[5]);
    } else if (axis4Bipolar) {
      axisRt = mapBipolarTrigger(pad.axes[4]);
    }

    // Right stick axes avoid any calibrated trigger axis
    if (axis2Bipolar) {
      rx = !axis3Bipolar ? clamp(finiteOrZero(pad.axes[3]), -1, 1) : 0;
      ry = !axis4Bipolar ? clamp(finiteOrZero(pad.axes[4]), -1, 1) : 0;
    } else if (axis3Bipolar && axis4Bipolar) {
      rx = clamp(finiteOrZero(pad.axes[2]), -1, 1);
      ry = !axis5Bipolar ? clamp(finiteOrZero(pad.axes[5]), -1, 1) : 0;
    } else {
      rx = clamp(finiteOrZero(pad.axes[2]), -1, 1);
      ry = clamp(finiteOrZero(pad.axes[3]), -1, 1);
    }

    south = buttonPressed(pad, 0);
    east = buttonPressed(pad, 1);
    west = buttonPressed(pad, 2);
    north = buttonPressed(pad, 3);
    lb = buttonPressed(pad, 4);
    rb = buttonPressed(pad, 5);

    const compactLinuxXpad = pad.buttons.length <= 11;
    if (compactLinuxXpad) {
      // Classic Linux xpad raw HID (11 buttons): 6=Back, 7=Start, 8=Guide, 9=L3, 10=R3
      lt = axisLt;
      rt = axisRt;
      back = buttonPressed(pad, 6);
      start = buttonPressed(pad, 7);
      l3 = buttonPressed(pad, 9);
      r3 = buttonPressed(pad, 10);
    } else {
      // Extended raw HID (12+ buttons): 6=L2/LT, 7=R2/RT, 8=Share/Back, 9=Options/Start, 10=L3, 11=R3
      const btnLt = buttonValue(pad, 6);
      const btnRt = buttonValue(pad, 7);
      lt = Math.max(axisLt, btnLt);
      rt = Math.max(axisRt, btnRt);
      back = buttonPressed(pad, 8);
      start = buttonPressed(pad, 9);
      l3 = buttonPressed(pad, 10);
      r3 = buttonPressed(pad, 11);
    }

    // D-pad from buttons 12..15, Linux axes[6]/axes[7], AND HID hat-switch axes[9]
    dpadUp = buttonPressed(pad, 12);
    dpadDown = buttonPressed(pad, 13);
    dpadLeft = buttonPressed(pad, 14);
    dpadRight = buttonPressed(pad, 15);

    if (pad.axes.length >= 8) {
      const dAxisX = finiteOrZero(pad.axes[6]);
      const dAxisY = finiteOrZero(pad.axes[7]);
      if (dAxisX < -0.5) dpadLeft = true;
      if (dAxisX > 0.5) dpadRight = true;
      if (dAxisY < -0.5) dpadUp = true;
      if (dAxisY > 0.5) dpadDown = true;
    }

    if (pad.axes.length >= 10) {
      const hat = decodeHatSwitch(finiteOrZero(pad.axes[9]));
      if (hat.up) dpadUp = true;
      if (hat.down) dpadDown = true;
      if (hat.left) dpadLeft = true;
      if (hat.right) dpadRight = true;
    }
  }

  // Build activeButtons list for live tester diagnostics
  const activeButtons: number[] = [];
  const activeSet = new Set<number>();
  for (let i = 0; i < pad.buttons.length; i++) {
    if (buttonPressed(pad, i, 0.25)) {
      activeButtons.push(i);
      activeSet.add(i);
    }
  }
  // Surface virtual trigger/D-pad indices for non-standard pads in live tester
  if (!isStandard) {
    if (lt > 0.2 && !activeSet.has(6)) activeButtons.push(6);
    if (rt > 0.2 && !activeSet.has(7)) activeButtons.push(7);
    if (dpadUp && !activeSet.has(12)) activeButtons.push(12);
    if (dpadDown && !activeSet.has(13)) activeButtons.push(13);
    if (dpadLeft && !activeSet.has(14)) activeButtons.push(14);
    if (dpadRight && !activeSet.has(15)) activeButtons.push(15);
  }

  return {
    lx,
    ly,
    rx,
    ry,
    lt: clamp01(lt),
    rt: clamp01(rt),
    south,
    east,
    west,
    north,
    lb,
    rb,
    back,
    start,
    l3,
    r3,
    dpadUp,
    dpadDown,
    dpadLeft,
    dpadRight,
    activeButtons,
    axes4: [lx, ly, rx, ry],
  };
}

/**
 * Converts a single gamepad into a deterministic racing InputFrame according to
 * the chosen preset, stick deadzone, and steering sensitivity.
 */
export function mapGamepadToInputFrame(
  pad: GamepadLike | null,
  settings: ControllerSettings,
  calibration: GamepadCalibrationCache
): InputFrame {
  if (!pad || !pad.connected) return createEmptyInput();

  const n = normalizeGamepad(pad, calibration);
  const leftStick = applyStickCurve(n.lx, n.ly, settings.stickDeadzone, settings.steeringSensitivity);

  let steer = leftStick.x;
  let throttle = 0;
  let brake = 0;
  let hopDrift = false;
  let useItemHeld = false;
  let aimBackward = false;
  let lookBack = false;

  if (settings.gamepadPreset === 'classic') {
    // Classic Kart: A gas, B brake, RT/RB hop-drift, LT/LB/X item, Y look back
    throttle = n.south ? 1 : 0;
    brake = n.east ? 1 : 0;
    hopDrift = n.rt > 0.35 || n.rb;
    useItemHeld = n.lt > 0.35 || n.lb || n.west;
    aimBackward = n.dpadDown || n.ly > 0.65;
    lookBack = n.north || n.l3 || n.r3;
  } else if (settings.gamepadPreset === 'onehand') {
    // One-Hand: Left or Right stick steer, dual-side shoulder/trigger/face actions
    const rightStick = applyStickCurve(
      n.rx,
      n.ry,
      settings.stickDeadzone,
      settings.steeringSensitivity
    );
    if (Math.abs(rightStick.x) > Math.abs(steer)) {
      steer = rightStick.x;
    }
    throttle = Math.max(n.rt, n.south ? 1 : 0);
    brake = Math.max(n.lt, n.east ? 1 : 0);
    hopDrift = n.rb || n.lb || n.west;
    useItemHeld = n.north || n.l3 || n.r3;
    aimBackward = n.dpadDown || n.ly > 0.65 || n.ry > 0.65;
    lookBack = n.ry < -0.65;
  } else {
    // Arcade (default): RT/A gas, LT/B brake, RB/X hop-drift, LB/Y item, D-Down/LStick-Down aim back, L3/R3 look back
    throttle = Math.max(n.rt, n.south ? 1 : 0);
    brake = Math.max(n.lt, n.east ? 1 : 0);
    hopDrift = n.rb || n.west;
    useItemHeld = n.lb || n.north;
    aimBackward = n.dpadDown || n.ly > 0.65;
    lookBack = n.l3 || n.r3;
  }

  // D-pad left/right overrides stick steer cleanly
  if (n.dpadLeft && !n.dpadRight) steer = -1;
  else if (n.dpadRight && !n.dpadLeft) steer = 1;

  return {
    steer: clamp(steer, -1, 1),
    throttle: clamp01(throttle),
    brake: clamp01(brake),
    hopDrift,
    useItem: false,
    useItemHeld,
    aimBackward,
    // D-pad Up is free across all presets, opposite Down for backward aim.
    lookBack: n.dpadUp || lookBack,
    cameraToggle: false,
  };
}

/**
 * Checks whether any connected gamepad has live user input (buttons, triggers, or sticks).
 */
export function detectActiveGamepad(
  pads: readonly GamepadLike[],
  calibration: GamepadCalibrationCache,
  deadzone: number = DEFAULT_CONTROLLER_SETTINGS.stickDeadzone
): GamepadLike | null {
  const axisThresh = Math.max(0.28, deadzone + 0.12);
  for (let i = 0; i < pads.length; i++) {
    const pad = pads[i];
    if (!pad || !pad.connected) continue;
    const n = normalizeGamepad(pad, calibration);
    if (
      n.activeButtons.length > 0 ||
      n.lt > 0.2 ||
      n.rt > 0.2 ||
      Math.abs(n.lx) > axisThresh ||
      Math.abs(n.ly) > axisThresh ||
      Math.abs(n.rx) > axisThresh ||
      Math.abs(n.ry) > axisThresh ||
      n.dpadUp ||
      n.dpadDown ||
      n.dpadLeft ||
      n.dpadRight
    ) {
      return pad;
    }
  }
  return null;
}

/**
 * Builds UI-friendly status snapshots for all connected controllers.
 */
export function buildConnectedControllerInfos(
  pads: readonly GamepadLike[],
  calibration: GamepadCalibrationCache
): ConnectedControllerInfo[] {
  const infos: ConnectedControllerInfo[] = [];
  for (let slot = 0; slot < pads.length; slot++) {
    const pad = pads[slot];
    if (!pad || !pad.connected) continue;
    const family = detectGamepadFamily(pad.id);
    const norm = normalizeGamepad(pad, calibration);
    infos.push({
      slot,
      gamepadIndex: pad.index,
      id: pad.id,
      label: formatFriendlyGamepadName(pad.id, family),
      family,
      isStandardMapping: pad.mapping === 'standard',
      connected: pad.connected,
      axes: norm.axes4,
      activeButtons: norm.activeButtons,
    });
  }
  return infos;
}

type NavDir = 'up' | 'down' | 'left' | 'right';

/**
 * Stateful menu-navigation repeater across all connected gamepads.
 * Emits directional repeats (380ms initial delay + 120ms repeat rate) and
 * edge-only actions for confirm (A/Cross), back (B/Circle), tabPrev (LB/L1),
 * tabNext (RB/R1), and start (Start/Menu).
 */
export class GamepadMenuNavState {
  private heldDir: NavDir | null = null;
  private nextRepeatMs = 0;

  private prevConfirm = false;
  private prevBack = false;
  private prevTabPrev = false;
  private prevTabNext = false;
  private prevStart = false;

  reset(): void {
    this.heldDir = null;
    this.nextRepeatMs = 0;
    this.prevConfirm = false;
    this.prevBack = false;
    this.prevTabPrev = false;
    this.prevTabNext = false;
    this.prevStart = false;
  }

  /**
   * Primes previous button/direction latches from currently pressed inputs so
   * transitioning from racing into a menu never re-triggers a held Start/A/B press.
   */
  syncHeldFromPads(
    pads: readonly GamepadLike[],
    calibration: GamepadCalibrationCache,
    deadzone: number = DEFAULT_CONTROLLER_SETTINGS.stickDeadzone
  ): void {
    const agg = this.aggregatePads(pads, calibration, deadzone);
    this.heldDir = agg.dir;
    this.nextRepeatMs = Number.POSITIVE_INFINITY;
    this.prevConfirm = agg.confirm;
    this.prevBack = agg.back;
    this.prevTabPrev = agg.tabPrev;
    this.prevTabNext = agg.tabNext;
    this.prevStart = agg.start;
  }

  poll(
    pads: readonly GamepadLike[],
    nowMs: number,
    calibration: GamepadCalibrationCache,
    deadzone: number = DEFAULT_CONTROLLER_SETTINGS.stickDeadzone
  ): MenuNavAction[] {
    const actions: MenuNavAction[] = [];
    const agg = this.aggregatePads(pads, calibration, deadzone);

    // Directional handling with 380ms initial repeat delay + 120ms repeat rate
    if (agg.dir === null) {
      this.heldDir = null;
      this.nextRepeatMs = 0;
    } else if (agg.dir !== this.heldDir) {
      this.heldDir = agg.dir;
      this.nextRepeatMs = nowMs + MENU_REPEAT_INITIAL_MS;
      actions.push(agg.dir);
    } else if (nowMs >= this.nextRepeatMs) {
      actions.push(agg.dir);
      // Advance cleanly without bursting multiple repeats after a tab stall
      this.nextRepeatMs = nowMs + MENU_REPEAT_RATE_MS;
    }

    // Edge-only button actions
    if (agg.confirm && !this.prevConfirm) actions.push('confirm');
    if (agg.back && !this.prevBack) actions.push('back');
    if (agg.tabPrev && !this.prevTabPrev) actions.push('tabPrev');
    if (agg.tabNext && !this.prevTabNext) actions.push('tabNext');
    if (agg.start && !this.prevStart) actions.push('start');

    this.prevConfirm = agg.confirm;
    this.prevBack = agg.back;
    this.prevTabPrev = agg.tabPrev;
    this.prevTabNext = agg.tabNext;
    this.prevStart = agg.start;

    return actions;
  }

  private aggregatePads(
    pads: readonly GamepadLike[],
    calibration: GamepadCalibrationCache,
    deadzone: number
  ): {
    dir: NavDir | null;
    confirm: boolean;
    back: boolean;
    tabPrev: boolean;
    tabNext: boolean;
    start: boolean;
  } {
    const stickThresh = Math.max(0.5, deadzone + 0.25);
    let dir: NavDir | null = null;
    let confirm = false;
    let back = false;
    let tabPrev = false;
    let tabNext = false;
    let start = false;

    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (!pad || !pad.connected) continue;
      const n = normalizeGamepad(pad, calibration);

      if (dir === null) {
        if (n.dpadUp) dir = 'up';
        else if (n.dpadDown) dir = 'down';
        else if (n.dpadLeft) dir = 'left';
        else if (n.dpadRight) dir = 'right';
        else {
          const ax = Math.abs(n.lx);
          const ay = Math.abs(n.ly);
          if (ax >= stickThresh || ay >= stickThresh) {
            if (ax >= ay) {
              dir = n.lx < 0 ? 'left' : 'right';
            } else {
              dir = n.ly < 0 ? 'up' : 'down';
            }
          }
        }
      }

      if (n.south) confirm = true;
      if (n.east) back = true;
      if (n.lb) tabPrev = true;
      if (n.rb) tabNext = true;
      if (n.start) start = true;
    }

    return { dir, confirm, back, tabPrev, tabNext, start };
  }
}

export interface RumbleOptions {
  allowMobileVibrate?: boolean;
}

/**
 * Triggers dual-rumble or pulse vibration across gamepads with graceful fallback
 * to mobile navigator.vibrate() when touch input is active. Never throws.
 */
export function triggerGamepadRumble(
  pads: readonly GamepadLike[],
  strong: number,
  weak: number,
  durationMs: number,
  options: RumbleOptions = {}
): boolean {
  const strongMag = clamp01(strong);
  const weakMag = clamp01(weak);
  const duration = Math.round(clamp(Number.isFinite(durationMs) ? durationMs : 80, 10, 1500));
  if (strongMag <= 0.01 && weakMag <= 0.01) return false;

  let triggered = false;

  for (let i = 0; i < pads.length; i++) {
    const pad = pads[i];
    if (!pad || !pad.connected) continue;
    try {
      const actuator = pad.vibrationActuator ?? pad.hapticActuators?.[0] ?? null;
      if (!actuator) continue;

      if (typeof actuator.playEffect === 'function') {
        const res = actuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration,
          weakMagnitude: weakMag,
          strongMagnitude: strongMag,
        });
        if (res && typeof (res as Promise<unknown>).catch === 'function') {
          (res as Promise<unknown>).catch(() => {});
        }
        triggered = true;
      } else if (typeof actuator.pulse === 'function') {
        const res = actuator.pulse(Math.max(strongMag, weakMag), duration);
        if (res && typeof (res as Promise<unknown>).catch === 'function') {
          (res as Promise<unknown>).catch(() => {});
        }
        triggered = true;
      }
    } catch {
      // Some browsers reject rumble when tab isn't focused or pad lacks motor
    }
  }

  if (
    options.allowMobileVibrate &&
    typeof navigator !== 'undefined' &&
    typeof navigator.vibrate === 'function'
  ) {
    try {
      const vibMs = Math.max(
        12,
        Math.min(180, Math.round(duration * (0.35 + 0.65 * Math.max(strongMag, weakMag))))
      );
      navigator.vibrate(vibMs);
      triggered = true;
    } catch {
      // Ignore blocked vibration permissions
    }
  }

  return triggered;
}
