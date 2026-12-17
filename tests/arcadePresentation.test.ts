import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MenusManager } from '../src/ui/menus.js';
import { HudManager } from '../src/ui/hud.js';
import { createDefaultSaveData } from '../src/app/saveManager.js';
import type { BufferGeometry, Mesh, ShaderMaterial } from 'three';
import type { PackManager } from '../src/assets/packManager.js';
import { CHARACTERS, getPowerupDef } from '../src/data/index.js';
import { generateRouletteStrip } from '../src/assets/proceduralArt.js';
import { KartModelManager, resolveEffectiveKartStyle } from '../src/render/kartModels.js';
import { KartTurntable } from '../src/render/kartTurntable.js';
import { TrophyRoomScene } from '../src/render/trophyScene.js';
import { icon } from '../src/ui/icons.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Cabinet UI', () => {
  it('uses local lettering and authored icons throughout the player UI', () => {
    const html = readFileSync('index.html', 'utf8');
    const ui = readdirSync('src/ui').filter(f => f.endsWith('.ts'))
      .map(f => readFileSync('src/ui/' + f, 'utf8')).join('\n');
    expect(html + ui).not.toMatch(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F]/u);
    expect(html + ui).not.toMatch(/system-ui|sans-serif|Segoe UI|border-radius:\s*999px/i);
    expect(html).toContain('@font-face');
    expect(readFileSync('src/ui/circuit.woff2').subarray(0, 4).toString()).toBe('wOF2');
    for (const key of ['camera', 'pause', 'cup', 'full'] as const) {
      expect(icon(key)).toContain('<svg');
      expect(icon(key)).toContain('aria-hidden="true"');
    }
  });
});

describe('Character Select portraits', () => {
  const slugs = ['josh', 'krunked', 'scott', 'jared', 'd-love', 'panyard', 'c-wade', 'mowissa', 'violet', 'ozias'];

  it('ships only ten square, transparent, budgeted WebPs', () => {
    expect(readdirSync('public/portraits').sort()).toEqual(slugs.map(s => s + '.webp').sort());
    for (const slug of slugs) {
      const bytes = readFileSync(`public/portraits/${slug}.webp`);
      expect(bytes.length, slug).toBeLessThanOrEqual(60_000);
      expect(bytes.toString('ascii', 8, 16)).toBe('WEBPVP8X');
      expect(bytes[20] & 0x10).toBeTruthy(); // VP8X alpha flag
      expect(bytes.readUIntLE(24, 3) + 1).toBe(256);
      expect(bytes.readUIntLE(27, 3) + 1).toBe(256);
    }
  });

  it('cycles the studio art and editions across the roster, with sprite-only Retro and pack modes', () => {
    const createElement = vi.fn(() => ({
      style: { setProperty: vi.fn() }, dataset: {}, setAttribute: vi.fn(),
      appendChild(child: unknown) { Object.assign(this, { child }); },
    }));
    vi.stubGlobal('document', { createElement });
    const getMode = vi.fn(() => 'builtin');
    const sprite = vi.fn(ch => ch.spriteKey);
    const menu = Object.assign(Object.create(MenusManager.prototype), {
      packManager: { getMode }, getPreviewClone: sprite,
    });
    const save = createDefaultSaveData();
    save.renderSettings.kartStyle = '3d';
    expect(CHARACTERS[1].displayName).toBe('krunked');
    expect(CHARACTERS).toHaveLength(30);
    CHARACTERS.forEach((ch, i) => {
      const frame = menu.createRosterPreview(ch, save);
      expect(frame.child.src).toBe(`portraits/${slugs[i % 10]}.webp`);
      expect(frame.dataset.edition).toBe(i < 10 ? undefined : i < 20 ? '2' : '3');
    });
    expect(sprite).not.toHaveBeenCalled();
    createElement.mockClear();
    for (const [style, mode] of [['2d', 'builtin'], ['3d', 'custom']] as const) {
      save.renderSettings.kartStyle = style;
      getMode.mockReturnValue(mode);
      for (const ch of CHARACTERS) expect(menu.createRosterPreview(ch, save)).toBe(ch.spriteKey);
    }
    expect(createElement).not.toHaveBeenCalled();
  });
});

describe('Mega Nitro', () => {
  it('colors only the firing pane, recovers a skipped use tick, and yields to Golden', () => {
    const hud = Object.assign(Object.create(HudManager.prototype), {
      spawnCallout: vi.fn(), triggerPaneFlash: vi.fn(),
    });
    const classes = new Set<string>();
    const pane = {
      root: { classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) } },
      itemBox: { classList: { add: vi.fn(), remove: vi.fn() } },
      prevHeldItem: null, prevBoostTimer: 0,
    };
    const kart = { id: 1, heldItem: null, boostTimer: 2, boostTier: 3, goldenTimer: 0 };
    const fire = { type: 'itemUse', item: 'boost3', kartId: 1 };
    hud.processTickEventsAndJuice(pane, kart, { tick: 1, events: [{ ...fire, kartId: 2 }] }, false);
    expect(classes.has('is-nitro-active')).toBe(false);
    hud.processTickEventsAndJuice(pane, kart, { tick: 2, events: [fire] }, false);
    expect(classes.has('is-nitro-active')).toBe(true);
    expect(hud.spawnCallout).toHaveBeenCalledWith(pane, 'MEGA NITRO!', 'cyan');
    hud.processTickEventsAndJuice(pane, { ...kart, goldenTimer: 9 }, { tick: 3, events: [] }, false);
    expect(classes.has('is-nitro-active')).toBe(false);
    hud.processTickEventsAndJuice(pane, { ...kart, boostTimer: 0, heldItem: 'boost3' }, { tick: 4, events: [] }, false);
    hud.processTickEventsAndJuice(pane, kart, { tick: 6, events: [] }, false);
    expect(classes.has('is-nitro-active')).toBe(true);
    hud.processTickEventsAndJuice(pane, { ...kart, boostTimer: 0 }, { tick: 130, events: [] }, false);
    expect(classes.has('is-nitro-active')).toBe(false);
  });

  it('paints both plasma jets and a white bolt in the HUD strip cell for boost3', () => {
    const colors = new Set<string>();
    const left = getPowerupDef('boost3').stripIndex * 32;
    const ctx = {
      fillStyle: '', save() {}, restore() {},
      fillRect(x: number, _y: number, width: number) {
        if (x >= left && x + width <= left + 32) colors.add(this.fillStyle);
      },
    };
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
    generateRouletteStrip();
    expect([...colors]).toEqual(expect.arrayContaining(['#00e5ff', '#ff2bd6', '#ffffff']));
    expect(colors.has('#ffb800')).toBe(false);
  });
});

describe('Presentation rig ownership', () => {
  it('cancels podium animation on refresh and never requests the 3D stage in Retro or a Custom Pack', () => {
    const cancel = vi.fn();
    vi.stubGlobal('requestAnimationFrame', vi.fn());
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const getMode = vi.fn(() => 'builtin');
    const save = createDefaultSaveData();
    const menu = Object.assign(Object.create(MenusManager.prototype), {
      packManager: { getMode }, kartTurntable: null,
      turntableRafId: 42, confettiRafId: null, confettiCanvas: null,
    });
    save.renderSettings.kartStyle = '2d';
    expect(menu.activeTurntable(save)).toBeNull();
    expect(menu.kartTurntable).toBeNull();
    save.renderSettings.kartStyle = '3d';
    const stage = menu.activeTurntable(save);
    expect(stage).toBeInstanceOf(KartTurntable);
    menu.resetLiveDomRefs();
    expect(cancel).toHaveBeenCalledWith(42);
    getMode.mockReturnValue('custom');
    expect(menu.activeTurntable(save)).toBeNull();
    getMode.mockReturnValue('builtin');
    expect(menu.activeTurntable(save)).toBe(stage);
    stage.dispose();
  });

  it('uses one WebGL context for all podium places, then restores the square character stage', () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    const bounds = { left: 0, bottom: 220, width: 460, height: 220 };
    const canvas = { width: 112, height: 112, getBoundingClientRect: () => bounds, remove: vi.fn() };
    const gl = {
      domElement: canvas, getContext: () => ({ isContextLost: () => false }),
      clear: vi.fn(), render: vi.fn(), setViewport: vi.fn(), setPixelRatio: vi.fn(),
      setSize: vi.fn(), dispose: vi.fn(), forceContextLoss: vi.fn(), autoClear: true,
    };
    const stage = new KartTurntable();
    Object.assign(stage, { renderer: gl });
    const dispose = vi.spyOn(KartModelManager.prototype, 'dispose');
    const pose = vi.spyOn(KartModelManager.prototype, 'poseShowcase');
    const ranks: number[] = [];
    gl.render.mockImplementation(() => ranks.push(pose.mock.lastCall![1].rank));
    const racers = [2, 1, 3].map((rank, i) => ({
      rank, character: CHARACTERS[i],
      anchor: { getBoundingClientRect: () => ({ left: i * 150, bottom: rank * 20 + 110, width: 110 }) } as HTMLElement,
    }));
    stage.resize(112);
    stage.renderPodium(racers, 1 / 60);
    expect(ranks).toEqual([2, 1, 3]);
    expect(gl.autoClear).toBe(true);
    expect(gl.setViewport).toHaveBeenLastCalledWith(0, 0, 460, 220);
    stage.resize(112);
    expect(gl.setSize).toHaveBeenLastCalledWith(112, 112, false);
    stage.render(CHARACTERS[2], 1 / 60);
    expect(pose.mock.lastCall![1].slot).toBe(0);
    stage.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(gl.dispose).toHaveBeenCalledOnce();
    expect(gl.forceContextLoss).toHaveBeenCalledOnce();
    expect(canvas.remove).toHaveBeenCalledOnce();
  });

  it('lazily reuses one trophy rig, switches to Retro for packs, and releases both caches', () => {
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
    const asset = { width: 512, height: 512 };
    const pack = { getSpriteCanvasOrImage: vi.fn(() => asset), getPaletteCanvasOrImage: vi.fn(() => asset) };
    const room = new TrophyRoomScene(pack as unknown as PackManager);
    const dispose = vi.spyOn(KartModelManager.prototype, 'dispose');
    const model = () => room.scene.getObjectByName('kart-models-3d');
    const sprite = (room as unknown as { kartMesh: Mesh<BufferGeometry, ShaderMaterial> }).kartMesh;
    expect(model()).toBeUndefined();
    room.update(1, CHARACTERS[0], 1.5, '3d');
    const first = model();
    expect(first?.visible).toBe(true);
    expect(sprite.visible).toBe(false);
    room.update(2, CHARACTERS[1], 1.5, '3d');
    expect(model()).toBe(first);
    expect(pack.getSpriteCanvasOrImage).not.toHaveBeenCalled();
    const forced = resolveEffectiveKartStyle({ kartStyle: '3d' }, 'custom');
    room.update(3, CHARACTERS[1], 1.5, forced);
    room.update(4, CHARACTERS[1], 1.5, '2d');
    expect(first?.visible).toBe(false);
    expect(sprite.visible).toBe(true);
    expect(pack.getSpriteCanvasOrImage).toHaveBeenCalledOnce();
    const texture = sprite.material.uniforms.uSpriteTex.value;
    const release = vi.spyOn(texture, 'dispose');
    room.refreshAssets();
    expect(release).toHaveBeenCalledOnce();
    expect(sprite.material.uniforms.uSpriteTex.value).not.toBe(texture);
    room.update(5, CHARACTERS[0], 1.5, '3d');
    expect(model()).toBe(first);
    expect(first?.visible).toBe(true);
    room.dispose();
    expect(model()).toBeUndefined();
    expect(dispose).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });
});
