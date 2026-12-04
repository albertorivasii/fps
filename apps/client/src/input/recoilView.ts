// Shows weapon recoil on the camera. The sim adds `recoilPitch`/`recoilYaw` to every shot's aim
// (`aimAngles`), so the camera must add the same offset or the crosshair and sights stop pointing
// where the bullets go. DOM-free, so it is unit-testable in Node.
import { LOOK, viewRecoil } from '@game/shared';
import type { PlayerState } from '@game/shared';

const MAX_PITCH = (LOOK.maxPitchDeg * Math.PI) / 180;

/** The part of `InputState` this needs. */
export interface LookInput {
  readonly yaw: number;
  readonly pitch: number;
  setLook(yaw: number, pitch: number): void;
}

export class RecoilView {
  private prev = { yaw: 0, pitch: 0 };
  private cur = { yaw: 0, pitch: 0 };

  /** Spawn or teleport: no recoil on screen. */
  reset(): void {
    this.prev = { yaw: 0, pitch: 0 };
    this.cur = { yaw: 0, pitch: 0 };
  }

  /**
   * Call once after each newly simulated input (never for reconciliation replays). When the sim
   * settles recoil the player pulled down against (`recoilFold`), that amount moves from the recoil
   * offset into the look pitch, so the view stays where the player held it.
   */
  step(state: PlayerState, input: LookInput): void {
    this.prev = this.cur;
    this.cur = viewRecoil(state);
    const fold = state.weapon.recoilFold;
    if (fold !== 0) {
      const before = input.pitch;
      input.setLook(input.yaw, before + fold);
      this.prev = { yaw: this.prev.yaw, pitch: this.prev.pitch - (input.pitch - before) };
    }
  }

  /** Camera angles: look input + recoil, `alpha` (0..1) of the way from the last step to this one. */
  view(input: LookInput, alpha: number): { yaw: number; pitch: number } {
    const a = Math.min(Math.max(alpha, 0), 1);
    const pitch = input.pitch + this.prev.pitch + (this.cur.pitch - this.prev.pitch) * a;
    return {
      yaw: input.yaw + this.prev.yaw + (this.cur.yaw - this.prev.yaw) * a,
      pitch: Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch)),
    };
  }
}
