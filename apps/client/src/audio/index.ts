// Sound effects (post-v1 audio plan, doc 11): procedurally synthesized, Web Audio, no asset files.
export { AudioEngine, getAudioEngine, installAudioUnlock } from './engine';
export type { LoopHandle, PlayOptions, SoundHandle } from './engine';
export { GameAudio } from './gameAudio';
export type { RemoteAudioPlayer, SoundSink } from './gameAudio';
export { DEFAULT_MASTER_VOLUME, DEFAULT_SFX_VOLUME, VOLUME_RANGE } from './logic';
