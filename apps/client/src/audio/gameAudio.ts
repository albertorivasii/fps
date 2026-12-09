// Game-facing sound effects: turns game events (our predicted shots/reloads/melee and movement,
// remote players' snapshot shots, reload flags and interpolated movement) into engine calls.
// Used by the online game and the offline sandbox. Pure decisions live in `logic.ts`.
import { WEAPONS, eyeHeight } from '@game/shared';
import type { PlayerId, V3, WeaponId } from '@game/shared';
import type { LoopHandle, SoundHandle } from './engine';
import {
  EXPLOSION_REF_M,
  FLAME_AUDIO,
  FOOTSTEP,
  KNIFE_HIT_RANGE_M,
  STICK_RANGE_M,
  THROW_RANGE_M,
  FootstepTracker,
  GUN_AUDIO,
  JET_AUDIO,
  MELEE_RANGE_M,
  RELOAD_RANGE_M,
  ReloadEdges,
  SLIDE_AUDIO,
  STEP_SOUNDS,
  reloadCues,
  remoteMover,
  shotSound,
} from './logic';
import type { LoopId, MoverState, SoundId, StepEvents } from './logic';

/** The subset of AudioEngine this needs (a fake in tests). */
export interface SoundSink {
  play(
    id: SoundId,
    o?: {
      gain?: number;
      rate?: number;
      delay?: number;
      pos?: V3;
      falloff?: { model: 'linear'; maxM: number } | { model: 'inverse'; refM: number };
    },
  ): SoundHandle | null;
  /** Looping sounds (s15 flamethrower roar). Optional: a sink without it just plays no loops. */
  loop?(
    id: LoopId,
    o?: {
      gain?: number;
      pos?: V3;
      falloff?: { model: 'linear'; maxM: number } | { model: 'inverse'; refM: number };
    },
  ): LoopHandle | null;
}

/** What remote sounds need from an interpolated player. */
export interface RemoteAudioPlayer {
  id: PlayerId;
  alive: boolean;
  crouching: boolean;
  sprinting: boolean;
  ads: boolean;
  reloading: boolean;
  onLadder: boolean;
  pos: V3;
  vel: V3;
  weapon: WeaponId;
  /** v13: burning flamethrower fuel (the roar plays while set). */
  flaming?: boolean;
  /** v15: jetpack thrust on (s18: ignition + thrust loop while set). */
  jetting?: boolean;
}

/** Our own footsteps relative to a remote player's at the same state (heard from inside the head). */
const LOCAL_STEP_GAIN = 0.45;
const LOCAL_SHOT_GAIN = 0.9;
const LOCAL_RELOAD_GAIN = 0.7;

/** Small random pitch spread so repeated sounds don't sound like a machine. */
const jitter = (amount: number) => 1 + (Math.random() * 2 - 1) * amount;

export class GameAudio {
  private readonly localSteps = new FootstepTracker();
  private readonly remoteSteps = new Map<PlayerId, FootstepTracker>();
  private readonly reloadEdges = new ReloadEdges();
  private readonly remoteReloads = new Map<PlayerId, SoundHandle[]>();
  private localReload: SoundHandle[] = [];
  private stepIndex = 0;
  /** Our own flamethrower roar: undefined = not flaming, null = flaming but no loop voice. */
  private localFlame: LoopHandle | null | undefined = undefined;
  private readonly remoteFlames = new Map<PlayerId, LoopHandle | null>();
  /** Our jetpack thrust loop: undefined = not thrusting, null = thrusting but no loop voice. */
  private localJet: LoopHandle | null | undefined = undefined;
  /** Remote jetpack thrust loops (v15 `jetting` bit), by player. */
  private readonly remoteJets = new Map<PlayerId, LoopHandle | null>();

  constructor(private readonly sink: SoundSink) {}

  // ---- Our own player (non-positional) ----

  /** A shot we predicted (first time only, never a replay). */
  localShot(weapon: WeaponId): void {
    this.sink.play(shotSound(weapon), { gain: LOCAL_SHOT_GAIN, rate: jitter(0.03) });
  }

  /**
   * Our flamethrower is burning (`on`) or not, once per frame (s15): an ignition whump and the roar
   * loop on the rising edge, the loop stopped on the falling edge.
   */
  localFlaming(on: boolean): void {
    if (on && this.localFlame === undefined) {
      this.sink.play(shotSound('flamethrower'), {
        gain: LOCAL_SHOT_GAIN * 0.8,
        rate: jitter(0.04),
      });
      this.localFlame = this.sink.loop?.('flame', { gain: FLAME_AUDIO.localGain }) ?? null;
    } else if (!on && this.localFlame !== undefined) {
      this.localFlame?.stop();
      this.localFlame = undefined;
    }
  }

  /**
   * Our jetpack thrust is on (`on`) or not, once per frame (s18): the ignition pop and the thrust
   * loop on the rising edge, the loop faded out on the falling edge.
   */
  localJetting(on: boolean): void {
    if (on && this.localJet === undefined) {
      this.sink.play('jet', { gain: JET_AUDIO.localGain, rate: jitter(0.04) });
      this.localJet = this.sink.loop?.('jet', { gain: JET_AUDIO.localGain }) ?? null;
    } else if (!on && this.localJet !== undefined) {
      this.localJet?.stop();
      this.localJet = undefined;
    }
  }

  localReloadStart(weapon: WeaponId): void {
    this.localReloadCancel();
    this.localReload = this.cues(weapon, LOCAL_RELOAD_GAIN);
  }

  /** The reload ended early (swap, death): drop clicks that haven't played yet. */
  localReloadCancel(): void {
    for (const h of this.localReload) h.cancelPending();
    this.localReload = [];
  }

  /** Picked up a health pack (D169). */
  localHeal(): void {
    this.sink.play('heal', { gain: 0.55 });
  }

  localMelee(): void {
    this.sink.play('whoosh', { gain: 0.6, rate: jitter(0.05) });
  }

  /** We threw a grenade or knife (predicted, first time only). */
  localThrow(): void {
    this.sink.play('throw', { gain: 0.6, rate: jitter(0.05) });
  }

  // ---- Thrown projectiles (positional; ours too, they're out in the world) ----

  /** Someone else threw something (a new projectile in the snapshots). */
  remoteThrow(pos: V3): void {
    this.sink.play('throw', {
      gain: 0.6,
      rate: jitter(0.05),
      pos,
      falloff: { model: 'linear', maxM: THROW_RANGE_M },
    });
  }

  /** A sticky grenade stuck to something: thunk + armed beep. */
  grenadeStick(pos: V3): void {
    this.sink.play('stick', {
      gain: 0.8,
      rate: jitter(0.02),
      pos,
      falloff: { model: 'linear', maxM: STICK_RANGE_M },
    });
  }

  grenadeExplosion(pos: V3): void {
    this.sink.play('explosion', {
      gain: 1,
      rate: jitter(0.04),
      pos,
      falloff: { model: 'inverse', refM: EXPLOSION_REF_M },
    });
  }

  /** A knife stuck in a wall or hit a player. */
  knifeHit(pos: V3): void {
    this.sink.play('knifeHit', {
      gain: 0.8,
      rate: jitter(0.06),
      pos,
      falloff: { model: 'linear', maxM: KNIFE_HIT_RANGE_M },
    });
  }

  /** Once per frame with our predicted state; null while dead or spectating. */
  localMove(dt: number, m: MoverState | null): void {
    if (!m) {
      this.localSteps.reset();
      return;
    }
    this.emitSteps(this.localSteps.update(dt, m), LOCAL_STEP_GAIN);
  }

  // ---- Other players (positional) ----

  /** A remote shot (snapshot `shots`), played when the interpolated view reaches it. */
  remoteShot(weapon: WeaponId, muzzle: V3): void {
    const g = GUN_AUDIO[weapon];
    this.sink.play(shotSound(weapon), {
      gain: g.gain,
      rate: jitter(0.03),
      pos: muzzle,
      falloff: { model: 'inverse', refM: g.refM },
    });
  }

  /** A remote melee swing (no wire event yet; see report). */
  remoteMelee(pos: V3): void {
    this.sink.play('whoosh', {
      gain: 0.6,
      rate: jitter(0.05),
      pos,
      falloff: { model: 'linear', maxM: MELEE_RANGE_M },
    });
  }

  /** Once per frame with the interpolated remote players (not including ourselves). */
  remotes(dt: number, players: readonly RemoteAudioPlayer[]): void {
    const { started, stopped } = this.reloadEdges.update(players);
    for (const id of stopped) {
      for (const h of this.remoteReloads.get(id) ?? []) h.cancelPending();
      this.remoteReloads.delete(id);
    }
    const seen = new Set<PlayerId>();
    for (const p of players) {
      seen.add(p.id);
      let t = this.remoteSteps.get(p.id);
      if (!t) {
        t = new FootstepTracker();
        this.remoteSteps.set(p.id, t);
      }
      if (!p.alive) {
        t.reset();
        continue;
      }
      this.emitSteps(t.update(dt, remoteMover(p)), 1, p.pos);
      if (started.some((s) => s.id === p.id)) {
        const hand = {
          x: p.pos.x,
          y: p.pos.y + eyeHeight(p.crouching ? 'crouch' : 'stand') - 0.4,
          z: p.pos.z,
        };
        this.remoteReloads.set(p.id, this.cues(p.weapon, 1, hand));
      }
    }
    for (const id of this.remoteSteps.keys()) if (!seen.has(id)) this.remoteSteps.delete(id);
    this.remoteFlaming(players);
    this.remoteJetting(players);
  }

  /**
   * Remote jetpacks (v15 `jetting` bit, s18): on the rising edge an ignition pop and a positional
   * thrust loop that follows the player; on the falling edge the loop fades out.
   */
  private remoteJetting(players: readonly RemoteAudioPlayer[]): void {
    const on = new Set<PlayerId>();
    for (const p of players) {
      if (!p.alive || !p.jetting) continue;
      on.add(p.id);
      const pos = { x: p.pos.x, y: p.pos.y + 1, z: p.pos.z };
      if (this.remoteJets.has(p.id)) {
        this.remoteJets.get(p.id)?.setPos(pos);
        continue;
      }
      const falloff = { model: 'inverse' as const, refM: JET_AUDIO.refM };
      this.sink.play('jet', { gain: JET_AUDIO.remoteGain, rate: jitter(0.04), pos, falloff });
      this.remoteJets.set(
        p.id,
        this.sink.loop?.('jet', { gain: JET_AUDIO.remoteGain, pos, falloff }) ?? null,
      );
    }
    for (const [id, h] of this.remoteJets)
      if (!on.has(id)) {
        h?.stop();
        this.remoteJets.delete(id);
      }
  }

  /** Remote flamethrowers (v13 `flaming` bit): ignition + positional roar per player, moved along. */
  private remoteFlaming(players: readonly RemoteAudioPlayer[]): void {
    const on = new Set<PlayerId>();
    for (const p of players) {
      if (!p.alive || !p.flaming) continue;
      on.add(p.id);
      const muzzle = {
        x: p.pos.x,
        y: p.pos.y + eyeHeight(p.crouching ? 'crouch' : 'stand') - 0.2,
        z: p.pos.z,
      };
      if (!this.remoteFlames.has(p.id)) {
        const g = GUN_AUDIO.flamethrower;
        this.sink.play(shotSound('flamethrower'), {
          gain: g.gain,
          rate: jitter(0.04),
          pos: muzzle,
          falloff: { model: 'inverse', refM: g.refM },
        });
        this.remoteFlames.set(
          p.id,
          this.sink.loop?.('flame', {
            gain: FLAME_AUDIO.remoteGain,
            pos: muzzle,
            falloff: { model: 'inverse', refM: FLAME_AUDIO.refM },
          }) ?? null,
        );
      } else this.remoteFlames.get(p.id)?.setPos(muzzle);
    }
    for (const [id, h] of this.remoteFlames)
      if (!on.has(id)) {
        h?.stop();
        this.remoteFlames.delete(id);
      }
  }

  /** Forget all per-player state (map change, leaving). */
  reset(): void {
    this.localSteps.reset();
    this.remoteSteps.clear();
    this.reloadEdges.clear();
    this.localReloadCancel();
    for (const hs of this.remoteReloads.values()) for (const h of hs) h.cancelPending();
    this.remoteReloads.clear();
    this.localFlaming(false);
    for (const h of this.remoteFlames.values()) h?.stop();
    this.remoteFlames.clear();
    this.localJetting(false);
    for (const h of this.remoteJets.values()) h?.stop();
    this.remoteJets.clear();
  }

  private cues(weapon: WeaponId, gain: number, pos?: V3): SoundHandle[] {
    const out: SoundHandle[] = [];
    for (const c of reloadCues(weapon, WEAPONS[weapon].reloadSec)) {
      const h = this.sink.play(c.sound, {
        gain: c.gain * gain,
        rate: c.rate * jitter(0.03),
        delay: c.at,
        ...(pos ? { pos, falloff: { model: 'linear' as const, maxM: RELOAD_RANGE_M } } : {}),
      });
      if (h) out.push(h);
    }
    return out;
  }

  private emitSteps(e: StepEvents, scale: number, pos?: V3): void {
    if (e.slide) {
      // Own slides at full gain: the scrape is the slide's main feedback.
      this.sink.play('slide', {
        gain: SLIDE_AUDIO.gain,
        rate: jitter(0.05),
        ...(pos ? { pos, falloff: { model: 'linear' as const, maxM: SLIDE_AUDIO.rangeM } } : {}),
      });
    }
    if (e.land !== null) {
      this.sink.play('land', {
        gain: e.land * scale,
        rate: jitter(0.04),
        ...(pos ? { pos, falloff: { model: 'linear' as const, maxM: FOOTSTEP.landRangeM } } : {}),
      });
    }
    if (e.step) {
      const id = STEP_SOUNDS[this.stepIndex++ % STEP_SOUNDS.length]!;
      this.sink.play(id, {
        gain: e.step.gain * scale,
        rate: jitter(0.06),
        ...(pos ? { pos, falloff: { model: 'linear' as const, maxM: e.step.rangeM } } : {}),
      });
    }
  }
}
