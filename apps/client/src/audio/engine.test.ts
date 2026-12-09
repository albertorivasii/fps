import { describe, expect, it } from 'vitest';
import { AudioEngine, LOCAL_VOICES, POSITIONAL_VOICES, installAudioUnlock } from './engine';
import { GameAudio } from './gameAudio';
import type { SoundSink } from './gameAudio';
import { busGain } from './logic';
import type { SoundId } from './logic';
import type { V3 } from '@game/shared';

// ---- A minimal fake AudioContext (Node has no Web Audio) ----

const param = (value = 0) => ({ value });

class FakeNode {
  connections: unknown[] = [];
  connect(n: unknown) {
    this.connections.push(n);
    return n;
  }
  disconnect() {
    this.connections = [];
  }
}

class FakeSource extends FakeNode {
  buffer: { duration: number } | null = null;
  playbackRate = param(1);
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stopped = false;
  start(t: number) {
    this.startedAt = t;
  }
  stop() {
    this.stopped = true;
  }
}

class FakePanner extends FakeNode {
  panningModel = 'equalpower';
  distanceModel = 'inverse';
  refDistance = 1;
  maxDistance = 10000;
  rolloffFactor = 1;
  positionX = param();
  positionY = param();
  positionZ = param();
}

class FakeContext {
  sampleRate = 8000;
  currentTime = 0;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  destination = new FakeNode();
  sources: FakeSource[] = [];
  panners: FakePanner[] = [];
  gains: (FakeNode & { gain: { value: number } })[] = [];
  listener = {
    positionX: param(),
    positionY: param(),
    positionZ: param(),
    forwardX: param(),
    forwardY: param(),
    forwardZ: param(-1),
    upX: param(),
    upY: param(1),
    upZ: param(),
  };
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
  createBuffer(_ch: number, len: number, sr: number) {
    const data = new Float32Array(len);
    return { duration: len / sr, getChannelData: () => data };
  }
  createBufferSource() {
    const s = new FakeSource();
    this.sources.push(s);
    return s;
  }
  createGain() {
    const g = Object.assign(new FakeNode(), { gain: param(1) });
    this.gains.push(g);
    return g;
  }
  createPanner() {
    const p = new FakePanner();
    this.panners.push(p);
    return p;
  }
  createDynamicsCompressor() {
    return Object.assign(new FakeNode(), {
      threshold: param(),
      knee: param(),
      ratio: param(),
      attack: param(),
      release: param(),
    });
  }
}

function setup() {
  const ctx = new FakeContext();
  const engine = new AudioEngine(() => ctx as unknown as AudioContext);
  engine.unlock();
  // resume() resolves on a microtask; the fake flips state synchronously.
  return { ctx, engine };
}

describe('AudioEngine', () => {
  it('does nothing until unlocked, then builds the voice pools once and resumes', () => {
    const ctx = new FakeContext();
    let made = 0;
    const engine = new AudioEngine(() => {
      made++;
      return ctx as unknown as AudioContext;
    });
    expect(engine.play('shot_ar')).toBeNull();
    engine.unlock();
    engine.unlock();
    expect(made).toBe(1);
    expect(ctx.state).toBe('running');
    expect(ctx.panners).toHaveLength(POSITIONAL_VOICES);
    expect(ctx.panners.every((p) => p.panningModel === 'HRTF')).toBe(true);
  });

  it('survives a browser without Web Audio', () => {
    const engine = new AudioEngine(() => null);
    engine.unlock();
    expect(engine.ready).toBe(false);
    expect(engine.play('shot_ar')).toBeNull();
  });

  it('applies the volume sliders to the SFX bus', () => {
    const { ctx, engine } = setup();
    engine.setVolumes(50, 40);
    expect(ctx.gains.some((g) => g.gain.value === busGain(50, 40))).toBe(true);
  });

  it('plays positional sounds through a panner at the source and culls out-of-range ones', () => {
    const { ctx, engine } = setup();
    engine.setListener({ x: 0, y: 1.6, z: 0 }, 0, 0);
    const h = engine.play('step0', {
      pos: { x: 5, y: 0, z: 0 },
      falloff: { model: 'linear', maxM: 12 },
    });
    expect(h).not.toBeNull();
    const p = ctx.panners.find((q) => q.positionX.value === 5)!;
    expect(p.distanceModel).toBe('linear');
    expect(p.maxDistance).toBe(12);
    // 30 m away with a 12 m range: not played at all.
    const before = ctx.sources.length;
    expect(
      engine.play('step0', { pos: { x: 30, y: 0, z: 0 }, falloff: { model: 'linear', maxM: 12 } }),
    ).toBeNull();
    expect(ctx.sources.length).toBe(before);
  });

  it('caps simultaneous voices and stops the stolen voice', () => {
    const { ctx, engine } = setup();
    let played = 0;
    for (let i = 0; i < 40; i++) if (engine.play('shot_smg')) played++;
    // Equal priority: each new sound steals the oldest, so all play but at most LOCAL_VOICES ring.
    expect(played).toBe(40);
    const ringing = ctx.sources.filter((s) => !s.stopped);
    expect(ringing.length).toBeLessThanOrEqual(LOCAL_VOICES);
    // A far, quiet remote sound doesn't steal from louder ones.
    for (let i = 0; i < POSITIONAL_VOICES; i++)
      engine.play('shot_ar', { pos: { x: 1, y: 0, z: 0 } });
    expect(engine.play('shot_ar', { pos: { x: 150, y: 0, z: 0 }, gain: 0.3 })).toBeNull();
  });

  it('cancelPending stops a scheduled sound but lets a started one ring', () => {
    const { ctx, engine } = setup();
    const later = engine.play('magIn', { delay: 1 })!;
    const now = engine.play('magOut')!;
    later.cancelPending();
    now.cancelPending();
    const [a, b] = ctx.sources.slice(-2);
    expect(a!.stopped).toBe(true);
    expect(b!.stopped).toBe(false);
  });

  it('points the listener along the view', () => {
    const { ctx, engine } = setup();
    engine.setListener({ x: 1, y: 2, z: 3 }, Math.PI / 2, 0);
    expect(ctx.listener.positionZ.value).toBe(3);
    expect(ctx.listener.forwardX.value).toBeCloseTo(-1); // yaw 90°: looking down -x
    expect(ctx.listener.upY.value).toBeCloseTo(1);
  });

  it('unlocks on a user gesture', () => {
    const ctx = new FakeContext();
    const engine = new AudioEngine(() => ctx as unknown as AudioContext);
    const target = new EventTarget();
    const off = installAudioUnlock(target, engine);
    expect(engine.ready).toBe(false);
    target.dispatchEvent(new Event('keydown'));
    expect(engine.ready).toBe(true);
    off();
  });
});

// ---- GameAudio against a recording sink ----

function recorder() {
  const calls: { id: SoundId; o: Parameters<SoundSink['play']>[1] }[] = [];
  const cancelled: SoundId[] = [];
  const loops: { id: string; pos: V3 | undefined; stopped: boolean }[] = [];
  const sink: SoundSink = {
    play(id, o) {
      calls.push({ id, o });
      return { cancelPending: () => cancelled.push(id) };
    },
    loop(id, o) {
      const l = { id, pos: o?.pos, stopped: false };
      loops.push(l);
      return { setPos: (p) => (l.pos = p), stop: () => (l.stopped = true) };
    },
  };
  return { sink, calls, cancelled, loops };
}

const remote = (o: Partial<Parameters<GameAudio['remotes']>[1][number]> = {}) => ({
  id: 2,
  alive: true,
  crouching: false,
  sprinting: false,
  ads: false,
  reloading: false,
  onLadder: false,
  pos: { x: 4, y: 0, z: 0 },
  vel: { x: 0, y: 0, z: 0 },
  weapon: 'ar' as const,
  ...o,
});

describe('GameAudio', () => {
  it('local shots, reload cues and melee are non-positional', () => {
    const { sink, calls } = recorder();
    const a = new GameAudio(sink);
    a.localShot('sniper');
    a.localReloadStart('ar');
    a.localMelee();
    expect(calls[0]!.id).toBe('shot_sniper');
    expect(calls.map((c) => c.id)).toContain('magIn');
    expect(calls.map((c) => c.id)).toContain('whoosh');
    expect(calls.every((c) => c.o?.pos === undefined)).toBe(true);
    expect(calls.filter((c) => (c.o?.delay ?? 0) > 0).length).toBeGreaterThanOrEqual(2);
  });

  it('our flamethrower: ignition and one roar loop while burning, stopped when it stops', () => {
    const { sink, calls, loops } = recorder();
    const a = new GameAudio(sink);
    a.localFlaming(true);
    a.localFlaming(true);
    expect(calls.map((c) => c.id)).toEqual(['shot_flamethrower']);
    expect(loops).toHaveLength(1);
    expect(loops[0]).toMatchObject({ id: 'flame', pos: undefined, stopped: false });
    a.localFlaming(false);
    expect(loops[0]!.stopped).toBe(true);
    a.localFlaming(true);
    expect(loops).toHaveLength(2);
    a.reset();
    expect(loops[1]!.stopped).toBe(true);
  });

  it('remote flamethrowers: a positional roar that follows the player and stops with the bit', () => {
    const { sink, calls, loops } = recorder();
    const a = new GameAudio(sink);
    a.remotes(1 / 60, [remote({ flaming: true })]);
    expect(calls.find((c) => c.id === 'shot_flamethrower')?.o?.pos).toBeDefined();
    expect(loops).toHaveLength(1);
    a.remotes(1 / 60, [remote({ flaming: true, pos: { x: 9, y: 0, z: 0 } })]);
    expect(loops).toHaveLength(1);
    expect(loops[0]!.pos!.x).toBe(9);
    a.remotes(1 / 60, [remote({ flaming: true, alive: false })]);
    expect(loops[0]!.stopped).toBe(true);
    // A sink without loops still plays the ignition and never throws.
    const plain = new GameAudio({ play: () => null });
    plain.remotes(1 / 60, [remote({ flaming: true })]);
    plain.localFlaming(true);
    plain.localFlaming(false);
  });

  it('jetpack (s18): ignition + a held thrust loop, started and stopped by the jetting edges', () => {
    const { sink, calls, loops } = recorder();
    const a = new GameAudio(sink);
    const pops = () => calls.filter((c) => c.id === 'jet');
    // Remote: rising edge starts a positional loop that follows; falling edge stops it.
    a.remotes(1 / 60, [remote({ jetting: true, vel: { x: 0, y: 3, z: 0 } })]);
    a.remotes(1 / 60, [remote({ jetting: true, pos: { x: 6, y: 2, z: 0 } })]);
    expect(pops()).toHaveLength(1);
    expect(pops()[0]!.o?.pos).toBeDefined();
    expect(loops).toHaveLength(1);
    expect(loops[0]).toMatchObject({ id: 'jet', stopped: false });
    expect(loops[0]!.pos!.x).toBe(6);
    a.remotes(1 / 60, [remote({ jetting: false })]);
    expect(loops[0]!.stopped).toBe(true);
    a.remotes(1 / 60, [remote({ jetting: true })]);
    expect(pops()).toHaveLength(2);
    expect(loops).toHaveLength(2);
    // Ours: not positional, one loop while on.
    a.localJetting(true);
    a.localJetting(true);
    expect(pops()).toHaveLength(3);
    expect(pops()[2]!.o?.pos).toBeUndefined();
    expect(loops).toHaveLength(3);
    expect(loops[2]!.pos).toBeUndefined();
    a.localJetting(false);
    expect(loops[2]!.stopped).toBe(true);
    a.reset();
    expect(loops[1]!.stopped).toBe(true);
  });

  it('cancelling a local reload cancels its pending clicks', () => {
    const { sink, cancelled } = recorder();
    const a = new GameAudio(sink);
    a.localReloadStart('pistol');
    a.localReloadCancel();
    expect(cancelled.length).toBe(3);
    a.localReloadCancel();
    expect(cancelled.length).toBe(3);
  });

  it('remote shots are positional per weapon', () => {
    const { sink, calls } = recorder();
    new GameAudio(sink).remoteShot('shotgun', { x: 1, y: 2, z: 3 });
    expect(calls[0]).toMatchObject({ id: 'shot_shotgun', o: { pos: { x: 1, y: 2, z: 3 } } });
  });

  it('remote reload on the rising edge, cancelled when it stops early', () => {
    const { sink, calls, cancelled } = recorder();
    const a = new GameAudio(sink);
    a.remotes(1 / 60, [remote()]);
    a.remotes(1 / 60, [remote({ reloading: true })]);
    const cues = calls.filter((c) => c.o?.falloff?.model === 'linear');
    expect(cues.length).toBeGreaterThanOrEqual(3);
    a.remotes(1 / 60, [remote({ reloading: true })]);
    expect(calls.length).toBe(cues.length); // no repeat while still reloading
    a.remotes(1 / 60, [remote({ reloading: false, weapon: 'smg' })]);
    expect(cancelled.length).toBe(cues.length);
  });

  it('remote sprinting is louder and carries further than running; walking aimed is silent', () => {
    const run = (o: Parameters<typeof remote>[0]) => {
      const { sink, calls } = recorder();
      const a = new GameAudio(sink);
      for (let i = 0; i < 120; i++) a.remotes(1 / 60, [remote(o)]);
      return calls.filter((c) => c.id.startsWith('step'));
    };
    const sprint = run({ sprinting: true, vel: { x: 7.5, y: 0, z: 0 } });
    const jog = run({ vel: { x: 5.5, y: 0, z: 0 } });
    const aimed = run({ ads: true, vel: { x: 3.3, y: 0, z: 0 } });
    expect(sprint.length).toBeGreaterThan(jog.length);
    expect(sprint[0]!.o!.gain!).toBeGreaterThan(jog[0]!.o!.gain!);
    expect(sprint[0]!.o!.falloff).toEqual({ model: 'linear', maxM: 20 });
    expect(jog[0]!.o!.falloff).toEqual({ model: 'linear', maxM: 12 });
    expect(aimed).toHaveLength(0);
  });

  it('local footsteps are quieter than the same remote steps and stop when dead', () => {
    const { sink, calls } = recorder();
    const a = new GameAudio(sink);
    const m = { speed: 5.5, grounded: true, crouching: false, sprinting: false, ads: false, vy: 0 };
    for (let i = 0; i < 60; i++) a.localMove(1 / 60, m);
    const steps = calls.filter((c) => c.id.startsWith('step'));
    expect(steps.length).toBeGreaterThan(1);
    expect(steps[0]!.o!.gain!).toBeLessThan(0.55);
    expect(steps[0]!.o!.pos).toBeUndefined();
    const n = calls.length;
    for (let i = 0; i < 60; i++) a.localMove(1 / 60, null);
    expect(calls.length).toBe(n);
  });
});
