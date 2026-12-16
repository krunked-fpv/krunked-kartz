import type {
  AudioSettings,
  KartState,
  PackManifest,
  SimEvent,
  SimState,
} from '../contracts/index.js';
import type { PackManager, PackManagerStatus } from '../assets/packManager.js';
import {
  KartEngineDsp,
  MAX_POLYPHONY,
  VoiceBudget,
  clamp01,
  createWhiteNoiseBuffer,
  getAudioContextCtor,
  smoothParam,
} from './engineDsp.js';
import { SynthSfx, type UiSoundKind } from './synthSfx.js';
import { SynthMusic, resolveTrackKey, type MusicTrackKey } from './synthMusic.js';

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  masterVolume: 0.8,
  musicVolume: 0.65,
  sfxVolume: 0.85,
  muted: false,
};

function sanitizeSettings(settings: AudioSettings): AudioSettings {
  return {
    masterVolume: clamp01(settings.masterVolume),
    musicVolume: clamp01(settings.musicVolume),
    sfxVolume: clamp01(settings.sfxVolume),
    muted: Boolean(settings.muted),
  };
}

function isListenerKart(kartId: number, listeners: readonly KartState[]): boolean {
  for (let i = 0; i < listeners.length; i++) {
    if (listeners[i].id === kartId) return true;
  }
  return false;
}

function findKartById(karts: readonly KartState[], kartId: number): KartState | null {
  for (let i = 0; i < karts.length; i++) {
    if (karts[i].id === kartId) return karts[i];
  }
  return null;
}

function distanceAttenuation(
  x: number,
  y: number,
  z: number,
  listeners: readonly KartState[],
  maxDist = 52
): number {
  if (listeners.length === 0) return 0.7;
  let minDistSq = Infinity;
  for (let i = 0; i < listeners.length; i++) {
    const k = listeners[i];
    const dx = x - k.x;
    const dy = y - k.y;
    const dz = z - k.z;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < minDistSq) minDistSq = dSq;
  }
  const dist = Math.sqrt(minDistSq);
  if (dist <= 8) return 1.0;
  if (dist >= maxDist) return 0;
  return clamp01(1 - (dist - 8) / (maxDist - 8)) * 0.85;
}

function kartEventGain(
  kartId: number,
  karts: readonly KartState[],
  listeners: readonly KartState[],
  rivalScale = 0.7
): number {
  if (isListenerKart(kartId, listeners)) return 1.0;
  const kart = findKartById(karts, kartId);
  if (!kart) return 0;
  return distanceAttenuation(kart.x, kart.y, kart.z, listeners) * rivalScale;
}

/**
 * Top-level Web Audio orchestrator for Krunked Kartz.
 * Manages gesture unlock, smooth gain routing, strict <= 24 voice polyphony,
 * RPM engine DSP, procedural multi-era music, and complete SimEvent arcade SFX.
 * Safe in headless/SSR/Node environments without AudioContext (zero throws).
 */
export class AudioEngine {
  private readonly packManager: PackManager | null;
  private settings: AudioSettings = { ...DEFAULT_AUDIO_SETTINGS };

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private voiceBudget: VoiceBudget | null = null;

  private engineDsp: KartEngineDsp | null = null;
  private synthSfx: SynthSfx | null = null;
  private synthMusic: SynthMusic | null = null;

  private unlocked = false;
  private disposed = false;

  // Desired music context preserved across pre-unlock & live sim overrides
  private musicActive = false;
  private desiredTrackId = 'title';
  private explicitFinalLap = false;
  private explicitGolden = false;
  private appliedFinalLap = false;
  private appliedGolden = false;
  private appliedBossFight = false;

  // Custom Pack subscription & non-blocking decoded AudioBuffer cache
  private unsubscribePack: (() => void) | null = null;
  private readonly customAudioBuffers = new Map<string, AudioBuffer>();
  private readonly decodingAudioKeys = new Set<string>();
  private readonly failedAudioKeys = new Set<string>();
  private customAudioGeneration = 0;
  private lastCustomManifest: PackManifest | null = null;

  // Sim tracking for continuous roulette ticks & melon bounce detection
  private rouletteTickCounter = 0;
  private rouletteStepIndex = 0;
  private readonly prevProjectileBounces = new Map<number, number>();
  private readonly activeProjectileIds = new Set<number>();
  private lastResumeAttemptMs = 0;

  // Primary human kart state-transition tracking (landing, rank climb, high-gear shift)
  private trackedKartId = -1;
  private trackedPhase: SimState['phase'] | null = null;
  private trackedLastTick = -1;
  private trackedPrevGrounded = true;
  private trackedAirTicks = 0;
  private trackedPrevRank = -1;
  private trackedPrevGear = -1;
  private lastOvertakeAtSec = -100;
  private lastGearUpshiftAtSec = -100;

  constructor(packManager?: PackManager) {
    this.packManager = packManager ?? null;
    if (this.packManager && typeof this.packManager.subscribe === 'function') {
      this.unsubscribePack = this.packManager.subscribe((status) => {
        this.handlePackStatusChange(status);
      });
      this.handlePackStatusChange(this.packManager.getStatus());
    }
  }

  /**
   * Unlocks Web Audio cleanly on the first user gesture (idempotent and headless-safe).
   */
  unlock(): void {
    if (this.disposed) return;
    this.unlocked = true;

    if (!this.ctx) {
      this.initAudioGraph();
    }

    if (!this.ctx || this.ctx.state === 'closed') return;

    if (this.ctx.state === 'suspended') {
      try {
        void this.ctx.resume().catch(() => {
          // Browser autoplay policy may still defer until a trusted gesture
        });
      } catch {
        // Ignore resume failures
      }
    }

    this.applyVolumeSettings(0.02);

    if (this.musicActive && this.synthMusic && !this.synthMusic.isPlaying()) {
      this.syncMusicToSequencer(true);
    }
  }

  /**
   * Updates volume and mute settings with smooth click-free gain ramps.
   */
  setSettings(settings: AudioSettings): void {
    this.settings = sanitizeSettings(settings);
    this.applyVolumeSettings(0.02);
  }

  /**
   * Returns a defensive copy of the current AudioSettings.
   */
  getSettings(): AudioSettings {
    return { ...this.settings };
  }

  /**
   * Sets the active music track context (title, era race BGM, battle, mission, boss, podium, trophy, or golden).
   */
  setMusicContext(trackId: string, opts?: { finalLap?: boolean; golden?: boolean }): void {
    if (this.disposed) return;

    const nextTrack = trackId || 'title';
    const nextExplicitFinalLap = opts?.finalLap ?? false;
    const nextExplicitGolden = opts?.golden ?? false;

    const trackChanged = nextTrack !== this.desiredTrackId || !this.musicActive;

    this.desiredTrackId = nextTrack;
    this.explicitFinalLap = nextExplicitFinalLap;
    this.explicitGolden = nextExplicitGolden;
    this.appliedFinalLap = nextExplicitFinalLap;
    this.appliedGolden = nextExplicitGolden;
    if (trackChanged) {
      this.appliedBossFight = false;
    }
    this.musicActive = true;

    this.syncMusicToSequencer(trackChanged);
  }

  /**
   * Smoothly fades out and stops background music.
   */
  stopMusic(): void {
    this.musicActive = false;
    this.explicitFinalLap = false;
    this.explicitGolden = false;
    this.appliedFinalLap = false;
    this.appliedGolden = false;
    this.appliedBossFight = false;
    this.synthMusic?.stop();
  }

  /**
   * Returns the resolved canonical MusicTrackKey currently selected by AudioEngine
   * (including live boss-fight and golden star-power overrides).
   */
  getActiveMusicTrackKey(): MusicTrackKey {
    if (this.appliedGolden) return 'golden';
    return resolveTrackKey(this.getEffectiveTrackId());
  }

  /**
   * Returns a pre-decoded custom pack AudioBuffer for the given manifest audio key, if available.
   */
  getCustomAudioBuffer(key: string): AudioBuffer | null {
    return this.customAudioBuffers.get(key) ?? null;
  }

  /**
   * Returns the count of browser-playable custom audio clips currently decoded and cached.
   */
  getCustomAudioBufferCount(): number {
    return this.customAudioBuffers.size;
  }

  /**
   * Smoothly mutes the continuous kart engine & tire screech (for pause screen / menus).
   */
  pauseEngine(): void {
    this.engineDsp?.pause();
    this.rouletteTickCounter = 0;
    this.prevProjectileBounces.clear();
    this.resetKartTracking();
  }

  /**
   * Synchronizes engine DSP, music final-lap/golden dynamics, and all SimEvent SFX from a simulation tick.
   */
  updateFromSim(state: SimState, events: readonly SimEvent[]): void {
    if (this.disposed) return;

    const listeners: KartState[] = [];
    for (let i = 0; i < state.karts.length; i++) {
      if (state.karts[i].isHuman) {
        listeners.push(state.karts[i]);
      }
    }
    if (listeners.length === 0 && state.karts.length > 0) {
      listeners.push(state.karts[0]);
    }

    const primaryKart = listeners[0] ?? null;

    // Detect final-lap or race-go events & live lap/golden states
    let sawListenerFinalLap = false;
    let sawRaceGo = false;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev.type === 'finalLap' && isListenerKart(ev.kartId, listeners)) {
        sawListenerFinalLap = true;
      } else if (ev.type === 'raceGo') {
        sawRaceGo = true;
      }
    }

    const isRaceWithLaps =
      state.mode !== 'battle' && state.mode !== 'mission' && state.laps > 1;
    let simFinalLap = false;
    let simGolden = false;
    for (let i = 0; i < listeners.length; i++) {
      const k = listeners[i];
      if (state.phase !== 'finished' && k.goldenTimer > 0) {
        simGolden = true;
      }
      if (state.phase !== 'countdown' && isRaceWithLaps && k.lap >= state.laps) {
        simFinalLap = true;
      }
    }
    if (sawListenerFinalLap) {
      simFinalLap = true;
    }

    const effectiveFinalLap = this.explicitFinalLap || simFinalLap;
    const effectiveGolden = this.explicitGolden || simGolden;
    const simBossFight =
      state.mode === 'mission' && state.missionType === 'bossFight';

    if (
      this.musicActive &&
      (effectiveFinalLap !== this.appliedFinalLap ||
        effectiveGolden !== this.appliedGolden ||
        simBossFight !== this.appliedBossFight)
    ) {
      this.appliedFinalLap = effectiveFinalLap;
      this.appliedGolden = effectiveGolden;
      this.appliedBossFight = simBossFight;
      this.syncMusicToSequencer(false);
    }

    // Track green melon bounces even when audio is muted/headless so state stays accurate
    const bouncedMelons: Array<{ x: number; y: number; z: number }> = [];
    this.activeProjectileIds.clear();
    for (let i = 0; i < state.projectiles.length; i++) {
      const proj = state.projectiles[i];
      if (!proj.active) continue;
      this.activeProjectileIds.add(proj.id);
      if (proj.kind === 'greenMelon') {
        const prevBounces = this.prevProjectileBounces.get(proj.id);
        if (prevBounces !== undefined && proj.bouncesLeft < prevBounces) {
          bouncedMelons.push({ x: proj.x, y: proj.y, z: proj.z });
        }
        this.prevProjectileBounces.set(proj.id, proj.bouncesLeft);
      }
    }
    for (const id of this.prevProjectileBounces.keys()) {
      if (!this.activeProjectileIds.has(id)) {
        this.prevProjectileBounces.delete(id);
      }
    }

    // Track primary human kart state transitions cleanly even if audio unlocks mid-race
    let landingIntensity = 0;
    let overtakeRank = 0;
    let upshiftGear = 0;
    const nowSec =
      this.ctx && this.ctx.state !== 'closed'
        ? this.ctx.currentTime
        : state.raceTicks / 60;

    if (!primaryKart) {
      this.resetKartTracking();
    } else if (
      state.phase === 'countdown' ||
      sawRaceGo ||
      this.trackedKartId !== primaryKart.id ||
      state.tick < this.trackedLastTick ||
      (this.trackedPhase !== 'racing' && state.phase === 'racing')
    ) {
      // Seed cleanly on race start / restart / kart switch without firing false cues
      const restarted = state.tick < this.trackedLastTick;
      this.trackedKartId = primaryKart.id;
      this.trackedPhase = state.phase;
      this.trackedLastTick = state.tick;
      this.trackedPrevGrounded = primaryKart.grounded;
      this.trackedAirTicks = 0;
      this.trackedPrevRank = primaryKart.rank;
      this.trackedPrevGear = primaryKart.gear;
      if (state.phase === 'countdown' || restarted) {
        this.lastOvertakeAtSec = -100;
        this.lastGearUpshiftAtSec = -100;
      }
    } else if (state.tick > this.trackedLastTick) {
      const dtTicks = Math.min(4, state.tick - this.trackedLastTick);
      const isActiveRacer =
        state.phase === 'racing' &&
        primaryKart.alive &&
        !primaryKart.finished &&
        primaryKart.respawnTimer <= 0;

      if (isActiveRacer) {
        // 1. Air-to-ground landing thump after >= 10 ticks off-ground
        if (primaryKart.cannonTimer > 0) {
          this.trackedAirTicks = 0;
        } else if (!primaryKart.grounded) {
          this.trackedAirTicks += dtTicks;
        } else {
          if (!this.trackedPrevGrounded && this.trackedAirTicks >= 10) {
            landingIntensity = 0.45 + clamp01((this.trackedAirTicks - 10) / 36) * 0.55;
          }
          this.trackedAirTicks = 0;
        }

        // 2. Rank climb / overtake during racing after raceTicks > 120 (>= 1.2s cooldown)
        if (
          state.raceTicks > 120 &&
          this.trackedPrevRank > 0 &&
          primaryKart.rank > 0 &&
          primaryKart.rank < this.trackedPrevRank &&
          nowSec - this.lastOvertakeAtSec >= 1.2
        ) {
          overtakeRank = primaryKart.rank;
          this.lastOvertakeAtSec = nowSec;
        }

        // 3. Subtle high-gear upshift flutter/pop (gear >= 3, cooldown-throttled)
        if (
          primaryKart.grounded &&
          this.trackedPrevGear >= 0 &&
          primaryKart.gear >= 3 &&
          primaryKart.gear > this.trackedPrevGear &&
          nowSec - this.lastGearUpshiftAtSec >= 0.35
        ) {
          upshiftGear = primaryKart.gear;
          this.lastGearUpshiftAtSec = nowSec;
        }
      } else {
        this.trackedAirTicks = 0;
      }

      this.trackedPhase = state.phase;
      this.trackedLastTick = state.tick;
      this.trackedPrevGrounded = primaryKart.grounded;
      this.trackedPrevRank = primaryKart.rank;
      this.trackedPrevGear = primaryKart.gear;
    }

    // If AudioContext is unavailable or not running yet, skip Web Audio scheduling cleanly
    if (!this.ctx || this.ctx.state === 'closed') return;
    if (this.ctx.state !== 'running') {
      if (this.unlocked) {
        const nowMs = Date.now();
        if (nowMs - this.lastResumeAttemptMs >= 500) {
          this.lastResumeAttemptMs = nowMs;
          try {
            void this.ctx.resume().catch(() => {});
          } catch {
            // Ignore
          }
        }
      }
      return;
    }

    // Update continuous RPM kart engine + drift tire screech
    if (this.engineDsp) {
      if (primaryKart) {
        this.engineDsp.update(primaryKart, state.phase, state.tick);
      } else {
        this.engineDsp.pause();
      }
    }

    if (!this.synthSfx || this.settings.muted || this.settings.masterVolume <= 0.001 || this.settings.sfxVolume <= 0.001) {
      return;
    }

    // Fire expressive kart transition SFX cues cleanly within the 24-voice budget
    if (landingIntensity > 0) {
      this.synthSfx.playLandingThump(landingIntensity, 0.85);
    }
    if (overtakeRank > 0) {
      this.synthSfx.playOvertakeWhoosh(overtakeRank, 0.85);
    }
    if (upshiftGear >= 3) {
      this.synthSfx.playGearUpshift(upshiftGear, 0.45);
    }

    // Rapid item roulette ticking while a human kart's roulette is spinning
    let rouletteActive = false;
    for (let i = 0; i < listeners.length; i++) {
      if (listeners[i].rouletteTimer > 0) {
        rouletteActive = true;
        break;
      }
    }
    if (rouletteActive) {
      if (this.rouletteTickCounter % 4 === 0) {
        this.synthSfx.playRouletteTick(this.rouletteStepIndex++, 0.9);
      }
      this.rouletteTickCounter++;
    } else {
      this.rouletteTickCounter = 0;
    }

    // Play detected green melon bounces with spatial attenuation
    for (let i = 0; i < bouncedMelons.length; i++) {
      const m = bouncedMelons[i];
      const gain = distanceAttenuation(m.x, m.y, m.z, listeners, 46);
      if (gain > 0.05) {
        this.synthSfx.playMelonBounce(gain);
      }
    }

    // Dispatch every SimEvent with exhaustive type checking
    for (let i = 0; i < events.length; i++) {
      this.dispatchSimEvent(events[i], state, listeners);
    }
  }

  /**
   * Plays tactile arcade menu/UI feedback sounds.
   */
  playUiSound(kind: UiSoundKind): void {
    if (this.disposed) return;
    if (this.settings.muted || this.settings.masterVolume <= 0.001 || this.settings.sfxVolume <= 0.001) {
      return;
    }
    if (!this.unlocked) return;
    if (!this.ctx) {
      this.initAudioGraph();
    }
    if (!this.ctx || this.ctx.state === 'closed' || !this.synthSfx) return;

    if (this.ctx.state === 'suspended') {
      try {
        void this.ctx.resume().catch(() => {});
      } catch {
        // Ignore
      }
    }

    this.synthSfx.playUiSound(kind);
  }

  /**
   * Returns current active simultaneous Web Audio voice count (always <= 24).
   */
  getActiveVoiceCount(): number {
    if (!this.voiceBudget || !this.ctx) return 0;
    return this.voiceBudget.getActiveCount(this.ctx.currentTime);
  }

  /**
   * Releases all audio nodes, timers, caches, and closes the AudioContext cleanly.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.musicActive = false;
    this.appliedBossFight = false;

    if (this.unsubscribePack) {
      try {
        this.unsubscribePack();
      } catch {
        // Ignore unsubscribe failures
      }
      this.unsubscribePack = null;
    }
    this.clearCustomAudioCache();

    this.synthMusic?.dispose();
    this.synthMusic = null;

    this.engineDsp?.dispose();
    this.engineDsp = null;

    this.synthSfx?.dispose();
    this.synthSfx = null;

    this.voiceBudget?.stopAll();
    this.voiceBudget = null;

    this.prevProjectileBounces.clear();
    this.activeProjectileIds.clear();
    this.resetKartTracking();

    try {
      this.engineGain?.disconnect();
      this.sfxGain?.disconnect();
      this.musicGain?.disconnect();
      this.masterGain?.disconnect();
      this.limiter?.disconnect();
    } catch {
      // Ignore disconnect errors on closed contexts
    }

    const ctx = this.ctx;
    this.ctx = null;
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.engineGain = null;
    this.limiter = null;

    if (ctx && ctx.state !== 'closed') {
      try {
        void ctx.close().catch(() => {});
      } catch {
        // Ignore close failures
      }
    }
  }

  // ---------------------------------------------------------------------------
  // INTERNAL SETUP & EXHAUSTIVE EVENT ROUTING
  // ---------------------------------------------------------------------------

  private resetKartTracking(): void {
    this.trackedKartId = -1;
    this.trackedPhase = null;
    this.trackedLastTick = -1;
    this.trackedPrevGrounded = true;
    this.trackedAirTicks = 0;
    this.trackedPrevRank = -1;
    this.trackedPrevGear = -1;
    this.lastOvertakeAtSec = -100;
    this.lastGearUpshiftAtSec = -100;
  }

  private initAudioGraph(): void {
    const AudioCtxCtor = getAudioContextCtor();
    if (!AudioCtxCtor) return;

    try {
      const ctx = new AudioCtxCtor();
      const now = ctx.currentTime;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.setValueAtTime(-10, now);
      limiter.knee.setValueAtTime(12, now);
      limiter.ratio.setValueAtTime(6, now);
      limiter.attack.setValueAtTime(0.003, now);
      limiter.release.setValueAtTime(0.12, now);

      const masterGain = ctx.createGain();
      const musicGain = ctx.createGain();
      const sfxGain = ctx.createGain();
      const engineGain = ctx.createGain();

      // Start at 0 and ramp smoothly to prevent cold-start pops
      masterGain.gain.setValueAtTime(0, now);
      musicGain.gain.setValueAtTime(0, now);
      sfxGain.gain.setValueAtTime(0, now);
      engineGain.gain.setValueAtTime(0.85, now);

      engineGain.connect(sfxGain);
      sfxGain.connect(masterGain);
      musicGain.connect(masterGain);
      masterGain.connect(limiter);
      limiter.connect(ctx.destination);

      const voiceBudget = new VoiceBudget(MAX_POLYPHONY);
      const noiseBuffer = createWhiteNoiseBuffer(ctx, 1.5);

      this.ctx = ctx;
      this.limiter = limiter;
      this.masterGain = masterGain;
      this.musicGain = musicGain;
      this.sfxGain = sfxGain;
      this.engineGain = engineGain;
      this.voiceBudget = voiceBudget;

      this.engineDsp = new KartEngineDsp(ctx, engineGain, voiceBudget, noiseBuffer);
      this.synthSfx = new SynthSfx(ctx, sfxGain, voiceBudget, noiseBuffer, this.packManager);
      this.synthMusic = new SynthMusic(ctx, musicGain, voiceBudget, noiseBuffer);

      this.applyVolumeSettings(0.025);

      if (this.packManager?.getMode() === 'custom') {
        this.warmCustomAudioBuffers();
      }
    } catch {
      // Headless or restricted environment: remain silently in no-op mode
      this.ctx = null;
    }
  }

  private applyVolumeSettings(rampTau: number): void {
    if (!this.ctx || this.ctx.state === 'closed') return;
    const now = this.ctx.currentTime;
    const masterTarget = this.settings.muted ? 0 : this.settings.masterVolume;
    const musicTarget = this.settings.musicVolume * 0.72;
    const sfxTarget = this.settings.sfxVolume;

    if (this.masterGain) {
      smoothParam(this.masterGain.gain, masterTarget, now, rampTau);
    }
    if (this.musicGain) {
      smoothParam(this.musicGain.gain, musicTarget, now, rampTau);
    }
    if (this.sfxGain) {
      smoothParam(this.sfxGain.gain, sfxTarget, now, rampTau);
    }
  }

  private getEffectiveTrackId(): string {
    return this.appliedBossFight ? 'boss' : this.desiredTrackId;
  }

  private syncMusicToSequencer(_forceRestart: boolean): void {
    if (!this.synthMusic || !this.musicActive) return;
    this.synthMusic.setContext(this.getEffectiveTrackId(), {
      finalLap: this.appliedFinalLap,
      golden: this.appliedGolden,
    });
  }

  private handlePackStatusChange(status: PackManagerStatus): void {
    if (this.disposed) return;

    if (status.mode !== 'custom' || status.loading) {
      this.clearCustomAudioCache();
      return;
    }

    this.warmCustomAudioBuffers();
  }

  private warmCustomAudioBuffers(): void {
    if (this.disposed || !this.packManager) return;
    if (this.packManager.getMode() !== 'custom') return;

    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed' || typeof ctx.decodeAudioData !== 'function') {
      return;
    }

    const manifest = this.packManager.getManifest();
    if (!manifest || !manifest.audio) return;

    if (this.lastCustomManifest !== manifest) {
      this.clearCustomAudioCache();
      this.lastCustomManifest = manifest;
    }

    const generation = this.customAudioGeneration;
    for (const [key, meta] of Object.entries(manifest.audio)) {
      // Gracefully skip FSB5 / non-browser fallback entries without throwing or blocking
      if (!meta || meta.fallback || !meta.path) continue;
      if (
        this.customAudioBuffers.has(key) ||
        this.decodingAudioKeys.has(key) ||
        this.failedAudioKeys.has(key)
      ) {
        continue;
      }

      this.decodingAudioKeys.add(key);
      void this.decodeCustomAudioClip(key, generation, ctx);
    }
  }

  private isCustomDecodeActive(generation: number, ctx: AudioContext): boolean {
    return (
      !this.disposed &&
      this.packManager !== null &&
      generation === this.customAudioGeneration &&
      this.ctx === ctx &&
      ctx.state !== 'closed'
    );
  }

  private async decodeCustomAudioClip(
    key: string,
    generation: number,
    ctx: AudioContext
  ): Promise<void> {
    try {
      if (!this.isCustomDecodeActive(generation, ctx) || !this.packManager) {
        return;
      }

      const raw = await this.packManager.loadCustomAudioBuffer(key);
      if (!raw || raw.byteLength === 0 || !this.isCustomDecodeActive(generation, ctx)) {
        return;
      }

      // Slice a detached copy so decodeAudioData cannot neuter the loader's cached buffer
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      if (!decoded || !this.isCustomDecodeActive(generation, ctx)) {
        return;
      }

      this.customAudioBuffers.set(key, decoded);
    } catch {
      // Never throw on non-decodable custom clips; fall back cleanly to procedural synth
      if (!this.disposed && generation === this.customAudioGeneration) {
        this.failedAudioKeys.add(key);
      }
    } finally {
      this.decodingAudioKeys.delete(key);
    }
  }

  private clearCustomAudioCache(): void {
    this.customAudioGeneration++;
    this.lastCustomManifest = null;
    this.customAudioBuffers.clear();
    this.decodingAudioKeys.clear();
    this.failedAudioKeys.clear();
  }

  private dispatchSimEvent(
    ev: SimEvent,
    state: SimState,
    listeners: readonly KartState[]
  ): void {
    const sfx = this.synthSfx;
    if (!sfx) return;

    switch (ev.type) {
      case 'countdownTick':
        sfx.playCountdownTick(ev.value);
        return;

      case 'raceGo':
        sfx.playRaceGo();
        return;

      case 'hop':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playHop(1.0);
        }
        return;

      case 'kart_trick':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playDriftTierUp(2, 0.92);
        }
        return;

      case 'driftTierUp':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playDriftTierUp(ev.tier, 1.0);
        }
        return;

      case 'driftRelease':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playDriftRelease(ev.tier, 1.0);
        }
        return;

      case 'boostTrigger': {
        const gain = kartEventGain(ev.kartId, state.karts, listeners, 0.45);
        if (gain > 0.05) {
          const audioSource = ev.source === 'trick' ? 'pad' : ev.source;
          sfx.playBoost(ev.tier, audioSource, gain);
        }
        return;
      }

      case 'slipstreamTrigger':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playSlipstream(1.0);
        }
        return;

      case 'wallHit': {
        const gain = isListenerKart(ev.kartId, listeners)
          ? 1.0
          : distanceAttenuation(ev.x, ev.y, ev.z, listeners, 36) * 0.5;
        if (gain > 0.05) {
          sfx.playWallHit(ev.intensity, gain);
        }
        return;
      }

      case 'kartBump': {
        const involvesListener =
          isListenerKart(ev.kartA, listeners) || isListenerKart(ev.kartB, listeners);
        const gain = involvesListener
          ? 1.0
          : distanceAttenuation(ev.x, ev.y, ev.z, listeners, 36) * 0.5;
        if (gain > 0.05) {
          sfx.playKartBump(gain);
        }
        return;
      }

      case 'itemRouletteStart':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playItemRouletteStart(1.0);
        }
        return;

      case 'itemRouletteLock':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playItemRouletteLock(1.0);
        }
        return;

      case 'itemUse': {
        const gain = kartEventGain(ev.kartId, state.karts, listeners, 0.55);
        if (gain > 0.05) {
          sfx.playItemUse(ev.item, gain);
        }
        return;
      }

      case 'itemHit': {
        const involvesListener =
          isListenerKart(ev.victimId, listeners) || isListenerKart(ev.attackerId, listeners);
        const gain = involvesListener
          ? 1.0
          : distanceAttenuation(ev.x, ev.y, ev.z, listeners, 48) * 0.65;
        if (gain > 0.05) {
          sfx.playItemHit(ev.kind, gain);
        }
        return;
      }

      case 'shieldBlock': {
        const gain = isListenerKart(ev.kartId, listeners)
          ? 1.0
          : distanceAttenuation(ev.x, ev.y, ev.z, listeners, 42) * 0.6;
        if (gain > 0.05) {
          sfx.playShieldBlock(gain);
        }
        return;
      }

      case 'explosion': {
        const gain = distanceAttenuation(ev.x, ev.y, ev.z, listeners, 72);
        if (gain > 0.05) {
          sfx.playExplosion(ev.radius, Math.max(0.28, gain));
        }
        return;
      }

      case 'ringCollect':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playRingCollect(ev.chain, 1.0);
        }
        return;

      case 'ringChainBonus':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playRingChainBonus(1.0);
        }
        return;

      case 'goldenShroomCollect':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playGoldenShroomCollect(1.0);
        }
        return;

      case 'lapComplete':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playLapComplete(ev.lap);
        }
        return;

      case 'finalLap':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playFinalLap();
        }
        return;

      case 'kartFinish':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playKartFinish(ev.rank);
        }
        return;

      case 'pitfallRespawn':
        if (isListenerKart(ev.kartId, listeners)) {
          sfx.playPitfallRespawn(1.0);
        }
        return;

      case 'cannonLaunch': {
        const gain = kartEventGain(ev.kartId, state.karts, listeners, 0.55);
        if (gain > 0.05) {
          sfx.playCannonLaunch(gain);
        }
        return;
      }

      case 'battleHit': {
        const involvesListener =
          isListenerKart(ev.victimId, listeners) || isListenerKart(ev.attackerId, listeners);
        const gain = involvesListener
          ? 1.0
          : kartEventGain(ev.victimId, state.karts, listeners, 0.65);
        if (gain > 0.05) {
          sfx.playBattleHit(ev.remainingHp, gain);
        }
        return;
      }

      case 'battleKO': {
        const involvesListener =
          isListenerKart(ev.victimId, listeners) || isListenerKart(ev.attackerId, listeners);
        sfx.playBattleKO(involvesListener ? 1.0 : 0.72);
        return;
      }

      case 'relicSteal':
        sfx.playRelicSteal(1.0);
        return;

      case 'glovePunch': {
        const gain = kartEventGain(ev.kartId, state.karts, listeners, 0.65);
        if (gain > 0.05) {
          sfx.playGlovePunch(ev.hit, gain);
        }
        return;
      }

      case 'missionProgress':
        sfx.playMissionProgress(ev.current, ev.target);
        return;

      case 'missionComplete':
        sfx.playMissionComplete(ev.medal);
        return;

      case 'missionFail':
        sfx.playMissionFail();
        return;

      default: {
        const _exhaustive: never = ev;
        void _exhaustive;
      }
    }
  }
}
