import { describe, expect, it } from 'vitest';
import { CHARACTERS, TRACKS } from '../src/data/index.js';
import { getKartLook } from '../src/assets/kartArt.js';
import { createSimWorld } from '../src/sim/index.js';
import {
  LEGACY_FX_ANCHORS,
  createResolvedFxAnchors,
  exhaustSideSign,
  resolveFxAnchors,
} from '../src/render/kartFxAnchors.js';
import { KART_MODEL_SCALE, KartModelManager, getChassisFxAnchors } from '../src/render/kartModels.js';

describe('per-kart VFX anchors', () => {
  it('falls back to the exact legacy 2D billboard anchors (twin pipes, wide rear track)', () => {
    const out = resolveFxAnchors(null, createResolvedFxAnchors());
    expect(out).toEqual(LEGACY_FX_ANCHORS);
    expect(out.count).toBe(2);
    expect(out.exX).toBe(0.24);
    expect(out.exY).toBe(0.62);
    expect(out.exZ).toBe(-1.02);
    expect(out.dirR).toBe(0);
    expect(out.dirU).toBe(0.03);
    expect(out.dirF).toBe(-1);
    expect(out.rearX).toBe(0.72);
    expect(out.rearY).toBe(0.06);
    expect(out.rearZ).toBe(-0.78);
    expect(out.plumeWidth).toBe(1);
  });

  it('resolves 3D chassis anchors: single offset pipe, upward chimneys, wide hover thruster', () => {
    const out = createResolvedFxAnchors();
    resolveFxAnchors(getChassisFxAnchors('pipeFrame'), out);
    expect(out.count).toBe(1);
    expect(out.exX).toBeCloseTo(0.4 * KART_MODEL_SCALE, 5);
    expect(out.rearX).toBeCloseTo(0.66 * KART_MODEL_SCALE, 5);
    expect(out.dirF).toBeLessThan(-0.9);

    resolveFxAnchors(getChassisFxAnchors('monsterBuggy'), out);
    expect(out.count).toBe(2);
    expect(out.style).toBe('chimney');
    expect(out.dirU).toBeGreaterThan(0.7);

    resolveFxAnchors(getChassisFxAnchors('hoverPod'), out);
    expect(out.style).toBe('thruster');
    expect(out.plumeWidth).toBeGreaterThan(1.4);

    // Reusing the scratch object for null restores the legacy values exactly
    resolveFxAnchors(null, out);
    expect(out).toEqual(LEGACY_FX_ANCHORS);
  });

  it('maps pipe index to side: a single pipe sits on its own anchor, twins mirror left/right', () => {
    expect(exhaustSideSign(1, 0)).toBe(1);
    expect(exhaustSideSign(2, 0)).toBe(-1);
    expect(exhaustSideSign(2, 1)).toBe(1);
  });

  it('serves each synced 3D kart its own chassis anchors by kart id', () => {
    const world = createSimWorld({
      mode: 'quickRace',
      seed: 99,
      speedClass: 2,
      mirror: false,
      humanCount: 1,
      totalKarts: 8,
      track: TRACKS[0],
      characters: CHARACTERS,
    });
    const byId: Record<string, (typeof CHARACTERS)[number]> = {};
    for (const c of CHARACTERS) byId[c.id] = c;
    const mgr = new KartModelManager();
    expect(mgr.getAnchorsForKartId(0)).toBeNull();
    mgr.syncFromState(world.state, byId, 1, world.compiledTrack, 0, 1 / 60);
    for (const k of world.state.karts) {
      const look = getKartLook(byId[k.characterId]);
      expect(mgr.getAnchorsForKartId(k.id)).toBe(getChassisFxAnchors(look.chassis));
    }
    expect(mgr.getAnchorsForKartId(99)).toBeNull();
    mgr.dispose();
  });
});
