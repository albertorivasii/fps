// The HUD radar's canvas (doc 11): a small 2D canvas, redrawn only when something on it changed.
// The math lives in radar.ts (tested); this file just paints.
import { RADAR, TDM } from '@game/shared';
import { anyPingActive, pingAlpha, worldToRadar } from './radar';
import type { RadarFrame, RadarPoint } from './radar';

/** Backing-store size in px (CSS scales it to the --radar size; 2x for sharp HiDPI). */
const SIZE = 320;
const C = SIZE / 2;
/** Disc radius in backing px, leaving room for the border. */
const R = C - 6;
const DOT_R = 9;
const MATE_R = 7;

export class RadarView {
  readonly el: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D | null;
  private readonly pt: RadarPoint = { x: 0, y: 0, clamped: false };
  private lastYaw = NaN;
  private lastX = NaN;
  private lastZ = NaN;
  private lastFov = NaN;
  private hadPings = true;

  constructor() {
    this.el = document.createElement('canvas');
    this.el.className = 'radar';
    this.el.width = this.el.height = SIZE;
    this.g = this.el.getContext('2d');
  }

  draw(f: RadarFrame): void {
    const g = this.g;
    if (!g) return;
    // Teammates (v14 TDM) move every frame, so a radar showing any is always redrawn.
    const live = anyPingActive(f.pings, f.now) || (f.mates?.length ?? 0) > 0;
    // Nothing moved and no dots to fade: the last picture is still right.
    if (
      !live &&
      !this.hadPings &&
      f.yaw === this.lastYaw &&
      f.x === this.lastX &&
      f.z === this.lastZ &&
      f.hfovDeg === this.lastFov
    )
      return;
    this.lastYaw = f.yaw;
    this.lastX = f.x;
    this.lastZ = f.z;
    this.lastFov = f.hfovDeg;
    this.hadPings = live;

    g.clearRect(0, 0, SIZE, SIZE);
    // Disc + range rings.
    g.globalAlpha = 1;
    g.beginPath();
    g.arc(C, C, R, 0, Math.PI * 2);
    g.fillStyle = 'rgba(10, 16, 22, 0.55)';
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(185, 198, 211, 0.55)';
    g.stroke();
    g.lineWidth = 1.5;
    g.strokeStyle = 'rgba(185, 198, 211, 0.18)';
    g.beginPath();
    g.arc(C, C, R / 2, 0, Math.PI * 2);
    g.moveTo(C - R, C);
    g.lineTo(C + R, C);
    g.moveTo(C, C - R);
    g.lineTo(C, C + R);
    g.stroke();

    // View cone, pointing up.
    const half = (Math.min(Math.max(f.hfovDeg, 10), 170) * Math.PI) / 360;
    g.beginPath();
    g.moveTo(C, C);
    g.arc(C, C, R, -Math.PI / 2 - half, -Math.PI / 2 + half);
    g.closePath();
    g.fillStyle = 'rgba(232, 238, 244, 0.10)';
    g.fill();

    // Teammates (v14 TDM): always shown, a smaller blue dot.
    const pt = this.pt;
    for (const m of f.mates ?? []) {
      worldToRadar(m.x - f.x, m.z - f.z, f.yaw, RADAR.rangeM, pt);
      const r = MATE_R * (pt.clamped ? 0.8 : 1);
      const k = pt.clamped ? R - r : R;
      g.beginPath();
      g.arc(C + pt.x * k, C + pt.y * k, r, 0, Math.PI * 2);
      g.fillStyle = TDM.colors.blue;
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = 'rgba(235, 245, 255, 0.85)';
      g.stroke();
    }

    // Firing enemies.
    for (const p of f.pings) {
      const a = pingAlpha(f.now - p.at);
      if (a <= 0) continue;
      worldToRadar(p.x - f.x, p.z - f.z, f.yaw, RADAR.rangeM, pt);
      // Pinned dots sit just inside the rim so they're fully visible.
      const k = pt.clamped ? R - DOT_R : R;
      g.globalAlpha = a;
      g.beginPath();
      g.arc(C + pt.x * k, C + pt.y * k, pt.clamped ? DOT_R * 0.8 : DOT_R, 0, Math.PI * 2);
      g.fillStyle = '#ff3b30';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = 'rgba(0, 0, 0, 0.7)';
      g.stroke();
    }
    g.globalAlpha = 1;

    // You: a white arrow at the centre.
    g.beginPath();
    g.moveTo(C, C - 12);
    g.lineTo(C + 8, C + 9);
    g.lineTo(C, C + 4);
    g.lineTo(C - 8, C + 9);
    g.closePath();
    g.fillStyle = '#f2f2f2';
    g.fill();
  }
}
