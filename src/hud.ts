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
const ahead = new THREE.Vector3();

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
  /** How far the view leans (the jet's roll, or less when the mouse flies). */
  roll: number;
  /** The point the guns are laid on: the sights go there, wherever the camera is. */
  sight: THREE.Vector3;
  /** Where the mouse points, or null when it isn't steering. */
  aim: THREE.Vector3 | null;
  /** Someone to guard, and where they're going next. */
  ward: Ward | null;
  orders: Orders | null;
  /** Teammates in sight; empty in solo play. */
  mates: Mate[];
}

export interface Ward {
  name: string;
  /** After the name in the sky: whether his magic is ready. */
  tag: string;
  pos: THREE.Vector3;
  /** 1 = fine, 0 = they've had enough. */
  cheer: number;
  /** Being shot at. */
  chased: boolean;
  stop: THREE.Vector3 | null;
  stopName: string;
  /** What to do about it, always in view. */
  orders: string;
}

/** Big orders across the top of the view. */
export interface Orders {
  title: string;
  text: string;
  alpha: number;
}

/** A teammate in the air. */
export interface Mate {
  name: string;
  color: string;
  pos: THREE.Vector3;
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

  /**
   * Where the rear-view window sits, in CSS pixels from the top left: under
   * the heading tape, like a mirror on the canopy bow. `open` (0..1) slides it
   * down from the top edge of the box.
   */
  mirrorRect(open: number) {
    const u = Math.min(this.w, this.h) / 400;
    const mw = Math.min(200 * u, this.w * 0.5);
    const mh = mw / 2.6;
    return { x: this.w / 2 - mw / 2, y: 40 * u + safeTop(), w: mw, h: Math.max(1, Math.round(mh * open)), full: mh };
  }

  /** A frame and label round the rear-view window. */
  drawMirror(open: number) {
    if (open <= 0) return;
    const { ctx } = this;
    const r = this.mirrorRect(open);
    const u = Math.min(this.w, this.h) / 400;
    ctx.clearRect(r.x, r.y, r.w, r.h); // keep the pitch ladder off the glass
    ctx.save();
    ctx.strokeStyle = GREEN;
    ctx.lineWidth = Math.max(1, 1.5 * u);
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    if (open > 0.9) {
      ctx.fillStyle = GREEN;
      ctx.textAlign = 'left';
      ctx.font = `bold ${Math.round(8 * u)}px ui-monospace, monospace`;
      ctx.fillText('SIX', r.x + 4 * u, r.y + 10 * u);
    }
    ctx.restore();
  }

  /** Out of the fight: whom we're watching, and how the mission goes. */
  drawWatch(s: { name: string; color: string; status: string; score: number; hint: string; message: string; messageAlpha: number }) {
    const u = this.begin();
    const { ctx, w, h } = this;
    this.corner(s.score, u);
    ctx.font = `${Math.round(10 * u)}px ui-monospace, monospace`;
    ctx.fillText(s.status, w - 14 * u - safeRight(), 36 * u + safeTop());
    ctx.textAlign = 'center';
    ctx.font = `bold ${Math.round(15 * u)}px ui-monospace, monospace`;
    ctx.fillStyle = s.color;
    ctx.fillText(s.name, w / 2, h - 44 * u);
    ctx.fillStyle = '#d5ecff';
    ctx.font = `${Math.round(10 * u)}px ui-monospace, monospace`;
    ctx.fillText(s.hint, w / 2, h - 26 * u);
    this.banner(s.message, s.messageAlpha, u);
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

    const fA = new THREE.Vector3();
    const rA = new THREE.Vector3();
    a.axes(fA, rA);
    const flying = a.outcome === 'flying';
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 160);
    const font = (px: number) => `bold ${Math.round(px * u)}px ui-monospace, monospace`;
    /** Corners of a shape on screen, or null if any is behind you. */
    const outline = (corners: THREE.Vector3[]) => {
      const pts = corners.map((c) => this.toScreen(c, cam));
      if (pts.some((p) => !p.front)) return null;
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      return pts;
    };

    const gates = Approach.GATES;
    const last = a.gate >= gates.length;
    const goal = last ? 10 : gates[a.gate];
    const miss = a.missAt(goal);
    const [gw, gh] = last ? [14, 5] : Approach.gateSize(goal);
    const onTrack = Math.abs(miss.x) < gw * 0.9 && Math.abs(miss.y) < gh * 0.9;

    if (flying) {
      // Landing zone: a bright patch painted on the deck.
      const spot = (d: number, side: number) =>
        new THREE.Vector3().copy(a.wires).addScaledVector(fA, -d).addScaledVector(rA, side).add(new THREE.Vector3(0, 0.3, 0));
      const near = Math.min(54, a.d - 8);
      if (near > -36) {
        const zone = outline([spot(near, -14), spot(near, 14), spot(-38, 14), spot(-38, -14)]);
        if (zone) {
          ctx.save();
          ctx.globalAlpha = 0.25 + 0.3 * pulse;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.lineWidth = 2.5 * u;
          ctx.stroke();
          if (a.d < 330) {
            const top = Math.min(...zone.map((p) => p.y));
            const x = (zone[0].x + zone[1].x) / 2;
            ctx.font = font(13);
            ctx.textAlign = 'center';
            ctx.fillText('LAND HERE', x, top - 30 * u);
            ctx.beginPath();
            ctx.moveTo(x - 8 * u, top - 20 * u);
            ctx.lineTo(x + 8 * u, top - 20 * u);
            ctx.lineTo(x, top - 7 * u);
            ctx.fill();
          }
          ctx.restore();
        }
      }

      // The boxes: the next one is bold, green if you're on course for it.
      for (let i = Math.min(gates.length, a.gate + 4) - 1; i >= a.gate; i--) {
        const [hw, hh] = Approach.gateSize(gates[i]);
        a.pathPoint(gates[i], rel);
        const at = rel.clone();
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) =>
          at.clone().addScaledVector(rA, sx * hw).add(new THREE.Vector3(0, sy * hh, 0)));
        if (!outline(corners)) continue;
        ctx.save();
        if (i === a.gate) {
          ctx.strokeStyle = ctx.fillStyle = onTrack ? GREEN : AMBER;
          ctx.lineWidth = 4 * u;
          ctx.globalAlpha = 0.13;
          ctx.fill();
        } else ctx.lineWidth = 1.5 * u;
        ctx.globalAlpha = i === a.gate ? 1 : 0.5 - (i - a.gate) * 0.1;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Where the jet is really going (not where the nose points).
    rel.copy(cam.position).addScaledVector(fA, 400).addScaledVector(rA, (a.vLat / Math.max(a.speed, 1)) * 400);
    rel.y += (a.vH / Math.max(a.speed, 1)) * 400;
    const m = this.toScreen(rel, cam);
    if (m.front) {
      ctx.save();
      ctx.strokeStyle = flying && !onTrack ? AMBER : GREEN;
      ctx.lineWidth = 2.5 * u;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 8 * u, 0, Math.PI * 2);
      ctx.moveTo(m.x - 24 * u, m.y);
      ctx.lineTo(m.x - 8 * u, m.y);
      ctx.moveTo(m.x + 8 * u, m.y);
      ctx.lineTo(m.x + 24 * u, m.y);
      ctx.moveTo(m.x, m.y - 8 * u);
      ctx.lineTo(m.x, m.y - 16 * u);
      ctx.stroke();
      ctx.restore();
    }

    if (flying) {
      // Big arrows: which way to push, and nothing else to read.
      const arrow = (dx: number, dy: number, label: string) => {
        const r = (88 + 8 * pulse) * u;
        const x = cx + dx * r * 1.5;
        const y = cy + dy * r;
        ctx.save();
        ctx.fillStyle = AMBER;
        ctx.beginPath();
        ctx.moveTo(x + dx * 18 * u, y + dy * 18 * u);
        ctx.lineTo(x + dy * 20 * u, y + dx * 20 * u);
        ctx.lineTo(x - dy * 20 * u, y - dx * 20 * u);
        ctx.fill();
        ctx.font = font(13);
        ctx.textAlign = 'center';
        ctx.fillText(label, x, y + (dy > 0 ? -12 : dy < 0 ? 14 : 32) * u);
        ctx.restore();
      };
      if (miss.x > gw * 0.9) arrow(-1, 0, 'LEFT');
      else if (miss.x < -gw * 0.9) arrow(1, 0, 'RIGHT');
      if (miss.y > gh * 0.9) arrow(0, 1, 'DOWN');
      else if (miss.y < -gh * 0.9) arrow(0, -1, 'CLIMB');

      // One plain instruction along the bottom.
      const tip = a.d > 1450 ? 'FLY THROUGH THE BOXES DOWN TO THE SHIP'
        : last ? 'HOLD IT STEADY · LET IT TOUCH DOWN'
        : !onTrack ? 'PUT THE CIRCLE IN THE BOX'
        : a.guide > 0 ? 'GOOD · LET GO AND IT HOLDS COURSE' : 'GOOD · HOLD IT THERE';
      ctx.font = font(15);
      ctx.textAlign = 'center';
      const tw = ctx.measureText(tip).width;
      const ty = h - 34 * u;
      ctx.save();
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(4,20,24,0.6)';
      ctx.fillRect(cx - tw / 2 - 12 * u, ty - 14 * u, tw + 24 * u, 28 * u);
      ctx.restore();
      ctx.fillStyle = onTrack ? GREEN : AMBER;
      ctx.fillText(tip, cx, ty);
      ctx.fillStyle = GREEN;
    }

    ctx.font = font(12);
    ctx.textAlign = 'left';
    ctx.fillText(`TO DECK ${Math.max(0, Math.round(a.d / 10) * 10)} m`, 16 * u + safeLeft(), 22 * u + safeTop());
    ctx.fillText('SPEED AUTO', 16 * u + safeLeft(), 40 * u + safeTop());

    this.corner(s.score, u);
    this.banner(s.message, s.messageAlpha, u);
  }

  private drawOrders(o: Orders, u: number) {
    const { ctx, w } = this;
    ctx.save();
    ctx.globalAlpha = Math.min(1, o.alpha);
    ctx.textAlign = 'center';
    const fit = (text: string, size: number) => {
      ctx.font = `800 ${Math.round(size * u)}px system-ui, sans-serif`;
      const wide = ctx.measureText(text).width;
      const room = w - 60 * u;
      if (wide > room) ctx.font = `800 ${Math.floor((size * u * room) / wide)}px system-ui, sans-serif`;
      return Math.min(wide, room);
    };
    const small = fit(o.text, 13);
    const big = fit(o.title, 28);
    const half = Math.max(small, big) / 2 + 18 * u;
    const top = 46 * u + safeTop();
    ctx.fillStyle = 'rgba(120,14,24,0.82)';
    ctx.fillRect(w / 2 - half, top, half * 2, 62 * u);
    ctx.fillStyle = GOLD;
    ctx.fillRect(w / 2 - half, top, half * 2, 2 * u);
    ctx.fillRect(w / 2 - half, top + 60 * u, half * 2, 2 * u);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(o.title, w / 2, top + 31 * u);
    fit(o.text, 13);
    ctx.fillStyle = GOLD;
    ctx.fillText(o.text, w / 2, top + 51 * u);
    ctx.restore();
  }

  /** The one we're guarding, and their next stop: always findable, on screen or off. */
  private drawWard(g: Ward, camera: THREE.PerspectiveCamera, u: number) {
    const { ctx, w, h } = this;
    const mark = (pos: THREE.Vector3, color: string, label: string, ring: boolean) => {
      const at = this.toScreen(pos, camera);
      const dist = pos.distanceTo(camera.position);
      ctx.save();
      ctx.fillStyle = ctx.strokeStyle = color;
      ctx.textAlign = 'center';
      ctx.font = `bold ${Math.round(9 * u)}px ui-monospace, monospace`;
      const edge = 40 * u;
      if (at.front && at.x > 0 && at.x < w && at.y > 0 && at.y < h) {
        const r = Math.min(60 * u, Math.max(13 * u, (24 * this.focal(camera)) / Math.max(dist, 1)));
        ctx.beginPath();
        if (ring) ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
        else {
          ctx.moveTo(at.x, at.y - 9 * u);
          ctx.lineTo(at.x + 6 * u, at.y - 3 * u);
          ctx.lineTo(at.x + 6 * u, at.y + 5 * u);
          ctx.lineTo(at.x - 6 * u, at.y + 5 * u);
          ctx.lineTo(at.x - 6 * u, at.y - 3 * u);
          ctx.closePath();
        }
        ctx.stroke();
        ctx.fillText(`${label} · ${(dist / 1000).toFixed(1)}`, at.x, at.y - (ring ? r : 9 * u) - 8 * u);
      } else if (ring) {
        // Off screen: an arrow at the edge, named.
        const k = at.front ? 1 : -1;
        const ang = Math.atan2((at.y - h / 2) * k, (at.x - w / 2) * k);
        const t = Math.min((w / 2 - edge) / Math.abs(Math.cos(ang) || 1e-6), (h / 2 - (Math.sin(ang) > 0 ? 74 * u : edge)) / Math.abs(Math.sin(ang) || 1e-6));
        const x = w / 2 + Math.cos(ang) * t;
        const y = h / 2 + Math.sin(ang) * t;
        ctx.fillText(label, THREE.MathUtils.clamp(x - Math.cos(ang) * 30 * u, 40 * u, w - 40 * u), y - Math.sin(ang) * 18 * u);
        ctx.translate(x, y);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(14 * u, 0);
        ctx.lineTo(-7 * u, -9 * u);
        ctx.lineTo(-7 * u, 9 * u);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    };
    if (g.stop) mark(g.stop, WINDOW, g.stopName, false);
    const blink = g.chased && Math.floor(performance.now() / 160) % 2 === 0;
    mark(g.pos, blink ? RED : GOLD, g.name + g.tag, true);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = `bold ${Math.round(11 * u)}px ui-monospace, monospace`;
    ctx.fillStyle = blink || g.chased ? RED : GOLD;
    ctx.globalAlpha = g.chased && !blink ? 0.6 : 1;
    if (g.orders) ctx.fillText(g.orders, w / 2, 48 * u + safeTop());
    ctx.restore();
  }

  draw(s: HudState) {
    const { ctx, w, h } = this;
    const p = s.player;
    const u = Math.min(w, h) / 400; // layout unit
    const cx = w / 2;
    const cy = h / 2;
    const f = (h / 2) / Math.tan(THREE.MathUtils.degToRad(s.camera.fov / 2));

    // Screen centre from the cockpit; from outside, a little off it.
    const { x: gx, y: gy } = this.toScreen(s.sight, s.camera);
    const reach = s.sight.distanceTo(p.pos);
    s.camera.getWorldDirection(ahead);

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
    ctx.rect(gx - 120 * u, gy - 110 * u, 240 * u, 220 * u);
    ctx.clip();
    ctx.translate(gx, gy);
    ctx.rotate(s.roll);
    ctx.font = `${Math.round(9 * u)}px ui-monospace, monospace`;
    // Past the vertical in a loop, count back down to the other horizon.
    const nose = Math.asin(Math.sin(p.pitch));
    for (let deg = -80; deg <= 80; deg += 10) {
      const a = THREE.MathUtils.degToRad(deg) - nose;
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
    ctx.arc(gx, gy, 11 * u, 0, Math.PI * 2);
    ctx.moveTo(gx - 22 * u, gy);
    ctx.lineTo(gx - 11 * u, gy);
    ctx.moveTo(gx + 11 * u, gy);
    ctx.lineTo(gx + 22 * u, gy);
    ctx.moveTo(gx, gy - 22 * u);
    ctx.lineTo(gx, gy - 11 * u);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(gx, gy, 1.6 * u, 0, Math.PI * 2);
    ctx.fill();
    if (s.hitMarker > 0) {
      ctx.save();
      ctx.strokeStyle = `rgba(255,230,150,${Math.min(1, s.hitMarker * 5)})`;
      const a = 16 * u;
      const b = 24 * u;
      ctx.beginPath();
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        ctx.moveTo(gx + sx * a, gy + sy * a);
        ctx.lineTo(gx + sx * b, gy + sy * b);
      }
      ctx.stroke();
      ctx.restore();
    }

    // ---- mouse: where the nose is heading ----
    if (s.aim) {
      const a = this.toScreen(rel.copy(p.pos).addScaledVector(s.aim, reach), s.camera);
      const r = 17 * u;
      a.x = THREE.MathUtils.clamp(a.x, r, w - r);
      a.y = THREE.MathUtils.clamp(a.y, r, h - r);
      const d = Math.hypot(a.x - gx, a.y - gy);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
      ctx.stroke();
      if (d > r + 26 * u) {
        // A faint line from the gun cross shows which way the jet is turning.
        const nx = (a.x - gx) / d;
        const ny = (a.y - gy) / d;
        ctx.strokeStyle = 'rgba(255,255,255,0.3)';
        ctx.beginPath();
        ctx.moveTo(gx + nx * 24 * u, gy + ny * 24 * u);
        ctx.lineTo(a.x - nx * r, a.y - ny * r);
        ctx.stroke();
      }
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
      const inFront = rel.dot(ahead) > 0;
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

    // ---- teammates: a name over each jet ----
    ctx.textAlign = 'center';
    ctx.font = `bold ${Math.round(9 * u)}px ui-monospace, monospace`;
    for (const t of s.mates) {
      const at = this.toScreen(t.pos, s.camera);
      if (!at.front || at.x < 0 || at.x > w || at.y < 0 || at.y > h) continue;
      const dist = t.pos.distanceTo(s.camera.position);
      const y = at.y - Math.max(10 * u, (6 * f) / Math.max(dist, 1));
      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.moveTo(at.x, y);
      ctx.lineTo(at.x - 4 * u, y - 5 * u);
      ctx.lineTo(at.x + 4 * u, y - 5 * u);
      ctx.closePath();
      ctx.fill();
      ctx.fillText(`${t.name} ${(dist / 1000).toFixed(1)}`, at.x, y - 11 * u);
    }
    ctx.fillStyle = GREEN;

    if (s.ward) this.drawWard(s.ward, s.camera, u);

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
    const blip = (pos: THREE.Vector3, ds: number, color: string, round = false) => {
      const dx = pos.x - p.pos.x;
      const dz = pos.z - p.pos.z;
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
      ctx.fillStyle = color;
      if (round) {
        ctx.beginPath();
        ctx.arc(rcx + rx * rr, rcy + ry * rr, (ds / 2) * u, 0, Math.PI * 2);
        ctx.fill();
      } else ctx.fillRect(rcx + rx * rr - (ds / 2) * u, rcy + ry * rr - (ds / 2) * u, ds * u, ds * u);
    };
    if (s.ward) {
      if (s.ward.stop) blip(s.ward.stop, 6, WINDOW);
      blip(s.ward.pos, 7, GOLD, true);
    }
    for (const t of s.mates) blip(t.pos, 5, t.color, true);
    for (const e of s.enemies) {
      if (!e.alive) continue;
      const near = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) < 1400;
      blip(e.pos, e.boss ? 7 : 4, e.boss ? AMBER : near ? RED : GREEN);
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
    ctx.arc(gx, gy, Math.tan(s.lockCone) * f, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // ---- inbound missiles ----
    for (const m of s.threats) {
      rel.subVectors(m.pos, cam.position);
      const inFront = rel.dot(ahead) > 0;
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
        ctx.translate(gx + Math.cos(ang) * ring, gy + Math.sin(ang) * ring);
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
      bar(py + 10 * u, s.ward ? s.ward.name : 'FUEL', s.ward ? s.ward.cheer : s.fuel / 100);
      if (!s.ward && s.fuel < 25 && Math.floor(performance.now() / 300) % 2 === 0) {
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
    if (s.orders) this.drawOrders(s.orders, u);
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
const GOLD = 'rgba(255,214,110,0.98)';
const WINDOW = 'rgba(150,215,255,0.95)';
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
