// ============================================================================
// KRUNKED KARTZ — 60 HZ DETERMINISTIC SIMULATION BARREL EXPORTS
// 100% DOM-Free, Zero Three.js, strictly seeded PRNG.
// ============================================================================

export {
  createSimWorld,
  stepSimWorld,
  triggerDebugPowerup,
  triggerInstantWin,
  setKartGodMode,
  generateDevGhostTape,
  type SimInitConfig,
  type SimWorld,
} from './step.js';

export { hashSimState } from './hash.js';
export { buildGhostTape, GHOST_SAMPLE_INTERVAL_TICKS } from './ghost.js';
export {
  computeCupStandings,
  computeTrophyRank,
  applyRaceToGrandPrixSession,
  type CupStandingEntry,
} from './race.js';
export { rollItemForRank, isPowerupTrailable } from './weapons.js';
export { computeMissionMedal } from './mission.js';
export {
  normalizeSeed,
  mulberry32Step,
  nextFloat,
  nextRange,
  nextInt,
  pickRandom,
  createSeededRng,
  type RngHolder,
  type SeededRng,
} from './prng.js';
