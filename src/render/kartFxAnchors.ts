// ============================================================================
// KRUNKED KARTZ — PER-KART VFX EMITTER ANCHORS
// Resolves where boost flames, turbo embers, drift sparks, off-road kick-up and
// skid marks attach to a kart (kart-local metres: x = right, y = up,
// z = forward). 3D Arcade rigs supply real per-chassis pipe tips / rear tyres;
// with no rig (2D Retro billboards) the exact legacy sprite anchors are used.
// Pure + allocation-free: callers keep one scratch object and refill it.
// ============================================================================

import type { KartExhaustStyle, KartFxAnchors } from './kartRigBuilder.js';

export interface ResolvedFxAnchors {
  /** 1 = single pipe on its own anchor, 2 = mirrored left/right pair */
  count: 1 | 2;
  style: KartExhaustStyle;
  /** Right (or only) exhaust tip */
  exX: number;
  exY: number;
  exZ: number;
  /** Plume axis for the right/only pipe (right component mirrors per side) */
  dirR: number;
  dirU: number;
  dirF: number;
  /** Right rear tyre contact patch (x mirrors for the left tyre) */
  rearX: number;
  rearY: number;
  rearZ: number;
  plumeWidth: number;
}

/** 2D Retro billboard anchors — identical to the pre-3D vfxPool constants. */
export const LEGACY_FX_ANCHORS: Readonly<ResolvedFxAnchors> = Object.freeze({
  count: 2,
  style: 'twin',
  exX: 0.24,
  exY: 0.62,
  exZ: -1.02,
  dirR: 0,
  dirU: 0.03,
  dirF: -1,
  rearX: 0.72,
  rearY: 0.06,
  rearZ: -0.78,
  plumeWidth: 1,
});

export function createResolvedFxAnchors(): ResolvedFxAnchors {
  return { ...LEGACY_FX_ANCHORS };
}

/** Fills `out` from a rig's anchors, or the legacy billboard anchors when `src` is null. */
export function resolveFxAnchors(src: KartFxAnchors | null, out: ResolvedFxAnchors): ResolvedFxAnchors {
  if (!src) {
    out.count = LEGACY_FX_ANCHORS.count;
    out.style = LEGACY_FX_ANCHORS.style;
    out.exX = LEGACY_FX_ANCHORS.exX;
    out.exY = LEGACY_FX_ANCHORS.exY;
    out.exZ = LEGACY_FX_ANCHORS.exZ;
    out.dirR = LEGACY_FX_ANCHORS.dirR;
    out.dirU = LEGACY_FX_ANCHORS.dirU;
    out.dirF = LEGACY_FX_ANCHORS.dirF;
    out.rearX = LEGACY_FX_ANCHORS.rearX;
    out.rearY = LEGACY_FX_ANCHORS.rearY;
    out.rearZ = LEGACY_FX_ANCHORS.rearZ;
    out.plumeWidth = LEGACY_FX_ANCHORS.plumeWidth;
    return out;
  }
  out.count = src.exhaustCount;
  out.style = src.exhaustStyle;
  out.exX = src.exhausts[0];
  out.exY = src.exhausts[1];
  out.exZ = src.exhausts[2];
  out.dirR = src.exhaustDir[0];
  out.dirU = src.exhaustDir[1];
  out.dirF = src.exhaustDir[2];
  out.rearX = src.rearWheel[0];
  out.rearY = src.rearWheel[1];
  out.rearZ = src.rearWheel[2];
  out.plumeWidth = src.plumeWidth;
  return out;
}

/** Side sign for exhaust `index`: a single pipe keeps its own anchor (+1), twins go -1 / +1. */
export function exhaustSideSign(count: 1 | 2, index: number): -1 | 1 {
  if (count === 1) return 1;
  return index === 0 ? -1 : 1;
}

/** Look-up hook the renderer installs while 3D rigs are drawn (null = legacy anchors). */
export type KartAnchorProvider = (kartId: number) => KartFxAnchors | null;
