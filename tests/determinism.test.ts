import { describe, expect, it } from 'vitest';
import { START_REV_CONFIG, type InputFrame } from '../src/contracts/index.js';
import { ARENAS, ARENA_BY_ID, CHARACTERS, MISSIONS, TRACKS } from '../src/data/index.js';
import {
  createSimWorld,
  hashSimState,
  stepSimWorld,
  type SimInitConfig,
} from '../src/sim/index.js';

function makeDeterministicInputTape(length: number): Partial<InputFrame>[] {
  const tape: Partial<InputFrame>[] = [];
  for (let t = 0; t < length; t++) {
    // Realistic input tape: countdown rev window, steering waves, hop-drifts, item taps
    const inCountdown = t < 180;
    const throttle = inCountdown ? (t >= 80 ? 1 : 0) : 1;
    const steer = inCountdown ? 0 : Math.sin(t * 0.045) * 0.65;
    const hopDrift = !inCountdown && t % 140 >= 40 && t % 140 <= 95;
    const useItem = !inCountdown && t % 90 === 15;
    tape.push({ throttle, steer, hopDrift, useItem });
  }
  return tape;
}

function runReplayDigest(
  config: SimInitConfig,
  tape: readonly Partial<InputFrame>[]
): { checkpoints: string[]; finalHash: string } {
  const world = createSimWorld(config);
  const checkpoints: string[] = [];

  for (let t = 0; t < tape.length; t++) {
    stepSimWorld(world, [tape[t]]);
    if (t === 179 || t === 359 || t === tape.length - 1) {
      checkpoints.push(hashSimState(world.state));
    }
  }

  return {
    checkpoints,
    finalHash: checkpoints[checkpoints.length - 1],
  };
}

describe('Bit-for-Bit FNV-1a Replay Determinism', () => {
  const tape = makeDeterministicInputTape(600);

  it('preserves the pre-expansion 900-tick verify:sim digests from 8049428', () => {
    const frames = Array.from({ length: 900 }, (_, t) => {
      const racing = t >= START_REV_CONFIG.countdownTotalTicks;
      return {
        throttle: t >= 85 ? 1 : 0,
        steer: racing ? Math.sin(t * 0.04) * 0.6 : 0,
        hopDrift: racing && t % 150 >= 30 && t % 150 <= 95,
        useItem: racing && t % 75 === 10,
      };
    });
    const race = { characters: CHARACTERS, humanCount: 1, totalKarts: 8, track: TRACKS[0] };
    const mission = MISSIONS.find(m => m.missionType === 'bossFight')!;
    expect(runReplayDigest({
      ...race, mode: 'grandPrix', seed: 91001, speedClass: 3,
    }, frames).finalHash).toBe('3a3b085d7424340d');
    expect(runReplayDigest({
      ...race, mode: 'quickRace', seed: 91002, speedClass: 2, mirror: true,
    }, frames).finalHash).toBe('85350fc1d49da121');
    expect(runReplayDigest({
      mode: 'mission', seed: 91004, mission, arena: ARENA_BY_ID[mission.arenaId!],
      humanCount: 1, characters: CHARACTERS, selectedCharacterIds: [mission.characterId],
    }, frames).finalHash).toBe('1e098d35b1f19481');
  });

  it('produces identical FNV-1a hashes across repeated Normal Race runs', () => {
    const cfg: SimInitConfig = {
      mode: 'grandPrix',
      seed: 424242,
      speedClass: 3,
      mirror: false,
      humanCount: 1,
      totalKarts: 8,
      track: TRACKS[0],
      characters: CHARACTERS,
    };

    const runA = runReplayDigest(cfg, tape);
    const runB = runReplayDigest(cfg, tape);

    expect(runA.finalHash).toMatch(/^[0-9a-f]{16}$/);
    expect(runA.checkpoints).toEqual(runB.checkpoints);
    expect(runA.finalHash).toBe(runB.finalHash);

    // Sensitivity check: different seed must yield a different hash
    const diffSeed = runReplayDigest({ ...cfg, seed: 999999 }, tape);
    expect(diffSeed.finalHash).not.toBe(runA.finalHash);
  });

  it('produces identical FNV-1a hashes across repeated Mirror Race runs', () => {
    const cfg: SimInitConfig = {
      mode: 'quickRace',
      seed: 515151,
      speedClass: 2,
      mirror: true,
      humanCount: 1,
      totalKarts: 8,
      track: TRACKS[5],
      characters: CHARACTERS,
    };

    const runA = runReplayDigest(cfg, tape);
    const runB = runReplayDigest(cfg, tape);

    expect(runA.finalHash).toMatch(/^[0-9a-f]{16}$/);
    expect(runA.checkpoints).toEqual(runB.checkpoints);
    expect(runA.finalHash).toBe(runB.finalHash);

    // Sensitivity check: slightly perturbed input tape must diverge
    const alteredTape = tape.map((frame, idx) =>
      idx === 220 ? { ...frame, steer: -1 } : frame
    );
    const diffInput = runReplayDigest(cfg, alteredTape);
    expect(diffInput.finalHash).not.toBe(runA.finalHash);
  });

  it('produces identical FNV-1a hashes across repeated Battle Arena (elimination) runs', () => {
    const cfg: SimInitConfig = {
      mode: 'battle',
      battleMode: 'elimination',
      seed: 626262,
      speedClass: 2,
      humanCount: 1,
      totalKarts: 8,
      arena: ARENAS[0],
      characters: CHARACTERS,
    };

    const runA = runReplayDigest(cfg, tape);
    const runB = runReplayDigest(cfg, tape);

    expect(runA.finalHash).toMatch(/^[0-9a-f]{16}$/);
    expect(runA.checkpoints).toEqual(runB.checkpoints);
    expect(runA.finalHash).toBe(runB.finalHash);
  });

  it('produces identical FNV-1a hashes across repeated Mission (bossFight) runs', () => {
    const bossMission = MISSIONS.find((m) => m.missionType === 'bossFight')!;
    expect(bossMission).toBeDefined();

    const cfg: SimInitConfig = {
      mode: 'mission',
      seed: 737373,
      mission: bossMission,
      arena: bossMission.arenaId ? ARENA_BY_ID[bossMission.arenaId] : ARENAS[0],
      characters: CHARACTERS,
      selectedCharacterIds: [bossMission.characterId],
    };

    const runA = runReplayDigest(cfg, tape);
    const runB = runReplayDigest(cfg, tape);

    expect(runA.finalHash).toMatch(/^[0-9a-f]{16}$/);
    expect(runA.checkpoints).toEqual(runB.checkpoints);
    expect(runA.finalHash).toBe(runB.finalHash);
  });
});
