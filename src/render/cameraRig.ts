// ============================================================================
// KRUNKED KARTZ — MULTI-PLAYER CHASE & COCKPIT CAMERA RIG
// Close, kart-relative chase framing and instant rear view.
//  - Boost launch punch: quick FOV kick + camera pull-back (`triggerBoostKick`),
//    scaling non-linearly so Tier 3 / golden / trick landings hit hardest
//  - Trick-landing punch passed in explicitly by the renderer (`triggerTrickLanding`)
//    when the sim cashes in a pending trick boost - never inferred from air time
//  - Air-to-ground landing camera dip
//  - Dramatic 3-2-1-GO countdown camera glide-back
//  - Calibrated impact shake + momentary FOV flinch on heavy hits
//  - Heroic smooth victory cruise orbit when finished
//
// Smoothing model: every continuous channel (FOV, drift bank, yaw look-ahead,
// kick/dip envelopes) runs through an exact closed-form critically-damped spring,
// so the motion is identical at 30/60/90/120 FPS, never overshoots/oscillates and
// never differentiates noisy inputs. Impulses (boost punch, landing dip, flinch)
// are injected as spring velocity, giving a smooth rise-and-settle with no pops.
// Independent state per local split-screen player (1P-4P), zero allocations!
// ============================================================================

import * as THREE from 'three';
import {
  CAMERA_CONFIG,
  MAX_LOCAL_PLAYERS,
  START_REV_CONFIG,
  type CameraViewMode,
  type KartState,
  type SimPhase,
} from '../contracts/index.js';
import { wrapAngle } from '../contracts/splineMath.js';

interface PlayerCamState {
  initialized: boolean;
  camera: THREE.PerspectiveCamera;
  smoothYaw: number;
  // Critically-damped channels (value + velocity)
  baseFov: number;
  baseFovVel: number;
  currentFov: number;
  currentRollRad: number;
  rollVel: number;
  currentYawAheadRad: number;
  yawAheadVel: number;
  shakeAmp: number;
  lookingBack: boolean;
  previousMode: CameraViewMode | null;
  previousDriftTier: number;
  // Impulse envelopes (critically-damped springs resting at 0)
  kickFov: number;
  kickFovVel: number;
  kickDist: number;
  kickDistVel: number;
  flinchFov: number;
  flinchVel: number;
  landingDip: number;
  landingDipVel: number;
  // Air tracking (landing dip)
  prevGrounded: boolean;
  airTimeSec: number;
  // Phase & victory cruise tracking
  prevPhase: SimPhase | null;
  victoryBlend: number;
  victoryTime: number;
  smoothPos: THREE.Vector3;
  smoothTarget: THREE.Vector3;
}

const DEG2RAD = Math.PI / 180;
const E = Math.E;

// Spring stiffness (angular frequency, rad/s). Impulse peak occurs at t = 1 / omega.
const OMEGA_KICK_FOV = 15; // peak at 67 ms
const OMEGA_KICK_DIST = 10; // peak at 100 ms
const OMEGA_FLINCH = 16;
const OMEGA_DIP = 9;
// Critically-damped settle to ~90% takes about 3.9 / omega seconds.
const OMEGA_FOV_UP = 11; // snappy widen into boost (~0.35 s)
const OMEGA_FOV_DOWN = 4.2; // relaxed settle out of boost (~0.9 s)
const OMEGA_ROLL_IN = 10; // snappy drift bank (~0.39 s)
const OMEGA_ROLL_OUT = 7.5; // (~0.52 s)
const OMEGA_YAW_AHEAD = 8;

// Exponential follow rates (1/s) for position/target/yaw
const RATE_YAW = 11.5;
const RATE_POS = 18;
const RATE_TARGET = 22;
export const CHASE_DISTANCE = 7.75;
export const CHASE_HEIGHT = 2.85;
const DRIFT_BANK_DEG = 4;

type TrickLandingKart = Pick<KartState, 'id' | 'trickLandingBoostPending' | 'grounded' | 'boostTimer'>;

/**
 * Per-viewport state-transition tracker for the sim's trick-landing boost: a pending
 * trick boost that clears while grounded with boost time is a cashed-in landing.
 * Frame-rate independent (state, not per-tick events, which multi-tick frames drop).
 */
export class TrickLandingTracker {
  private readonly pending = new Uint8Array(MAX_LOCAL_PLAYERS);
  private readonly kartIds = new Int32Array(MAX_LOCAL_PLAYERS).fill(-1);

  observe(humanIndex: number, kart: TrickLandingKart): boolean {
    if (humanIndex < 0 || humanIndex >= MAX_LOCAL_PLAYERS) return false;
    const was = this.kartIds[humanIndex] === kart.id && this.pending[humanIndex] === 1;
    this.kartIds[humanIndex] = kart.id;
    this.pending[humanIndex] = kart.trickLandingBoostPending ? 1 : 0;
    return was && !kart.trickLandingBoostPending && kart.grounded && kart.boostTimer > 0;
  }

  reset(): void {
    this.pending.fill(0);
    this.kartIds.fill(-1);
  }
}

export class CameraRig {
  private readonly states: PlayerCamState[] = [];

  // Reusable scratch objects (zero per-frame allocations!)
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredTarget = new THREE.Vector3();
  private readonly rollMatrix = new THREE.Matrix4();
  private readonly rollQuat = new THREE.Quaternion();
  private readonly lookDir = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);

  // Scratch outputs of the critically-damped spring step
  private springX = 0;
  private springV = 0;

  constructor() {
    for (let i = 0; i < MAX_LOCAL_PLAYERS; i++) {
      this.states.push({
        initialized: false,
        camera: new THREE.PerspectiveCamera(CAMERA_CONFIG.baseFovDeg, 16 / 9, 0.25, 1300),
        smoothYaw: 0,
        baseFov: CAMERA_CONFIG.baseFovDeg,
        baseFovVel: 0,
        currentFov: CAMERA_CONFIG.baseFovDeg,
        currentRollRad: 0,
        rollVel: 0,
        currentYawAheadRad: 0,
        yawAheadVel: 0,
        shakeAmp: 0,
        lookingBack: false,
        previousMode: null,
        previousDriftTier: 0,
        kickFov: 0,
        kickFovVel: 0,
        kickDist: 0,
        kickDistVel: 0,
        flinchFov: 0,
        flinchVel: 0,
        landingDip: 0,
        landingDipVel: 0,
        prevGrounded: true,
        airTimeSec: 0,
        prevPhase: null,
        victoryBlend: 0,
        victoryTime: 0,
        smoothPos: new THREE.Vector3(),
        smoothTarget: new THREE.Vector3(),
      });
    }
  }

  resetAll(): void {
    for (let i = 0; i < this.states.length; i++) {
      const s = this.states[i];
      s.initialized = false;
      s.baseFov = CAMERA_CONFIG.baseFovDeg;
      s.baseFovVel = 0;
      s.currentFov = CAMERA_CONFIG.baseFovDeg;
      s.currentRollRad = 0;
      s.rollVel = 0;
      s.currentYawAheadRad = 0;
      s.yawAheadVel = 0;
      s.shakeAmp = 0;
      s.lookingBack = false;
      s.previousMode = null;
      s.previousDriftTier = 0;
      s.kickFov = 0;
      s.kickFovVel = 0;
      s.kickDist = 0;
      s.kickDistVel = 0;
      s.flinchFov = 0;
      s.flinchVel = 0;
      s.landingDip = 0;
      s.landingDipVel = 0;
      s.prevGrounded = true;
      s.airTimeSec = 0;
      s.prevPhase = null;
      s.victoryBlend = 0;
      s.victoryTime = 0;
      s.smoothPos.set(0, 0, 0);
      s.smoothTarget.set(0, 0, 0);
    }
  }

  /**
   * Exact closed-form critically-damped spring step (frame-rate independent).
   * Result is written to springX / springV.
   */
  private critStep(x: number, v: number, target: number, omega: number, dt: number): void {
    const decay = Math.exp(-omega * dt);
    const delta = x - target;
    const tmp = (v + omega * delta) * dt;
    this.springV = (v - omega * tmp) * decay;
    this.springX = target + (delta + tmp) * decay;
  }

  /** Velocity that makes a resting critically-damped spring peak at `peak` (at t = 1/omega). */
  private static impulseFor(peak: number, omega: number): number {
    return peak * omega * E;
  }

  triggerShake(playerIndex: number, intensity: number): void {
    const s = this.states[playerIndex];
    if (!s) return;
    s.shakeAmp = Math.max(s.shakeAmp, Math.min(0.48, intensity));
  }

  /**
   * Boost punch: a quick FOV kick + slight camera pull-back that rises in ~0.1 s
   * and settles smoothly. Scales non-linearly so Tier 3 / golden boosts and trick
   * landings feel clearly bigger than small ring/T1 boosts.
   */
  triggerBoostKick(playerIndex: number, tier: number): void {
    const s = this.states[playerIndex];
    if (!s) return;
    const norm = Math.max(0.15, Math.min(1.1, tier / 3));
    const curve = Math.pow(norm, 1.35);
    const fovPeak = 2.4 + 5.1 * curve;
    const distPeak = 0.18 + 0.52 * curve;
    s.kickFovVel = Math.max(s.kickFovVel, CameraRig.impulseFor(fovPeak, OMEGA_KICK_FOV));
    s.kickDistVel = Math.max(s.kickDistVel, CameraRig.impulseFor(distPeak, OMEGA_KICK_DIST));
  }

  /** Trick landing turbo: hits as hard as a Tier 3 release (idempotent within a landing). */
  triggerTrickLanding(playerIndex: number): void {
    this.triggerBoostKick(playerIndex, 3.0);
  }

  /**
   * Brief inward FOV flinch on heavy impacts (hits, explosions, KOs) that snaps back briskly.
   */
  triggerImpactFlinch(playerIndex: number, strengthDeg: number): void {
    const s = this.states[playerIndex];
    if (!s) return;
    const peak = Math.min(5.0, Math.max(0, strengthDeg));
    s.flinchVel = Math.max(s.flinchVel, CameraRig.impulseFor(peak, OMEGA_FLINCH));
  }

  getCamera(playerIndex: number): THREE.PerspectiveCamera {
    return this.states[Math.max(0, Math.min(MAX_LOCAL_PLAYERS - 1, playerIndex))].camera;
  }

  /**
   * Updates the camera for a single human viewport (0..3).
   */
  updatePlayerCamera(
    playerIndex: number,
    kart: KartState,
    interpAlpha: number,
    dt: number,
    aspect: number,
    cameraMode: CameraViewMode,
    lookBack: boolean,
    timeSec: number,
    phase?: SimPhase,
    countdownTicks?: number
  ): THREE.PerspectiveCamera {
    const idx = Math.max(0, Math.min(MAX_LOCAL_PLAYERS - 1, playerIndex));
    const st = this.states[idx];
    const cam = st.camera;
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const alpha = Math.max(0, Math.min(1, interpAlpha));

    // Interpolated kart position & yaw
    const kx = kart.prevX + (kart.x - kart.prevX) * alpha;
    const ky = kart.prevY + (kart.y - kart.prevY) * alpha;
    const kz = kart.prevZ + (kart.z - kart.prevZ) * alpha;
    const dYaw = wrapAngle(kart.yaw - kart.prevYaw);
    const kartYaw = kart.prevYaw + dYaw * alpha;

    if (!st.initialized) {
      st.initialized = true;
      st.smoothYaw = kartYaw;
      st.baseFov = CAMERA_CONFIG.baseFovDeg;
      st.baseFovVel = 0;
      st.currentFov = CAMERA_CONFIG.baseFovDeg;
      st.currentRollRad = 0;
      st.rollVel = 0;
      st.currentYawAheadRad = 0;
      st.yawAheadVel = 0;
      st.prevGrounded = kart.grounded;
      st.airTimeSec = 0;
      st.prevPhase = phase ?? null;
      st.victoryBlend = 0;
      st.victoryTime = 0;
    }

    // At 30 FPS another sim tick can replace the release event before rendering.
    // The same-frame event and this fallback share a max (non-additive) impulse.
    if (st.previousDriftTier > 0 && !kart.prevHopInput && kart.driftState === 'none' && kart.boostTimer > 0) {
      this.triggerBoostKick(idx, st.previousDriftTier);
    }
    st.previousDriftTier = kart.driftTier;

    // Countdown -> Racing transition snap!
    if (st.prevPhase === 'countdown' && phase === 'racing') {
      this.triggerBoostKick(idx, 1.2);
    }
    if (phase !== undefined) {
      st.prevPhase = phase;
    }

    // Air-to-ground landing dip (the trick-landing punch arrives via triggerTrickLanding)
    if (!kart.grounded) {
      st.airTimeSec = Math.min(2.0, st.airTimeSec + safeDt);
    } else {
      if (!st.prevGrounded && st.airTimeSec > 0.08) {
        const impact = Math.min(1.0, 0.3 + st.airTimeSec * 1.4);
        const dipPeak = 0.06 + 0.2 * impact; // metres
        st.landingDipVel = Math.min(st.landingDipVel, -CameraRig.impulseFor(dipPeak, OMEGA_DIP));
        if (st.airTimeSec > 0.34) {
          st.shakeAmp = Math.max(st.shakeAmp, Math.min(0.11, 0.04 + st.airTimeSec * 0.08));
        }
      }
      st.airTimeSec = 0;
    }
    st.prevGrounded = kart.grounded;

    // Integrate impulse envelopes (all rest at 0)
    this.critStep(st.landingDip, st.landingDipVel, 0, OMEGA_DIP, safeDt);
    st.landingDip = Math.max(-0.34, Math.min(0.16, this.springX));
    st.landingDipVel = this.springV;

    this.critStep(st.kickDist, st.kickDistVel, 0, OMEGA_KICK_DIST, safeDt);
    st.kickDist = Math.max(-0.2, Math.min(1.35, this.springX));
    st.kickDistVel = this.springV;

    this.critStep(st.kickFov, st.kickFovVel, 0, OMEGA_KICK_FOV, safeDt);
    st.kickFov = Math.max(0, Math.min(8, this.springX));
    st.kickFovVel = this.springV;

    this.critStep(st.flinchFov, st.flinchVel, 0, OMEGA_FLINCH, safeDt);
    st.flinchFov = Math.max(0, Math.min(5, this.springX));
    st.flinchVel = this.springV;

    // Smooth camera follow yaw (frame-rate independent exponential follow)
    const yawDiff = wrapAngle(kartYaw - st.smoothYaw);
    st.smoothYaw = wrapAngle(st.smoothYaw + yawDiff * (1 - Math.exp(-RATE_YAW * safeDt)));

    // Countdown dramatic glide parameter (0 at "3", 1 at "GO!")
    const inCountdown = phase === 'countdown' && countdownTicks !== undefined;
    let countdownIntro = 0; // 1 = closest hero angle at start, 0 = full chase view
    if (inCountdown) {
      const total = Math.max(1, START_REV_CONFIG.countdownTotalTicks);
      const prog = Math.max(0, Math.min(1, 1 - countdownTicks / total));
      const eased = prog * prog * (3 - 2 * prog);
      countdownIntro = 1 - eased;
    }

    // Smooth victory cruise state
    const inVictory = (kart.finished || phase === 'finished') && cameraMode === 'chase' && !lookBack;
    if (lookBack) {
      st.victoryBlend = 0;
      st.victoryTime = 0;
    } else if (inVictory) {
      st.victoryBlend = Math.min(1, st.victoryBlend + safeDt * 1.15);
      st.victoryTime += safeDt;
    } else {
      st.victoryBlend = Math.max(0, st.victoryBlend - safeDt * 3.0);
      if (st.victoryBlend <= 0.001) st.victoryTime = 0;
    }

    // Dynamic FOV (48° base, widens to 62° on boost/golden/slipstream, narrows to 44° on brake)
    let targetFov: number = CAMERA_CONFIG.baseFovDeg;
    if (inCountdown) {
      targetFov = CAMERA_CONFIG.baseFovDeg - countdownIntro * 3.5;
    } else if (inVictory) {
      targetFov = CAMERA_CONFIG.baseFovDeg - 2.0;
    } else if (kart.boostTimer > 0 || kart.goldenTimer > 0 || kart.slipstreamActive) {
      const boostRatio = kart.goldenTimer > 0 ? 1.0 : Math.min(1, 0.52 + kart.boostTier * 0.22);
      targetFov =
        CAMERA_CONFIG.baseFovDeg +
        (CAMERA_CONFIG.boostMaxFovDeg - CAMERA_CONFIG.baseFovDeg) * boostRatio;
    } else if (kart.forwardSpeed < 4.5 && kart.gear <= 1) {
      targetFov = CAMERA_CONFIG.brakeFovDeg;
    } else {
      // Gentle speed-linked FOV expansion at high gears
      targetFov =
        CAMERA_CONFIG.baseFovDeg + Math.min(4.8, Math.max(0, kart.forwardSpeed - 18) * 0.145);
    }

    // Base FOV: snappy widen into boost, relaxed settle back out
    const fovOmega = targetFov > st.baseFov ? OMEGA_FOV_UP : OMEGA_FOV_DOWN;
    this.critStep(st.baseFov, st.baseFovVel, targetFov, fovOmega, safeDt);
    st.baseFov = this.springX;
    st.baseFovVel = this.springV;

    // Additive punch (boost kick) & impact flinch on top of the smoothed base
    st.currentFov = Math.max(40, Math.min(70, st.baseFov + st.kickFov - st.flinchFov));

    // Drift roll bank (±4°) & drift yaw look-ahead (±12°)
    let targetRollDeg = 0;
    let targetYawAheadDeg = kart.visualSteer * CAMERA_CONFIG.normalSteerYawDeg;
    if (!inCountdown && !inVictory) {
      if (kart.driftState === 'left') {
        targetRollDeg = DRIFT_BANK_DEG;
        targetYawAheadDeg = CAMERA_CONFIG.driftYawTiltDeg;
      } else if (kart.driftState === 'right') {
        targetRollDeg = -DRIFT_BANK_DEG;
        targetYawAheadDeg = -CAMERA_CONFIG.driftYawTiltDeg;
      }
    }

    const rollOmega = kart.driftState !== 'none' ? OMEGA_ROLL_IN : OMEGA_ROLL_OUT;
    this.critStep(st.currentRollRad, st.rollVel, targetRollDeg * DEG2RAD, rollOmega, safeDt);
    st.currentRollRad = this.springX;
    st.rollVel = this.springV;

    this.critStep(
      st.currentYawAheadRad,
      st.yawAheadVel,
      targetYawAheadDeg * DEG2RAD,
      OMEGA_YAW_AHEAD,
      safeDt
    );
    st.currentYawAheadRad = this.springX;
    st.yawAheadVel = this.springV;

    // Switch both endpoints together. Never lerp the eye through the driver.
    const cut = st.lookingBack !== lookBack || st.previousMode !== cameraMode;
    st.lookingBack = lookBack;
    st.previousMode = cameraMode;
    const backSign = lookBack ? -1 : 1;

    // Decay impact shake
    st.shakeAmp = Math.max(0, st.shakeAmp - safeDt * 1.45);
    const shakeX = st.shakeAmp > 0.002 ? Math.sin(timeSec * 57 + idx * 1.7) * st.shakeAmp : 0;
    const shakeY = st.shakeAmp > 0.002 ? Math.cos(timeSec * 49 + idx * 2.3) * st.shakeAmp * 0.72 : 0;

    const effYaw = st.smoothYaw + (backSign > 0 ? st.currentYawAheadRad * 0.45 : 0);
    const fwdX = Math.sin(effYaw);
    const fwdZ = Math.cos(effYaw);
    const rightX = -Math.cos(effYaw);
    const rightZ = Math.sin(effYaw);

    // XZ are offsets from the interpolated kart. World-space lerp added several
    // metres of chase distance at speed and pulled the rear camera into the driver.
    if (cameraMode === 'cockpit') {
      // First-Person Cockpit camera seated right above steering wheel!
      this.desiredPos.set(
        fwdX * 0.45 * backSign + rightX * shakeX,
        ky + 1.32 + st.landingDip * 0.45 + shakeY,
        fwdZ * 0.45 * backSign + rightZ * shakeX
      );
      this.desiredTarget.set(
        fwdX * 22.0 * backSign,
        ky + 1.08 + st.landingDip * 0.25,
        fwdZ * 22.0 * backSign
      );
      st.smoothPos.copy(this.desiredPos);
      st.smoothTarget.copy(this.desiredTarget);
    } else {
      // Vertical FOV keeps the kart's screen height consistent from 16:10 to ultrawide.
      const backDist = CHASE_DISTANCE;
      const baseHeight = CHASE_HEIGHT;

      // Apply countdown dramatic low/close sweep + boost punch pull-back + landing dip.
      // Distance follows the smoothed base FOV (not the kick) so the punch reads as a
      // distinct lunge rather than a dolly-zoom wash.
      const camHeight = baseHeight - countdownIntro * 0.62 + st.landingDip + st.kickDist * 0.12;
      const camDist =
        backDist * (1.0 + (st.baseFov - CAMERA_CONFIG.baseFovDeg) * 0.0055) -
        countdownIntro * 0.65 +
        st.kickDist;

      const latOffset =
        backSign > 0
          ? -Math.sin(st.currentYawAheadRad) * 2.1 + countdownIntro * 0.72
          : 0;

      if (st.victoryBlend > 0.001) {
        // Heroic victory cruise sweep: smoothly swing from behind toward a glorious
        // front-quarter celebratory showcase view so the racer's front sprite & confetti shine!
        const vEase = st.victoryBlend * st.victoryBlend * (3 - 2 * st.victoryBlend);
        const targetOrbit = 2.05 + Math.sin(st.victoryTime * 0.65) * 0.42;
        const orbitAngle = targetOrbit * vEase;
        const orbitYaw = st.smoothYaw + orbitAngle;
        const oFwdX = Math.sin(orbitYaw);
        const oFwdZ = Math.cos(orbitYaw);
        const vDist = backDist * (1.0 - 0.16 * vEase);
        const vHeight = baseHeight - 0.52 * vEase + st.landingDip;

        this.desiredPos.set(
          -oFwdX * vDist + rightX * shakeX,
          ky + vHeight + shakeY,
          -oFwdZ * vDist + rightZ * shakeX
        );

        const lookFwdYaw = st.smoothYaw + st.currentYawAheadRad;
        const lookDist = 4.8 * (1 - vEase);
        this.desiredTarget.set(
          Math.sin(lookFwdYaw) * lookDist,
          ky + 0.55 + 0.45 * vEase,
          Math.cos(lookFwdYaw) * lookDist
        );
      } else {
        this.desiredPos.set(
          -fwdX * camDist * backSign - rightX * latOffset + rightX * shakeX,
          ky + camHeight + shakeY,
          -fwdZ * camDist * backSign - rightZ * latOffset + rightZ * shakeX
        );

        // Look ahead of the kart along forward vector pitched cleanly down
        const lookYaw = st.smoothYaw + (backSign > 0 ? st.currentYawAheadRad : 0);
        const lookAheadDist = 3.4 - countdownIntro * 1.6;
        this.desiredTarget.set(
          Math.sin(lookYaw) * lookAheadDist * backSign,
          ky + 0.85 + countdownIntro * 0.12 + st.landingDip * 0.35,
          Math.cos(lookYaw) * lookAheadDist * backSign
        );
      }

      if (cut || st.smoothPos.distanceToSquared(this.desiredPos) > 400) {
        st.smoothPos.copy(this.desiredPos);
        st.smoothTarget.copy(this.desiredTarget);
      } else {
        st.smoothPos.lerp(this.desiredPos, 1 - Math.exp(-RATE_POS * safeDt));
        st.smoothTarget.lerp(this.desiredTarget, 1 - Math.exp(-RATE_TARGET * safeDt));
      }
    }

    cam.position.copy(st.smoothPos);
    this.desiredTarget.copy(st.smoothTarget);
    cam.position.x += kx;
    cam.position.z += kz;
    this.desiredTarget.x += kx;
    this.desiredTarget.z += kz;

    // Build lookAt orientation then apply smooth drift roll bank around camera local Z
    this.rollMatrix.lookAt(cam.position, this.desiredTarget, this.upVec);
    cam.quaternion.setFromRotationMatrix(this.rollMatrix);

    const rollAmount =
      backSign > 0 && st.victoryBlend < 0.5
        ? st.currentRollRad * (cameraMode === 'cockpit' ? 0.55 : 1.0) * (1 - st.victoryBlend)
        : 0;
    if (Math.abs(rollAmount) > 0.0005) {
      this.lookDir.set(0, 0, 1);
      this.rollQuat.setFromAxisAngle(this.lookDir, rollAmount);
      cam.quaternion.multiply(this.rollQuat);
    }

    if (Math.abs(cam.fov - st.currentFov) > 0.01 || Math.abs(cam.aspect - aspect) > 0.001) {
      cam.fov = st.currentFov;
      cam.aspect = aspect;
      cam.updateProjectionMatrix();
    }

    return cam;
  }
}
