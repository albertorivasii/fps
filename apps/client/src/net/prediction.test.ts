import { beforeAll, describe, expect, it } from 'vitest';
import {
  Button,
  createPlayerState,
  createWorld,
  decodeSnapshot,
  encodeSnapshot,
  fullSpecialAmmo,
  giveSpecialAmmo,
  heldWeapon,
  isFlaming,
  maps,
  spawnPlayer,
  stepPlayer,
  v3,
} from '@game/shared';
import type { InputCmd, PhysicsWorld, PlayerState, Snapshot, SnapshotPlayer } from '@game/shared';
import { CorrectionSmoother, Predictor } from './prediction';

let world: PhysicsWorld;
beforeAll(async () => {
  world = await createWorld(maps['test-box']);
});

const SPAWN = v3(-15, 0, 15);

function toEntry(s: PlayerState, own: boolean): SnapshotPlayer {
  const w = s.weapon;
  return {
    id: s.id,
    alive: s.alive,
    crouching: s.stance === 'crouch',
    sprinting: s.sprinting,
    ads: w.adsT > 0,
    reloading: w.reloadEndTick !== null,
    onLadder: s.ladder >= 0,
    spawnProtected: false,
    pos: { ...s.pos },
    vel: { ...s.vel },
    yaw: s.yaw,
    pitch: s.pitch,
    weapon: heldWeapon(s),
    cls: s.cls,
    own: own
      ? {
          health: s.health,
          shield: s.shield,
          mag: w.primaryAmmo.mag,
          reserve: w.primaryAmmo.reserve,
          pistolMag: w.pistolAmmo.mag,
          pistolReserve: w.pistolAmmo.reserve,
          secondary: w.secondary,
          slideTicks: s.slideTicks,
          slideCooldownTicks: s.slideCooldownTicks,
          grenades: w.grenades,
          knives: w.knives,
          jetFuel: s.jetFuel,
          jetTicks: s.jetTicks,
          jetDelayTicks: s.jetDelayTicks,
          special: w.specialAmmo ? { ...w.specialAmmo } : undefined,
        }
      : undefined,
  };
}

/**
 * Minimal authoritative server: inputs arrive `upTicks` after sending, at most 2 are processed per
 * tick, snapshots go out every 2nd tick through the real codec and arrive `downTicks` later.
 */
class FakeServer {
  state = spawnPlayer(createPlayerState(1, 'ar'), SPAWN, 0, 0);
  tick = 0;
  private inbox: { at: number; cmd: InputCmd }[] = [];
  private queue: InputCmd[] = [];
  private lastSeq = 0;
  private outbox: { at: number; snap: Snapshot }[] = [];
  /** Called after each processed input (to inject server-only effects). */
  onStep?: (s: PlayerState, tick: number) => void;

  constructor(
    private readonly upTicks: number,
    private readonly downTicks: number,
  ) {}

  send(cmd: InputCmd, now: number): void {
    this.inbox.push({ at: now + this.upTicks, cmd });
  }

  step(): void {
    this.tick++;
    while (this.inbox.length && this.inbox[0]!.at <= this.tick)
      this.queue.push(this.inbox.shift()!.cmd);
    for (const cmd of this.queue.splice(0, 2)) {
      stepPlayer(this.state, cmd, world, this.tick);
      this.lastSeq = cmd.seq;
      this.onStep?.(this.state, this.tick);
    }
    if (this.tick % 2 === 0) {
      const snap: Snapshot = {
        tick: this.tick,
        lastProcessedSeq: this.lastSeq,
        players: [toEntry(this.state, true)],
        drops: [],
      };
      // Round-trip through the wire format (f32 precision, flags).
      this.outbox.push({
        at: this.tick + this.downTicks,
        snap: decodeSnapshot(encodeSnapshot(snap)),
      });
    }
  }

  receive(now: number): Snapshot[] {
    const out: Snapshot[] = [];
    while (this.outbox.length && this.outbox[0]!.at <= now) out.push(this.outbox.shift()!.snap);
    return out;
  }
}

/** A scripted session: run, strafe, jump, turn, fire, sprint. */
function scripted(seq: number): InputCmd {
  const yaw = Math.sin(seq / 40) * 0.8;
  const moveZ = seq % 120 < 90 ? 127 : -127;
  const moveX = seq % 50 < 25 ? 127 : 0;
  let buttons = 0;
  if (seq % 70 === 10) buttons |= Button.Jump;
  if (seq % 30 < 6) buttons |= Button.Fire;
  if (seq % 200 > 150) buttons |= Button.Sprint;
  return { seq, renderTick: 0, buttons, yaw, pitch: 0, moveX, moveZ };
}

/** Sprint, then slide (crouch press), sometimes slide-jump or let go of crouch early; then turn. */
function scriptedSlides(seq: number): InputCmd {
  const phase = seq % 120;
  const lap = Math.floor(seq / 120);
  let buttons = Button.Sprint;
  if (phase >= 40 && phase < 40 + (lap % 2 === 0 ? 60 : 20)) buttons |= Button.Crouch;
  if (lap % 3 === 2 && phase === 55) buttons |= Button.Jump;
  if (phase % 20 < 3) buttons |= Button.Fire;
  const yaw = lap * 2.1 + (phase >= 40 ? (phase - 40) * 0.004 : 0);
  return { seq, renderTick: 0, buttons, yaw, pitch: 0, moveX: phase > 70 ? 60 : 0, moveZ: 127 };
}

/**
 * Jump, then hold jump mid-air for the jetpack (s18; one long hold, or two shorter ones), aiming and
 * firing; sometimes sprinting. Some laps hold jump straight through the ground jump (no thrust).
 */
function scriptedJets(seq: number): InputCmd {
  const phase = seq % 150;
  const lap = Math.floor(seq / 150);
  let buttons = lap % 2 === 0 ? Button.Sprint : Button.Ads;
  const jump =
    phase === 10 ||
    (lap % 3 === 2 && phase >= 10 && phase < 35) ||
    (lap % 2 === 0
      ? phase >= 28 && phase < 80
      : (phase >= 28 && phase < 45) || (phase >= 60 && phase < 85));
  if (jump) buttons |= Button.Jump;
  if (phase > 30 && phase % 12 < 2) buttons |= Button.Fire;
  const yaw = lap * 1.7 + phase * 0.003;
  return { seq, renderTick: 0, buttons, yaw, pitch: 0, moveX: phase > 60 ? -50 : 0, moveZ: 127 };
}

function runSession(opts: {
  up: number;
  down: number;
  ticks: number;
  onStep?: (s: PlayerState, tick: number) => void;
  script?: (seq: number) => InputCmd;
}) {
  const server = new FakeServer(opts.up, opts.down);
  server.onStep = opts.onStep;
  const predictor = new Predictor(world, server.state);
  const smoother = new CorrectionSmoother();
  const errors: number[] = [];
  let maxPending = 0;
  for (let i = 1; i <= opts.ticks; i++) {
    const cmd = (opts.script ?? scripted)(i);
    // The client predicts at the tick its input will reach the server.
    predictor.predict(cmd, i + opts.up);
    server.send(cmd, i);
    server.step();
    for (const snap of server.receive(i)) {
      const r = predictor.reconcile(snap.players[0]!, snap.lastProcessedSeq);
      smoother.add(r);
      errors.push(Math.hypot(r.error.x, r.error.y, r.error.z));
    }
    smoother.update(1 / 60);
    maxPending = Math.max(maxPending, predictor.pendingCount);
  }
  const drain = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      server.step();
      for (const snap of server.receive(i))
        predictor.reconcile(snap.players[0]!, snap.lastProcessedSeq);
    }
  };
  return { server, predictor, errors, maxPending, smoother, drain };
}

describe('Predictor', () => {
  it('stays in sync with the server when nothing is server-only (no corrections)', () => {
    const { errors, maxPending } = runSession({ up: 6, down: 6, ticks: 600 });
    expect(errors.length).toBeGreaterThan(250);
    // f32 snapshots never perturb the f64 prediction.
    expect(Math.max(...errors)).toBe(0);
    // Pending holds about one round trip of inputs.
    expect(maxPending).toBeGreaterThanOrEqual(12);
    expect(maxPending).toBeLessThan(20);
  });

  it('reuses the predicted ticks on replay, so fire timing and ammo never diverge', () => {
    const { errors, predictor, server, drain } = runSession({ up: 3, down: 9, ticks: 400 });
    expect(Math.max(...errors)).toBe(0);
    drain(401, 440);
    expect(predictor.pendingCount).toBe(0);
    expect(predictor.state.weapon.primaryAmmo).toEqual(server.state.weapon.primaryAmmo);
    expect(predictor.state.pos.x).toBeCloseTo(server.state.pos.x, 3);
    expect(predictor.state.pos.z).toBeCloseTo(server.state.pos.z, 3);
  });

  it('converges after a server-only correction, smoothing small errors', () => {
    let pushed = false;
    const { predictor, server, errors, smoother, drain } = runSession({
      up: 5,
      down: 5,
      ticks: 300,
      onStep: (s, tick) => {
        // Something the client can't predict (e.g. a knockback) nudges the player 0.5 m once.
        if (tick >= 150 && !pushed) {
          s.pos.x += 0.5;
          pushed = true;
        }
      },
    });
    // Corrected exactly once (the own entry is f64 since protocol v3, so no follow-up drift).
    const big = errors.filter((e) => e > 1e-9);
    expect(big.length).toBe(1);
    expect(big[0]).toBeCloseTo(0.5, 1);
    expect(Math.hypot(smoother.offset.x, smoother.offset.z)).toBeLessThan(0.01);
    drain(301, 340);
    expect(predictor.state.pos.x).toBeCloseTo(server.state.pos.x, 2);
  });

  it('predicts slides exactly: no corrections, same slide timers as the server', () => {
    let slid = 0;
    const { errors, predictor, server, drain } = runSession({
      up: 4,
      down: 7,
      ticks: 720,
      script: scriptedSlides,
      onStep: (s) => {
        if (s.slideTicks > 0) slid++;
      },
    });
    expect(slid).toBeGreaterThan(100); // the script really slides
    expect(Math.max(...errors)).toBe(0);
    drain(721, 760);
    expect(predictor.state.slideTicks).toBe(server.state.slideTicks);
    expect(predictor.state.slideCooldownTicks).toBe(server.state.slideCooldownTicks);
  });

  it('predicts jetpack thrust exactly: no corrections, same fuel as the server', () => {
    let jetted = 0;
    const { errors, predictor, server, drain } = runSession({
      up: 5,
      down: 6,
      ticks: 900,
      script: scriptedJets,
      onStep: (s) => {
        if (s.jetTicks > 0) jetted++;
      },
    });
    expect(jetted).toBeGreaterThan(100); // the script really flies
    expect(Math.max(...errors)).toBe(0);
    drain(901, 940);
    expect(predictor.state.jetFuel).toBe(server.state.jetFuel);
    expect(predictor.state.jetTicks).toBe(server.state.jetTicks);
  });

  it('takes the slide timers from the server', () => {
    const p = new Predictor(world, spawnPlayer(createPlayerState(1, 'ar'), SPAWN, 0, 0));
    const server = spawnPlayer(createPlayerState(1, 'ar'), SPAWN, 0, 0);
    server.slideTicks = 0;
    server.slideCooldownTicks = 33;
    p.reconcile(toEntry(server, true), 0);
    expect(p.state.slideCooldownTicks).toBe(33);
  });

  it('snaps large corrections instead of smoothing them', () => {
    const smoother = new CorrectionSmoother();
    smoother.add({ replayed: 0, error: { x: 0.3, y: 0, z: 0 }, snapped: false });
    expect(smoother.offset.x).toBeCloseTo(0.3);
    smoother.update(0.1);
    expect(smoother.offset.x).toBeLessThan(0.3 * 0.06);
    smoother.add({ replayed: 0, error: { x: 2, y: 0, z: 0 }, snapped: true });
    expect(smoother.offset.x).toBe(0);
  });

  it('takes ammo, health, and stance from the server', () => {
    const p = new Predictor(world, spawnPlayer(createPlayerState(1, 'ar'), SPAWN, 0, 0));
    const server = spawnPlayer(createPlayerState(1, 'ar'), SPAWN, 0, 0);
    server.health = 40;
    server.weapon.primaryAmmo = { mag: 3, reserve: 60 };
    server.stance = 'crouch';
    p.reconcile(toEntry(server, true), 0);
    expect(p.state.health).toBe(40);
    expect(p.state.weapon.primaryAmmo).toEqual({ mag: 3, reserve: 60 });
    expect(p.state.stance).toBe('crouch');
  });
});

describe('Predictor: own flamethrower (s18)', () => {
  it('keeps the predicted flame lit on every tick the trigger is held, across reconciles', () => {
    const flaming: boolean[] = [];
    const server = new FakeServer(4, 6);
    expect(giveSpecialAmmo(server.state, fullSpecialAmmo('flamethrower'), 0)).toBe(100);
    server.state.weapon.swapEndTick = null;
    const predictor = new Predictor(world, server.state);
    for (let i = 1; i <= 90; i++) {
      const cmd: InputCmd = {
        seq: i,
        renderTick: 0,
        buttons: Button.Fire,
        yaw: 0,
        pitch: 0,
        moveX: 0,
        moveZ: 0,
      };
      const tick = i + 4;
      predictor.predict(cmd, tick);
      server.send(cmd, i);
      server.step();
      for (const snap of server.receive(i))
        predictor.reconcile(snap.players[0]!, snap.lastProcessedSeq);
      flaming.push(isFlaming(predictor.state, tick));
    }
    expect(heldWeapon(predictor.state)).toBe('flamethrower');
    expect(flaming.every((f) => f)).toBe(true);
  });
});
