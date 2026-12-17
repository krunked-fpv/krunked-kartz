import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MenusManager } from '../src/ui/menus.js';
import { HudManager } from '../src/ui/hud.js';
import { createDefaultSaveData, cupTrophyKey } from '../src/app/saveManager.js';
import type { BufferGeometry, Mesh, ShaderMaterial } from 'three';
import type { PackManager } from '../src/assets/packManager.js';
import { CHARACTERS, getPowerupDef } from '../src/data/index.js';
import { generateRouletteStrip } from '../src/assets/proceduralArt.js';
import { KartModelManager, resolveEffectiveKartStyle } from '../src/render/kartModels.js';
import { KartTurntable } from '../src/render/kartTurntable.js';
import { TrophyRoomScene } from '../src/render/trophyScene.js';
import { CUP_PREVIEW_KEYS, arenaMapSvg, cupPreviewSrc, icon } from '../src/ui/icons.js';
import { GamepadNavigator } from '../src/ui/gamepadNav.js';
import { ARENAS, CUPS, MISSIONS, TRACKS } from '../src/data/index.js';
import {
  HUD_LEGACY_PX, HUD_SIZES, HUD_UNIT_CSS, hudPx, hudUnitPx, injectArcadeStyles,
} from '../src/ui/styles.js';
import { PlaytestDrawer } from '../src/ui/playtestDrawer.js';

/** A tiny serializable DOM double: enough for the menu renderers to build into. */
class FakeEl {
  className = ''; innerHTML = ''; textContent = ''; title = ''; id = ''; type = '';
  value = ''; min = ''; max = ''; step = ''; checked = false; disabled = false; src = ''; alt = '';
  style: Record<string, unknown> = { setProperty() {}, removeProperty() {} };
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  children: FakeEl[] = [];
  classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  constructor(public tagName: string) {}
  appendChild<T>(c: T): T { this.children.push(c as unknown as FakeEl); return c; }
  append(...cs: FakeEl[]) { this.children.push(...cs); }
  prepend(...cs: FakeEl[]) { this.children.unshift(...cs); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  removeAttribute(k: string) { delete this.attrs[k]; }
  addEventListener() {} removeEventListener() {}
  inert = false;
  onclick = () => {};
  contains() { return false; }
  getAnimations() { return []; }
  replaceChildren() { this.children = []; }
  control(id: string): FakeEl {
    const queue: FakeEl[] = [this];
    for (const el of queue) {
      if (el.attrs['data-nav-id'] === id) return el;
      queue.push(...el.children.filter(c => c instanceof FakeEl));
    }
    throw Error('Missing control ' + id);
  }
  querySelector(selector: string) { return selector === '.kk-standing-portrait' ? new FakeEl('span') : null; } querySelectorAll() { return []; }
  getContext() { return null; } focus() {} remove() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }; }
  /** Everything a player could read: markup, text, labels. */
  dump(): string {
    return [this.innerHTML, this.textContent, this.title, ...Object.values(this.attrs),
      ...this.children.map(c => (c instanceof FakeEl ? c.dump() : String(c)))].join('\n');
  }
}

function fakeDocument() {
  return {
    createElement: (tag: string) => new FakeEl(tag),
    createElementNS: (_ns: string, tag: string) => new FakeEl(tag),
    getElementById: () => null,
    head: new FakeEl('head'),
    body: new FakeEl('body'),
    activeElement: null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
}

/** Pixel size of a RIFF WebP (lossy VP8, lossless VP8L or extended VP8X). */
function webpSize(b: Buffer): { width: number; height: number } | null {
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = b.toString('ascii', 12, 16);
  if (chunk === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  if (chunk === 'VP8L') {
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  return null;
}

/** A MenusManager shell with a fake overlay and no-op callbacks. */
function fakeMenus(extra: Record<string, unknown> = {}) {
  const overlay = new FakeEl('div');
  const cb = new Proxy({}, { get: () => vi.fn() });
  const menu = Object.assign(Object.create(MenusManager.prototype), {
    overlay, stage: overlay, cb, animateNextRender: false, fullscreenBtns: [], promptBarOpts: {},
    lastPackStatus: { mode: 'builtin', customAvailable: false, missing: [], loaded: [] },
    lastInputStatus: { activeDevice: 'keyboard', activeGlyphFamily: 'generic', connectedControllers: [] },
    packManager: { getMode: () => 'builtin', getStatus: () => ({ mode: 'builtin' }) },
    ...extra,
  });
  return { menu, overlay };
}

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

describe('Nintendo HUD sizing', () => {
  // Standard 16:9 and 16:10 desktop / laptop panes.
  const panes = [[1920, 1080], [2560, 1440], [1440, 900], [1680, 1050], [1366, 768], [1280, 800], [1280, 720]] as const;

  it('sizes the race HUD in HUD pixels that grow with the screen', () => {
    const doc = fakeDocument();
    vi.stubGlobal('document', doc);
    injectArcadeStyles();
    const css = (doc.head.children[0] as FakeEl).textContent;
    expect(css).toContain(`--kk-u: ${HUD_UNIT_CSS}`);
    expect(css).toMatch(/\.kk-hud-root \{\s*container-type: size;/);
    expect(css).toContain(`width: calc(var(--kk-u) * ${HUD_SIZES.itemBox})`);
    expect(css).toContain(`font-size: calc(var(--kk-u) * ${HUD_SIZES.rankNum})`);
    expect(css).toContain(`width: calc(var(--kk-u) * ${HUD_SIZES.minimap})`);
    // Ultrawide panes keep the 1P corners inside a centred 16:9 column.
    expect(css).toContain('--kk-hud-x: max(');
    expect(css).toContain('177.78cqh');
  });

  it('inks display lettering with a thin em-scaled stroke and one hard drop, never stacked outlines', () => {
    const doc = fakeDocument();
    vi.stubGlobal('document', doc);
    injectArcadeStyles();
    const css = (doc.head.children[0] as FakeEl).textContent;
    // Every stroke uses the shared token; no fixed px / HUD-unit strokes that eat small glyphs.
    const strokes = [...css.matchAll(/-webkit-text-stroke(?:-width)?:\s*([^;]+);/g)].map(m => m[1].trim());
    expect(strokes.length).toBeGreaterThan(15);
    for (const s of strokes) expect(s === '0' || s === 'var(--kk-ink-stroke) #000', s).toBe(true);
    const token = /--kk-ink-stroke:\s*max\(1px,\s*([\d.]+)em\)/.exec(css);
    expect(Number(token?.[1])).toBeLessThanOrEqual(0.08);
    // No multi-layer black outline shadows on text (one crisp offset drop only).
    for (const [, value] of css.matchAll(/text-shadow:\s*([^;]+);/g)) {
      expect((value.match(/#000/g) ?? []).length, value).toBeLessThanOrEqual(1);
    }
    // Results / podium rank coins: upright numerals, the tiny suffix is never stroked.
    expect(css).toMatch(/\.kk-rank-badge b \{[^}]*font-style: normal;[^}]*-webkit-text-stroke: var\(--kk-ink-stroke\) #000;/);
    expect(css).not.toMatch(/\.kk-rank-badge i \{[^}]*-webkit-text-stroke/);
    // Overlay stages cannot be scrolled by focus / scrollIntoView (header clipping).
    expect(css).toMatch(/\.kk-menu-overlay \{[^}]*overflow: clip;/);
  });

  it('keeps lower ranks bright and frames the timer, rings and shrooms on one plate', () => {
    const doc = fakeDocument();
    vi.stubGlobal('document', doc);
    injectArcadeStyles();
    const css = (doc.head.children[0] as FakeEl).textContent;
    const luma = (hex: string) => {
      const n = parseInt(hex.slice(1), 16);
      return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
    };
    for (const rank of [4, 5, 6, 7, 8]) {
      const rule = new RegExp(`\\.kk-pos-box\\[data-rank='${rank}'\\] \\{ --rank-fill: linear-gradient\\(([^;]+)\\); \\}`).exec(css);
      expect(rule, `rank ${rank}`).not.toBeNull();
      // Even the darkest stop stays a vivid, light arcade colour (no burgundy / purple-black).
      const darkest = Math.min(...[...rule![1].matchAll(/#[0-9a-f]{6}/gi)].map(m => luma(m[0])));
      expect(darkest, `rank ${rank}`).toBeGreaterThan(0.4);
    }
    expect(css).toMatch(/\.kk-stat-plate \{[^}]*background: linear-gradient\(180deg, rgba\(20, 40, 108/);
  });

  it('roughly doubles the rank badge and lands the item box at 110-130 px on 1080p', () => {
    const item1080 = hudPx('itemBox', 1920, 1080);
    expect(item1080).toBeGreaterThanOrEqual(110);
    expect(item1080).toBeLessThanOrEqual(130);
    expect(hudPx('rankNum', 1920, 1080) / HUD_LEGACY_PX.rankNum).toBeGreaterThanOrEqual(2.2);
    for (const [w, h] of panes) {
      const at = `${w}x${h}`;
      expect(hudPx('rankNum', w, h) / HUD_LEGACY_PX.rankNum, at).toBeGreaterThanOrEqual(1.95);
      expect(hudPx('itemBox', w, h), at).toBeGreaterThan(HUD_LEGACY_PX.itemBox * 1.25);
      expect(hudPx('speedNum', w, h), at).toBeGreaterThan(HUD_LEGACY_PX.speedNum * 1.6);
      expect(hudPx('lapVal', w, h), at).toBeGreaterThan(HUD_LEGACY_PX.lapVal * 2);
      expect(hudPx('timer', w, h), at).toBeGreaterThan(HUD_LEGACY_PX.timer * 1.4);
      expect(hudPx('minimap', w, h), at).toBeGreaterThan(HUD_LEGACY_PX.minimap);
    }
    // An ultrawide grows no further than the 16:9 screen of the same height.
    expect(hudUnitPx(3440, 1440)).toBe(hudUnitPx(2560, 1440));
    expect(hudUnitPx(2560, 1080)).toBe(hudUnitPx(1920, 1080));
    // Phones keep their tuned floor.
    expect(hudUnitPx(844, 390)).toBeCloseTo(0.85);
  });
});

describe('Stadium menus', () => {
  it('ships the full-size curtain within its download budget', () => {
    const bytes = readFileSync('public/ui/title-banner.webp');
    expect(webpSize(bytes)).toEqual({ width: 1920, height: 1080 });
    expect(bytes.length).toBeLessThanOrEqual(260_000);
  });

  it('hands off focus and hit testing before the shutter moves, including instant warps', () => {
    const doc = fakeDocument();
    vi.stubGlobal('document', doc);
    const curtain = new FakeEl('div');
    const stage = new FakeEl('div');
    const toggle = vi.spyOn(curtain.classList, 'toggle');
    const { menu } = fakeMenus({ stage, curtain });
    for (const instant of [false, true]) {
      menu.setCurtain(false, instant);
      expect(toggle).toHaveBeenLastCalledWith('is-rolled-up', true);
      expect(curtain.style.pointerEvents).toBe('none');
      expect(curtain.getAttribute('aria-hidden')).toBe('true');
      expect(curtain.inert).toBe(true);
      expect(stage.inert).toBe(false);
      menu.setCurtain(true, instant);
      expect(toggle).toHaveBeenLastCalledWith('is-rolled-up', false);
      expect(curtain.style.pointerEvents).toBe('auto');
      expect(curtain.getAttribute('aria-hidden')).toBe('false');
      expect(curtain.inert).toBe(false);
      expect(stage.inert).toBe(true);
    }
    injectArcadeStyles();
    const css = doc.head.children[0].textContent;
    expect(css).toContain('transform: translate3d(0, -100%, 0)');
    expect(css).toContain('transition: transform 380ms');
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.kk-menu-overlay \*[^}]*transition: none/);
  });

  it('keeps the four mode cards, utilities, live pack action and player selector wired', () => {
    vi.stubGlobal('document', fakeDocument());
    const save = createDefaultSaveData();
    const curtain = new FakeEl('div');
    const cb = { navigate: vi.fn(), playUiSound: vi.fn(), selectTrophyCharacter: vi.fn(),
      onToggleFullscreen: vi.fn(), setPackMode: vi.fn() };
    const folderInput = { click: vi.fn() };
    const { menu } = fakeMenus({ curtain, cb, folderInput, splitHumanCount: 1,
      nav: { getFocusedElement: vi.fn(), setFocusedElement: vi.fn() },
      rerenderPreservingFocus: vi.fn() });
    menu.renderTitle(save);
    const routes = { gp: 'characterSelect', quick: 'characterSelect', tt: 'characterSelect',
      battle: 'battleSelect', missions: 'missionSelect', trophy: 'trophyRoom', options: 'options', split: 'modeSelect' };
    for (const [id, screen] of Object.entries(routes)) {
      curtain.control('title-' + id).onclick();
      expect(cb.navigate).toHaveBeenLastCalledWith(screen);
    }
    curtain.control('title-fullscreen').onclick();
    expect(cb.onToggleFullscreen).toHaveBeenCalledOnce();
    expect(curtain.control('title-manage').title).toBe('Manage Art Packs');
    for (const count of [1, 2, 3, 4]) {
      curtain.control('title-p-' + count).onclick();
      curtain.control('title-gp').onclick();
      expect(menu.splitHumanCount).toBe(count);
      curtain.control('title-battle').onclick();
      expect(menu.battlePlayers).toBe(count);
    }
    curtain.control('title-tt').onclick();
    expect(menu.splitHumanCount).toBe(1);
    curtain.control('title-art-pack').onclick();
    expect(folderInput.click).toHaveBeenCalledOnce();
    for (const mode of ['builtin', 'custom']) {
      curtain.replaceChildren();
      menu.lastPackStatus = { mode, customAvailable: true };
      menu.renderTitle(save);
      const pack = curtain.control('title-art-pack');
      expect(pack.innerHTML).toContain(mode === 'builtin' ? 'USE CUSTOM PACK' : 'USE BUILT-IN ART');
      pack.onclick();
      expect(cb.setPackMode).toHaveBeenLastCalledWith(mode === 'builtin' ? 'custom' : 'builtin');
    }
  });

  it('passes speed and direction through to launches and exposes both kart styles', () => {
    vi.stubGlobal('document', fakeDocument());
    const save = createDefaultSaveData();
    const cb = { playUiSound: vi.fn(), selectSpeedClass: vi.fn(), startTimeTrial: vi.fn(),
      updateRenderSettings: vi.fn() };
    const { menu, overlay } = fakeMenus({ cb, destination: 'timeTrial', trackEraFilter: 'all',
      selectedCharactersBySlot: [save.selectedCharacterId], selectedMirror: false,
      rerenderPreservingFocus: vi.fn() });
    for (const prefix of ['char', 'cup', 'track']) {
      const settings = menu.raceSettings(save, prefix);
      for (const i of [0, 1, 2, 3]) {
        settings.control(prefix + '-sc-' + i).onclick();
        expect(cb.selectSpeedClass).toHaveBeenLastCalledWith(i);
      }
      settings.control(prefix + '-normal').onclick();
      expect(menu.selectedMirror).toBe(false);
      settings.control(prefix + '-mirror').onclick();
      expect(menu.selectedMirror).toBe(true);
    }
    menu.renderTrackSelect({ ...save, selectedSpeedClass: 3 });
    overlay.control('track-' + TRACKS[0].id).onclick();
    expect(cb.startTimeTrial).toHaveBeenCalledWith(TRACKS[0].id, {
      characterId: save.selectedCharacterId, speedClass: 3, mirror: true,
    });
    expect(overlay.dump().match(/Best Race/g)).toHaveLength(48);
    menu.renderOptions(save);
    for (const kartStyle of ['2d', '3d']) {
      overlay.control('opt-kart-style-' + kartStyle).onclick();
      expect(cb.updateRenderSettings).toHaveBeenLastCalledWith({ kartStyle });
    }
    expect(overlay.dump()).toMatch(/>X<\/span> Look Behind/);
  });

  it('keeps horizontal navigation on the mode row even when utilities are closer', () => {
    vi.stubGlobal('HTMLInputElement', class {});
    vi.stubGlobal('HTMLSelectElement', class {});
    const tile = (left: number, top: number, width: number, height: number) => {
      const btn = new FakeEl('button');
      btn.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height });
      return Object.assign(btn, { isConnected: true, click: vi.fn() }) as unknown as HTMLElement;
    };
    const gp = tile(0, 0, 280, 120);
    const tt = tile(300, 0, 280, 120);
    const quick = tile(145, 140, 102, 38);
    const root = Object.assign(new FakeEl('div'), { contains: () => true });
    const nav = new GamepadNavigator(root as unknown as HTMLElement);
    vi.spyOn(nav, 'getFocusableElements').mockReturnValue([gp, tt, quick]);
    nav.setFocusedElement(gp);
    nav.handleAction('right');
    nav.handleAction('confirm');
    expect(tt.click).toHaveBeenCalledOnce();
    nav.handleAction('left');
    expect(nav.getFocusedElement()).toBe(gp);
    nav.handleAction('down');
    expect(nav.getFocusedElement()).toBe(quick);
  });

  it('gives every mission four thresholds, a time limit and a launch action', () => {
    vi.stubGlobal('document', fakeDocument());
    const cb = { playUiSound: vi.fn(), startMission: vi.fn() };
    const { menu, overlay } = fakeMenus({ cb, missionTypeFilter: 'all',
      getPreviewClone: () => new FakeEl('canvas') });
    menu.renderMissionSelect(createDefaultSaveData());
    const text = overlay.dump();
    expect(text.match(/kk-target-time/g)).toHaveLength(16);
    for (const medal of ['bronze', 'silver', 'gold', 'master']) {
      expect(text.match(new RegExp('kk-medal-' + medal, 'g'))).toHaveLength(16);
    }
    for (const mission of MISSIONS) {
      overlay.control('mission-' + mission.id).onclick();
      expect(cb.startMission).toHaveBeenLastCalledWith(mission.id);
    }
  });

  it('builds eight compact ribbons with both record chips and the local player badge', () => {
    const doc = fakeDocument();
    vi.stubGlobal('document', doc);
    const karts = CHARACTERS.slice(0, 8).map((c, i) => ({
      characterId: c.id, displayName: c.displayName, rank: i + 1, isHuman: i === 1,
      humanIndex: 0, rings: 0, goldenShrooms: 0, finishTimeSec: 90 + i,
    }));
    const { menu, overlay } = fakeMenus({ startConfetti: vi.fn(), lastFinishSummary: {
      mode: 'quickRace', state: { karts }, isNewBestRace: true, isNewBestLap: true, newlyUnlockedIds: [],
    } });
    menu.renderRaceResults(createDefaultSaveData());
    const text = overlay.dump();
    expect(text).toContain('NEW RECORD!');
    expect(text).toContain('NEW BEST LAP!');
    expect(text).toContain('>P1</span>');
    expect([...text.matchAll(/aria-label="(\d\w\w) place"/g)].map(m => m[1]))
      .toEqual(['1ST','2ND','3RD','4TH','5TH','6TH','7TH','8TH']);
    injectArcadeStyles();
    expect(doc.head.children[0].textContent).toMatch(/\.kk-menu-overlay \.kk-standing \{[^}]*min-height: 0;[^}]*padding: 2px/);
  });
});

describe('Nintendo menus', () => {
  it('ships one light 16:9 in-engine biome postcard per cup', () => {
    expect(CUPS).toHaveLength(12);
    expect(readdirSync('public/previews/cups').sort())
      .toEqual([...CUP_PREVIEW_KEYS].map(k => `${k}.webp`).sort());
    const files = new Set<string>();
    for (const cup of CUPS) {
      const src = cupPreviewSrc(cup.id);
      expect(src, cup.id).toMatch(/^previews\/cups\/[a-z]+\.webp$/);
      files.add(src!);
      const bytes = readFileSync(`public/${src}`);
      expect(bytes.length, src!).toBeLessThanOrEqual(45_000);
      expect(webpSize(bytes), src!).toEqual({ width: 640, height: 360 });
    }
    expect(files.size).toBe(12);
  });

  it('shows the biome postcard and era pill on every cup card, a medal only once won', () => {
    vi.stubGlobal('document', fakeDocument());
    const save = createDefaultSaveData();
    const won = CUPS[2];
    save.cupTrophies[cupTrophyKey(won.id, save.selectedSpeedClass, false)] = 'gold';
    const { menu, overlay } = fakeMenus({
      cupEraFilter: 'all', selectedMirror: false, splitHumanCount: 1,
      selectedCharactersBySlot: ['racer-01', 'racer-02', 'racer-03', 'racer-04'],
    });
    menu.renderCupSelect(save);
    const text = overlay.dump();
    expect(text).not.toContain('kk-cup-emblem');
    for (const cup of CUPS) expect(text).toContain(`src="${cupPreviewSrc(cup.id)}"`);
    expect(text.match(/class="kk-pill kk-pill-[a-z0-9]+ kk-cup-era"/g)).toHaveLength(12);
    expect(text.match(/class="kk-cup-medal kk-medal-[a-z]+"/g)).toEqual(['class="kk-cup-medal kk-medal-gold"']);
  });

  it('shows Battle Mania arenas as mini-maps with no dev telemetry', () => {
    vi.stubGlobal('document', fakeDocument());
    const { menu, overlay } = fakeMenus({
      battlePlayers: 1, selectedBattleMode: 'elimination', arenaLayoutFilter: 'all',
      selectedCharactersBySlot: ['racer-01', 'racer-02', 'racer-03', 'racer-04'],
    });
    menu.renderBattleSelect(createDefaultSaveData());
    const text = overlay.dump();
    for (const arena of ARENAS) {
      expect(text).toContain(arena.name);
      const map = arenaMapSvg(arena);
      expect(map).toContain('class="kk-arena-map"');
      expect(map).toContain('kk-am-wall');
      expect(text).toContain(map);
    }
    expect(text).not.toMatch(/Obstacles:|Size:|Pads:/);
    expect(text).toContain('BATTLE! 1P');
    for (const mode of ['elimination', 'relic', 'gloveKO']) {
      expect(overlay.control('battle-mode-' + mode)).toBeDefined();
    }
  });

  it('keeps Classic 60 Hz Snap out of main Options and in the F9 Playtest Drawer', () => {
    vi.stubGlobal('document', fakeDocument());
    const save = createDefaultSaveData();
    const { menu, overlay } = fakeMenus({ controllerSettings: save.controllerSettings });
    menu.renderOptions(save);
    const text = overlay.dump();
    expect(text).toContain('OPTIONS &amp; CONTROLS');
    expect(text).not.toMatch(/60 ?Hz Snap|classic60Snap/i);
    // The keyboard reference names the real bindings for hop / drift and look behind.
    expect(text).toContain('Hop / Drift');
    expect(text).toContain('Look Behind');

    // The dev-facing render toggle now lives in the F9 drawer only.
    expect(typeof PlaytestDrawer.prototype.setClassic60Snap).toBe('function');
    expect(readFileSync('src/ui/playtestDrawer.ts', 'utf8')).toContain('CLASSIC 60 HZ SNAP');
    expect(readFileSync('src/ui/menus.ts', 'utf8')).not.toMatch(/60 ?Hz Snap/i);
  });
});
