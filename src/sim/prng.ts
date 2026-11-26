// ============================================================================
// DETERMINISTIC MULBERRY32 PRNG (100% DOM-Free, Strictly Seeded)
// All simulation randomness flows through `state.rngState`.
// ============================================================================

export interface RngHolder {
  rngState: number;
}

export function normalizeSeed(seed: number): number {
  const s = seed | 0;
  return s === 0 ? 0x13579bdf : s;
}

export function mulberry32Step(seed: number): { nextSeed: number; value: number } {
  const nextSeed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(nextSeed ^ (nextSeed >>> 15), 1 | nextSeed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { nextSeed, value };
}

export function nextFloat(holder: RngHolder): number {
  const { nextSeed, value } = mulberry32Step(holder.rngState);
  holder.rngState = nextSeed;
  return value;
}

export function nextRange(holder: RngHolder, min: number, max: number): number {
  return min + (max - min) * nextFloat(holder);
}

export function nextInt(holder: RngHolder, maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  return Math.floor(nextFloat(holder) * maxExclusive) % maxExclusive;
}

export function pickRandom<T>(holder: RngHolder, items: readonly T[]): T {
  const idx = nextInt(holder, items.length);
  return items[idx];
}

export interface SeededRng {
  nextFloat: () => number;
  nextRange: (min: number, max: number) => number;
  nextInt: (maxExclusive: number) => number;
  getState: () => number;
}

export function createSeededRng(seed: number): SeededRng {
  const holder: RngHolder = { rngState: normalizeSeed(seed) };
  return {
    nextFloat: () => nextFloat(holder),
    nextRange: (min: number, max: number) => nextRange(holder, min, max),
    nextInt: (maxExclusive: number) => nextInt(holder, maxExclusive),
    getState: () => holder.rngState,
  };
}
