import * as THREE from 'three';
import type { Player } from './player';
import { ENEMY_RADIUS, TYPES, type Enemy } from './enemies';
import type { Missile } from './missiles';
import { Approach, Refuel } from './ops';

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
  /** Top-right line under the score, e.g. "LEG 1 · WAVE 2/3". */
  status: string;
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
  fuel: number; // 0..100
  lockCone: number; // radians
  /** Boss health 0..1, or null when there is no boss. */
  bossHealth: number | null;
  /** Boost speed lines, 0..1. */
  rush: number;
  /** White flash from a close explosion, 0..1. */
  glare: number;
  popups: Popup[];
}

/** Points floating up from where they were earned. */
export interface Popup {
  pos: THREE.Vector3;
  text: string;
  age: number;
}
export const POPUP_LIFE = 1.4;

export interface RefuelHud {
  camera: THREE.PerspectiveCamera;
  refuel: Refuel;
  drogue: THREE.Vector3;
  fuel: number;
  score: number;
  message: string;
  messageAlpha: number;
}

export interface LandingHud {
  camera: THREE.PerspectiveCamera;
  approach: Approach;
  player: Player;
  score: number;
  message: string;
  messageAlpha: number;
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

  private focal(camera: THREE.PerspectiveCamera) {
    return (this.h / 2) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  }

  private toScreen(p: THREE.Vector3, camera: THREE.PerspectiveCamera) {
    v.copy(p).project(camera);
    return { x: (v.x * 0.5 + 0.5) * this.w, y: (-v.y * 0.5 + 0.5) * this.h, front: v.z < 1 };
  }

  private corner(score: number, u: number) {
    const { ctx, w } = this;
    ctx.fillStyle = GREEN;
    ctx.textAlign = 'right';
    ctx.font = `bold ${Math.round(13 * u)}px ui-monospace, monospace`;
    ctx.fillText(String(score).padStart(6, '0'), w - 14 * u - safeRight(), 20 * u + safeTop());
  }

  private banner(text: string, alpha: number, u: number) {
    if (alpha <= 0 || !text) return;
    const { ctx, w, h } = this;
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = '#eaffef';
    ctx.textAlign = 'center';
    ctx.font = `bold ${Math.round(20 * u)}px ui-monospace, monospace`;
    ctx.fillText(text, w / 2, h / 2 - 70 * u);
    ctx.restore();
  }

  private begin() {
    const { ctx, w, h } = this;
    const u = Math.min(w, h) / 400;
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = Math.max(1.5, u * 1.2);
    ctx.strokeStyle = GREEN;
    ctx.fillStyle = GREEN;
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,30,10,0.6)';
    ctx.shadowBlur = 3;
    return u;
  }

  /** Streaks racing outward at the edges of the view. */
  private speedLines(amount: number) {
    const { ctx, w, h } = this;
    const R = Math.hypot(w, h) / 2;
    const t = performance.now() / 1000;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 26; i++) {
      const phase = (t * 1.9 + i * 0.618) % 1;
      const a = i * 2.399 + Math.floor(t * 1.9 + i * 0.618) * 1.7;
      const r0 = R * (0.5 + phase * 0.55);
      const r1 = r0 + R * 0.13 * (0.4 + phase);
      ctx.strokeStyle = `rgba(235,246,255,${0.4 * amount * phase})`;
      ctx.beginPath();
      ctx.moveTo(w / 2 + Math.cos(a) * r0, h / 2 + Math.sin(a) * r0);
      ctx.lineTo(w / 2 + Math.cos(a) * r1, h / 2 + Math.sin(a) * r1);
      ctx.stroke();
    }
  }

  /** Air-to-air refueling: line the basket up in the ring and hold it there. */
  drawRefuel(s: RefuelHud) {
    const { ctx, w, h } = this;
    const u = this.begin();
    const cx = w / 2;
    const cy = h / 2;
    const f = this.focal(s.camera);
    const r = s.refuel;
    const aligned = r.miss < Refuel.TOL;

    // Contact ring: its size is the tolerance at the current range.
    const ring = THREE.MathUtils.clamp((Refuel.TOL * f) / Math.max(r.oz, 1), 16 * u, 120 * u);
    ctx.save();
    ctx.strokeStyle = r.contact ? GREEN : aligned ? GREEN : GREEN_DIM;
    ctx.lineWidth = Math.max(2, u * (r.contact ? 3 : 1.6));
    ctx.beginPath();
    ctx.arc(cx, cy, ring, 0, Math.PI * 2);
    for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      ctx.moveTo(cx + Math.cos(a) * (ring + 4 * u), cy + Math.sin(a) * (ring + 4 * u));
      ctx.lineTo(cx + Math.cos(a) * (ring + 14 * u), cy + Math.sin(a) * (ring + 14 * u));
    }
    ctx.stroke();
    ctx.restore();

    // Basket marker.
    const d = this.toScreen(s.drogue, s.camera);
    ctx.save();
    ctx.strokeStyle = aligned ? GREEN : AMBER;
    ctx.fillStyle = aligned ? GREEN : AMBER;
    if (d.front && d.x > 0 && d.x < w && d.y > 0 && d.y < h) {
      const m = 9 * u;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y - m);
      ctx.lineTo(d.x + m, d.y);
      ctx.lineTo(d.x, d.y + m);
      ctx.lineTo(d.x - m, d.y);
      ctx.closePath();
      ctx.stroke();
      if (!aligned) {
        // Arrow from the ring toward the basket: steer that way.
        const ang = Math.atan2(d.y - cy, d.x - cx);
        const a0 = ring + 20 * u;
        ctx.translate(cx + Math.cos(ang) * a0, cy + Math.sin(ang) * a0);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(12 * u, 0);
        ctx.lineTo(-2 * u, -8 * u);
        ctx.lineTo(-2 * u, 8 * u);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();

    // Readouts.
    ctx.textAlign = 'center';
    ctx.font = `${Math.round(10 * u)}px ui-monospace, monospace`;
    ctx.fillText(`RANGE ${Math.round(r.oz)} m`, cx, cy + Math.max(ring, 30 * u) + 26 * u);
    ctx.font = `bold ${Math.round(12 * u)}px ui-monospace, monospace`;
    ctx.fillText(`TANKER  ·  ${Math.max(0, Math.ceil(r.timeLeft))}s`, cx, 20 * u + safeTop());
    const blink = Math.floor(performance.now() / 300) % 2 === 0;
    ctx.font = `bold ${Math.round(14 * u)}px ui-monospace, monospace`;
    if (r.contact) {
      if (blink) ctx.fillText('CONTACT · HOLD STEADY', cx, cy + 82 * u);
    } else if (r.oz <= 13) {
      ctx.fillStyle = AMBER;
      ctx.fillText('LINE UP THE BASKET', cx, cy + 82 * u);
    } else {
      ctx.font = `${Math.round(10 * u)}px ui-monospace, monospace`;
      ctx.fillText('STEER THE BASKET INTO THE RING  ·  BOOST TO CLOSE FASTER', cx, cy + 82 * u);
    }

    const barW = 140 * u;
    const py = h - 30 * u;
    ctx.strokeStyle = GREEN_DIM;
    ctx.strokeRect(cx - barW / 2, py, barW, 9 * u);
    const fr = THREE.MathUtils.clamp(s.fuel / 100, 0, 1);
    ctx.fillStyle = fr > 0.5 ? GREEN : fr > 0.25 ? AMBER : RED;
    ctx.fillRect(cx - barW / 2 + 1, py + 1, (barW - 2) * fr, 9 * u - 2);
    ctx.fillStyle = GREEN;
    ctx.font = `${Math.round(9 * u)}px ui-monospace, monospace`;
    ctx.fillText(`FUEL ${Math.round(s.fuel)}%`, cx, py - 8 * u);

    this.corner(s.score, u);
    this.banner(s.message, s.messageAlpha, u);
  }

  /** Carrier approach: glide-path gates, a glide-slope ball and a line-up bar. */
  drawLanding(s: LandingHud) {
    const { ctx, w, h } = this;
    const u = this.begin();
    const cx = w / 2;
    const cy = h / 2;
    const a = s.approach;
    const cam = s.camera;

    // Gates along the ideal glide path.
    const fA = new THREE.Vector3();
    const rA = new THREE.Vector3();
    a.axes(fA, rA);
    if (a.outcome === 'flying') {
      for (let k = 0; k < 6; k++) {
        const dk = a.d - 90 - 110 * k;
        if (dk < -10) break;
        a.pathPoint(dk, rel);
        const pts: { x: number; y: number }[] = [];
        let ok = true;
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const q = this.toScreen(v.copy(rel).addScaledVector(rA, sx * 9).add(new THREE.Vector3(0, sy * 5, 0)), cam);
          if (!q.front) ok = false;
          pts.push(q);
        }
        if (!ok) continue;
        ctx.save();
        ctx.strokeStyle = k === 0 ? GREEN : GREEN_DIM;
        ctx.globalAlpha = 1 - k * 0.13;
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
    }

    // Flight path marker.
    ctx.beginPath();
    ctx.arc(cx, cy, 6 * u, 0, Math.PI * 2);
    ctx.moveTo(cx - 18 * u, cy);
    ctx.lineTo(cx - 6 * u, cy);
    ctx.moveTo(cx + 6 * u, cy);
    ctx.lineTo(cx + 18 * u, cy);
    ctx.moveTo(cx, cy - 6 * u);
    ctx.lineTo(cx, cy - 13 * u);
    ctx.stroke();

    // Glide-slope ball (right of centre): ball above the line = high.
    const err = a.h - Approach.glide(a.d);
    const gx = cx + 120 * u;
    const span = 50 * u;
    ctx.strokeStyle = GREEN_DIM;
    ctx.beginPath();
    ctx.moveTo(gx, cy - span);
    ctx.lineTo(gx, cy + span);
    for (const t of [-1, -0.5, 0.5, 1]) {
      ctx.moveTo(gx - 4 * u, cy + t * span);
      ctx.lineTo(gx + 4 * u, cy + t * span);
    }
    ctx.stroke();
    ctx.strokeStyle = GREEN;
    ctx.beginPath();
    ctx.moveTo(gx - 14 * u, cy);
    ctx.lineTo(gx + 14 * u, cy);
    ctx.stroke();
    const gb = THREE.MathUtils.clamp(err / 20, -1, 1);
    ctx.fillStyle = Math.abs(err) < 4 ? GREEN : Math.abs(err) < 10 ? AMBER : RED;
    ctx.beginPath();
    ctx.arc(gx, cy - gb * span, 6 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = GREEN;
    ctx.font = `${Math.round(8 * u)}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.fillText('GLIDE', gx, cy + span + 10 * u);

    // Line-up bar (below centre): marker right of centre = you're right of the deck.
    const ly = cy + 72 * u;
    const lw = 70 * u;
    ctx.strokeStyle = GREEN_DIM;
    ctx.beginPath();
    ctx.moveTo(cx - lw, ly);
    ctx.lineTo(cx + lw, ly);
    ctx.moveTo(cx, ly - 8 * u);
    ctx.lineTo(cx, ly + 8 * u);
    ctx.stroke();
    const lb = THREE.MathUtils.clamp(a.lat / 30, -1, 1);
    ctx.fillStyle = Math.abs(a.lat) < 4 ? GREEN : Math.abs(a.lat) < 12 ? AMBER : RED;
    ctx.beginPath();
    ctx.moveTo(cx + lb * lw, ly - 7 * u);
    ctx.lineTo(cx + lb * lw + 6 * u, ly + 5 * u);
    ctx.lineTo(cx + lb * lw - 6 * u, ly + 5 * u);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = GREEN;
    ctx.fillText('LINE-UP', cx, ly + 16 * u);

    // Readouts left: distance; right: sink and height.
    ctx.font = `bold ${Math.round(11 * u)}px ui-monospace, monospace`;
    ctx.textAlign = 'left';
    const lx = 16 * u + safeLeft();
    ctx.fillText(`DIST ${Math.max(0, Math.round(a.d))} m`, lx, 22 * u + safeTop());
    ctx.fillText(`SINK ${(-a.vH).toFixed(1)} m/s`, lx, 38 * u + safeTop());
    ctx.fillText(`ALT  ${Math.max(0, Math.round(a.h * 3.281))} ft`, lx, 54 * u + safeTop());

    if (a.outcome === 'flying') {
      const cues: string[] = [];
      if (err > 6) cues.push('HIGH');
      else if (err < -6) cues.push('LOW');
      if (a.lat > 5) cues.push('STEER LEFT');
      else if (a.lat < -5) cues.push('STEER RIGHT');
      ctx.textAlign = 'center';
      ctx.font = `bold ${Math.round(12 * u)}px ui-monospace, monospace`;
      ctx.fillStyle = cues.length ? AMBER : GREEN;
      ctx.fillText(cues.length ? cues.join('  ·  ') : 'ON GLIDE · ON CENTRE', cx, cy + 100 * u);
    }

    this.corner(s.score, u);
    this.banner(s.message, s.messageAlpha, u);
  }

  draw(s: HudState) {
    const { ctx, w, h } = this;
    const p = s.player;
    const u = Math.min(w, h) / 400; // layout unit
    const cx = w / 2;
    const cy = h / 2;
    const f = (h / 2) / Math.tan(THREE.MathUtils.degToRad(s.camera.fov / 2));

    ctx.clearRect(0, 0, w, h);
    if (s.glare > 0) {
      ctx.fillStyle = `rgba(255,240,215,${Math.min(0.35, s.glare)})`;
      ctx.fillRect(0, 0, w, h);
    }
    if (s.rush > 0.02) this.speedLines(s.rush);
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
      const col = e.boss ? AMBER : close ? RED : GREEN;
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      if (inFront && x > 0 && x < w && y > 0 && y < h) {
        const r = Math.max(9 * u, Math.min((e.boss ? 90 : 40) * u, ((e.boss ? e.radius : (ENEMY_BOX * e.radius) / ENEMY_RADIUS) * f) / dist));
        ctx.strokeRect(x - r, y - r, r * 2, r * 2);
        ctx.font = `${Math.round(8 * u)}px ui-monospace, monospace`;
        ctx.textAlign = 'left';
        ctx.fillText(`${e.boss ? 'TGT ' : TYPES[e.kind].tag && `${TYPES[e.kind].tag} `}${(dist / 1000).toFixed(1)}`, x + r + 3 * u, y - r + 4 * u);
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
      ctx.fillStyle = e.boss ? AMBER : Math.hypot(dx, dz) < 1400 ? RED : GREEN;
      const ds = e.boss ? 7 : 4;
      ctx.fillRect(rcx + rx * rr - (ds / 2) * u, rcy + ry * rr - (ds / 2) * u, ds * u, ds * u);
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
    ctx.fillText(s.status, tx, 36 * u + safeTop());
    if (s.bossHealth !== null) {
      const bw = 90 * u;
      const by = 48 * u + safeTop();
      ctx.save();
      ctx.strokeStyle = AMBER;
      ctx.fillStyle = AMBER;
      ctx.strokeRect(tx - bw, by, bw, 6 * u);
      ctx.fillRect(tx - bw + 1, by + 1, (bw - 2) * Math.max(0, s.bossHealth), 6 * u - 2);
      ctx.restore();
    }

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
    ctx.arc(cx, cy, Math.tan(s.lockCone) * f, 0, Math.PI * 2);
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
      const py = h - 26 * u;
      const barW = 90 * u;
      const barH = 7 * u;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = `${Math.round(8 * u)}px ui-monospace, monospace`;
      ctx.fillStyle = GREEN;
      ctx.fillText(`MSL ${s.missiles}   FLR ${s.flares}   ${'▲'.repeat(Math.max(0, s.lives))}`, cx, py - 13 * u);
      const bar = (y: number, label: string, frac: number) => {
        ctx.strokeStyle = GREEN_DIM;
        ctx.strokeRect(cx - barW / 2, y - barH / 2, barW, barH);
        const a = THREE.MathUtils.clamp(frac, 0, 1);
        ctx.fillStyle = a > 0.5 ? GREEN : a > 0.25 ? AMBER : RED;
        ctx.fillRect(cx - barW / 2 + 1, y - barH / 2 + 1, (barW - 2) * a, barH - 2);
        ctx.fillStyle = GREEN;
        ctx.textAlign = 'right';
        ctx.fillText(label, cx - barW / 2 - 4 * u, y);
      };
      bar(py - 1 * u, 'ARM', s.armor / 100);
      bar(py + 10 * u, 'FUEL', s.fuel / 100);
      if (s.fuel < 25 && Math.floor(performance.now() / 300) % 2 === 0) {
        ctx.fillStyle = RED;
        ctx.textAlign = 'center';
        ctx.font = `bold ${Math.round(11 * u)}px ui-monospace, monospace`;
        ctx.fillText(s.fuel <= 0 ? 'FLAMEOUT' : 'LOW FUEL', cx, py - 26 * u);
      }
      ctx.restore();
    }

    // ---- points earned ----
    ctx.textAlign = 'center';
    for (const pop of s.popups) {
      const at = this.toScreen(pop.pos, s.camera);
      if (!at.front) continue;
      const k = pop.age / POPUP_LIFE;
      ctx.globalAlpha = Math.min(1, 2 * (1 - k));
      ctx.fillStyle = '#ffe9a8';
      ctx.font = `bold ${Math.round((15 + 7 * Math.max(0, 1 - pop.age * 6)) * u)}px ui-monospace, monospace`;
      ctx.fillText(pop.text, at.x, at.y - (18 + 34 * k) * u);
    }
    ctx.globalAlpha = 1;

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
const AMBER = 'rgba(255,200,90,0.95)';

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
