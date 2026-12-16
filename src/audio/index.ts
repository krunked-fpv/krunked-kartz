export {
  AudioEngine,
  DEFAULT_AUDIO_SETTINGS,
  threatBeepInterval,
  threatRadarKind,
} from './audioEngine.js';

export {
  CONTINUOUS_ENGINE_VOICES,
  KartEngineDsp,
  MAX_POLYPHONY,
  VoiceBudget,
  clamp,
  clamp01,
  createWhiteNoiseBuffer,
  getAudioContextCtor,
  smoothParam,
} from './engineDsp.js';

export {
  FINAL_LAP_STINGER_SEC,
  SynthSfx,
  WALL_HEAVY_THRESHOLD,
  type ThreatRadarKind,
  type UiSoundKind,
} from './synthSfx.js';

export {
  FINAL_LAP_BPM_MULT,
  MELODY_PARSE_WARNINGS,
  MUSIC_TRACK_KEYS,
  SynthMusic,
  getMusicPatternInfo,
  resolveMusicTrackKey,
  type MusicTrackKey,
} from './synthMusic.js';
