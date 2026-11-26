// ============================================================================
// KRUNKED KARTZ — MULTI-PLAYER CHASE & COCKPIT CAMERA RIG
// Implements CAMERA_CONFIG ground truth (48° base FOV, 62° boost, 44° brake,
// behind-kart offset [0, 1.75, -7.15] with 15.8° pitch perspective, 12° drift
// roll bank, 12° drift yaw look-ahead, smooth look-back flip & cockpit view)
// with independent state per local split-screen player (1P-4P)!
// ============================================================================

import * as THREE from 'three';
import {
  CAMERA_CONFIG,
  MAX_LOCAL_PLAYERS,
  type CameraViewMode,
  type KartState,
} from '../contracts/index.js';
import { forwardFromYaw, rightFromYaw, wrapAngle } from '../contracts/splineMath.js';

interface PlayerCamState {
  initialized: boolean;
  camera: THREE.PerspectiveCamera;
  smoothYaw: number;
  currentFov: number;
  currentRollRad: number;
  currentYawAheadRad: number;
  shakeAmp: number;
  lookBackBlend: number;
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
    }
  }

  triggerShake(playerIndex: number, intensity: number): void {
    const s = this.states[playerIndex];
    if (!s) return;
    s.shakeAmp = Math.max(s.shakeAmp, Math.min(0.45, intensity));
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
    timeSec: number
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
    }

    // Smooth camera follow yaw (tracks kart tightly without sluggish lag)
    const yawDiff = wrapAngle(kartYaw - st.smoothYaw);
    st.smoothYaw = wrapAngle(st.smoothYaw + yawDiff * Math.min(1, safeDt * 11.5));

    // Dynamic FOV (48° base, widens to 62° on boost/golden/slipstream, narrows to 44° on brake)
    let targetFov: number = CAMERA_CONFIG.baseFovDeg;
    if (kart.boostTimer > 0 || kart.goldenTimer > 0 || kart.slipstreamActive) {
      const boostRatio = kart.goldenTimer > 0 ? 1.0 : Math.min(1, 0.5 + kart.boostTier * 0.22);
      targetFov =
        CAMERA_CONFIG.baseFovDeg +
        (CAMERA_CONFIG.boostMaxFovDeg - CAMERA_CONFIG.baseFovDeg) * boostRatio;
    } else if (kart.forwardSpeed < 4.5 && kart.gear <= 1) {
      targetFov = CAMERA_CONFIG.brakeFovDeg;
    } else {
      // Gentle speed-linked FOV expansion at high gears
      targetFov = CAMERA_CONFIG.baseFovDeg + Math.min(4.5, Math.max(0, kart.forwardSpeed - 18) * 0.14);
    }
    st.currentFov += (targetFov - st.currentFov) * Math.min(1, safeDt * 7.5);

    // Drift roll bank (±12°) & drift yaw look-ahead (±12°)
    let targetRollDeg = 0;
    let targetYawAheadDeg = kart.visualSteer * CAMERA_CONFIG.normalSteerYawDeg;
    if (kart.driftState === 'left') {
      targetRollDeg = -CAMERA_CONFIG.driftRollTiltDeg;
      targetYawAheadDeg = CAMERA_CONFIG.driftYawTiltDeg;
    } else if (kart.driftState === 'right') {
      targetRollDeg = CAMERA_CONFIG.driftRollTiltDeg;
      targetYawAheadDeg = -CAMERA_CONFIG.driftYawTiltDeg;
    }

    const rollSpeed =
      kart.driftState !== 'none'
        ? CAMERA_CONFIG.driftRollSpeedIn * 3.0
        : CAMERA_CONFIG.driftRollSpeedOut * 4.5;
    st.currentRollRad += (targetRollDeg * DEG2RAD - st.currentRollRad) * Math.min(1, safeDt * rollSpeed);
    st.currentYawAheadRad +=
      (targetYawAheadDeg * DEG2RAD - st.currentYawAheadRad) * Math.min(1, safeDt * 5.2);

    // Smooth look-back flip
    const targetBack = lookBack ? 1 : 0;
    st.lookBackBlend += (targetBack - st.lookBackBlend) * Math.min(1, safeDt * 18);
    const backSign = st.lookBackBlend > 0.5 ? -1 : 1;

    // Decay impact shake
    st.shakeAmp = Math.max(0, st.shakeAmp - safeDt * 1.4);
    const shakeX = st.shakeAmp > 0.002 ? Math.sin(timeSec * 57) * st.shakeAmp : 0;
    const shakeY = st.shakeAmp > 0.002 ? Math.cos(timeSec * 49) * st.shakeAmp * 0.7 : 0;

    const effYaw = st.smoothYaw + (backSign > 0 ? st.currentYawAheadRad * 0.45 : 0);
    const fwd = forwardFromYaw(effYaw);
    const right = rightFromYaw(effYaw);

    if (cameraMode === 'cockpit') {
      // First-Person Cockpit camera seated right above steering wheel!
      this.desiredPos.set(
        kx + fwd.x * 0.45 * backSign + right.x * shakeX,
        ky + 1.32 + shakeY,
        kz + fwd.z * 0.45 * backSign + right.z * shakeX
      );
      this.desiredTarget.set(
        kx + fwd.x * 22.0 * backSign,
        ky + 1.08,
        kz + fwd.z * 22.0 * backSign
      );
      st.smoothPos.copy(this.desiredPos);
      st.smoothTarget.copy(this.desiredTarget);
    } else {
      // Chase Camera matching CAMERA_CONFIG offset [0, 1.75, -7.15] + pitchDownDeg 15.8°
      const backDist = Math.abs(CAMERA_CONFIG.localOffset[2]); // 7.15
      const pitchRad = CAMERA_CONFIG.pitchDownDeg * DEG2RAD;
      // Place camera cleanly behind kart with subtle vertical elevation for clear corner reading
      const camHeight = CAMERA_CONFIG.localOffset[1] + backDist * Math.sin(pitchRad) * 0.56; // ~2.84m
      const camDist = backDist * (1.0 + (st.currentFov - CAMERA_CONFIG.baseFovDeg) * 0.006);

      const latOffset =
        backSign > 0 ? Math.sin(st.currentYawAheadRad) * 1.35 : 0;

      this.desiredPos.set(
        kx - fwd.x * camDist * backSign - right.x * latOffset + right.x * shakeX,
        ky + camHeight + shakeY,
        kz - fwd.z * camDist * backSign - right.z * latOffset + right.z * shakeX
      );

      // Look ahead of the kart along forward vector pitched cleanly down
      const lookFwd = forwardFromYaw(st.smoothYaw + (backSign > 0 ? st.currentYawAheadRad : 0));
      const lookAheadDist = 4.8;
      this.desiredTarget.set(
        kx + lookFwd.x * lookAheadDist * backSign,
        ky + 0.55,
        kz + lookFwd.z * lookAheadDist * backSign
      );

      if (st.smoothPos.lengthSq() < 1e-4 || st.smoothPos.distanceToSquared(this.desiredPos) > 400) {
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

    const rollAmount = backSign > 0 ? st.currentRollRad * (cameraMode === 'cockpit' ? 0.55 : 1.0) : 0;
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
