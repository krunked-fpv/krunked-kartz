// ============================================================================
// MONOTONIC 4-CHECKPOINT LAP PROGRESSION, WRONG-WAY, RANKING & CUP STANDINGS
// Zero reverse-lap exploits: checkpoints MUST advance strictly 0 -> 1 -> 2 -> 3.
// ============================================================================

import {
  CUP_POINTS,
  SIM_DT,
  type GrandPrixSession,
  type KartState,
  type SimState,
  type TrophyRank,
} from '../contracts/index.js';
import { forwardFromYaw, type SplineProjection } from '../contracts/splineMath.js';

export interface CupStandingEntry {
  slot: number;
  characterId: string;
  displayName: string;
  points: number;
  rank: number;
  isHuman: boolean;
}

/**
 * Updates monotonic 4-checkpoint progress, lap completion, wrong-way flag,
 * and totalProgress for a single kart on a track spline.
 */
export function updateKartRaceProgress(
  state: SimState,
  kart: KartState,
  prevS: number,
  proj: SplineProjection
): void {
  const s = proj.s;

  // Wrong-way detection: requires genuine reverse heading (>120° off track tangent),
  // not active sideways hop-drifting, and actually losing forward spline progress.
  const fwd = forwardFromYaw(kart.yaw);
  const alignDot = fwd.x * proj.sample.tx + fwd.z * proj.sample.tz;
  const wrappedDelta = s - prevS;
  const movingBackwardAlongTrack =
    (wrappedDelta < -0.0003 && wrappedDelta > -0.5) || wrappedDelta > 0.5;
  kart.wrongWay =
    state.phase === 'racing' &&
    !kart.finished &&
    kart.respawnTimer <= 0 &&
    kart.cannonTimer <= 0 &&
    kart.driftState === 'none' &&
    alignDot < -0.52 &&
    kart.forwardSpeed > 5.0 &&
    movingBackwardAlongTrack;

  if (state.phase !== 'racing' || kart.finished) {
    if (kart.finished) {
      kart.totalProgress = state.laps + 100 - kart.finishTimeSec * 0.001;
    } else if (kart.maxCheckpoint === 0 && s > 0.75) {
      kart.totalProgress = kart.lap + (s - 1.0);
    } else {
      kart.totalProgress = kart.lap + s;
    }
    return;
  }

  // Forward arc movement inside [0, 1) without wraparound
  const rawDelta = s - prevS;
  if (rawDelta > 0 && rawDelta < 0.45) {
    // Strictly monotonic checkpoint gates: 0 -> 1 -> 2 -> 3
    if (kart.maxCheckpoint === 0 && prevS < 0.25 && s >= 0.25) {
      kart.maxCheckpoint = 1;
    }
    if (kart.maxCheckpoint === 1 && prevS < 0.5 && s >= 0.5) {
      kart.maxCheckpoint = 2;
    }
    if (kart.maxCheckpoint === 2 && prevS < 0.75 && s >= 0.75) {
      kart.maxCheckpoint = 3;
    }
  } else if (rawDelta >= 0 && rawDelta < 0.25) {
    // Handles first entry onto sector boundaries when starting exactly on a boundary
    if (kart.maxCheckpoint === 0 && s >= 0.25 && s < 0.5) {
      kart.maxCheckpoint = 1;
    } else if (kart.maxCheckpoint === 1 && s >= 0.5 && s < 0.75) {
      kart.maxCheckpoint = 2;
    } else if (kart.maxCheckpoint === 2 && s >= 0.75) {
      kart.maxCheckpoint = 3;
    }
  }

  // Finish-line crossing: ONLY counts when all 4 checkpoints (0..3) were reached!
  const crossedFinishForward = prevS > 0.75 && s < 0.25 && kart.maxCheckpoint === 3;
  if (crossedFinishForward) {
    kart.lap++;
    kart.maxCheckpoint = 0;

    const lapTimeSec = Math.max(SIM_DT, (state.raceTicks - kart.lapStartTick) * SIM_DT);
    kart.lapTimesSec.push(lapTimeSec);
    kart.lapStartTick = state.raceTicks;

    state.events.push({
      type: 'lapComplete',
      kartId: kart.id,
      lap: kart.lap,
      lapTimeSec,
    });

    if (state.laps > 1 && kart.lap === state.laps - 1) {
      state.events.push({ type: 'finalLap', kartId: kart.id });
    }

    if (kart.lap >= state.laps) {
      kart.finished = true;
      kart.finishTimeSec = Math.max(SIM_DT, state.raceTicks * SIM_DT);
      kart.totalProgress = state.laps + 100 - kart.finishTimeSec * 0.001;

      let finishedRank = 1;
      for (let i = 0; i < state.karts.length; i++) {
        const other = state.karts[i];
        if (other.id !== kart.id && other.finished) {
          finishedRank++;
        }
      }
      kart.rank = finishedRank;

      state.events.push({
        type: 'kartFinish',
        kartId: kart.id,
        rank: finishedRank,
        finishTimeSec: kart.finishTimeSec,
      });
      return;
    }
  }

  // Smooth monotonic progress value for live ranking & rubberbanding
  if (kart.maxCheckpoint === 0 && s > 0.75) {
    // Still behind start line on grid or backed over start line
    kart.totalProgress = kart.lap + (s - 1.0);
  } else if (kart.maxCheckpoint === 3 && s < 0.25) {
    kart.totalProgress = kart.lap + 1.0 + s;
  } else {
    kart.totalProgress = kart.lap + s;
  }
}

/**
 * Sorts 1st..8th race standings and transitions phase to 'finished' once
 * all human players complete the race (or all karts in 0-human demo runs).
 */
export function updateRaceRankingsAndCompletion(state: SimState): void {
  const sorted = [...state.karts].sort((a, b) => {
    if (a.finished !== b.finished) return a.finished ? -1 : 1;
    if (a.finished && b.finished) {
      if (a.finishTimeSec !== b.finishTimeSec) {
        return a.finishTimeSec - b.finishTimeSec;
      }
      return a.slot - b.slot;
    }
    if (b.totalProgress !== a.totalProgress) {
      return b.totalProgress - a.totalProgress;
    }
    return a.slot - b.slot;
  });

  for (let i = 0; i < sorted.length; i++) {
    sorted[i].rank = i + 1;
  }

  if (state.phase !== 'racing') return;
  if (state.mode !== 'grandPrix' && state.mode !== 'quickRace' && state.mode !== 'timeTrial') {
    return;
  }

  const humans = state.karts.filter((k) => k.isHuman);
  let raceDone = false;

  if (humans.length > 0) {
    raceDone = humans.every((h) => h.finished);
  } else {
    raceDone = state.karts.every((k) => k.finished);
  }

  if (raceDone) {
    const nowSec = Math.max(SIM_DT, state.raceTicks * SIM_DT);
    // Estimate valid finish times for any trailing unfinished CPUs
    for (let i = 0; i < sorted.length; i++) {
      const k = sorted[i];
      if (!k.finished) {
        const remainingLaps = Math.max(0.02, state.laps - Math.max(0, k.totalProgress));
        k.finished = true;
        k.finishTimeSec = nowSec + remainingLaps * 18.0 + i * 0.15;
      }
    }

    // Final rank pass after estimating trailing finish times
    const finalSorted = [...state.karts].sort((a, b) => {
      if (a.finishTimeSec !== b.finishTimeSec) return a.finishTimeSec - b.finishTimeSec;
      return a.slot - b.slot;
    });
    for (let i = 0; i < finalSorted.length; i++) {
      finalSorted[i].rank = i + 1;
    }

    state.phase = 'finished';
    state.winnerKartId = finalSorted[0]?.id ?? null;
  }
}

/**
 * Adds a completed race's CUP_POINTS to a GrandPrixSession (immutable copy).
 */
export function applyRaceToGrandPrixSession(
  session: GrandPrixSession,
  state: SimState
): GrandPrixSession {
  const nextPoints = [...session.pointsBySlot];
  for (let i = 0; i < state.karts.length; i++) {
    const k = state.karts[i];
    const pts = CUP_POINTS[Math.max(0, Math.min(CUP_POINTS.length - 1, k.rank - 1))] ?? 0;
    while (nextPoints.length <= k.slot) nextPoints.push(0);
    nextPoints[k.slot] += pts;
  }

  const nextRaceIndex = session.raceIndex + 1;
  return {
    ...session,
    pointsBySlot: nextPoints,
    raceIndex: Math.min(4, nextRaceIndex),
    completed: nextRaceIndex >= 4,
  };
}

/**
 * Computes sorted Grand Prix Cup Standings from a GrandPrixSession.
 */
export function computeCupStandings(session: GrandPrixSession): CupStandingEntry[] {
  const count = Math.max(
    session.pointsBySlot.length,
    session.characterIdsBySlot.length,
    session.displayNamesBySlot.length
  );

  const entries: CupStandingEntry[] = [];
  for (let slot = 0; slot < count; slot++) {
    entries.push({
      slot,
      characterId: session.characterIdsBySlot[slot] ?? `racer-${String(slot + 1).padStart(2, '0')}`,
      displayName: session.displayNamesBySlot[slot] ?? `Racer ${slot + 1}`,
      points: session.pointsBySlot[slot] ?? 0,
      rank: slot + 1,
      isHuman: slot < session.humanCount,
    });
  }

  entries.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    return a.slot - b.slot;
  });

  for (let i = 0; i < entries.length; i++) {
    entries[i].rank = i + 1;
  }

  return entries;
}

/**
 * Maps final cup placement & total points into TrophyRank.
 * Perfect sweep (rank 1 with >= maxPoints, default 48 = 4 x 12) earns 'master'!
 */
export function computeTrophyRank(
  rank: number,
  totalPoints?: number,
  maxPoints = CUP_POINTS[0] * 4
): TrophyRank {
  if (rank === 1) {
    if (totalPoints !== undefined && totalPoints >= maxPoints) {
      return 'master';
    }
    return 'gold';
  }
  if (rank === 2) return 'silver';
  if (rank === 3) return 'bronze';
  return 'none';
}
