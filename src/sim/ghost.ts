// ============================================================================
// TIME TRIAL GHOST RECORDER, INTERPOLATED PLAYBACK & TAPE BUILDER
// Samples every 3 ticks (20 Hz) into state.ghostRecordedFrames.
// ============================================================================

import {
  SIM_DT,
  SPEED_CLASSES,
  type CharacterDef,
  type DriftTier,
  type GhostFrame,
  type GhostPlaybackState,
  type GhostTape,
  type SimState,
  type SpeedClassId,
  type TrackDef,
} from '../contracts/index.js';
import {
  compileTrackSpline,
  sampleSplineAtS,
  wrapAngle,
} from '../contracts/splineMath.js';
import { createSeededRng } from './prng.js';

export const GHOST_SAMPLE_INTERVAL_TICKS = 3;

export function createGhostPlaybackState(
  tape: GhostTape | null | undefined
): GhostPlaybackState | null {
  if (!tape || tape.frames.length === 0) return null;
  const first = tape.frames[0];
  return {
    tape,
    x: first.x,
    y: first.y,
    z: first.z,
    yaw: first.yaw,
    driftTier: first.driftTier,
    boostTier: first.boostTier,
    active: true,
  };
}

export function recordGhostSample(
  state: SimState,
  kartSlot = 0,
  force = false
): void {
  if (state.mode !== 'timeTrial') return;
  if (!force && state.phase !== 'racing') return;
  if (!force && state.raceTicks % GHOST_SAMPLE_INTERVAL_TICKS !== 0) return;

  const kart = state.karts[kartSlot];
  if (!kart) return;

  const last = state.ghostRecordedFrames[state.ghostRecordedFrames.length - 1];
  if (last && last.tick === state.raceTicks) return;

  state.ghostRecordedFrames.push({
    tick: state.raceTicks,
    x: kart.x,
    y: kart.y,
    z: kart.z,
    yaw: kart.yaw,
    driftTier: kart.driftTier,
    boostTier: kart.boostTier,
  });
}

export function updateGhostPlayback(state: SimState): void {
  const playback = state.ghostPlayback;
  if (!playback || playback.tape.frames.length === 0) return;

  const frames = playback.tape.frames;
  if (state.phase === 'countdown') {
    const f0 = frames[0];
    playback.x = f0.x;
    playback.y = f0.y;
    playback.z = f0.z;
    playback.yaw = f0.yaw;
    playback.driftTier = f0.driftTier;
    playback.boostTier = f0.boostTier;
    playback.active = true;
    return;
  }

  const targetTick = state.raceTicks;
  const lastFrame = frames[frames.length - 1];
  if (targetTick >= lastFrame.tick) {
    playback.x = lastFrame.x;
    playback.y = lastFrame.y;
    playback.z = lastFrame.z;
    playback.yaw = lastFrame.yaw;
    playback.driftTier = 0;
    playback.boostTier = 0;
    playback.active = true;
    return;
  }

  const interval = Math.max(1, playback.tape.sampleIntervalTicks || GHOST_SAMPLE_INTERVAL_TICKS);
  let idx = Math.floor(targetTick / interval);
  idx = Math.max(0, Math.min(frames.length - 2, idx));

  // Fine-adjust in case frames have irregular ending interval
  while (idx < frames.length - 2 && frames[idx + 1].tick < targetTick) {
    idx++;
  }
  while (idx > 0 && frames[idx].tick > targetTick) {
    idx--;
  }

  const f0 = frames[idx];
  const f1 = frames[idx + 1];
  const span = Math.max(1, f1.tick - f0.tick);
  const alpha = Math.max(0, Math.min(1, (targetTick - f0.tick) / span));

  playback.x = f0.x + (f1.x - f0.x) * alpha;
  playback.y = f0.y + (f1.y - f0.y) * alpha;
  playback.z = f0.z + (f1.z - f0.z) * alpha;
  playback.yaw = wrapAngle(f0.yaw + wrapAngle(f1.yaw - f0.yaw) * alpha);
  playback.driftTier = f0.driftTier;
  playback.boostTier = f0.boostTier;
  playback.active = true;
}

export function buildGhostTape(
  world: { state: SimState; track: TrackDef | null },
  kartSlot = 0
): GhostTape | null {
  const { state, track } = world;
  const kart = state.karts[kartSlot];
  if (!kart || !state.trackId || state.ghostRecordedFrames.length === 0) {
    return null;
  }

  const finishTimeSec =
    kart.finishTimeSec > 0
      ? kart.finishTimeSec
      : Math.max(SIM_DT, state.raceTicks * SIM_DT);

  const bestLapSec =
    kart.lapTimesSec.length > 0
      ? Math.min(...kart.lapTimesSec)
      : finishTimeSec / Math.max(1, state.laps || track?.laps || 3);

  return {
    trackId: state.trackId,
    mirror: state.mirror,
    characterId: kart.characterId,
    finishTimeSec,
    bestLapSec,
    sampleIntervalTicks: GHOST_SAMPLE_INTERVAL_TICKS,
    frames: state.ghostRecordedFrames.map((f) => ({ ...f })),
  };
}

/**
 * Deterministic spline-kinematic fallback ghost generator if a track is unusually long.
 */
export function buildSplineFallbackGhostTape(
  track: TrackDef,
  character: CharacterDef,
  speedClass: SpeedClassId = 2,
  mirror = false
): GhostTape {
  const compiled = compileTrackSpline(track, mirror);
  const rng = createSeededRng(track.devGhostSeed);
  const spec = SPEED_CLASSES[speedClass];
  const nominalSpeed = (340 + character.stats.topSpeed * 22) * spec.speedMultiplier;
  const targetRaceSec = Math.max(
    18,
    track.parTimeSec > 0
      ? track.parTimeSec * (1.14 - speedClass * 0.06)
      : (compiled.totalLength * track.laps) / nominalSpeed
  );

  const totalTicks = Math.round(targetRaceSec * 60);
  const frames: GhostFrame[] = [];
  const latPhase = rng.nextRange(0, Math.PI * 2);

  for (let tick = 0; tick <= totalTicks; tick += GHOST_SAMPLE_INTERVAL_TICKS) {
    const progress = tick / Math.max(1, totalTicks);
    const totalLapsDist = progress * track.laps;
    const s = ((totalLapsDist % 1) + 1) % 1;
    const sm = sampleSplineAtS(compiled, s);
    const ahead = sampleSplineAtS(compiled, (s + 0.03) % 1);
    const turnAbs = Math.abs(wrapAngle(ahead.yaw - sm.yaw));
    const lat = Math.sin(totalLapsDist * Math.PI * 6 + latPhase) * sm.halfWidth * 0.25;
    const hLen = Math.hypot(sm.rx, sm.rz) || 1;

    const driftTier: DriftTier = turnAbs > 0.45 ? 2 : turnAbs > 0.25 ? 1 : 0;
    const boostTier: DriftTier = sm.isBoostPad ? 2 : 0;

    frames.push({
      tick,
      x: sm.x + (sm.rx / hLen) * lat,
      y: sm.y + sm.ry * lat,
      z: sm.z + (sm.rz / hLen) * lat,
      yaw: sm.yaw,
      driftTier,
      boostTier,
    });
  }

  return {
    trackId: track.id,
    mirror,
    characterId: character.id,
    finishTimeSec: targetRaceSec,
    bestLapSec: targetRaceSec / Math.max(1, track.laps),
    sampleIntervalTicks: GHOST_SAMPLE_INTERVAL_TICKS,
    frames,
  };
}
