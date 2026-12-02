// Frame-rate meter: averages over a short window so the number is readable.

export class FpsCounter {
  fps = 0;
  /** Average frame time in ms over the last window. */
  frameMs = 0;
  private frames = 0;
  private acc = 0;

  constructor(private readonly windowSec = 0.5) {}

  /** Call once per rendered frame with that frame's duration in seconds. Returns true when the values update. */
  tick(dt: number): boolean {
    this.frames++;
    this.acc += dt;
    if (this.acc < this.windowSec) return false;
    this.fps = this.frames / this.acc;
    this.frameMs = (this.acc / this.frames) * 1000;
    this.frames = 0;
    this.acc = 0;
    return true;
  }
}
