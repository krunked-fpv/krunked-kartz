import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MenusManager } from '../src/ui/menus.js';
import { createDefaultSaveData } from '../src/app/saveManager.js';
import type { BufferGeometry, Mesh, ShaderMaterial } from 'three';
import type { PackManager } from '../src/assets/packManager.js';
import { CHARACTERS } from '../src/data/index.js';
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
