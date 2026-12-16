import { describe, expect, it } from 'vitest';
import { NEAR_SPRITE_FADE_FLOOR, nearSpriteFade } from '../src/render/vfxPool.js';

// Chase camera sits ~7.15 m behind / 2.84 m above the kart: the own exhaust is ~6.4 m
// deep in view (~5 m during the countdown push-in); rear tyres ~6.8 m.
describe('near-camera hot sprite clamp', () => {
  it('never dims the own kart drift / boost / exhaust feedback at chase-cam depths', () => {
    for (const depth of [4.9, 5.5, 6.4, 6.8, 9, 30]) expect(nearSpriteFade(depth)).toBe(1);
  });

  it('dims sprites blooming right at the lens, never below the floor', () => {
    expect(nearSpriteFade(1.0)).toBeLessThan(0.6);
    expect(nearSpriteFade(0.05)).toBeCloseTo(NEAR_SPRITE_FADE_FLOOR, 6);
    expect(NEAR_SPRITE_FADE_FLOOR).toBeGreaterThan(0.2);
  });
});
