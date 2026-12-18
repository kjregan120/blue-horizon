import * as THREE from 'three';
import type { Player } from './player';
import type { Enemy } from './enemies';
import { LockOn, type Missile } from './missiles';

const GREEN = 'rgba(130,255,170,0.92)';
const GREEN_DIM = 'rgba(130,255,170,0.45)';
const RED = 'rgba(255,110,90,0.95)';
const v = new THREE.Vector3();
const rel = new THREE.Vector3();

export interface HudState {
  player: Player;
  enemies: Enemy[];
  camera: THREE.PerspectiveCamera;
  score: number;
  wave: number;
  message: string;
  messageAlpha: number;
  firing: boolean;
  hitMarker: number;
  lockTarget: Enemy | null;
  lockProgress: number;
  locked: boolean;
  threats: Missile[];
  armor: number; // 0..100
  lives: number;
  missiles: number;
  flares: number;
  damageFlash: number;
}

/** Head-up display drawn on a 2D canvas over the 3D view. */
export class Hud {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  resize(w: number, h: number, dpr: number) {
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  clear() {
    this.ctx.clearRect(0, 0, this.w, this.h);
  }

  /** Just a centered message, for when the instruments are gone (shot down). */
  drawMessage(text: string, alpha: number) {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    if (alpha <= 0 || !text) return;
    const u = Math.min(w, h) / 400;
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = '#ffe2d8';
    ctx.shadowColor = 'rgba(60,0,0,0.8)';
    ctx.shadowBlur = 8;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.round(26 * u)}px ui-monospace, monospace`;
    ctx.fillText(text, w / 2, h / 2 - 40 * u);
    ctx.restore();
  }

  draw(s: HudState) {
    const { ctx, w, h } = this;
    const p = s.player;
    const u = Math.min(w, h) / 400; // layout unit
    const cx = w / 2;
    const cy = h / 2;
    const f = (h / 2) / Math.tan(THREE.MathUtils.degToRad(s.camera.fov / 2));

    ctx.clearRect(0, 0, w, h);
    if (s.damageFlash > 0) {
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.max(w, h) * 0.7);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(200,0,0,${Math.min(0.6, s.damageFlash)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.lineWidth = Math.max(1.5, u * 1.2);
    ctx.strokeStyle = GREEN;
    ctx.fillStyle = GREEN;
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,30,10,0.6)';
    ctx.shadowBlur = 3;

    // ---- pitch ladder (rotates with the horizon) ----
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - 120 * u, cy - 110 * u, 240 * u, 220 * u);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(p.roll);
    ctx.font = `${Math.round(9 * u)}px ui-monospace, monospace`;
    for (let deg = -80; deg <= 80; deg += 10) {
      const a = THREE.MathUtils.degToRad(deg) - p.pitch;
      if (Math.abs(a) > 0.9) continue;
      const y = -Math.tan(a) * f;
      const half = deg === 0 ? 110 * u : 38 * u;
      const gap = 14 * u;
      ctx.setLineDash(deg < 0 ? [6 * u, 4 * u] : []);
      ctx.beginPath();
      ctx.moveTo(-half, y);
      ctx.lineTo(-gap, y);
      ctx.moveTo(gap, y);
      ctx.lineTo(half, y);
      if (deg !== 0) {
        const tick = deg > 0 ? 5 * u : -5 * u;
        ctx.moveTo(-half, y);
        ctx.lineTo(-half, y + tick);
        ctx.moveTo(half, y);
        ctx.lineTo(half, y + tick);
      }
      ctx.stroke();
      if (deg !== 0) {
        ctx.textAlign = 'right';
        ctx.fillText(String(Math.abs(deg)), -half - 4 * u, y);
        ctx.textAlign = 'left';
        ctx.fillText(String(Math.abs(deg)), half + 4 * u, y);
      }
    }
    ctx.setLineDash([]);
    ctx.restore();

    // ---- gun cross ----
    ctx.beginPath();
    ctx.arc(cx, cy, 11 * u, 0, Math.PI * 2);
    ctx.moveTo(cx - 22 * u, cy);
    ctx.lineTo(cx - 11 * u, cy);
    ctx.moveTo(cx + 11 * u, cy);
    ctx.lineTo(cx + 22 * u, cy);
    ctx.moveTo(cx, cy - 22 * u);
    ctx.lineTo(cx, cy - 11 * u);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 1.6 * u, 0, Math.PI * 2);
    ctx.fill();
    if (s.hitMarker > 0) {
      ctx.save();
      ctx.strokeStyle = `rgba(255,230,150,${Math.min(1, s.hitMarker * 5)})`;
      const a = 16 * u;
      const b = 24 * u;
      ctx.beginPath();
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        ctx.moveTo(cx + sx * a, cy + sy * a);
        ctx.lineTo(cx + sx * b, cy + sy * b);
      }
      ctx.stroke();
      ctx.restore();
    }

    // ---- heading tape ----
    const tapeY = 18 * u + safeTop();
    const tapeW = 150 * u;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - tapeW / 2, tapeY - 14 * u, tapeW, 30 * u);
    ctx.clip();
    ctx.font = `${Math.round(9 * u)}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    const hd = p.compass;
    const pxPerDeg = tapeW / 60;
    ctx.beginPath();
    for (let d = Math.floor((hd - 35) / 5) * 5; d <= hd + 35; d += 5) {
      const x = cx + (d - hd) * pxPerDeg;
      const major = ((d % 10) + 10) % 10 === 0;
      ctx.moveTo(x, tapeY + 8 * u);
      ctx.lineTo(x, tapeY + (major ? 1 : 4) * u);
      if (major) {
        const n = (((d % 360) + 360) % 360) / 10;
        const label = n === 0 ? 'N' : n === 9 ? 'E' : n === 18 ? 'S' : n === 27 ? 'W' : String(n).padStart(2, '0');
        ctx.fillText(label, x, tapeY - 6 * u);
      }
    }
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(cx, tapeY + 10 * u);
    ctx.lineTo(cx - 4 * u, tapeY + 16 * u);
    ctx.lineTo(cx + 4 * u, tapeY + 16 * u);
    ctx.closePath();
    ctx.fill();

    // ---- speed and altitude boxes ----
    ctx.font = `bold ${Math.round(12 * u)}px ui-monospace, monospace`;
    const boxW = 50 * u;
    const boxH = 18 * u;
    const sx = cx - 150 * u;
    const ax = cx + 150 * u;
    ctx.textAlign = 'center';
    ctx.strokeRect(sx - boxW / 2, cy - boxH / 2, boxW, boxH);
    ctx.fillText(String(Math.round(p.speed * 1.944)), sx, cy);
    ctx.strokeRect(ax - boxW / 2, cy - boxH / 2, boxW, boxH);
    ctx.fillText(String(Math.round(p.pos.y * 3.281)), ax, cy);
    ctx.font = `${Math.round(8 * u)}px ui-monospace, monospace`;
    ctx.fillText(p.boosting ? 'KT  BOOST' : 'KT', sx, cy + 16 * u);
    ctx.fillText('FT', ax, cy + 16 * u);

    // ---- target boxes and off-screen arrows ----
    const cam = s.camera;
    for (const e of s.enemies) {
      if (!e.alive) continue;
      rel.subVectors(e.pos, cam.position);
      const dist = rel.length();
      const inFront = rel.dot(p.fwd) > 0;
      v.copy(e.pos).project(cam);
      const x = (v.x * 0.5 + 0.5) * w;
      const y = (-v.y * 0.5 + 0.5) * h;
      const close = dist < 1400;
      ctx.strokeStyle = close ? RED : GREEN;
      ctx.fillStyle = close ? RED : GREEN;
      if (inFront && x > 0 && x < w && y > 0 && y < h) {
        const r = Math.max(9 * u, Math.min(40 * u, (ENEMY_BOX * f) / dist));
        ctx.strokeRect(x - r, y - r, r * 2, r * 2);
        ctx.font = `${Math.round(8 * u)}px ui-monospace, monospace`;
        ctx.textAlign = 'left';
        ctx.fillText(`${(dist / 1000).toFixed(1)}`, x + r + 3 * u, y - r + 4 * u);
      } else {
        // Point from screen center toward the bandit.
        let dx = v.x;
        let dy = -v.y;
        if (!inFront) {
          dx = -dx;
          dy = -dy;
        }
        const ang = Math.atan2(dy * h, dx * w);
        const rx = w / 2 - 34 * u;
        // Keep clear of the status panel along the bottom edge.
        const ry = Math.sin(ang) > 0 ? h / 2 - 62 * u : h / 2 - 34 * u;
        const t = Math.min(rx / Math.abs(Math.cos(ang) || 1e-6), ry / Math.abs(Math.sin(ang) || 1e-6));
        const px = cx + Math.cos(ang) * t;
        const py = cy + Math.sin(ang) * t;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(10 * u, 0);
        ctx.lineTo(-6 * u, -7 * u);
        ctx.lineTo(-6 * u, 7 * u);
        ctx.closePath();
        ctx.globalAlpha = 0.8;
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.strokeStyle = GREEN;
    ctx.fillStyle = GREEN;

    // ---- radar (top-left) ----
    const rr = 38 * u;
    const rcx = rr + 14 * u + safeLeft();
    const rcy = rr + 14 * u + safeTop();
    ctx.save();
    ctx.fillStyle = 'rgba(0,25,15,0.35)';
    ctx.beginPath();
    ctx.arc(rcx, rcy, rr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = GREEN_DIM;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(rcx, rcy, rr / 2, 0, Math.PI * 2);
    ctx.moveTo(rcx, rcy - rr);
    ctx.lineTo(rcx, rcy + rr);
    ctx.moveTo(rcx - rr, rcy);
    ctx.lineTo(rcx + rr, rcy);
    ctx.stroke();
    const range = 5000;
    const sh = Math.sin(p.heading);
    const ch = Math.cos(p.heading);
    for (const e of s.enemies) {
      if (!e.alive) continue;
      const dx = e.pos.x - p.pos.x;
      const dz = e.pos.z - p.pos.z;
      // Rotate into the jet's frame: forward = up on the radar.
      const lx = dx * ch - dz * sh;
      const lz = dx * sh + dz * ch;
      let rx = lx / range;
      let ry = lz / range;
      const len = Math.hypot(rx, ry);
      if (len > 1) {
        rx /= len;
        ry /= len;
      }
      ctx.fillStyle = Math.hypot(dx, dz) < 1400 ? RED : GREEN;
      ctx.fillRect(rcx + rx * rr - 2 * u, rcy + ry * rr - 2 * u, 4 * u, 4 * u);
    }
    ctx.fillStyle = GREEN;
    ctx.beginPath();
    ctx.moveTo(rcx, rcy - 4 * u);
    ctx.lineTo(rcx - 3 * u, rcy + 3 * u);
    ctx.lineTo(rcx + 3 * u, rcy + 3 * u);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // ---- score / wave (top-right) ----
    ctx.textAlign = 'right';
    ctx.font = `bold ${Math.round(13 * u)}px ui-monospace, monospace`;
    const tx = w - 14 * u - safeRight();
    ctx.fillText(String(s.score).padStart(6, '0'), tx, 20 * u + safeTop());
    ctx.font = `${Math.round(9 * u)}px ui-monospace, monospace`;
    let bandits = 0;
    for (const e of s.enemies) if (e.alive) bandits++;
    ctx.fillText(`WAVE ${s.wave}  ·  BANDITS ${bandits}`, tx, 36 * u + safeTop());

    // ---- lock-on diamond ----
    if (s.lockTarget) {
      v.copy(s.lockTarget.pos).project(cam);
      const x = (v.x * 0.5 + 0.5) * w;
      const y = (-v.y * 0.5 + 0.5) * h;
      const r = s.locked ? 20 * u : (20 + (1 - s.lockProgress) * 40) * u;
      ctx.save();
      ctx.strokeStyle = s.locked ? RED : 'rgba(255,220,120,0.95)';
      ctx.lineWidth = Math.max(2, u * 1.8);
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      ctx.closePath();
      ctx.stroke();
      if (s.locked) {
        ctx.fillStyle = RED;
        ctx.font = `bold ${Math.round(10 * u)}px ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.fillText('LOCK', x, y + r + 10 * u);
      }
      ctx.restore();
    }
    // Lock circle: where a bandit must sit to start a lock.
    ctx.save();
    ctx.strokeStyle = GREEN_DIM;
    ctx.setLineDash([3 * u, 5 * u]);
    ctx.beginPath();
    ctx.arc(cx, cy, Math.tan(LockOn.CONE) * f, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // ---- inbound missiles ----
    for (const m of s.threats) {
      rel.subVectors(m.pos, cam.position);
      const inFront = rel.dot(p.fwd) > 0;
      v.copy(m.pos).project(cam);
      const x = (v.x * 0.5 + 0.5) * w;
      const y = (-v.y * 0.5 + 0.5) * h;
      ctx.save();
      ctx.strokeStyle = RED;
      ctx.fillStyle = RED;
      if (inFront && x > 0 && x < w && y > 0 && y < h) {
        ctx.beginPath();
        ctx.arc(x, y, 12 * u, 0, Math.PI * 2);
        ctx.moveTo(x - 6 * u, y - 6 * u);
        ctx.lineTo(x + 6 * u, y + 6 * u);
        ctx.moveTo(x + 6 * u, y - 6 * u);
        ctx.lineTo(x - 6 * u, y + 6 * u);
        ctx.stroke();
      } else {
        let dx = v.x;
        let dy = -v.y;
        if (!inFront) {
          dx = -dx;
          dy = -dy;
        }
        const ang = Math.atan2(dy * h, dx * w);
        const ring = 70 * u;
        ctx.translate(cx + Math.cos(ang) * ring, cy + Math.sin(ang) * ring);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(16 * u, 0);
        ctx.lineTo(-4 * u, -10 * u);
        ctx.lineTo(-4 * u, 10 * u);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // ---- status panel (bottom-center, between the thumbs) ----
    {
      const py = h - 22 * u;
      const barW = 90 * u;
      const barH = 7 * u;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = `${Math.round(8 * u)}px ui-monospace, monospace`;
      ctx.fillStyle = GREEN;
      ctx.fillText(`MSL ${s.missiles}   FLR ${s.flares}   ${'▲'.repeat(Math.max(0, s.lives))}`, cx, py - 13 * u);
      ctx.strokeStyle = GREEN_DIM;
      ctx.strokeRect(cx - barW / 2, py - barH / 2, barW, barH);
      const a = Math.max(0, s.armor) / 100;
      ctx.fillStyle = a > 0.5 ? GREEN : a > 0.25 ? 'rgba(255,210,90,0.95)' : RED;
      ctx.fillRect(cx - barW / 2 + 1, py - barH / 2 + 1, (barW - 2) * a, barH - 2);
      ctx.restore();
    }

    // ---- warnings and messages ----
    if (s.threats.length) {
      const close = s.threats.some((m) => m.inWindow);
      const blink = Math.floor(performance.now() / (close ? 90 : 180)) % 2 === 0;
      if (blink || close) {
        ctx.fillStyle = close ? (blink ? '#ffffff' : RED) : RED;
        ctx.textAlign = 'center';
        ctx.font = `bold ${Math.round((close ? 22 : 16) * u)}px ui-monospace, monospace`;
        ctx.fillText(close ? '◀ BREAK ▶' : 'MISSILE', cx, cy + 82 * u);
      }
    }
    ctx.textAlign = 'center';
    if (p.lowAlt && Math.floor(performance.now() / 250) % 2 === 0) {
      ctx.fillStyle = RED;
      ctx.font = `bold ${Math.round(16 * u)}px ui-monospace, monospace`;
      ctx.fillText('PULL UP', cx, cy + 60 * u);
    }
    if (s.messageAlpha > 0 && s.message) {
      ctx.globalAlpha = Math.min(1, s.messageAlpha);
      ctx.fillStyle = '#eaffef';
      ctx.font = `bold ${Math.round(20 * u)}px ui-monospace, monospace`;
      ctx.fillText(s.message, cx, cy - 70 * u);
      ctx.globalAlpha = 1;
    }
  }
}

const ENEMY_BOX = 16;

let safe = { t: 0, r: 0, l: 0 };
export function readSafeArea() {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left)';
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  safe = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, l: parseFloat(cs.paddingLeft) || 0 };
  probe.remove();
}
const safeTop = () => safe.t;
const safeRight = () => safe.r;
const safeLeft = () => safe.l;
