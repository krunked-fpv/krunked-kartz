import { describe, expect, it } from 'vitest';
import { CHARACTERS } from '../src/data/index.js';
import { getKartLook } from '../src/assets/kartArt.js';
import {
  KART_MODEL_SCALE,
  KartModelManager,
  computeFrontWheelSteer,
  getChassisFxAnchors,
  getKartRigTemplate,
  resolveEffectiveKartStyle,
} from '../src/render/kartModels.js';
import { createDefaultSaveData } from '../src/app/saveManager.js';

describe('3D Arcade kart models', () => {
  it('exposes per-chassis exhaust anchors: single / twin / chimney / thruster at the real pipe tips', () => {
    const pipe = getChassisFxAnchors('pipeFrame');
    expect(pipe.exhaustStyle).toBe('single');
    expect(pipe.exhaustCount).toBe(1);
    // Josh / Violet upswept pipe sits on the RIGHT rear (+x)
    expect(pipe.exhausts[0]).toBeGreaterThan(0.2);
    expect(pipe.exhausts[2]).toBeLessThan(-0.7);

    const f1 = getChassisFxAnchors('openWheel');
    expect(f1.exhaustStyle).toBe('single');
    expect(f1.exhausts[0]).toBeCloseTo(0, 5);

    for (const chimney of ['monsterBuggy', 'heavyCruiser'] as const) {
      const a = getChassisFxAnchors(chimney);
      expect(a.exhaustStyle).toBe('chimney');
      expect(a.exhaustCount).toBe(2);
      expect(a.exhaustDir[1]).toBeGreaterThan(0.7); // stacks fire upward
      expect(a.exhausts[1]).toBeGreaterThan(0.9); // tall stack tips
      expect(a.exhausts[0]).toBeCloseTo(-a.exhausts[3], 5); // left/right symmetric
    }

    const gt = getChassisFxAnchors('wedgeGT');
    expect(gt.exhaustStyle).toBe('twin');
    expect(gt.exhaustCount).toBe(2);
    expect(gt.exhausts[1]).toBeLessThan(0.3); // low under-bumper pipes

    const pod = getChassisFxAnchors('hoverPod');
    expect(pod.exhaustStyle).toBe('thruster');
    expect(pod.plumeWidth).toBeGreaterThan(pipe.plumeWidth);
  });

  it('places rear-tire spark anchors at each chassis rear wheel contact patch (scaled to world metres)', () => {
    expect(getChassisFxAnchors('pipeFrame').rearWheel[0]).toBeCloseTo(0.66 * KART_MODEL_SCALE, 5);
    expect(getChassisFxAnchors('pipeFrame').rearWheel[2]).toBeCloseTo(-0.58 * KART_MODEL_SCALE, 5);
    expect(getChassisFxAnchors('monsterBuggy').rearWheel[0]).toBeCloseTo(0.72 * KART_MODEL_SCALE, 5);
    expect(getChassisFxAnchors('heavyCruiser').rearWheel[2]).toBeCloseTo(-0.64 * KART_MODEL_SCALE, 5);
    for (const kind of ['pipeFrame', 'openWheel', 'monsterBuggy', 'wedgeGT', 'hoverPod', 'heavyCruiser'] as const) {
      expect(getChassisFxAnchors(kind).rearWheel[1]).toBeLessThan(0.1);
    }
  });

  it('steers front wheels with input and counter-steers into drifts', () => {
    expect(computeFrontWheelSteer(0.6, 'none')).toBeGreaterThan(0);
    expect(computeFrontWheelSteer(-0.6, 'none')).toBeLessThan(0);
    expect(computeFrontWheelSteer(0, 'none')).toBe(0);
    // Drifting right with a neutral stick (sim visualSteer settles at +0.65): wheels point LEFT
    expect(computeFrontWheelSteer(0.65, 'right')).toBeLessThan(0);
    // Drifting left with a neutral stick: wheels point RIGHT
    expect(computeFrontWheelSteer(-0.65, 'left')).toBeGreaterThan(0);
    // Pushing the stick against the slide deepens the counter-steer
    expect(computeFrontWheelSteer(0.2, 'right')).toBeLessThan(computeFrontWheelSteer(0.65, 'right'));
    for (const v of [-1, -0.3, 0, 0.5, 1]) {
      for (const d of ['none', 'left', 'right'] as const) {
        expect(Math.abs(computeFrontWheelSteer(v, d))).toBeLessThanOrEqual(0.6);
      }
    }
  });

  it('builds rig templates for all 30 racers keyed to their kartArt chassis + headgear identity, cached by character', () => {
    expect(CHARACTERS).toHaveLength(30);
    for (const ch of CHARACTERS) {
      const tpl = getKartRigTemplate(ch);
      const look = getKartLook(ch);
      expect(tpl.look.chassis).toBe(look.chassis);
      expect(tpl.look.headgear).toBe(look.headgear);
      expect(tpl.look.kitLevel).toBe(look.kitLevel);
      expect(tpl.parts.chassis.main.getAttribute('position').count).toBeGreaterThan(300);
      expect(tpl.parts.head.main.getAttribute('position').count).toBeGreaterThan(100);
      expect(tpl.parts.chassis.outline).not.toBeNull();
      expect(tpl.anchors).toBe(getChassisFxAnchors(look.chassis));
      // Cached: the same geometry objects come back for the same racer
      expect(getKartRigTemplate(ch).parts.chassis.main).toBe(tpl.parts.chassis.main);
    }
    // Secondary motion pieces exist for the flowing-accessory racers
    const bySlot = (slot: number) => getKartRigTemplate(CHARACTERS[slot]);
    expect(bySlot(2).layout.acc[0]?.kind).toBe('scarf'); // Scott
    expect(bySlot(7).layout.acc[0]?.kind).toBe('ponytail'); // Mowissa
    expect(bySlot(8).layout.acc[0]?.kind).toBe('crown'); // Violet
    expect(bySlot(1).layout.hover).toBe(true); // krunked hover-pod
    // Champion "2" kits add aero parts; legend "3" kits get gold hubs
    const stock = bySlot(0).parts.chassis.main.getAttribute('position').count;
    const champ = bySlot(10).parts.chassis.main.getAttribute('position').count;
    expect(champ).toBeGreaterThan(stock);
    expect(bySlot(20).look.kitLevel).toBe(2);
  });

  it('renders 25-angle billboards whenever a Custom Pack is active, else honours the Kart Style setting', () => {
    const rs = createDefaultSaveData().renderSettings;
    expect(rs.kartStyle).toBe('3d');
    expect(resolveEffectiveKartStyle(rs, 'builtin')).toBe('3d');
    expect(resolveEffectiveKartStyle({ ...rs, kartStyle: '2d' }, 'builtin')).toBe('2d');
    expect(resolveEffectiveKartStyle(rs, 'custom')).toBe('2d');
    expect(resolveEffectiveKartStyle({ ...rs, kartStyle: '2d' }, 'custom')).toBe('2d');
  });

  it('creates a manager with a fixed rig pool (8 racers + ghost) and no per-character meshes until synced', () => {
    const mgr = new KartModelManager();
    expect(mgr.root.children.length).toBeGreaterThan(0);
    expect(mgr.getAnchorsForKartIndex(0)).toBeNull();
    mgr.dispose();
  });
});
