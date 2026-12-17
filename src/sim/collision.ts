// ============================================================================
// ANTI-STICK WALL DEFLECTION, BOUNDARY CLAMPING, ARENA OBSTACLES & KART BUMPS
// Guarantees karts NEVER stick to walls or tunnel outside track/arena bounds.
// ============================================================================

import {
  GroundType,
  HANDLING_CONFIG,
  SIM_DT,
  type ArenaDef,
  type ArenaObstacle,
  type KartState,
  type SimEvent,
  type SimState,
} from '../contracts/index.js';
import {
  forwardFromYaw,
  projectPointToSpline,
  wrapAngle,
  type CompiledTrack,
  type SplineProjection,
} from '../contracts/splineMath.js';

export const KART_RADIUS = 1.05;
const KART_PAIR_MIN_DIST = KART_RADIUS * 2.0;

function isHazardOffroad(surface: number): boolean {
  return (
    surface === GroundType.Pitfall ||
    surface === GroundType.Water ||
    surface === GroundType.Lava
  );
}

/**
 * Applies retail WallDeflect response against an inward unit normal `(nx, nz)`:
 * - Head-on (`myForwardDot < -0.4`): elastic bounce + yaw kick out of wall
 * - Glancing (`myForwardDot >= -0.4`): smooth slide along wall with minimal speed loss
 * - Debounced wallHit event (`0.1s`)
 */
export function applyWallDeflect(
  kart: KartState,
  nx: number,
  nz: number,
  guideYaw: number | null,
  events: SimEvent[]
): void {
  const fwd = forwardFromYaw(kart.yaw);
  const myForwardDot = fwd.x * nx + fwd.z * nz;
  const vn = kart.vx * nx + kart.vz * nz;

  if (vn < 0) {
    const isTrueHeadOnCrunch =
      myForwardDot < HANDLING_CONFIG.wallHeadOnDotThreshold && Math.abs(vn) > 6.5;

    if (isTrueHeadOnCrunch) {
      // True head-on crunch: bounce cleanly away so kart never sticks perpendicular to wall
      const bounce = 1.48;
      kart.vx -= bounce * vn * nx;
      kart.vz -= bounce * vn * nz;
      // Add a small guaranteed separation kick away from wall
      kart.vx += nx * 3.0;
      kart.vz += nz * 3.0;
      kart.speedToMove *= 0.56;
      kart.forwardSpeed *= 0.56;
      kart.driftState = 'none';
      kart.driftChargeSec = 0;
      kart.driftTier = 0;
      kart.driftStallTimer = 0;

      if (guideYaw !== null) {
        const diff = wrapAngle(guideYaw - kart.yaw);
        kart.yaw = wrapAngle(kart.yaw + Math.sign(diff || 1) * Math.min(Math.abs(diff), 0.36));
      } else {
        // Turn slightly along wall tangent
        const tangentYaw = Math.atan2(-nz, nx);
        const diff = wrapAngle(tangentYaw - kart.yaw);
        kart.yaw = wrapAngle(kart.yaw + Math.sign(diff || 1) * Math.min(Math.abs(diff), 0.32));
      }
    } else if (myForwardDot < HANDLING_CONFIG.wallHeadOnDotThreshold) {
      // Low-speed frontal nudge: gently deflect away without harsh crunch
      kart.vx -= 1.2 * vn * nx;
      kart.vz -= 1.2 * vn * nz;
      kart.vx += nx * 2.0;
      kart.vz += nz * 2.0;
      kart.speedToMove *= 0.88;
      kart.forwardSpeed *= 0.88;
      if (guideYaw !== null) {
        const diff = wrapAngle(guideYaw - kart.yaw);
        kart.yaw = wrapAngle(kart.yaw + Math.sign(diff || 1) * Math.min(Math.abs(diff), 0.24));
      }
    } else {
      // Glancing wall rub: preserve drift charge & glide smoothly along tight corners!
      kart.vx -= vn * nx;
      kart.vz -= vn * nz;
      kart.vx += nx * 1.35;
      kart.vz += nz * 1.35;
      const rubKeep = kart.driftState !== 'none' ? 0.985 : 0.955;
      kart.speedToMove *= rubKeep;
      kart.forwardSpeed *= rubKeep;

      if (guideYaw !== null && kart.driftState !== 'none' && myForwardDot < 0) {
        // A velocity kick alone gets erased by drift grip. Point just clear
        // of the nearest tangent, including when travelling the wrong way.
        const tangent = Math.cos(guideYaw - kart.yaw) >= 0 ? guideYaw : guideYaw + Math.PI;
        const inward = Math.sign(nx * Math.cos(tangent) - nz * Math.sin(tangent));
        kart.yaw = wrapAngle(tangent + inward * 0.09);
      } else if (guideYaw !== null) {
        const diff = wrapAngle(guideYaw - kart.yaw);
        kart.yaw = wrapAngle(kart.yaw + diff * 0.14);
      }
    }
  } else {
    // Already moving outward or tangential, just give tiny separation velocity
    kart.vx += nx * 0.6;
    kart.vz += nz * 0.6;
  }

  if (kart.wallDebounceTimer <= 0) {
    kart.wallDebounceTimer = HANDLING_CONFIG.wallDebounceSec;
    const intensity = Math.min(1, Math.max(0.18, Math.abs(vn) / 28));
    events.push({
      type: 'wallHit',
      kartId: kart.id,
      x: kart.x,
      y: kart.y,
      z: kart.z,
      intensity,
    });
  }
}

export function resolveTrackBoundaryCollision(
  kart: KartState,
  compiled: CompiledTrack,
  proj: SplineProjection,
  events: SimEvent[]
): SplineProjection {
  if (!kart.alive || kart.respawnTimer > 0 || kart.cannonTimer > 0) {
    return proj;
  }

  const sm = proj.sample;
  const hLen = Math.hypot(sm.rx, sm.rz) || 1;
  const ux = sm.rx / hLen;
  const uz = sm.rz / hLen;

  const offroadHazardous = isHazardOffroad(sm.offroadSurface);
  const effectiveMargin = offroadHazardous
    ? Math.max(4.5, sm.offroadMargin)
    : Math.max(2.0, sm.offroadMargin);

  const rightWallDist = sm.wallRight
    ? Math.max(2.5, sm.halfWidth - KART_RADIUS)
    : sm.halfWidth + effectiveMargin - KART_RADIUS;
  const leftWallDist = sm.wallLeft
    ? Math.max(2.5, sm.halfWidth - KART_RADIUS)
    : sm.halfWidth + effectiveMargin - KART_RADIUS;

  if (proj.lateral > rightWallDist) {
    // Right boundary hit -> push inward along -right
    const clampedLat = rightWallDist - 0.06;
    kart.x = sm.x + ux * clampedLat;
    kart.z = sm.z + uz * clampedLat;
    applyWallDeflect(kart, -ux, -uz, sm.yaw, events);
    return projectPointToSpline(compiled, kart.x, kart.z, proj.s, kart.y);
  }

  if (proj.lateral < -leftWallDist) {
    // Left boundary hit -> push inward along +right
    const clampedLat = -(leftWallDist - 0.06);
    kart.x = sm.x + ux * clampedLat;
    kart.z = sm.z + uz * clampedLat;
    applyWallDeflect(kart, ux, uz, sm.yaw, events);
    return projectPointToSpline(compiled, kart.x, kart.z, proj.s, kart.y);
  }

  return proj;
}

export interface ArenaSurfaceSample {
  groundY: number;
  onBoost: boolean;
  onRamp: boolean;
}

export function sampleAndResolveArenaCollision(
  kart: KartState,
  arena: ArenaDef,
  events: SimEvent[]
): ArenaSurfaceSample {
  let groundY = 0;
  let onBoost = false;
  let onRamp = false;

  if (!kart.alive || kart.respawnTimer > 0) {
    return { groundY, onBoost, onRamp };
  }

  // 1. Check obstacles (ramps/boost platforms vs solid forts)
  for (let i = 0; i < arena.obstacles.length; i++) {
    const obs: ArenaObstacle = arena.obstacles[i];
    const minX = obs.x - obs.hw;
    const maxX = obs.x + obs.hw;
    const minZ = obs.z - obs.hd;
    const maxZ = obs.z + obs.hd;
    const topY = obs.y + obs.hh;

    if (obs.isBoost || obs.isRamp) {
      if (
        kart.x >= minX - KART_RADIUS * 0.5 &&
        kart.x <= maxX + KART_RADIUS * 0.5 &&
        kart.z >= minZ - KART_RADIUS * 0.5 &&
        kart.z <= maxZ + KART_RADIUS * 0.5
      ) {
        if (obs.isBoost) {
          groundY = Math.max(groundY, topY);
          onBoost = true;
        }
        if (obs.isRamp) {
          groundY = Math.max(groundY, obs.y + obs.hh * 0.5);
          onRamp = true;
        }
      }
      continue;
    }

    // Allow driving on top of low platforms if kart is already above them
    if (kart.y >= topY - 0.35) {
      if (kart.x >= minX && kart.x <= maxX && kart.z >= minZ && kart.z <= maxZ) {
        groundY = Math.max(groundY, topY);
      }
      continue;
    }

    // Closest point on obstacle XZ AABB
    const cx = Math.max(minX, Math.min(kart.x, maxX));
    const cz = Math.max(minZ, Math.min(kart.z, maxZ));
    let dx = kart.x - cx;
    let dz = kart.z - cz;
    const distSq = dx * dx + dz * dz;

    if (distSq < KART_RADIUS * KART_RADIUS) {
      let nx = 0;
      let nz = 0;
      let pushDist = 0;

      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        nx = dx / dist;
        nz = dz / dist;
        pushDist = KART_RADIUS - dist + 0.04;
      } else {
        // Center is inside AABB -> push out along shortest axis
        const penLeft = Math.abs(kart.x - minX);
        const penRight = Math.abs(maxX - kart.x);
        const penBack = Math.abs(kart.z - minZ);
        const penFront = Math.abs(maxZ - kart.z);
        const minPen = Math.min(penLeft, penRight, penBack, penFront);
        if (minPen === penLeft) {
          nx = -1;
          pushDist = penLeft + KART_RADIUS + 0.04;
        } else if (minPen === penRight) {
          nx = 1;
          pushDist = penRight + KART_RADIUS + 0.04;
        } else if (minPen === penBack) {
          nz = -1;
          pushDist = penBack + KART_RADIUS + 0.04;
        } else {
          nz = 1;
          pushDist = penFront + KART_RADIUS + 0.04;
        }
      }

      kart.x += nx * pushDist;
      kart.z += nz * pushDist;
      applyWallDeflect(kart, nx, nz, null, events);
    }
  }

  // 2. Hard clamp to arena perimeter walls (anti-tunneling guarantee)
  const limit = Math.max(8, arena.halfSize - KART_RADIUS);
  if (kart.x > limit) {
    kart.x = limit - 0.05;
    applyWallDeflect(kart, -1, 0, null, events);
  } else if (kart.x < -limit) {
    kart.x = -limit + 0.05;
    applyWallDeflect(kart, 1, 0, null, events);
  }

  if (kart.z > limit) {
    kart.z = limit - 0.05;
    applyWallDeflect(kart, 0, -1, null, events);
  } else if (kart.z < -limit) {
    kart.z = -limit + 0.05;
    applyWallDeflect(kart, 0, 1, null, events);
  }

  return { groundY, onBoost, onRamp };
}

export interface KartBumpCallbacks {
  onGoldenRam?: (attacker: KartState, victim: KartState) => void;
  onKartCollision?: (a: KartState, b: KartState) => void;
}

export function resolveKartKartCollisions(
  state: SimState,
  callbacks: KartBumpCallbacks = {}
): void {
  const karts = state.karts;
  const count = karts.length;

  for (let i = 0; i < count; i++) {
    const a = karts[i];
    if (!a.alive || a.battleEliminated || a.respawnTimer > 0 || a.cannonTimer > 0) {
      continue;
    }
    for (let j = i + 1; j < count; j++) {
      const b = karts[j];
      if (!b.alive || b.battleEliminated || b.respawnTimer > 0 || b.cannonTimer > 0) {
        continue;
      }

      if (Math.abs(a.y - b.y) > 2.2) continue;

      let dx = b.x - a.x;
      let dz = b.z - a.z;
      const distSq = dx * dx + dz * dz;

      if (distSq >= KART_PAIR_MIN_DIST * KART_PAIR_MIN_DIST) continue;

      let nx: number;
      let nz: number;
      let dist: number;
      if (distSq > 1e-6) {
        dist = Math.sqrt(distSq);
        nx = dx / dist;
        nz = dz / dist;
      } else {
        const angle = ((i * 7 + j * 13) % 16) * (Math.PI / 8);
        dist = 0;
        nx = Math.cos(angle);
        nz = Math.sin(angle);
      }

      // Separate overlap symmetrically
      const overlap = (KART_PAIR_MIN_DIST - dist) * 0.5 + 0.02;
      a.x -= nx * overlap;
      a.z -= nz * overlap;
      b.x += nx * overlap;
      b.z += nz * overlap;

      // Elastic velocity impulse along collision normal
      const rvx = b.vx - a.vx;
      const rvz = b.vz - a.vz;
      const velAlongNormal = rvx * nx + rvz * nz;

      if (velAlongNormal < 0) {
        const restitution = 0.65;
        const impulse = -(1 + restitution) * velAlongNormal * 0.5;
        a.vx -= impulse * nx;
        a.vz -= impulse * nz;
        b.vx += impulse * nx;
        b.vz += impulse * nz;

        // Emit bump event only for meaningful impact (debounced by hitFlashTimer)
        if (velAlongNormal < -2.2 && a.hitFlashTimer <= 0 && b.hitFlashTimer <= 0) {
          a.hitFlashTimer = Math.max(a.hitFlashTimer, 0.12);
          b.hitFlashTimer = Math.max(b.hitFlashTimer, 0.12);
          state.events.push({
            type: 'kartBump',
            kartA: a.id,
            kartB: b.id,
            x: (a.x + b.x) * 0.5,
            y: (a.y + b.y) * 0.5,
            z: (a.z + b.z) * 0.5,
          });
        }
      } else {
        // Gentle lateral push so karts don't stick side-by-side
        a.vx -= nx * 1.2;
        a.vz -= nz * 1.2;
        b.vx += nx * 1.2;
        b.vz += nz * 1.2;
      }

      // Super Golden invincible ram check
      const aGolden = a.goldenTimer > 0;
      const bGolden = b.goldenTimer > 0;
      if (aGolden && !bGolden && b.invulnTimer <= 0 && !b.godMode) {
        b.vx += nx * 18;
        b.vz += nz * 18;
        b.vy = Math.max(b.vy, 6.5);
        b.spinoutTimer = Math.max(b.spinoutTimer, 1.05);
        b.squishTimer = Math.max(b.squishTimer, 1.4);
        b.invulnTimer = 1.6;
        b.ringChain = 0;
        b.speedToMove *= 0.35;
        state.events.push({
          type: 'itemHit',
          victimId: b.id,
          attackerId: a.id,
          kind: 'boost3',
          x: b.x,
          y: b.y,
          z: b.z,
        });
        callbacks.onGoldenRam?.(a, b);
      } else if (bGolden && !aGolden && a.invulnTimer <= 0 && !a.godMode) {
        a.vx -= nx * 18;
        a.vz -= nz * 18;
        a.vy = Math.max(a.vy, 6.5);
        a.spinoutTimer = Math.max(a.spinoutTimer, 1.05);
        a.squishTimer = Math.max(a.squishTimer, 1.4);
        a.invulnTimer = 1.6;
        a.ringChain = 0;
        a.speedToMove *= 0.35;
        state.events.push({
          type: 'itemHit',
          victimId: a.id,
          attackerId: b.id,
          kind: 'boost3',
          x: a.x,
          y: a.y,
          z: a.z,
        });
        callbacks.onGoldenRam?.(b, a);
      }

      // Orbit melon contact collision
      if (a.orbitMelons > 0 && b.invulnTimer <= 0 && !b.godMode && !bGolden) {
        a.orbitMelons--;
        b.spinoutTimer = Math.max(b.spinoutTimer, 1.1);
        b.invulnTimer = 1.4;
        b.ringChain = 0;
        b.speedToMove *= 0.4;
        state.events.push({
          type: 'itemHit',
          victimId: b.id,
          attackerId: a.id,
          kind: 'greenMelon',
          x: b.x,
          y: b.y,
          z: b.z,
        });
        callbacks.onGoldenRam?.(a, b);
      } else if (b.orbitMelons > 0 && a.invulnTimer <= 0 && !a.godMode && !aGolden) {
        b.orbitMelons--;
        a.spinoutTimer = Math.max(a.spinoutTimer, 1.1);
        a.invulnTimer = 1.4;
        a.ringChain = 0;
        a.speedToMove *= 0.4;
        state.events.push({
          type: 'itemHit',
          victimId: a.id,
          attackerId: b.id,
          kind: 'greenMelon',
          x: a.x,
          y: a.y,
          z: a.z,
        });
        callbacks.onGoldenRam?.(b, a);
      }

      callbacks.onKartCollision?.(a, b);
    }
  }
}

export function stepBounceProjectileWalls(
  x: number,
  z: number,
  vx: number,
  vz: number,
  radius: number,
  compiled: CompiledTrack | null,
  arena: ArenaDef | null,
  hintS: number
): { x: number; z: number; vx: number; vz: number; bounced: boolean; s: number; y: number } {
  if (compiled) {
    const proj = projectPointToSpline(compiled, x, z, hintS);
    const sm = proj.sample;
    const hLen = Math.hypot(sm.rx, sm.rz) || 1;
    const ux = sm.rx / hLen;
    const uz = sm.rz / hLen;

    const rightLimit = sm.wallRight
      ? sm.halfWidth - radius
      : sm.halfWidth + Math.max(2, sm.offroadMargin) - radius;
    const leftLimit = sm.wallLeft
      ? sm.halfWidth - radius
      : sm.halfWidth + Math.max(2, sm.offroadMargin) - radius;

    if (proj.lateral > rightLimit) {
      const nx = -ux;
      const nz = -uz;
      const vn = vx * nx + vz * nz;
      const rvx = vn < 0 ? vx - 2 * vn * nx : vx;
      const rvz = vn < 0 ? vz - 2 * vn * nz : vz;
      const clamped = rightLimit - 0.08;
      return {
        x: sm.x + ux * clamped,
        z: sm.z + uz * clamped,
        vx: rvx,
        vz: rvz,
        bounced: true,
        s: proj.s,
        y: proj.elevationY,
      };
    }

    if (proj.lateral < -leftLimit) {
      const nx = ux;
      const nz = uz;
      const vn = vx * nx + vz * nz;
      const rvx = vn < 0 ? vx - 2 * vn * nx : vx;
      const rvz = vn < 0 ? vz - 2 * vn * nz : vz;
      const clamped = -(leftLimit - 0.08);
      return {
        x: sm.x + ux * clamped,
        z: sm.z + uz * clamped,
        vx: rvx,
        vz: rvz,
        bounced: true,
        s: proj.s,
        y: proj.elevationY,
      };
    }

    return { x, z, vx, vz, bounced: false, s: proj.s, y: proj.elevationY };
  }

  if (arena) {
    let bx = x;
    let bz = z;
    let bvx = vx;
    let bvz = vz;
    let bounced = false;
    const lim = Math.max(4, arena.halfSize - radius);

    if (bx > lim) {
      bx = lim - 0.05;
      if (bvx > 0) bvx = -bvx;
      bounced = true;
    } else if (bx < -lim) {
      bx = -lim + 0.05;
      if (bvx < 0) bvx = -bvx;
      bounced = true;
    }

    if (bz > lim) {
      bz = lim - 0.05;
      if (bvz > 0) bvz = -bvz;
      bounced = true;
    } else if (bz < -lim) {
      bz = -lim + 0.05;
      if (bvz < 0) bvz = -bvz;
      bounced = true;
    }

    for (let i = 0; i < arena.obstacles.length; i++) {
      const obs = arena.obstacles[i];
      if (obs.isBoost || obs.isRamp) continue;
      const minX = obs.x - obs.hw;
      const maxX = obs.x + obs.hw;
      const minZ = obs.z - obs.hd;
      const maxZ = obs.z + obs.hd;
      const cx = Math.max(minX, Math.min(bx, maxX));
      const cz = Math.max(minZ, Math.min(bz, maxZ));
      const dx = bx - cx;
      const dz = bz - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) {
        const d = Math.sqrt(d2) || 1;
        const nx = d2 > 1e-6 ? dx / d : 1;
        const nz = d2 > 1e-6 ? dz / d : 0;
        bx = cx + nx * (radius + 0.05);
        bz = cz + nz * (radius + 0.05);
        const vn = bvx * nx + bvz * nz;
        if (vn < 0) {
          bvx -= 2 * vn * nx;
          bvz -= 2 * vn * nz;
        }
        bounced = true;
      }
    }

    return { x: bx, z: bz, vx: bvx, vz: bvz, bounced, s: 0, y: 0 };
  }

  return { x, z, vx, vz, bounced: false, s: hintS, y: 0 };
}
