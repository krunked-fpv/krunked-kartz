import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameApp } from '../src/app/gameApp.js';
import type { InputFrame, SimEvent, SimState } from '../src/contracts/index.js';
import { CHARACTERS, TRACKS } from '../src/data/index.js';
import { createSimWorld, hashSimState, stepSimWorld, type SimInitConfig } from '../src/sim/index.js';
import type { PackManager } from '../src/assets/packManager.js';
import {
  AudioEngine,
  CONTINUOUS_ENGINE_VOICES,
  DEFAULT_AUDIO_SETTINGS,
  FINAL_LAP_BPM_MULT,
  KartEngineDsp,
  MAX_POLYPHONY,
  MELODY_PARSE_WARNINGS,
  MUSIC_TRACK_KEYS,
  SynthSfx,
  VoiceBudget,
  createWhiteNoiseBuffer,
  getMusicPatternInfo,
  threatBeepInterval,
  threatRadarKind,
} from '../src/audio/index.js';

// =============================================================================
// Strict fake Web Audio graph: throws on the same misuse real browsers reject
// (non-finite automation values, exponential ramps to <= 0, osc.type = 'custom',
// double start) so these tests catch real scheduling bugs without speakers.
// =============================================================================

class FakeParam {
  value: number;
  lastTarget: number;
  constructor(v: number) {
    this.value = v;
    this.lastTarget = v;
  }
  private check(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t)) {
      throw new TypeError(`non-finite automation value=${v} time=${t}`);
    }
  }
  private apply(v: number): this {
    this.value = v;
    this.lastTarget = v;
    return this;
  }
  setValueAtTime(v: number, t: number): this {
    this.check(v, t);
    return this.apply(v);
  }
  linearRampToValueAtTime(v: number, t: number): this {
    this.check(v, t);
    return this.apply(v);
  }
  exponentialRampToValueAtTime(v: number, t: number): this {
    this.check(v, t);
    if (v <= 0) throw new RangeError('exponential ramp target must be > 0');
    return this.apply(v);
  }
  setTargetAtTime(v: number, t: number, tau: number): this {
    this.check(v, t);
    if (!(tau > 0)) throw new RangeError('timeConstant must be > 0');
    return this.apply(v);
  }
  cancelScheduledValues(t: number): this {
    this.check(0, t);
    return this;
  }
  cancelAndHoldAtTime(t: number): this {
    this.check(0, t);
    return this;
  }
}

class FakeNode {
  readonly ctx: FakeAudioContext;
  constructor(ctx: FakeAudioContext) {
    this.ctx = ctx;
  }
  connect<T>(dest: T): T {
    return dest;
  }
  disconnect(): void {
    // no-op
  }
}

class FakeScheduled extends FakeNode {
  onended: (() => void) | null = null;
  started = false;
  start(): void {
    if (this.started) throw new Error('InvalidStateError: start() called twice');
    this.started = true;
  }
  stop(): void {
    this.ctx.stopCalls++;
  }
}

class FakeOscillator extends FakeScheduled {
  private _type: OscillatorType = 'sine';
  readonly frequency = new FakeParam(440);
  readonly detune = new FakeParam(0);
  periodic = false;
  get type(): OscillatorType {
    return this._type;
  }
  set type(v: OscillatorType) {
    if (v === 'custom') throw new Error('InvalidStateError: use setPeriodicWave');
    this._type = v;
  }
  setPeriodicWave(): void {
    this.periodic = true;
  }
}

class FakeBufferSource extends FakeScheduled {
  buffer: unknown = null;
  loop = false;
  readonly playbackRate = new FakeParam(1);
}

function fakeBuffer(len: number, sampleRate: number) {
  const data = new Float32Array(len);
  return {
    length: len,
    sampleRate,
    duration: len / sampleRate,
    numberOfChannels: 1,
    getChannelData: () => data,
  };
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  currentTime = 0;
  state: AudioContextState = 'running';
  readonly sampleRate = 8000;
  readonly destination = new FakeNode(this);
  oscillatorsCreated = 0;
  bufferSourcesCreated = 0;
  periodicWavesCreated = 0;
  stopCalls = 0;

  constructor() {
    FakeAudioContext.instances.push(this);
  }
  advance(sec: number): void {
    this.currentTime += sec;
  }
  createGain() {
    const n = new FakeNode(this) as FakeNode & { gain: FakeParam };
    n.gain = new FakeParam(1);
    return n;
  }
  createBiquadFilter() {
    const n = new FakeNode(this) as FakeNode & {
      type: string;
      frequency: FakeParam;
      Q: FakeParam;
      gain: FakeParam;
    };
    n.type = 'lowpass';
    n.frequency = new FakeParam(350);
    n.Q = new FakeParam(1);
    n.gain = new FakeParam(0);
    return n;
  }
  createDelay() {
    const n = new FakeNode(this) as FakeNode & { delayTime: FakeParam };
    n.delayTime = new FakeParam(0);
    return n;
  }
  createStereoPanner() {
    const n = new FakeNode(this) as FakeNode & { pan: FakeParam };
    n.pan = new FakeParam(0);
    return n;
  }
  createDynamicsCompressor() {
    const n = new FakeNode(this) as FakeNode & Record<string, FakeParam>;
    for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = new FakeParam(0);
    return n;
  }
  createOscillator() {
    this.oscillatorsCreated++;
    return new FakeOscillator(this);
  }
  createBufferSource() {
    this.bufferSourcesCreated++;
    return new FakeBufferSource(this);
  }
  createBuffer(_channels: number, len: number, sampleRate: number) {
    return fakeBuffer(len, sampleRate);
  }
  createPeriodicWave() {
    this.periodicWavesCreated++;
    return {};
  }
  decodeAudioData() {
    return Promise.resolve(fakeBuffer(4000, this.sampleRate));
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}

const g = globalThis as unknown as { AudioContext?: unknown };
let savedCtor: unknown;

function installFakeAudio(): void {
  savedCtor = g.AudioContext;
  g.AudioContext = FakeAudioContext;
  FakeAudioContext.instances = [];
}

function restoreAudio(): void {
  if (savedCtor === undefined) delete g.AudioContext;
  else g.AudioContext = savedCtor;
}

function lastCtx(): FakeAudioContext {
  const ctx = FakeAudioContext.instances[FakeAudioContext.instances.length - 1];
  expect(ctx).toBeDefined();
  return ctx;
}

function raceConfig(seed = 4242): SimInitConfig {
  return {
    mode: 'grandPrix',
    seed,
    speedClass: 3,
    mirror: false,
    humanCount: 1,
    totalKarts: 8,
    track: TRACKS[0],
    characters: CHARACTERS,
  };
}

/** Steps a world through the countdown so phase === 'racing'. */
function racingWorld() {
  const world = createSimWorld(raceConfig());
  for (let t = 0; t < 200 && world.state.phase !== 'racing'; t++) {
    stepSimWorld(world, [{ throttle: 1 } as Partial<InputFrame>]);
  }
  expect(world.state.phase).toBe('racing');
  return world;
}

function human(state: SimState) {
  const k = state.karts.find((kk) => kk.isHuman);
  expect(k).toBeDefined();
  return k!;
}

/** Quiets incidental per-frame cues so a test can count only what it's measuring. */
function neutralize(state: SimState): void {
  for (const k of state.karts) {
    k.rouletteTimer = 0;
    k.orbitMelons = 0;
    k.incomingThreat = null;
    k.goldenTimer = 0;
  }
}

function makeEngine(): AudioEngine {
  const audio = new AudioEngine();
  audio.setSettings({ ...DEFAULT_AUDIO_SETTINGS });
  audio.unlock();
  return audio;
}

// =============================================================================

describe('Audio: headless safety (no AudioContext)', () => {
  it('never throws when Web Audio is unavailable', () => {
    const saved = g.AudioContext;
    delete g.AudioContext;
    try {
      const audio = new AudioEngine();
      const world = racingWorld();
      expect(() => {
        audio.unlock();
        audio.setMusicContext('vr-neon-1');
        audio.updateFromSim(world.state, [{ type: 'finalLap', kartId: human(world.state).id }]);
        audio.setGameplayPaused(true);
        audio.setGameplayPaused(false);
        audio.playUiSound('confirm');
        audio.pauseEngine();
        audio.stopMusic();
        audio.dispose();
      }).not.toThrow();
      expect(audio.getActiveVoiceCount()).toBe(0);
    } finally {
      if (saved !== undefined) g.AudioContext = saved;
    }
  });
});

describe('Audio: engine lifecycle, mute, pause & track switching', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installFakeAudio();
  });
  afterEach(() => {
    vi.useRealTimers();
    restoreAudio();
  });

  it('creates exactly one AudioContext, reserves engine voices, and closes it on dispose', () => {
    const audio = makeEngine();
    audio.unlock();
    audio.unlock();
    expect(FakeAudioContext.instances.length).toBe(1);
    expect(audio.getActiveVoiceCount()).toBe(CONTINUOUS_ENGINE_VOICES);

    audio.setMusicContext('title');
    expect(vi.getTimerCount()).toBe(1);
    audio.dispose();
    expect(lastCtx().state).toBe('closed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('restarts the same race at bar one with a single live music scheduler', () => {
    const audio = makeEngine();
    const ctx = lastCtx();
    const track = TRACKS[0];
    // Run the real restart and launch path, replacing only browser adapters.
    const app = Object.assign(Object.create(GameApp.prototype), {
      activeLaunch: { mode: 'quickRace', trackId: track.id, characterIds: [CHARACTERS[0].id],
        speedClass: 2, mirror: false, humanCount: 1 },
      audio,
      renderer: { loadTrackScene: vi.fn(), prewarmKartModels: vi.fn() },
      ui: { configureTrack: vi.fn(), showScreen: vi.fn() },
      input: { setRacingMode: vi.fn() },
      saveManager: { getData: vi.fn() },
      packManager: { getStatus: vi.fn() },
    });
    audio.setMusicContext(track.musicTrackId);
    const seq = (audio as unknown as { synthMusic: { stepIndex: number } }).synthMusic;
    const firstBeat = seq.stepIndex;
    const timers = vi.getTimerCount();
    for (let i = 0; i < 100; i++) {
      ctx.advance(.025);
      vi.advanceTimersByTime(25);
    }
    expect(seq.stepIndex).toBeGreaterThan(firstBeat);
    audio.setGameplayPaused(true);
    app.restartCurrent();
    expect(seq.stepIndex).toBe(firstBeat);
    expect(audio.getAudioDebugState().musicDucked).toBe(false);
    expect(vi.getTimerCount()).toBe(timers);
    audio.dispose();
  });

  it('survives rapid track warps with one scheduler, no leaks, and <= 24 voices', () => {
    const audio = makeEngine();
    const ctx = lastCtx();
    let maxVoices = 0;
    for (let i = 0; i < 120; i++) {
      audio.setMusicContext(MUSIC_TRACK_KEYS[i % MUSIC_TRACK_KEYS.length]);
      for (let j = 0; j < 3; j++) {
        ctx.advance(0.025);
        vi.advanceTimersByTime(25);
        maxVoices = Math.max(maxVoices, audio.getActiveVoiceCount());
      }
    }
    expect(FakeAudioContext.instances.length).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    expect(maxVoices).toBeLessThanOrEqual(MAX_POLYPHONY);
    expect(ctx.oscillatorsCreated).toBeGreaterThan(50); // music actually played
    expect(ctx.periodicWavesCreated).toBeGreaterThan(0); // era timbres built

    audio.stopMusic();
    expect(vi.getTimerCount()).toBe(0);
    audio.dispose();
  });

  it('layers two electric sweeps over Mega Nitro and reserves the star chime for Golden', () => {
    const audio = makeEngine();
    const ctx = lastCtx();
    const { state } = racingWorld();
    const kartId = human(state).id;
    neutralize(state);
    audio.updateFromSim(state, []);
    const oscillators = vi.spyOn(ctx, 'createOscillator');
    const noise = vi.spyOn(ctx, 'createBufferSource');
    const waves = () => oscillators.mock.results.map(result => result.value.type);
    ctx.advance(0.5);
    audio.updateFromSim(state, [
      { type: 'itemUse', kartId, item: 'boost3' },
      { type: 'boostTrigger', kartId, tier: 3, source: 'item' },
    ]);
    expect(waves()).toEqual(['sawtooth', 'sawtooth', 'sine', 'sawtooth']);
    expect(noise).toHaveBeenCalledTimes(2);
    oscillators.mockClear();
    ctx.advance(1);
    audio.updateFromSim(state, [{ type: 'boostTrigger', kartId, tier: 3, source: 'golden' }]);
    expect(waves().slice(-3)).toEqual(['square', 'square', 'sine']);
    expect(FakeAudioContext.instances).toHaveLength(1);
    audio.dispose();
    expect(ctx.state).toBe('closed');
  });

  it('honors mute and SFX volume in real time (no SFX voices while muted)', () => {
    const audio = makeEngine();
    const ctx = lastCtx();
    const world = racingWorld();
    const me = human(world.state);
    neutralize(world.state);
    const events: SimEvent[] = [
      { type: 'itemUse', kartId: me.id, item: 'boost3' },
      { type: 'boostTrigger', kartId: me.id, tier: 3, source: 'item' },
      { type: 'itemUse', kartId: me.id, item: 'pineapple' },
      { type: 'wallHit', kartId: me.id, x: me.x, y: me.y, z: me.z, intensity: 0.9 },
    ];

    audio.setSettings({ ...DEFAULT_AUDIO_SETTINGS, muted: true });
    audio.updateFromSim(world.state, []); // engine nodes already exist; prime tracking
    const before = ctx.oscillatorsCreated + ctx.bufferSourcesCreated;
    ctx.advance(0.5);
    audio.updateFromSim(world.state, events);
    expect(ctx.oscillatorsCreated + ctx.bufferSourcesCreated).toBe(before);

    audio.setSettings({ ...DEFAULT_AUDIO_SETTINGS, sfxVolume: 0 });
    ctx.advance(0.5);
    audio.updateFromSim(world.state, events);
    expect(ctx.oscillatorsCreated + ctx.bufferSourcesCreated).toBe(before);

    audio.setSettings({ ...DEFAULT_AUDIO_SETTINGS });
    ctx.advance(0.5);
    audio.updateFromSim(world.state, events);
    expect(ctx.oscillatorsCreated + ctx.bufferSourcesCreated).toBeGreaterThan(before);
    audio.dispose();
  });

  it('pause ducks music, silences the engine bus, and resumes cleanly', () => {
    const audio = makeEngine();
    const world = racingWorld();
    audio.setMusicContext(world.track?.musicTrackId ?? 'super16');
    audio.updateFromSim(world.state, []);
    expect(audio.getAudioDebugState().engineActive).toBe(true);

    audio.pauseEngine();
    audio.setGameplayPaused(true);
    let dbg = audio.getAudioDebugState();
    expect(dbg.musicDucked).toBe(true);
    expect(dbg.engineActive).toBe(false);
    expect(dbg.radarActive).toBe(false);

    audio.setGameplayPaused(false);
    expect(audio.getAudioDebugState().musicDucked).toBe(false);

    // Quitting to a menu from pause also clears the duck via the music context
    audio.setGameplayPaused(true);
    audio.setMusicContext('title');
    dbg = audio.getAudioDebugState();
    expect(dbg.musicDucked).toBe(false);
    audio.dispose();
  });

  it('switches to the golden star theme and recovers the base track', () => {
    const audio = makeEngine();
    const world = racingWorld();
    const me = human(world.state);
    neutralize(world.state);
    audio.setMusicContext('ultra64');
    audio.updateFromSim(world.state, []);
    expect(audio.getActiveMusicTrackKey()).toBe('ultra64');

    me.goldenTimer = 5;
    audio.updateFromSim(world.state, []);
    expect(audio.getActiveMusicTrackKey()).toBe('golden');

    me.goldenTimer = 0;
    audio.updateFromSim(world.state, []);
    expect(audio.getActiveMusicTrackKey()).toBe('ultra64');
    audio.dispose();
  });

  it('fades out still-ringing/queued notes of the old theme when the golden theme takes over', () => {
    const audio = makeEngine();
    const ctx = lastCtx();
    const world = racingWorld();
    const me = human(world.state);
    neutralize(world.state);
    audio.setMusicContext('ultra64');
    for (let i = 0; i < 12; i++) {
      ctx.advance(0.025);
      vi.advanceTimersByTime(25);
    }
    const stopsBefore = ctx.stopCalls;
    me.goldenTimer = 5;
    audio.updateFromSim(world.state, []);
    expect(audio.getActiveMusicTrackKey()).toBe('golden');
    expect(ctx.stopCalls).toBeGreaterThan(stopsBefore);
    audio.dispose();
  });
});

describe('Audio: kart engine DSP', () => {
  beforeEach(() => {
    installFakeAudio();
  });
  afterEach(() => {
    restoreAudio();
  });

  it('pops once per countdown throttle lift, backfires on over-rev stall, and silences on pause', () => {
    const ctx = new FakeAudioContext();
    const actx = ctx as unknown as AudioContext;
    const budget = new VoiceBudget();
    const out = ctx.createGain() as unknown as AudioNode;
    const dsp = new KartEngineDsp(actx, out, budget, createWhiteNoiseBuffer(actx, 1.5));
    const world = createSimWorld(raceConfig());
    const kart = { ...human(world.state) };

    // Rev up during the countdown...
    let tick = 0;
    for (let c = 0; c <= 1.0; c += 0.01) {
      kart.startRevCharge = c;
      ctx.advance(1 / 60);
      dsp.update(kart, 'countdown', tick++);
    }
    const beforeLift = ctx.oscillatorsCreated;
    // ...then lift off: exactly one pop (1 thump osc + 1 crack noise), not a crackle stream
    for (let c = 1.0; c >= 0; c -= 0.0142) {
      kart.startRevCharge = c;
      ctx.advance(1 / 60);
      dsp.update(kart, 'countdown', tick++);
    }
    expect(ctx.oscillatorsCreated - beforeLift).toBe(1);

    // Over-rev stall: one backfire at onset
    const beforeStall = ctx.oscillatorsCreated;
    for (let i = 0; i < 30; i++) {
      kart.startRevCharge = 0;
      kart.startRevStallTicks = 42 - i;
      ctx.advance(1 / 60);
      dsp.update(kart, 'racing', tick++);
    }
    expect(ctx.oscillatorsCreated - beforeStall).toBe(1);
    expect(dsp.isActive()).toBe(true);

    dsp.pause();
    expect(dsp.isActive()).toBe(false);
    dsp.dispose();
    // Continuous engine voices are released; finished one-shot pops prune by end time
    expect(budget.getActiveCount(ctx.currentTime + 1)).toBe(0);
  });
});

describe('Audio: final-lap fanfare handoff', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installFakeAudio();
  });
  afterEach(() => {
    vi.useRealTimers();
    restoreAudio();
  });

  it('plays the stinger once, holds the music, then hands off at the stinger end', () => {
    const audio = makeEngine();
    const ctx = lastCtx();
    const world = racingWorld();
    const me = human(world.state);
    neutralize(world.state);
    audio.setMusicContext('vr');
    audio.updateFromSim(world.state, []);

    const beforeOsc = ctx.oscillatorsCreated;
    audio.updateFromSim(world.state, [{ type: 'finalLap', kartId: me.id }]);
    const stingerVoices = ctx.oscillatorsCreated - beforeOsc;
    expect(stingerVoices).toBeGreaterThanOrEqual(8); // siren + pickups + chord + punch
    expect(audio.getAudioDebugState().finalLapHandoffPending).toBe(true);

    // A second human's finalLap (split-screen) must not re-fire the stinger
    const again = ctx.oscillatorsCreated;
    audio.updateFromSim(world.state, [{ type: 'finalLap', kartId: me.id }]);
    expect(ctx.oscillatorsCreated).toBe(again);

    ctx.advance(1.3);
    expect(audio.getAudioDebugState().finalLapHandoffPending).toBe(false);
    expect(FINAL_LAP_BPM_MULT).toBeCloseTo(1.12, 5);
    audio.dispose();
  });

  it('restarting the race mid-stinger cancels the pending handoff (music restarts now)', () => {
    const audio = makeEngine();
    const world = racingWorld();
    const me = human(world.state);
    neutralize(world.state);
    audio.setMusicContext('advance');
    audio.updateFromSim(world.state, []);
    audio.updateFromSim(world.state, [{ type: 'finalLap', kartId: me.id }]);
    expect(audio.getAudioDebugState().finalLapHandoffPending).toBe(true);

    // Pause -> Restart on the same track within the 1.2s stinger window
    audio.setGameplayPaused(true);
    audio.setMusicContext('advance');
    expect(audio.getAudioDebugState().finalLapHandoffPending).toBe(false);
    expect(audio.getAudioDebugState().musicDucked).toBe(false);
    audio.dispose();
  });
});

describe('Audio: incoming-threat lock-on radar', () => {
  beforeEach(() => {
    installFakeAudio();
  });
  afterEach(() => {
    restoreAudio();
  });

  it('cadence accelerates smoothly as the threat closes and stays within bounds', () => {
    const far = threatBeepInterval({ distance: 50, urgency: 0.12, kind: 'loconut' });
    const mid = threatBeepInterval({ distance: 22, urgency: 0.5, kind: 'loconut' });
    const near = threatBeepInterval({ distance: 2, urgency: 0.98, kind: 'loconut' });
    expect(far).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(near);
    expect(near).toBeGreaterThanOrEqual(0.085);
    expect(far).toBeLessThanOrEqual(0.62);
    // Pumpking pulses are heavier and slower at the same range
    expect(threatBeepInterval({ distance: 22, urgency: 0.5, kind: 'pumpking' })).toBeGreaterThan(mid);
    expect(threatRadarKind('loconut')).toBe('loconut');
    expect(threatRadarKind('pumpking')).toBe('pumpking');
    expect(threatRadarKind('greenMelon')).toBe('rear');
  });

  function countRadarVoices(distance: number, urgency: number): number {
    const audio = makeEngine();
    const ctx = lastCtx();
    const world = racingWorld();
    const me = human(world.state);
    neutralize(world.state);
    audio.updateFromSim(world.state, []);
    me.incomingThreat = { projectileId: 77, kind: 'loconut', distance, closingSpeed: 20, urgency, lateralOffset: 2 };
    const before = ctx.oscillatorsCreated;
    for (let i = 0; i < 120; i++) {
      ctx.advance(1 / 60);
      audio.updateFromSim(world.state, []);
    }
    const voices = ctx.oscillatorsCreated - before;
    audio.dispose();
    return voices;
  }

  it('beeps faster for a close threat than a distant one', () => {
    const farVoices = countRadarVoices(48, 0.15);
    const nearVoices = countRadarVoices(4, 0.95);
    expect(farVoices).toBeGreaterThan(0);
    expect(nearVoices).toBeGreaterThan(farVoices * 2);
  });

  it('keeps a sticky lock when two near-equal threats flip-flop (split-screen) and keeps beeping', () => {
    const audio = makeEngine();
    const ctx = lastCtx();
    const world = racingWorld();
    neutralize(world.state);
    const [p1, p2] = world.state.karts;
    p1.isHuman = true;
    p2.isHuman = true;
    audio.updateFromSim(world.state, []);
    const before = ctx.oscillatorsCreated;
    for (let i = 0; i < 120; i++) {
      const flip = i % 2 === 0;
      p1.incomingThreat = { projectileId: 1, kind: 'loconut', distance: 6, closingSpeed: 30, urgency: flip ? 0.9 : 0.91, lateralOffset: 0 };
      p2.incomingThreat = { projectileId: 2, kind: 'loconut', distance: 6, closingSpeed: 30, urgency: flip ? 0.91 : 0.9, lateralOffset: 0 };
      ctx.advance(1 / 60);
      audio.updateFromSim(world.state, []);
      if (i > 0) expect(audio.getAudioDebugState().radarProjectileId).toBe(2);
    }
    // 2s at ~0.1s cadence: well over a dozen beep voices, not just throttled lock chirps
    expect(ctx.oscillatorsCreated - before).toBeGreaterThan(20);
    audio.dispose();
  });

  it('cuts off immediately when the threat clears, on pause, and when muted', () => {
    const audio = makeEngine();
    const ctx = lastCtx();
    const world = racingWorld();
    const me = human(world.state);
    neutralize(world.state);
    me.incomingThreat = { projectileId: 9, kind: 'pumpking', distance: 10, closingSpeed: 15, urgency: 0.8, lateralOffset: -3 };
    for (let i = 0; i < 30; i++) {
      ctx.advance(1 / 60);
      audio.updateFromSim(world.state, []);
    }
    expect(audio.getAudioDebugState().radarActive).toBe(true);

    // Cleared (blocked / dodged): no further radar voices
    me.incomingThreat = null;
    audio.updateFromSim(world.state, []);
    expect(audio.getAudioDebugState().radarActive).toBe(false);
    const silentFrom = ctx.oscillatorsCreated;
    for (let i = 0; i < 60; i++) {
      ctx.advance(1 / 60);
      audio.updateFromSim(world.state, []);
    }
    expect(ctx.oscillatorsCreated).toBe(silentFrom);

    // Pause cuts it
    me.incomingThreat = { projectileId: 10, kind: 'loconut', distance: 8, closingSpeed: 25, urgency: 0.9, lateralOffset: 0 };
    audio.updateFromSim(world.state, []);
    expect(audio.getAudioDebugState().radarActive).toBe(true);
    audio.setGameplayPaused(true);
    expect(audio.getAudioDebugState().radarActive).toBe(false);
    audio.setGameplayPaused(false);

    // Muted: radar stays silent
    audio.setSettings({ ...DEFAULT_AUDIO_SETTINGS, muted: true });
    audio.updateFromSim(world.state, []);
    expect(audio.getAudioDebugState().radarActive).toBe(false);
    audio.dispose();
  });
});

describe('Audio: polyphony under an event storm', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installFakeAudio();
  });
  afterEach(() => {
    vi.useRealTimers();
    restoreAudio();
  });

  it('never exceeds 24 simultaneous voices with music + every cue firing', () => {
    const audio = makeEngine();
    const ctx = lastCtx();
    const world = racingWorld();
    const me = human(world.state);
    const rival = world.state.karts.find((k) => !k.isHuman)!;
    audio.setMusicContext('golden');
    const storm: SimEvent[] = [
      { type: 'driftTierUp', kartId: me.id, tier: 3 },
      { type: 'driftRelease', kartId: me.id, tier: 3 },
      { type: 'kart_trick', kartId: me.id, x: me.x, y: me.y, z: me.z },
      { type: 'boostTrigger', kartId: me.id, tier: 1, source: 'trick' },
      { type: 'itemUse', kartId: rival.id, item: 'pumpking' },
      { type: 'itemUse', kartId: me.id, item: 'tomato' },
      { type: 'explosion', x: me.x + 5, y: me.y, z: me.z, radius: 9 },
      { type: 'ringCollect', kartId: me.id, count: 6, chain: 6 },
      { type: 'wallHit', kartId: me.id, x: me.x, y: me.y, z: me.z, intensity: 1 },
      { type: 'wallHit', kartId: rival.id, x: rival.x, y: rival.y, z: rival.z, intensity: 0.2 },
      { type: 'shieldBlock', kartId: me.id, x: me.x, y: me.y, z: me.z },
      { type: 'itemHit', victimId: rival.id, attackerId: me.id, kind: 'gelato', x: rival.x, y: rival.y, z: rival.z },
    ];
    me.incomingThreat = { projectileId: 3, kind: 'loconut', distance: 6, closingSpeed: 30, urgency: 1, lateralOffset: 1 };
    let maxVoices = 0;
    for (let i = 0; i < 90; i++) {
      ctx.advance(1 / 60);
      vi.advanceTimersByTime(17);
      audio.updateFromSim(world.state, storm);
      maxVoices = Math.max(maxVoices, audio.getActiveVoiceCount());
    }
    expect(maxVoices).toBeLessThanOrEqual(MAX_POLYPHONY);
    expect(maxVoices).toBeGreaterThan(CONTINUOUS_ENGINE_VOICES);
    audio.dispose();
  });
});

describe('Audio: Owned Custom Pack override priority', () => {
  beforeEach(() => {
    installFakeAudio();
  });
  afterEach(() => {
    restoreAudio();
    vi.unstubAllGlobals();
  });

  it('a pack clip bound to the legacy trick key replaces the synth trick cue', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(16) }));
    const ctx = new FakeAudioContext();
    const pm = {
      getAudioUrl: (key: string) => (key === 'sfx/drift-tier-2' ? '/__custom_pack__/audio/stab.wav' : null),
    } as unknown as PackManager;
    const actx = ctx as unknown as AudioContext;
    const sfx = new SynthSfx(actx, ctx.createGain() as unknown as AudioNode, new VoiceBudget(), createWhiteNoiseBuffer(actx, 0.2), pm);

    // First call: clip still decoding -> zero-latency synth fallback (oscillators)
    const osc0 = ctx.oscillatorsCreated;
    sfx.playTrick(0, 1);
    expect(ctx.oscillatorsCreated).toBeGreaterThan(osc0);

    // Let fetch -> arrayBuffer -> decodeAudioData settle
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));

    // Once decoded, the custom clip wins and no synth oscillators are created
    ctx.advance(0.5);
    const osc1 = ctx.oscillatorsCreated;
    const buf1 = ctx.bufferSourcesCreated;
    sfx.playTrick(1, 1);
    expect(ctx.bufferSourcesCreated).toBe(buf1 + 1);
    expect(ctx.oscillatorsCreated).toBe(osc1);
  });
});

describe('Audio: OST composition integrity', () => {
  it('every melody bar parses to exactly 16 steps', () => {
    expect(MELODY_PARSE_WARNINGS).toEqual([]);
  });

  it('all 17 tracks have well-formed loops, sane tempos, and an echo spec where expected', () => {
    for (const key of MUSIC_TRACK_KEYS) {
      const info = getMusicPatternInfo(key);
      expect([64, 128]).toContain(info.leadSteps);
      expect(info.bassSteps).toBe(64);
      expect(info.arpSteps).toBe(64);
      expect(info.drumSteps).toBe(16);
      expect(info.bpm).toBeGreaterThanOrEqual(96);
      expect(info.bpm).toBeLessThanOrEqual(184);
    }
    for (const era of ['title', 'vr', 'super16', 'advance', 'ultra64'] as const) {
      const info = getMusicPatternInfo(era);
      expect(info.leadSteps).toBe(128); // 8-bar call & answer hooks
      expect(info.hasEcho).toBe(true);
    }
  });
});

describe('Audio: sim determinism is untouched', () => {
  beforeEach(() => {
    installFakeAudio();
  });
  afterEach(() => {
    restoreAudio();
  });

  it('driving AudioEngine every tick leaves the sim hash byte-identical', () => {
    const tape: Partial<InputFrame>[] = [];
    for (let t = 0; t < 900; t++) {
      const countdown = t < 180;
      tape.push({
        throttle: countdown ? (t >= 80 ? 1 : 0) : 1,
        steer: countdown ? 0 : Math.sin(t * 0.045) * 0.65,
        hopDrift: !countdown && t % 140 >= 40 && t % 140 <= 95,
        useItem: !countdown && t % 90 === 15,
      });
    }

    const plain = createSimWorld(raceConfig(777));
    for (const frame of tape) stepSimWorld(plain, [frame]);

    const audio = makeEngine();
    const ctx = lastCtx();
    audio.setMusicContext('super16');
    const listened = createSimWorld(raceConfig(777));
    for (const frame of tape) {
      const events = stepSimWorld(listened, [frame]);
      ctx.advance(1 / 60);
      audio.updateFromSim(listened.state, events);
    }
    audio.dispose();

    expect(hashSimState(listened.state)).toBe(hashSimState(plain.state));
  });
});
