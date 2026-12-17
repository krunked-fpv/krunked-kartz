import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Vector3 } from 'three';
import { CHASE_DISTANCE, CHASE_HEIGHT, CameraRig } from '../src/render/cameraRig.js';
import {
  BALLOON_ANCHOR_Y_OFFSET,
  BALLOON_FAN_SPREAD,
  BALLOON_SCALE,
  BALLOON_STRING_LEN,
} from '../src/render/vfxPool.js';
import { createSimWorld } from '../src/sim/index.js';
import { CHARACTERS, TRACKS } from '../src/data/index.js';
import {
  DEFAULT_CONTROLLER_SETTINGS,
  DEFAULT_KEY_BINDINGS,
  type ControllerSettings,
  type GamepadGlyphFamily,
  type SimEvent,
} from '../src/contracts/index.js';
import {
  GamepadCalibrationCache,
  GamepadMenuNavState,
  MENU_REPEAT_INITIAL_MS,
  MENU_REPEAT_RATE_MS,
  applyStickCurve,
  compactConnectedGamepads,
  decodeHatSwitch,
  detectGamepadFamily,
  formatFriendlyGamepadName,
  mapGamepadToInputFrame,
  normalizeGamepad,
  triggerGamepadRumble,
  type GamepadButtonLike,
  type GamepadHapticActuatorLike,
  type GamepadLike,
} from '../src/input/gamepadMapper.js';
import { TouchpadDriver } from '../src/input/touchpadDriver.js';
import { InputManager } from '../src/input/inputManager.js';

function makeButtons(count = 16, overrides: Record<number, number | boolean> = {}): GamepadButtonLike[] {
  const btns: GamepadButtonLike[] = [];
  for (let i = 0; i < count; i++) {
    const ov = overrides[i];
    if (typeof ov === 'boolean') {
      btns.push({ pressed: ov, value: ov ? 1 : 0 });
    } else if (typeof ov === 'number') {
      btns.push({ pressed: ov > 0.5, value: ov });
    } else {
      btns.push({ pressed: false, value: 0 });
    }
  }
  return btns;
}

function makePad(opts: {
  id?: string;
  index?: number;
  connected?: boolean;
  mapping?: string;
  axes?: number[];
  buttonCount?: number;
  buttons?: Record<number, number | boolean>;
  vibrationActuator?: GamepadHapticActuatorLike | null;
  hapticActuators?: GamepadHapticActuatorLike[] | null;
}): GamepadLike {
  return {
    id: opts.id ?? 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    index: opts.index ?? 0,
    connected: opts.connected ?? true,
    mapping: opts.mapping ?? 'standard',
    axes: opts.axes ?? [0, 0, 0, 0],
    buttons: makeButtons(opts.buttonCount ?? 16, opts.buttons),
    vibrationActuator: opts.vibrationActuator ?? null,
    hapticActuators: opts.hapticActuators ?? null,
  };
}

class MockWindowTarget {
  private readonly listeners = new Map<string, Set<(e: unknown) => void>>();
  public PointerEvent = function PointerEvent() {};

  addEventListener(type: string, fn: (e: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  dispatch(type: string, event: unknown): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of Array.from(set)) {
      fn(event);
    }
  }

  matchMedia(_query: string): { matches: boolean } {
    return { matches: false };
  }
}

describe('Universal Gamepad Mapper (Xbox / PlayStation / Nintendo / Generic / Tesla HID)', () => {
  it('detects controller families and formats friendly names across vendors', () => {
    expect(
      detectGamepadFamily('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)')
    ).toBe('xbox');
    expect(detectGamepadFamily('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('xbox');
    expect(detectGamepadFamily('DualSense Wireless Controller (Vendor: 054c Product: 0ce6)')).toBe(
      'playstation'
    );
    expect(detectGamepadFamily('Sony Interactive Entertainment Wireless Controller (054c)')).toBe(
      'playstation'
    );
    expect(detectGamepadFamily('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)')).toBe(
      'nintendo'
    );
    expect(detectGamepadFamily('Nintendo Switch Joy-Con (L+R)')).toBe('nintendo');
    expect(detectGamepadFamily('8BitDo USB Gamepad (Vendor: 2dc8 Product: 3106)')).toBe('generic');

    expect(
      formatFriendlyGamepadName(
        'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
        'xbox'
      )
    ).toBe('Xbox Wireless Controller');
    expect(
      formatFriendlyGamepadName(
        'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
        'playstation'
      )
    ).toBe('DualSense Controller');
    expect(
      formatFriendlyGamepadName(
        'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)',
        'nintendo'
      )
    ).toBe('Switch Pro Controller');
    expect(formatFriendlyGamepadName('0810-0001-Retro Pad (Vendor: 0810 Product: 0001)', 'generic')).toBe(
      'Retro Pad'
    );
    expect(formatFriendlyGamepadName('', 'generic')).toBe('USB / BT Gamepad');
  });

  it('compacts sparse navigator.getGamepads() arrays skipping null and disconnected holes', () => {
    const pA = makePad({ index: 2, id: 'Xbox Pad A' });
    const pB = makePad({ index: 4, id: 'DualSense Pad B' });
    const pC = makePad({ index: 5, id: 'Switch Pro C' });
    const pD = makePad({ index: 7, id: 'Generic Pad D' });
    const pE = makePad({ index: 8, id: 'Extra Pad E' });
    const disconnected = makePad({ index: 1, connected: false, id: 'Ghost Pad' });

    const compacted = compactConnectedGamepads([
      null,
      disconnected,
      pA,
      null,
      pB,
      pC,
      undefined,
      pD,
      pE,
    ]);

    expect(compacted).toHaveLength(4);
    expect(compacted.map((p) => p.index)).toEqual([2, 4, 5, 7]);
  });

  it('applies radial deadzone and smooth sensitivity-scaled response curve', () => {
    expect(applyStickCurve(0.1, 0.05, 0.16, 1.0)).toEqual({ x: 0, y: 0 });

    const full = applyStickCurve(1.0, 0, 0.16, 1.0);
    expect(full.x).toBeCloseTo(1.0, 5);
    expect(full.y).toBeCloseTo(0, 5);

    const midLow = applyStickCurve(0.58, 0, 0.16, 0.5);
    const midNormal = applyStickCurve(0.58, 0, 0.16, 1.0);
    const midHigh = applyStickCurve(0.58, 0, 0.16, 1.8);
    expect(midLow.x).toBeGreaterThan(0);
    expect(midLow.x).toBeLessThan(midNormal.x);
    expect(midNormal.x).toBeLessThan(midHigh.x);
    expect(midHigh.x).toBeLessThanOrEqual(1);
  });

  it('supports all 3 presets (arcade, classic, onehand) on standard controllers', () => {
    const cal = new GamepadCalibrationCache();

    // Arcade preset: RT/A gas, LT/B brake, RB/X hop-drift, LB/Y item, D-Down aim back, L3 look back
    const arcadeSettings: ControllerSettings = {
      ...DEFAULT_CONTROLLER_SETTINGS,
      gamepadPreset: 'arcade',
    };
    const fArcade = mapGamepadToInputFrame(
      makePad({
        axes: [0.8, 0, 0, 0],
        buttons: { 7: 0.75, 5: true, 4: true, 13: true, 10: true },
      }),
      arcadeSettings,
      cal
    );
    expect(fArcade.steer).toBeGreaterThan(0.5);
    expect(fArcade.throttle).toBeCloseTo(0.75, 3);
    expect(fArcade.brake).toBe(0);
    expect(fArcade.hopDrift).toBe(true);
    expect(fArcade.useItemHeld).toBe(true);
    expect(fArcade.aimBackward).toBe(true);
    expect(fArcade.lookBack).toBe(true);

    // Classic preset: A gas, B brake, RT/RB hop-drift, LT/LB/X item, Y look back
    const classicSettings: ControllerSettings = {
      ...DEFAULT_CONTROLLER_SETTINGS,
      gamepadPreset: 'classic',
    };
    const fClassic = mapGamepadToInputFrame(
      makePad({
        buttons: { 0: true, 1: true, 7: 0.8, 2: true, 3: true },
      }),
      classicSettings,
      cal
    );
    expect(fClassic.throttle).toBe(1);
    expect(fClassic.brake).toBe(1);
    expect(fClassic.hopDrift).toBe(true);
    expect(fClassic.useItemHeld).toBe(true);
    expect(fClassic.lookBack).toBe(true);

    // One-Hand preset: Right stick steers too, LB hops/drifts, R3 uses item
    const oneHandSettings: ControllerSettings = {
      ...DEFAULT_CONTROLLER_SETTINGS,
      gamepadPreset: 'onehand',
    };
    const fOneHand = mapGamepadToInputFrame(
      makePad({
        axes: [0, 0, -0.95, 0],
        buttons: { 4: true, 11: true, 7: 0.9 },
      }),
      oneHandSettings,
      cal
    );
    expect(fOneHand.steer).toBeLessThan(-0.7);
    expect(fOneHand.throttle).toBeCloseTo(0.9, 3);
    expect(fOneHand.hopDrift).toBe(true);
    expect(fOneHand.useItemHeld).toBe(true);
  });

  it('calibrates resting -1.0 trigger axes and decodes hat-switch & Linux D-pad on Tesla non-standard pads', () => {
    const cal = new GamepadCalibrationCache();
    const teslaId = 'Xbox Series X Controller (Vendor: 045e Product: 0b12)';

    // First poll at rest: triggers axes[2] & axes[5] sit at -1.0, hat axes[9] sits at 3.2857 (neutral)
    const restPad = makePad({
      id: teslaId,
      index: 0,
      mapping: '',
      axes: [0, 0, -1, 0, 0, -1, 0, 0, 0, 3.285714],
      buttonCount: 11,
    });
    const restFrame = mapGamepadToInputFrame(restPad, DEFAULT_CONTROLLER_SETTINGS, cal);
    expect(restFrame.throttle).toBe(0);
    expect(restFrame.brake).toBe(0);
    expect(restFrame.steer).toBe(0);
    expect(cal.isBipolarTriggerAxis(restPad, 2)).toBe(true);
    expect(cal.isBipolarTriggerAxis(restPad, 5)).toBe(true);

    // Half pull RT (axes[5]=0.0 -> 0.5) & partial LT (axes[2]=-0.2 -> 0.4)
    const drivePad = makePad({
      id: teslaId,
      index: 0,
      mapping: '',
      axes: [0.5, 0, -0.2, 0, 0, 0.0, 0, 0, 0, 3.285714],
      buttonCount: 11,
    });
    const driveFrame = mapGamepadToInputFrame(drivePad, DEFAULT_CONTROLLER_SETTINGS, cal);
    expect(driveFrame.throttle).toBeCloseTo(0.5, 3);
    expect(driveFrame.brake).toBeCloseTo(0.4, 3);

    // Full pull RT (axes[5]=+1.0 -> 1.0) & hat-switch Left (axes[9]=+0.7143)
    const fullPad = makePad({
      id: teslaId,
      index: 0,
      mapping: '',
      axes: [0, 0, -1, 0, 0, 1.0, 0, 0, 0, 0.7142857],
      buttonCount: 11,
      buttons: { 6: true, 7: true }, // compact 11-button Linux xpad: 6=Back, 7=Start!
    });
    const fullNorm = normalizeGamepad(fullPad, cal);
    expect(fullNorm.rt).toBeCloseTo(1.0, 3);
    expect(fullNorm.lt).toBe(0);
    expect(fullNorm.dpadLeft).toBe(true);
    expect(fullNorm.back).toBe(true);
    expect(fullNorm.start).toBe(true);

    const fullFrame = mapGamepadToInputFrame(fullPad, DEFAULT_CONTROLLER_SETTINGS, cal);
    expect(fullFrame.throttle).toBe(1);
    expect(fullFrame.steer).toBe(-1);

    // Linux evdev D-pad axes[6]/axes[7]
    const evdevDpadPad = makePad({
      id: 'Linux USB Pad',
      index: 1,
      mapping: '',
      axes: [0, 0, -1, 0, 0, -1, 1, 1],
      buttonCount: 11,
    });
    const evdevFrame = mapGamepadToInputFrame(evdevDpadPad, DEFAULT_CONTROLLER_SETTINGS, cal);
    expect(evdevFrame.steer).toBe(1); // axes[6]=+1 -> D-Right
    expect(evdevFrame.aimBackward).toBe(true); // axes[7]=+1 -> D-Down
  });

  it('decodes all 8 HID hat-switch directions accurately and treats neutral & 0.0 safely', () => {
    expect(decodeHatSwitch(3.2857)).toEqual({ up: false, down: false, left: false, right: false });
    expect(decodeHatSwitch(0.0)).toEqual({ up: false, down: false, left: false, right: false });
    expect(decodeHatSwitch(-1.0)).toEqual({ up: true, down: false, left: false, right: false });
    expect(decodeHatSwitch(-5 / 7)).toEqual({ up: true, down: false, left: false, right: true });
    expect(decodeHatSwitch(-3 / 7)).toEqual({ up: false, down: false, left: false, right: true });
    expect(decodeHatSwitch(-1 / 7)).toEqual({ up: false, down: true, left: false, right: true });
    expect(decodeHatSwitch(1 / 7)).toEqual({ up: false, down: true, left: false, right: false });
    expect(decodeHatSwitch(3 / 7)).toEqual({ up: false, down: true, left: true, right: false });
    expect(decodeHatSwitch(5 / 7)).toEqual({ up: false, down: false, left: true, right: false });
    expect(decodeHatSwitch(1.0)).toEqual({ up: true, down: false, left: true, right: false });
  });

  it('repeats menu directions at 380ms initial + 120ms repeat and fires buttons edge-only', () => {
    const cal = new GamepadCalibrationCache();
    const nav = new GamepadMenuNavState();

    const downAndConfirm = [makePad({ buttons: { 13: true, 0: true, 5: true } })];

    // t = 1000: immediate press -> down + confirm + tabNext
    expect(nav.poll(downAndConfirm, 1000, cal)).toEqual(['down', 'confirm', 'tabNext']);

    // t = 1200 (< 380ms): held -> nothing emitted
    expect(nav.poll(downAndConfirm, 1200, cal)).toEqual([]);

    // t = 1380 (= 1000 + 380ms): directional repeat only, NOT buttons!
    expect(nav.poll(downAndConfirm, 1000 + MENU_REPEAT_INITIAL_MS, cal)).toEqual(['down']);

    // t = 1499 (< +120ms): nothing
    expect(nav.poll(downAndConfirm, 1000 + MENU_REPEAT_INITIAL_MS + MENU_REPEAT_RATE_MS - 1, cal)).toEqual([]);

    // t = 1500 (= +120ms): second directional repeat
    expect(nav.poll(downAndConfirm, 1000 + MENU_REPEAT_INITIAL_MS + MENU_REPEAT_RATE_MS, cal)).toEqual([
      'down',
    ]);

    // Release and press B (back) + LB (tabPrev) + Start
    expect(nav.poll([makePad({})], 1550, cal)).toEqual([]);
    expect(nav.poll([makePad({ buttons: { 1: true, 4: true, 9: true } })], 1600, cal)).toEqual([
      'back',
      'tabPrev',
      'start',
    ]);
  });

  it('triggers dual-rumble, pulse fallback, and mobile navigator.vibrate safely', () => {
    const playEffect = vi.fn().mockResolvedValue(undefined);
    const pulse = vi.fn().mockResolvedValue(undefined);
    const pad1 = makePad({ index: 0, vibrationActuator: { playEffect } });
    const pad2 = makePad({ index: 1, vibrationActuator: { pulse } });

    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { vibrate });

    try {
      const ok = triggerGamepadRumble([pad1, pad2], 0.8, 0.5, 140, { allowMobileVibrate: true });
      expect(ok).toBe(true);
      expect(playEffect).toHaveBeenCalledWith('dual-rumble', {
        startDelay: 0,
        duration: 140,
        strongMagnitude: 0.8,
        weakMagnitude: 0.5,
      });
      expect(pulse).toHaveBeenCalledWith(0.8, 140);
      expect(vibrate).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('TouchpadDriver (two-finger wheel & canvas pointer-drag steering)', () => {
  it('accumulates horizontal wheel steering, blocks browser back-swipe, and spring-returns to 0', () => {
    const onActivity = vi.fn();
    const driver = new TouchpadDriver('auto', 1.0, { onTouchpadActivity: onActivity });
    driver.setRacingMode(true);

    const preventDefault = vi.fn();
    const handled = driver.handleWheel({ deltaX: 60, deltaY: 2, preventDefault });
    expect(handled).toBe(true);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onActivity).toHaveBeenCalledTimes(1);
    expect(driver.getSteer()).toBeGreaterThan(0.4);
    expect(driver.isActive()).toBe(true);

    // Pure vertical scroll without Shift is ignored
    const verticalPrevent = vi.fn();
    expect(driver.handleWheel({ deltaX: 0, deltaY: 50, preventDefault: verticalPrevent })).toBe(
      false
    );
    expect(verticalPrevent).not.toHaveBeenCalled();

    // Spring-return decay brings steering smoothly back to 0 when fingers stop
    for (let i = 0; i < 60; i++) {
      driver.update(1 / 60);
    }
    expect(driver.getSteer()).toBe(0);
    expect(driver.isActive()).toBe(false);
  });

  it('supports horizontal pointer-drag steering while preserving quick click & clean right-click hop', () => {
    const onQuickLeftTap = vi.fn();
    const onRightHopPress = vi.fn();
    const driver = new TouchpadDriver('auto', 1.0, { onQuickLeftTap, onRightHopPress });
    driver.setRacingMode(true);

    // 1. Short quick click -> fires item tap, no drag steer
    driver.handlePointerDown({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 200, clientY: 200 });
    driver.handlePointerMove({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 204, clientY: 201 });
    driver.handlePointerUp({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 204, clientY: 201 });
    expect(onQuickLeftTap).toHaveBeenCalledTimes(1);
    expect(driver.getSteer()).toBe(0);

    // 2. Horizontal drag -> steers proportionally and does NOT trigger accidental click tap
    driver.handlePointerDown({ pointerId: 2, pointerType: 'mouse', button: 0, clientX: 300, clientY: 200 });
    driver.handlePointerMove({ pointerId: 2, pointerType: 'mouse', button: 0, clientX: 370, clientY: 200 });
    expect(driver.getSteer()).toBeCloseTo(0.5, 2);
    expect(driver.isActive()).toBe(true);
    driver.handlePointerUp({ pointerId: 2, pointerType: 'mouse', button: 0, clientX: 370, clientY: 200 });
    expect(onQuickLeftTap).toHaveBeenCalledTimes(1); // still 1!
    expect(driver.getSteer()).toBe(0);

    // 3. Right-click -> hop-drift press & hold cleanly
    driver.handlePointerDown({ pointerId: 3, pointerType: 'mouse', button: 2, clientX: 250, clientY: 200 });
    expect(onRightHopPress).toHaveBeenCalledTimes(1);
    expect(driver.isRightHopHeld()).toBe(true);
    driver.handlePointerUp({ pointerId: 3, pointerType: 'mouse', button: 2, clientX: 250, clientY: 200 });
    expect(driver.isRightHopHeld()).toBe(false);

    // 4. Touch pointers & interactive UI buttons are ignored
    expect(
      driver.handlePointerDown({ pointerId: 4, pointerType: 'touch', button: 0, clientX: 100, clientY: 100 })
    ).toBe(false);
    expect(
      driver.handlePointerDown({
        pointerId: 5,
        pointerType: 'mouse',
        button: 0,
        clientX: 100,
        clientY: 100,
        target: { closest: () => ({}) },
      })
    ).toBe(false);
  });
});

describe('Chase framing', () => {
  function chase(aspect: number) {
    const rig = new CameraRig();
    const kart = createSimWorld({
      mode: 'timeTrial', seed: 18, humanCount: 1, totalKarts: 1, track: TRACKS[0], characters: CHARACTERS,
    }).state.karts[0];
    Object.assign(kart, { x: 0, y: 0, z: 0, yaw: 0, prevYaw: 0, forwardSpeed: 60, gear: 6 });
    function frame(back = false) {
      kart.z++;
      const cam = rig.updatePlayerCamera(0, kart, 1, 1 / 60, aspect, 'chase', back, kart.z / 60, 'racing');
      cam.updateMatrixWorld();
      return cam;
    }
    for (let i = 0; i < 90; i++) frame();
    return { kart, frame };
  }

  it.each([16 / 10, 16 / 9, 21 / 9, 32 / 9])('keeps the chassis and horizon in frame at speed, aspect %f', aspect => {
    const { kart, frame } = chase(aspect);
    const cam = frame();
    expect(cam.aspect).toBeCloseTo(aspect);
    expect(cam.position.y).toBeCloseTo(CHASE_HEIGHT);
    expect(CHASE_DISTANCE).toBeGreaterThanOrEqual(7.6);
    expect(CHASE_DISTANCE).toBeLessThanOrEqual(8.0);
    expect(CHASE_HEIGHT).toBeGreaterThanOrEqual(2.75);
    expect(CHASE_HEIGHT).toBeLessThanOrEqual(2.95);
    expect(kart.z - cam.position.z).toBeCloseTo(7.95, 1);
    // Normalized device coordinates (bottom -1, top +1).
    const rearTire = new Vector3(0, 0, kart.z - 1).project(cam);
    const helmet = new Vector3(0, 1.55, kart.z).project(cam);
    const horizon = new Vector3(0, 0, kart.z + 200).project(cam);
    expect(rearTire.y).toBeGreaterThan(-0.75);
    expect(rearTire.y).toBeLessThan(-0.30);
    expect(helmet.y - rearTire.y).toBeGreaterThan(0.40);
    expect(horizon.y).toBeLessThan(0.55);
    // Battle balloons stay compact, fanned, well below the rear-view mirror (NDC ~+0.69) and clear of horizon
    expect(BALLOON_SCALE).toBeGreaterThanOrEqual(0.52);
    expect(BALLOON_SCALE).toBeLessThanOrEqual(0.58);
    expect(BALLOON_FAN_SPREAD).toBeGreaterThanOrEqual(0.50);
    const balloonTopY = 0.06 + BALLOON_ANCHOR_Y_OFFSET + BALLOON_STRING_LEN + 0.05 + 0.49 * BALLOON_SCALE;
    const balloonTopNdc = new Vector3(0, balloonTopY, kart.z - 0.88).project(cam);
    expect(balloonTopNdc.y).toBeLessThan(0.25);
    expect(balloonTopNdc.y).toBeLessThan(horizon.y - 0.12);
    for (const back of [true, true, false, true, false]) {
      const view = frame(back);
      const sign = back ? -1 : 1;
      expect((kart.z - view.position.z) * sign).toBeCloseTo(7.95, 1);
      expect(view.getWorldDirection(new Vector3()).z * sign).toBeGreaterThan(0.95);
    }
  });

  it('swings outside a right drift, banks inward, then punches and settles on release', () => {
    const { kart, frame } = chase(1.6);
    kart.driftState = 'right';
    kart.driftTier = 3;
    for (let i = 0; i < 60; i++) frame();
    const cam = frame();
    expect(cam.position.x).toBeGreaterThan(0.7);
    const up = new Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    expect(up.x).toBeLessThan(0);
    const base = cam.fov;
    kart.driftState = 'none';
    kart.driftTier = 0;
    kart.boostTier = 3;
    kart.boostTimer = 2;
    for (let i = 0; i < 7; i++) frame();
    expect(cam.fov).toBeGreaterThan(base + 8);
    expect(kart.z - cam.position.z).toBeGreaterThan(8.4);
    kart.boostTimer = 0;
    for (let i = 0; i < 120; i++) frame();
    expect(cam.fov).toBeCloseTo(base, 1);
    expect(cam.position.x).toBeCloseTo(0, 2);
  });
});

describe('InputManager integration (multi-device merge, auto-accel, toasts, haptics, Tesla)', () => {
  let mockWin: MockWindowTarget;
  let mockPads: Array<GamepadLike | null>;

  beforeEach(() => {
    mockWin = new MockWindowTarget();
    mockPads = [];
    vi.stubGlobal('window', mockWin);
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) QtCarBrowser Tesla/2026',
      maxTouchPoints: 5,
      getGamepads: () => mockPads,
      vibrate: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('holds X for rear view without using an item, including between sim ticks', () => {
    const im = new InputManager(DEFAULT_KEY_BINDINGS, DEFAULT_CONTROLLER_SETTINGS);
    im.setRacingMode(true);
    const press = (code: string) => mockWin.dispatch('keydown', { code, target: null, preventDefault: vi.fn() });
    press('KeyX');
    expect(im.getLookBackMask(1)).toBe(1);
    for (let i = 0; i < 3; i++) {
      expect(im.pollInputs(1)[0]).toMatchObject({
        lookBack: true, useItem: false, useItemHeld: false, hopDrift: false, aimBackward: false,
      });
    }
    mockWin.dispatch('keyup', { code: 'KeyX' });
    expect(im.getLookBackMask(1)).toBe(0);
    expect(im.pollInputs(1)[0].lookBack).toBe(false);
    for (const code of ['Space', 'ShiftLeft', 'ShiftRight']) {
      press(code);
      expect(im.consumeEdgeActions()).toMatchObject({ cameraToggle: false, pause: false });
      for (let i = 0; i < 2; i++) {
        expect(im.pollInputs(1)[0]).toMatchObject({
          hopDrift: true, lookBack: false, useItem: false, useItemHeld: false, aimBackward: false,
        });
      }
      mockWin.dispatch('keyup', { code });
      expect(im.pollInputs(1)[0].hopDrift).toBe(false);
    }
    im.setKeyBindings({ ...DEFAULT_KEY_BINDINGS, brake: 'KeyX' });
    press('KeyX');
    expect(im.pollInputs(1)[0]).toMatchObject({ lookBack: false, brake: 1 });
    im.dispose();
  });

  it.each(['arcade', 'classic', 'onehand'] as const)('keeps D-pad Up independent of RB on %s', gamepadPreset => {
    const im = new InputManager(DEFAULT_KEY_BINDINGS, { ...DEFAULT_CONTROLLER_SETTINGS, gamepadPreset });
    im.setRacingMode(true);
    mockPads = [makePad({}), makePad({ index: 1, buttons: { 12: true, 5: true } })];
    im.consumeEdgeActions();
    expect(im.getLookBackMask(2)).toBe(2);
    expect(im.getLookBackMask(1)).toBe(1);
    expect(im.pollInputs(2)[1]).toMatchObject({ lookBack: true, hopDrift: true, useItemHeld: false });
    mockPads[1] = makePad({ index: 1, buttons: { 5: true } });
    im.consumeEdgeActions();
    expect(im.getLookBackMask(2)).toBe(0);
    expect(im.pollInputs(2)[1]).toMatchObject({ lookBack: false, hopDrift: true });
    im.dispose();
  });

  it('detects Tesla browser, touch capability, hot-plug toasts (event + poll fallback), and 2P compaction', () => {
    const im = new InputManager(DEFAULT_KEY_BINDINGS, DEFAULT_CONTROLLER_SETTINGS);
    const toasts: Array<{ msg: string; family: GamepadGlyphFamily }> = [];
    const unsub = im.onControllerToast((msg, family) => toasts.push({ msg, family }));

    const initStatus = im.getInputStatus();
    expect(initStatus.isTeslaBrowser).toBe(true);
    expect(initStatus.isTouchCapable).toBe(true);
    expect(initStatus.activeDevice).toBe('keyboard');

    // Simulate Chromium/Tesla polling discovery (no gamepadconnected event!) with sparse hole at index 0
    const padP1 = makePad({ index: 1, id: 'Xbox Wireless Controller (Vendor: 045e)', axes: [0.9, 0, 0, 0] });
    const padP2 = makePad({ index: 3, id: 'DualSense Wireless Controller (Vendor: 054c)', axes: [-0.9, 0, 0, 0] });
    mockPads = [null, padP1, null, padP2];

    const status = im.getInputStatus();
    expect(status.connectedControllers).toHaveLength(2);
    expect(status.connectedControllers[0].slot).toBe(0);
    expect(status.connectedControllers[0].family).toBe('xbox');
    expect(status.connectedControllers[1].slot).toBe(1);
    expect(status.connectedControllers[1].family).toBe('playstation');
    expect(toasts).toHaveLength(2);
    expect(toasts[0].msg).toContain('Connected (P1)');
    expect(toasts[1].msg).toContain('Connected (P2)');

    // Second poll does NOT emit duplicate toasts
    im.getInputStatus();
    expect(toasts).toHaveLength(2);

    // 2P polling routes compacted slots cleanly to P1 and P2
    const frames = im.pollInputs(2);
    expect(frames[0].steer).toBeGreaterThan(0.6);
    expect(frames[1].steer).toBeLessThan(-0.6);

    // Disconnect padP2 -> emits disconnect toast
    mockPads = [null, padP1, null, null];
    im.getInputStatus();
    expect(toasts).toHaveLength(3);
    expect(toasts[2].msg).toContain('Disconnected');

    unsub();
    im.dispose();
  });

  it('merges virtual touch state, touchpad wheel steer, clean right-click hop, and countdown-safe auto-accelerate', () => {
    const im = new InputManager(DEFAULT_KEY_BINDINGS, {
      ...DEFAULT_CONTROLLER_SETTINGS,
      autoAccelerate: true,
    });
    im.setRacingMode(true);
    im.setTouchOverlayActive(true);

    // During countdown (via countdownTick event), auto-accelerate MUST NOT hold gas (prevents over-rev stall!)
    im.triggerHapticsForEvents([{ type: 'countdownTick', value: 3 }], [0]);
    const countdownFrame = im.pollInputs(1)[0];
    expect(countdownFrame.throttle).toBe(0);

    // Manual touch gas still works during countdown for Start-Rev boosts!
    im.setTouchInputState({
      steer: -0.6,
      throttle: 1,
      brake: 0,
      hopDrift: false,
      useItemHeld: false,
      aimBackward: false,
      lookBack: false,
    });
    expect(im.pollInputs(1)[0].throttle).toBe(1);
    expect(im.pollInputs(1)[0].steer).toBeCloseTo(-0.6, 3);

    // Clear touch gas, fire raceGo -> auto-accelerate engages smoothly!
    im.setTouchInputState({
      steer: 0,
      throttle: 0,
      brake: 0,
      hopDrift: false,
      useItemHeld: false,
      aimBackward: false,
      lookBack: false,
    });
    im.triggerHapticsForEvents([{ type: 'raceGo' }], [0]);
    expect(im.pollInputs(1)[0].throttle).toBe(1);

    // Holding brake overrides auto-accelerate
    im.setTouchInputState({
      steer: 0,
      throttle: 0,
      brake: 0.8,
      hopDrift: false,
      useItemHeld: false,
      aimBackward: false,
      lookBack: false,
    });
    const brakingFrame = im.pollInputs(1)[0];
    expect(brakingFrame.brake).toBeCloseTo(0.8, 3);
    expect(brakingFrame.throttle).toBe(0);

    // Touch tap latches fire item & hop reliably
    im.setTouchInputState({
      steer: 0,
      throttle: 0,
      brake: 0,
      hopDrift: false,
      useItemHeld: false,
      aimBackward: false,
      lookBack: false,
    });
    im.triggerTouchUseItemTap();
    im.triggerTouchHopTap();
    const tapFrame = im.pollInputs(1)[0];
    expect(tapFrame.useItem).toBe(true);
    expect(tapFrame.hopDrift).toBe(true);

    // Right-click fires hopDrift WITHOUT aimBackward (fixes legacy bug)
    mockWin.dispatch('pointerdown', { pointerId: 9, pointerType: 'mouse', button: 2, clientX: 100, clientY: 100 });
    const rightClickFrame = im.pollInputs(1)[0];
    expect(rightClickFrame.hopDrift).toBe(true);
    expect(rightClickFrame.aimBackward).toBe(false);
    mockWin.dispatch('pointerup', { pointerId: 9, pointerType: 'mouse', button: 2, clientX: 100, clientY: 100 });

    // Horizontal touchpad wheel feeds steer and switches activeDevice to 'touchpad'
    mockWin.dispatch('wheel', { deltaX: 80, deltaY: 0, preventDefault: vi.fn() });
    const wheelFrame = im.pollInputs(1)[0];
    expect(wheelFrame.steer).toBeGreaterThan(0.4);
    expect(im.getInputStatus().activeDevice).toBe('touchpad');

    im.dispose();
  });

  it('prevents held Start button from double-triggering pause menu, unlocks audio on gamepad input, and triggers haptics', () => {
    const playEffect = vi.fn().mockResolvedValue(undefined);
    mockPads = [makePad({ index: 0, buttons: { 9: true }, vibrationActuator: { playEffect } })];

    const im = new InputManager(DEFAULT_KEY_BINDINGS, {
      ...DEFAULT_CONTROLLER_SETTINGS,
      rumbleEnabled: true,
    });
    im.setRacingMode(true);

    // Pressing Start during racing emits pause edge + audio unlock
    const edges = im.consumeEdgeActions();
    expect(edges.pause).toBe(true);
    expect(im.consumeAudioUnlockActivity()).toBe(true);

    // Transitioning to pause screen while Start is STILL held must NOT emit 'start' immediately!
    im.setRacingMode(false);
    expect(im.consumeMenuNavActions(1000)).toEqual([]);

    // Releasing and pressing A confirms in menu
    mockPads = [makePad({ index: 0, buttons: {}, vibrationActuator: { playEffect } })];
    expect(im.consumeMenuNavActions(1050)).toEqual([]);
    mockPads = [makePad({ index: 0, buttons: { 0: true }, vibrationActuator: { playEffect } })];
    expect(im.consumeMenuNavActions(1100)).toEqual(['confirm']);

    // SimEvent haptics map human kart impacts to rumble and ignore CPU-only events
    const cpuOnlyEvents: SimEvent[] = [{ type: 'driftTierUp', kartId: 5, tier: 2 }];
    im.triggerHapticsForEvents(cpuOnlyEvents, [0]);
    expect(playEffect).not.toHaveBeenCalled();

    const hitEvents: SimEvent[] = [
      { type: 'itemHit', victimId: 0, attackerId: 3, kind: 'greenMelon', x: 0, y: 0, z: 0 },
    ];
    im.triggerHapticsForEvents(hitEvents, [0]);
    expect(playEffect).toHaveBeenCalledTimes(1);

    // Disabling rumble suppresses actuator calls
    im.setControllerSettings({ ...DEFAULT_CONTROLLER_SETTINGS, rumbleEnabled: false });
    im.triggerHapticsForEvents([{ type: 'explosion', x: 0, y: 0, z: 0, radius: 5 }], [0]);
    expect(playEffect).toHaveBeenCalledTimes(1);

    im.dispose();
  });

  it('isolates P2 Right Shift and P3 KeyJ from P1 in split-screen while preserving 1P aliases', () => {
    const im = new InputManager(DEFAULT_KEY_BINDINGS, DEFAULT_CONTROLLER_SETTINGS);
    im.setRacingMode(true);
    const down = (code: string) =>
      mockWin.dispatch('keydown', { code, repeat: false, target: null, preventDefault: vi.fn() });
    const up = (code: string) => mockWin.dispatch('keyup', { code });

    // 2P: P2 Right Shift hops P2 only — never makes P1 hop
    down('ShiftRight');
    const twoP = im.pollInputs(2);
    expect(twoP[0].hopDrift).toBe(false);
    expect(twoP[1].hopDrift).toBe(true);
    up('ShiftRight');

    // Quick sub-tick tap of ShiftRight before polling in 2P also never leaks to P1
    down('ShiftRight');
    up('ShiftRight');
    const twoPTap = im.pollInputs(2);
    expect(twoPTap[0].hopDrift).toBe(false);
    expect(twoPTap[1].hopDrift).toBe(true);

    // 3P: P3 KeyJ steers P3 left only — never fires P1's held item
    down('KeyJ');
    const threeP = im.pollInputs(3);
    expect(threeP[0].useItem).toBe(false);
    expect(threeP[0].useItemHeld).toBe(false);
    expect(threeP[2].steer).toBe(-1);
    up('KeyJ');

    // Quick sub-tick tap of KeyJ before polling in 3P never fires P1's item
    down('KeyJ');
    up('KeyJ');
    const threePTap = im.pollInputs(3);
    expect(threePTap[0].useItem).toBe(false);
    expect(threePTap[0].useItemHeld).toBe(false);

    // 1P ergonomic aliases (ShiftRight hop, KeyJ/Enter item) still work cleanly in single-player
    down('KeyJ');
    up('KeyJ');
    expect(im.pollInputs(1)[0].useItem).toBe(true);

    down('Enter');
    up('Enter');
    expect(im.pollInputs(1)[0].useItem).toBe(true);

    im.dispose();
  });

  it('never consumes P1 held item or triggers hop when resuming from pause via Enter or Space', () => {
    const im = new InputManager(DEFAULT_KEY_BINDINGS, DEFAULT_CONTROLLER_SETTINGS);
    const down = (code: string, repeat = false) =>
      mockWin.dispatch('keydown', { code, repeat, target: null, preventDefault: vi.fn() });
    const up = (code: string) => mockWin.dispatch('keyup', { code });

    // Enter racing, then pause
    im.setRacingMode(true);
    im.setRacingMode(false);

    // Press Enter while paused to confirm RESUME RACE, then transition back to racing
    down('Enter');
    im.setRacingMode(true);

    // First resumed tick (while Enter is still physically held AND even on OS key-repeat) must NOT fire item!
    const resumedTick1 = im.pollInputs(1)[0];
    expect(resumedTick1.useItem).toBe(false);
    expect(resumedTick1.useItemHeld).toBe(false);

    down('Enter', true);
    const resumedTick2 = im.pollInputs(1)[0];
    expect(resumedTick2.useItem).toBe(false);
    expect(resumedTick2.useItemHeld).toBe(false);

    // Release Enter; still no spurious item activation
    up('Enter');
    expect(im.pollInputs(1)[0].useItem).toBe(false);

    // Fresh Enter press while racing DOES fire P1 item cleanly
    down('Enter');
    expect(im.pollInputs(1)[0].useItem).toBe(true);
    up('Enter');
    expect(im.pollInputs(1)[0].useItem).toBe(false);

    // Same protection for Space / KeyE pressed while paused
    im.setRacingMode(false);
    down('Space');
    down('KeyE');
    up('KeyE');
    im.setRacingMode(true);
    const afterSpaceResume = im.pollInputs(1)[0];
    expect(afterSpaceResume.hopDrift).toBe(false);
    expect(afterSpaceResume.useItem).toBe(false);
    up('Space');

    im.dispose();
  });
});
