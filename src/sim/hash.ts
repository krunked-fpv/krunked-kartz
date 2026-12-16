// ============================================================================
// DETERMINISTIC STATE HASHER (Dual-lane 32-bit FNV-1a -> 16-char Hex Digest)
// Used for determinism verification, replay checking, and debug telemetry.
// ============================================================================

import type { SimState } from '../contracts/index.js';

const FNV_OFFSET_A = 0x811c9dc5;
const FNV_OFFSET_B = 0x9e3779b9;
const FNV_PRIME_A = 0x01000193;
const FNV_PRIME_B = 0x85ebca6b;

class DualHasher {
  private a = FNV_OFFSET_A;
  private b = FNV_OFFSET_B;

  int(v: number): void {
    const n = Number.isFinite(v) ? v | 0 : 0;
    this.a = Math.imul(this.a ^ (n & 0xff), FNV_PRIME_A);
    this.a = Math.imul(this.a ^ ((n >>> 8) & 0xff), FNV_PRIME_A);
    this.a = Math.imul(this.a ^ ((n >>> 16) & 0xff), FNV_PRIME_A);
    this.a = Math.imul(this.a ^ ((n >>> 24) & 0xff), FNV_PRIME_A);

    this.b = Math.imul(this.b ^ ((n >>> 16) & 0xffff), FNV_PRIME_B);
    this.b = Math.imul(this.b ^ (n & 0xffff), FNV_PRIME_B);
  }

  float(v: number, scale = 1000): void {
    if (!Number.isFinite(v)) {
      this.int(0x7fffffff);
      return;
    }
    const q = Math.round(v * scale);
    this.int(q === 0 ? 0 : q);
  }

  bool(v: boolean): void {
    this.int(v ? 1 : 0);
  }

  str(s: string | null | undefined): void {
    if (!s) {
      this.int(0);
      return;
    }
    this.int(s.length);
    for (let i = 0; i < s.length; i++) {
      this.int(s.charCodeAt(i));
    }
  }

  digest(): string {
    const hi = (this.a >>> 0).toString(16).padStart(8, '0');
    const lo = (this.b >>> 0).toString(16).padStart(8, '0');
    return hi + lo;
  }
}

export function hashSimState(state: SimState): string {
  const h = new DualHasher();

  h.int(state.tick);
  h.int(state.seed);
  h.int(state.rngState);
  h.str(state.mode);
  h.int(state.speedClass);
  h.bool(state.mirror);
  h.str(state.phase);
  h.int(state.countdownTicks);
  h.int(state.raceTicks);
  h.int(state.laps);
  h.str(state.trackId);
  h.str(state.arenaId);
  h.str(state.battleMode);
  h.int(state.missionProgress);
  h.int(state.missionTarget);
  h.int(state.missionTimeLeftTicks);
  h.bool(state.missionSucceeded);
  h.bool(state.missionFailed);
  h.int(state.bossHp);
  h.float(state.bossX, 100);
  h.float(state.bossY, 100);
  h.float(state.bossZ, 100);
  h.int(state.winnerKartId ?? -1);
  h.int(state.colorSwitchPhase);
  h.int(state.nextEntityId);

  h.int(state.karts.length);
  for (let i = 0; i < state.karts.length; i++) {
    const k = state.karts[i];
    h.int(k.id);
    h.bool(k.alive);
    h.float(k.x);
    h.float(k.y);
    h.float(k.z);
    h.float(k.vx);
    h.float(k.vy);
    h.float(k.vz);
    h.float(k.yaw, 10000);
    h.bool(k.grounded);
    h.int(k.groundType);
    h.float(k.speedToMove, 100);
    h.int(k.gear);
    h.float(k.forwardSpeed, 100);
    h.float(k.startRevCharge, 1000);
    h.int(k.startRevStallTicks);
    h.bool(k.hopActive);
    h.str(k.driftState);
    h.float(k.driftAngleOffset, 1000);
    h.float(k.driftChargeSec, 1000);
    h.int(k.driftTier);
    h.float(k.driftStallTimer, 1000);
    h.float(k.slipstreamTimer, 1000);
    h.float(k.trickWindowTimer, 1000);
    h.float(k.trickAnimTimer, 1000);
    h.bool(k.trickLandingBoostPending);
    h.int(k.trickCount);
    h.int(k.incomingThreat ? k.incomingThreat.projectileId : -1);
    h.float(k.boostTimer, 1000);
    h.int(k.boostTier);
    h.float(k.goldenTimer, 1000);
    h.float(k.spinoutTimer, 1000);
    h.float(k.squishTimer, 1000);
    h.float(k.invulnTimer, 1000);
    h.float(k.respawnTimer, 1000);
    h.float(k.cannonTimer, 1000);
    h.float(k.splineT, 10000);
    h.int(k.lap);
    h.int(k.maxCheckpoint);
    h.float(k.totalProgress, 10000);
    h.int(k.rank);
    h.bool(k.finished);
    h.float(k.finishTimeSec, 1000);
    h.int(k.rings);
    h.int(k.ringChain);
    h.int(k.goldenShrooms);
    h.str(k.heldItem);
    h.float(k.rouletteTimer, 1000);
    h.str(k.trailingItem);
    h.int(k.orbitMelons);
    h.float(k.tomatoAmmoTimer, 1000);
    h.bool(k.shieldActive);
    h.int(k.hp);
    h.int(k.battleScore);
    h.bool(k.hasRelic);
    h.float(k.gloveEnergy, 100);
    h.bool(k.battleEliminated);
  }

  h.int(state.projectiles.length);
  for (let i = 0; i < state.projectiles.length; i++) {
    const p = state.projectiles[i];
    if (!p.active) continue;
    h.int(p.id);
    h.str(p.kind);
    h.int(p.ownerKartId);
    h.float(p.x, 100);
    h.float(p.y, 100);
    h.float(p.z, 100);
    h.float(p.vx, 100);
    h.float(p.vz, 100);
    h.int(p.bouncesLeft);
    h.int(p.lifeTicks);
  }

  h.int(state.pickups.length);
  for (let i = 0; i < state.pickups.length; i++) {
    const pk = state.pickups[i];
    h.int(pk.id);
    h.bool(pk.active);
    h.bool(pk.collected);
    h.int(pk.respawnTicks);
    h.int(pk.hp);
  }

  return h.digest();
}
