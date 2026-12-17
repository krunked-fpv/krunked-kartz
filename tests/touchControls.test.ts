import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONTROLLER_SETTINGS, DEFAULT_KEY_BINDINGS, type TouchInputSnapshot } from '../src/contracts/index.js';
import { InputManager } from '../src/input/inputManager.js';
import { TouchControlsOverlay } from '../src/ui/touchControls.js';
import { injectArcadeStyles } from '../src/ui/styles.js';

// Use the overlay's real pointer handlers and window fallback without a DOM dependency.
class NodeStub extends EventTarget {
  dataset: Record<string, string> = {};
  style = {};
  hidden = false;
  classList = { toggle: vi.fn(), add: vi.fn(), remove: vi.fn() };
  setAttribute() {}
  appendChild() {}
  append() {}
  remove() {}
  querySelector() { return new NodeStub(); }
  getBoundingClientRect() { return { left: 10, width: 200 }; }
}

function setup() {
  const nodes: NodeStub[] = [];
  const win = new NodeStub();
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', Object.assign(new NodeStub(), {
    createElement: () => {
      const node = new NodeStub();
      nodes.push(node);
      return node;
    },
  }));
  const onHopTap = vi.fn();
  const onUseItemTap = vi.fn();
  const changes: TouchInputSnapshot[] = [];
  const overlay = new TouchControlsOverlay(new NodeStub() as unknown as HTMLElement, {
    onTouchStateChange: state => changes.push(state),
    onHopTap, onUseItemTap, onCameraToggleTap: vi.fn(), onPauseTap: vi.fn(),
    onFullscreenTap: vi.fn(), onTouchActivity: vi.fn(),
  });
  overlay.setRacingVisible(true);
  const node = (id: string) => id === 'window' ? win :
    nodes.find(n => n.dataset.touchAction === id || n.dataset.touchControl === id)!;
  const send = (id: string, type: string, pointerId: number, clientX = 40, pointerType = 'touch') =>
    node(id).dispatchEvent(Object.assign(new Event(type), { pointerId, clientX, clientY: 320, pointerType }));
  return { overlay, node, send, onHopTap, onUseItemTap, latest: () => changes.at(-1) };
}

afterEach(() => vi.unstubAllGlobals());

describe('Arcade touch overlay', () => {
  it('waits for a touch, follows the device, and respects explicit on/off', () => {
    const { overlay, node, send } = setup();
    send('window', 'pointerdown', 1, 40, 'mouse');
    expect(overlay.isVisible()).toBe(false);
    send('window', 'pointerdown', 2);
    expect(overlay.isVisible()).toBe(true);
    expect(node('gas').hidden).toBe(true);
    overlay.setActiveDevice('keyboard');
    expect(overlay.isVisible()).toBe(false);
    overlay.setSettings({ ...DEFAULT_CONTROLLER_SETTINGS, touchControlsMode: 'on', touchAutoGas: false });
    expect(overlay.isVisible()).toBe(true);
    expect(node('gas').hidden).toBe(false);
    overlay.setSettings({ ...DEFAULT_CONTROLLER_SETTINGS, touchControlsMode: 'off' });
    send('window', 'pointerdown', 3);
    expect(overlay.isVisible()).toBe(false);
    overlay.dispose();
  });

  it('slides across the steering seam while drift and item stay independently captured', () => {
    const { send, onHopTap, onUseItemTap, latest, overlay } = setup();
    send('steer-pads', 'pointerdown', 10);
    send('drift', 'pointerdown', 20);
    send('item', 'pointerdown', 30);
    send('steer-pads', 'pointerdown', 40, 200);
    send('window', 'pointermove', 20, 200);
    send('brake', 'pointerdown', 30);
    expect(latest()).toMatchObject({ steer: -1, hopDrift: true, useItemHeld: true, brake: 0 });
    send('steer-pads', 'pointermove', 10, 180);
    send('item', 'lostpointercapture', 20);
    expect(latest()).toMatchObject({ steer: 1, hopDrift: true, useItemHeld: true });
    send('drift', 'pointercancel', 20);
    expect(latest()).toMatchObject({ steer: 1, hopDrift: false, useItemHeld: true });
    send('window', 'pointerup', 10);
    expect(latest()).toMatchObject({ steer: 0, useItemHeld: true });
    send('item', 'lostpointercapture', 30);
    expect(latest()?.useItemHeld).toBe(false);
    expect(onHopTap).toHaveBeenCalledOnce();
    expect(onUseItemTap).toHaveBeenCalledOnce();
    overlay.dispose();
  });

  it('preserves the second hold on a shared pad and clears all fingers on blur', () => {
    const { send, onUseItemTap, latest, overlay } = setup();
    send('item', 'pointerdown', 1);
    send('item', 'pointerdown', 2);
    send('item', 'pointerup', 1);
    expect(onUseItemTap).toHaveBeenCalledOnce();
    expect(latest()?.useItemHeld).toBe(true);
    send('steer-pads', 'pointerdown', 3);
    send('window', 'blur', 0);
    send('window', 'pointermove', 3, 150);
    expect(latest()).toMatchObject({ steer: 0, useItemHeld: false });
    overlay.dispose();
  });

  it('auto-gases only P1 after GO, yields to brake, and honors manual gas over the general assist', () => {
    const input = new InputManager(DEFAULT_KEY_BINDINGS);
    input.setRacingMode(true);
    const gas = () => input.pollInputs(2, false).map(f => f.throttle);
    expect(gas()).toEqual([0, 0]);
    input.setTouchOverlayActive(true);
    expect(input.pollInputs(1, true)[0].throttle).toBe(0);
    expect(gas()).toEqual([1, 0]);
    const neutral = { steer: 0, throttle: 0, brake: 0, hopDrift: false,
      useItemHeld: false, aimBackward: false, lookBack: false };
    input.setTouchInputState({ ...neutral, brake: 1 });
    expect(gas()).toEqual([0, 0]);
    input.setTouchInputState(neutral);
    expect(gas()).toEqual([1, 0]);
    input.setTouchOverlayActive(false);
    expect(gas()).toEqual([0, 0]);
    input.setTouchOverlayActive(true);
    input.setControllerSettings({ ...DEFAULT_CONTROLLER_SETTINGS, touchAutoGas: false, autoAccelerate: true });
    expect(gas()).toEqual([0, 1]);
    input.setTouchInputState({ ...neutral, throttle: 1 });
    expect(gas()).toEqual([1, 1]);
    input.dispose();
  });

  it('compacts portrait minimap and bottom-right speedometer below 640px even before touch activation', () => {
    let css = '';
    vi.stubGlobal('document', {
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
      head: {
        appendChild: (el: { textContent: string }) => {
          css = el.textContent;
        },
      },
    });
    injectArcadeStyles();
    const portraitIdx = css.indexOf('@media (max-width: 640px)');
    expect(portraitIdx).toBeGreaterThan(-1);
    const touchOverrideIdx = css.indexOf('.kk-has-touch-controls .kk-minimap-box:not(.is-split)', portraitIdx);
    const portraitSlice = css.slice(portraitIdx, touchOverrideIdx);
    expect(portraitSlice).toContain('.kk-minimap-box:not(.is-split)');
    expect(portraitSlice).toContain('width: 96px');
    expect(portraitSlice).toContain('.kk-hud-grid.players-1 .kk-hud-br');
    expect(portraitSlice).toContain('transform: scale(0.74)');
  });
});
