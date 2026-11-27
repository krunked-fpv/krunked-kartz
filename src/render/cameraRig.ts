// ============================================================================
// KRUNKED KARTZ — MULTI-PLAYER CHASE & COCKPIT CAMERA RIG
// Implements CAMERA_CONFIG ground truth (48° base FOV, 62° boost, 44° brake,
// behind-kart offset [0, 1.75, -7.15] with 15.8° pitch perspective, 12° drift
// roll bank, 12° drift yaw look-ahead, smooth look-back flip & cockpit view)
// enhanced with arcade tactile juice:
//  - Boost launch whip pull-back & FOV surge (`triggerBoostKick`)
//  - Air-to-ground landing vertical spring thump (`landingDip`)
//  - Dramatic 3-2-1-GO countdown camera glide-back
//  - Calibrated impact shake + momentary FOV flinch on heavy hits
//  - Heroic smooth victory cruise orbit when finished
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
  currentFov: number;
  currentRollRad: number;
  currentYawAheadRad: number;
  shakeAmp: number;
  lookBackBlend: number;
  // Tactile boost whip, FOV surge & impact flinch springs
  boostKickDist: number;
  boostKickVel: number;
  boostFovImpulse: number;
  fovFlinch: number;
  // Air-to-ground landing thump spring
  prevGrounded: boolean;
  airTimeSec: number;
  landingDip: number;
  landingDipVel: number;
  // Phase & victory cruise tracking
  prevPhase: SimPhase | null;
  victoryBlend: number;
  victoryTime: number;
  smoothPos: THREE.Vector3;
  smoothTarget: THREE.Vector3;
}

const DEG2RAD = Math.PI / 180;

export class CameraRig {
  private readonly states: PlayerCamState[] = [];

  // Reusable scratch objects (zero per-frame allocations!)
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredTarget = new THREE.Vector3();
  private readonly rollMatrix = new THREE.Matrix4();
  private readonly rollQuat = new THREE.Quaternion();
  private readonly lookDir = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);

  constructor() {
    for (let i = 0; i < MAX_LOCAL_PLAYERS; i++) {
      this.states.push({
        initialized: false,
        camera: new THREE.PerspectiveCamera(CAMERA_CONFIG.baseFovDeg, 16 / 9, 0.25, 1300),
        smoothYaw: 0,
        currentFov: CAMERA_CONFIG.baseFovDeg,
        currentRollRad: 0,
        currentYawAheadRad: 0,
        shakeAmp: 0,
        lookBackBlend: 0,
        boostKickDist: 0,
        boostKickVel: 0,
        boostFovImpulse: 0,
        fovFlinch: 0,
        prevGrounded: true,
        airTimeSec: 0,
        landingDip: 0,
        landingDipVel: 0,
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
      s.currentFov = CAMERA_CONFIG.baseFovDeg;
      s.currentRollRad = 0;
      s.currentYawAheadRad = 0;
      s.shakeAmp = 0;
      s.lookBackBlend = 0;
      s.boostKickDist = 0;
      s.boostKickVel = 0;
      s.boostFovImpulse = 0;
      s.fovFlinch = 0;
      s.prevGrounded = true;
      s.airTimeSec = 0;
      s.landingDip = 0;
      s.landingDipVel = 0;
      s.prevPhase = null;
      s.victoryBlend = 0;
      s.victoryTime = 0;
      s.smoothPos.set(0, 0, 0);
      s.smoothTarget.set(0, 0, 0);
    }
  }

  triggerShake(playerIndex: number, intensity: number): void {
    const s = this.states[playerIndex];
    if (!s) return;
    s.shakeAmp = Math.max(s.shakeAmp, Math.min(0.48, intensity));
  }

  /**
   * Snappy camera spring pull-back + energetic FOV surge on boost / drift release /
   * slipstream / cannon launch / GO launch!
   */
  triggerBoostKick(playerIndex: number, tier: number): void {
    const s = this.states[playerIndex];
    if (!s) return;
    const clampedTier = Math.max(0.4, Math.min(3.2, tier));
    // Push camera slightly back as kart lunges forward, then spring smoothly back
    s.boostKickVel = Math.max(s.boostKickVel, 2.8 + clampedTier * 1.45);
    s.boostFovImpulse = Math.max(s.boostFovImpulse, Math.min(6.2, 1.8 + clampedTier * 1.35));
  }

  /**
   * Brief inward FOV flinch on heavy impacts (hits, explosions, KOs) that snaps back briskly.
   */
  triggerImpactFlinch(playerIndex: number, strengthDeg: number): void {
    const s = this.states[playerIndex];
    if (!s) return;
    s.fovFlinch = Math.max(s.fovFlinch, Math.min(5.0, Math.max(0, strengthDeg)));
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
      st.currentFov = CAMERA_CONFIG.baseFovDeg;
      st.currentRollRad = 0;
      st.currentYawAheadRad = 0;
      st.lookBackBlend = lookBack ? 1 : 0;
      st.prevGrounded = kart.grounded;
      st.airTimeSec = 0;
      st.prevPhase = phase ?? null;
      st.victoryBlend = 0;
      st.victoryTime = 0;
    }

    // Countdown -> Racing transition snap!
    if (st.prevPhase === 'countdown' && phase === 'racing') {
      st.boostKickVel = Math.max(st.boostKickVel, 2.6);
      st.boostFovImpulse = Math.max(st.boostFovImpulse, 2.4);
    }
    if (phase !== undefined) {
      st.prevPhase = phase;
    }

    // Air-to-ground landing thump detection & vertical damped spring
    if (!kart.grounded) {
      st.airTimeSec = Math.min(2.0, st.airTimeSec + safeDt);
    } else {
      if (!st.prevGrounded && st.airTimeSec > 0.08) {
        const impact = Math.min(1.0, 0.32 + st.airTimeSec * 1.45);
        st.landingDipVel -= 3.6 * impact;
        if (st.airTimeSec > 0.34) {
          st.shakeAmp = Math.max(st.shakeAmp, Math.min(0.11, 0.04 + st.airTimeSec * 0.08));
        }
      }
      st.airTimeSec = 0;
    }
    st.prevGrounded = kart.grounded;

    // Integrate damped landing dip spring
    const dipAccel = -145 * st.landingDip - 17 * st.landingDipVel;
    st.landingDipVel += dipAccel * safeDt;
    st.landingDip = Math.max(-0.34, Math.min(0.16, st.landingDip + st.landingDipVel * safeDt));

    // Integrate damped boost kick pull-back spring
    const kickAccel = -72 * st.boostKickDist - 12.5 * st.boostKickVel;
    st.boostKickVel += kickAccel * safeDt;
    st.boostKickDist = Math.max(-0.2, Math.min(1.35, st.boostKickDist + st.boostKickVel * safeDt));

    // Decay transient FOV surge & impact flinch
    st.boostFovImpulse = Math.max(0, st.boostFovImpulse - safeDt * 12.5);
    st.fovFlinch = Math.max(0, st.fovFlinch - safeDt * 18.0);

    // Smooth camera follow yaw (tracks kart tightly without sluggish lag)
    const yawDiff = wrapAngle(kartYaw - st.smoothYaw);
    st.smoothYaw = wrapAngle(st.smoothYaw + yawDiff * Math.min(1, safeDt * 11.5));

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
    if (inVictory) {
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

    // Apply snappy boost impulse surge & impact flinch
    const excitedTargetFov = Math.max(
      40,
      Math.min(68, targetFov + st.boostFovImpulse - st.fovFlinch)
    );
    const fovRate = st.boostFovImpulse > 0.2 || st.fovFlinch > 0.2 ? 14.0 : 7.8;
    st.currentFov += (excitedTargetFov - st.currentFov) * Math.min(1, safeDt * fovRate);

    // Drift roll bank (±12°) & drift yaw look-ahead (±12°)
    let targetRollDeg = 0;
    let targetYawAheadDeg = kart.visualSteer * CAMERA_CONFIG.normalSteerYawDeg;
    if (!inCountdown && !inVictory) {
      if (kart.driftState === 'left') {
        targetRollDeg = -CAMERA_CONFIG.driftRollTiltDeg;
        targetYawAheadDeg = CAMERA_CONFIG.driftYawTiltDeg;
      } else if (kart.driftState === 'right') {
        targetRollDeg = CAMERA_CONFIG.driftRollTiltDeg;
        targetYawAheadDeg = -CAMERA_CONFIG.driftYawTiltDeg;
      }
    }

    const rollSpeed =
      kart.driftState !== 'none'
        ? CAMERA_CONFIG.driftRollSpeedIn * 3.0
        : CAMERA_CONFIG.driftRollSpeedOut * 4.5;
    st.currentRollRad +=
      (targetRollDeg * DEG2RAD - st.currentRollRad) * Math.min(1, safeDt * rollSpeed);
    st.currentYawAheadRad +=
      (targetYawAheadDeg * DEG2RAD - st.currentYawAheadRad) * Math.min(1, safeDt * 5.2);

    // Smooth look-back flip
    const targetBack = lookBack ? 1 : 0;
    st.lookBackBlend += (targetBack - st.lookBackBlend) * Math.min(1, safeDt * 18);
    const backSign = st.lookBackBlend > 0.5 ? -1 : 1;

    // Decay impact shake
    st.shakeAmp = Math.max(0, st.shakeAmp - safeDt * 1.45);
    const shakeX = st.shakeAmp > 0.002 ? Math.sin(timeSec * 57 + idx * 1.7) * st.shakeAmp : 0;
    const shakeY = st.shakeAmp > 0.002 ? Math.cos(timeSec * 49 + idx * 2.3) * st.shakeAmp * 0.72 : 0;

    const effYaw = st.smoothYaw + (backSign > 0 ? st.currentYawAheadRad * 0.45 : 0);
    const fwdX = Math.sin(effYaw);
    const fwdZ = Math.cos(effYaw);
    const rightX = -Math.cos(effYaw);
    const rightZ = Math.sin(effYaw);

    if (cameraMode === 'cockpit') {
      // First-Person Cockpit camera seated right above steering wheel!
      this.desiredPos.set(
        kx + fwdX * 0.45 * backSign + rightX * shakeX,
        ky + 1.32 + st.landingDip * 0.45 + shakeY,
        kz + fwdZ * 0.45 * backSign + rightZ * shakeX
      );
      this.desiredTarget.set(
        kx + fwdX * 22.0 * backSign,
        ky + 1.08 + st.landingDip * 0.25,
        kz + fwdZ * 22.0 * backSign
      );
      st.smoothPos.copy(this.desiredPos);
      st.smoothTarget.copy(this.desiredTarget);
    } else {
      // Chase Camera matching CAMERA_CONFIG offset [0, 1.75, -7.15] + pitchDownDeg 15.8°
      const backDist = Math.abs(CAMERA_CONFIG.localOffset[2]); // 7.15
      const pitchRad = CAMERA_CONFIG.pitchDownDeg * DEG2RAD;
      const baseHeight = CAMERA_CONFIG.localOffset[1] + backDist * Math.sin(pitchRad) * 0.56; // ~2.84m

      // Apply countdown dramatic low/close sweep + boost launch spring pull-back + landing thump
      const camHeight = baseHeight - countdownIntro * 0.62 + st.landingDip;
      const camDist =
        backDist * (1.0 + (st.currentFov - CAMERA_CONFIG.baseFovDeg) * 0.0055) -
        countdownIntro * 1.45 +
        st.boostKickDist;

      const latOffset =
        backSign > 0
          ? Math.sin(st.currentYawAheadRad) * 1.35 + countdownIntro * 0.72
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
          kx - oFwdX * vDist + rightX * shakeX,
          ky + vHeight + shakeY,
          kz - oFwdZ * vDist + rightZ * shakeX
        );

        const lookFwdYaw = st.smoothYaw + st.currentYawAheadRad;
        const lookDist = 4.8 * (1 - vEase);
        this.desiredTarget.set(
          kx + Math.sin(lookFwdYaw) * lookDist,
          ky + 0.55 + 0.45 * vEase,
          kz + Math.cos(lookFwdYaw) * lookDist
        );
      } else {
        this.desiredPos.set(
          kx - fwdX * camDist * backSign - rightX * latOffset + rightX * shakeX,
          ky + camHeight + shakeY,
          kz - fwdZ * camDist * backSign - rightZ * latOffset + rightZ * shakeX
        );

        // Look ahead of the kart along forward vector pitched cleanly down
        const lookYaw = st.smoothYaw + (backSign > 0 ? st.currentYawAheadRad : 0);
        const lookAheadDist = 4.8 - countdownIntro * 2.2;
        this.desiredTarget.set(
          kx + Math.sin(lookYaw) * lookAheadDist * backSign,
          ky + 0.55 + countdownIntro * 0.42 + st.landingDip * 0.35,
          kz + Math.cos(lookYaw) * lookAheadDist * backSign
        );
      }

      if (
        st.smoothPos.lengthSq() < 1e-4 ||
        st.smoothPos.distanceToSquared(this.desiredPos) > 400
      ) {
        st.smoothPos.copy(this.desiredPos);
        st.smoothTarget.copy(this.desiredTarget);
      } else {
        const posLerp = Math.min(1, safeDt * 18);
        const tgtLerp = Math.min(1, safeDt * 22);
        st.smoothPos.lerp(this.desiredPos, posLerp);
        st.smoothTarget.lerp(this.desiredTarget, tgtLerp);
      }
    }

    cam.position.copy(st.smoothPos);

    // Build lookAt orientation then apply smooth drift roll bank around camera local Z
    this.rollMatrix.lookAt(cam.position, st.smoothTarget, this.upVec);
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
