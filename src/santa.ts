import * as THREE from 'three';
import { radialTexture } from './fx';
import type { Missile, Missiles } from './missiles';
import { Clock, numbers } from './net';
import { colorize, mergeNonIndexed, type Jet } from './player';
import type { Terrain } from './terrain';

/** A delivery flight: what the holiday mission is made of. */
export interface EscortPlan {
  who: string; // on the HUD
  /** The job, in words nobody can miss. */
  orders: string;
  why: string;
  underFire: string;
  cargo: string; // "PRESENTS"
  stops: number;
  perStop: number;
  /** One wave on the way to each stop. */
  waves: string[];
  hits: number; // he can take this many before he heads home
  lose: number; // presents shaken out by each
}

export interface Village {
  pos: THREE.Vector3;
  done: boolean;
}

export interface EscortEvents {
  hit(lost: number): void;
  /** Cargo is falling over a village. */
  dropped(): void;
  arrived(stop: number): void;
  served(stop: number): void;
  leaving(early: boolean): void;
  gone(): void;
  rolled(side: number): void;
  flares(): void;
  teleport(from: THREE.Vector3, to: THREE.Vector3): void;
}

const CRUISE = 188; // the jets do 210, so guards can always keep up
const TURN = 0.55;
const CIRCLE = 330; // metres from the village while delivering
const OVER = 210; // and above it
const DELIVER = 11; // seconds
const ROLL_TIME = 0.95;
const ROLL_EVERY = 8;
const ROLL_FROM = 420; // metres: a missile this close sets him rolling
const FLARE_EVERY = 5;
const FLARES_PER_STOP = 2;
const TELEPORT_EVERY = 24;
const TELEPORT_FROM = 150;
const UP = new THREE.Vector3(0, 1, 0);

type Mode = 'fly' | 'deliver' | 'leave' | 'gone';
const MODES: Mode[] = ['fly', 'deliver', 'leave', 'gone'];

/** Where the host of a squad says he is. */
interface Sample {
  at: number;
  pos: THREE.Vector3;
  fwd: THREE.Vector3;
  bank: number;
}
const DELAY = 160; // ms in the past that he's drawn for the others, as the bandits are
const GUESS = 300;

const want = new THREE.Vector3();
const tmp = new THREE.Vector3();
const bx = new THREE.Vector3();
const by = new THREE.Vector3();
const bz = new THREE.Vector3();
const basis = new THREE.Matrix4();

/**
 * Santa and his sleigh. He flies his own round and looks after himself as best
 * he can; the pilots do the rest. Bandits treat him as a jet to chase, but he is
 * never among the things pilots can lock on to or damage.
 */
export class Santa implements Jet {
  pos = new THREE.Vector3();
  fwd = new THREE.Vector3(0, 0, -1);
  right = new THREE.Vector3(1, 0, 0);
  up = new THREE.Vector3(0, 1, 0);
  speed = CRUISE;
  heading = 0;
  /** Rounds and missiles from his own guards bounce off within this. */
  readonly radius = 17;

  active = false;
  mode: Mode = 'gone';
  villages: Village[] = [];
  stop = 0;
  sack = 0;
  delivered = 0;
  hits = 0;
  plan!: EscortPlan;
  /** Seconds until the magic is back. */
  magic = 0;

  private t = 0;
  private modeT = 0;
  private bank = 0;
  private rollT = 0;
  private rollCool = 0;
  private rollSide = 1;
  private flares = 0;
  private flareCool = 0;
  private dropT = 0;
  private toDrop = 0;
  private early = false;
  private gifts: Gift[] = [];
  private group = new THREE.Group();
  private deer: THREE.Mesh[] = [];
  private nose: THREE.Sprite;
  private homes = new THREE.Group();
  private samples: Sample[] = [];
  private clock = new Clock();

  constructor(scene: THREE.Scene, private terrain: Terrain) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.7, emissive: '#ffffff', emissiveIntensity: 0.07 });
    this.group.add(new THREE.Mesh(sleighGeometry(), mat));
    const deer = reindeerGeometry();
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(deer, mat);
      const row = Math.floor(i / 2);
      m.position.set(i === 8 ? 0 : i % 2 ? 1.9 : -1.9, 0, -9 - row * 5.4);
      this.deer.push(m);
      this.group.add(m);
    }
    const glow = (inner: string, outer: string, size: number) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: radialTexture([[0, inner], [0.25, inner], [1, outer]]), transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
      }));
      s.scale.setScalar(size);
      this.group.add(s);
      return s;
    };
    this.nose = glow('rgba(255,60,40,0.95)', 'rgba(255,0,0,0)', 4);
    this.nose.position.set(0, 3.5, -33.9);
    glow('rgba(255,200,110,0.22)', 'rgba(255,170,60,0)', 15).position.set(0, 2.5, 0);
    this.group.scale.setScalar(1.15);
    this.group.visible = this.homes.visible = false;
    scene.add(this.group, this.homes);
    const giftGeo = giftGeometry();
    for (let i = 0; i < 26; i++) {
      const mesh = new THREE.Mesh(giftGeo[i % giftGeo.length], mat);
      mesh.visible = false;
      scene.add(mesh);
      this.gifts.push({ mesh, vel: new THREE.Vector3(), life: 0, chute: true, spin: 0 });
    }
  }

  /** Choose the villages, level the ground for them, and take off ahead of `from`. The same everywhere for a squad. */
  begin(plan: EscortPlan, from: THREE.Vector3) {
    this.end();
    this.plan = plan;
    let x = from.x;
    let z = from.z;
    let h = 0;
    const turns = [0.1, 0.55, -0.75, -0.55, 0.7, 0.5];
    for (let i = 0; i < plan.stops; i++) {
      h += turns[i % turns.length];
      let best: [number, number, number] | null = null;
      let least = Infinity;
      for (const dist of i ? [6600, 6000, 7200] : [5200, 4700]) {
        for (const off of [0, 0.2, -0.2, 0.4, -0.4]) {
          const px = x - Math.sin(h + off) * dist;
          const pz = z - Math.cos(h + off) * dist;
          const y = this.terrain.height(px, pz);
          let rim = y;
          for (let a = 0; a < 8; a++) rim = Math.max(rim, this.terrain.height(px + Math.cos(a * 0.785) * 700, pz + Math.sin(a * 0.785) * 700));
          const cost = Math.abs(y - 45) + Math.max(0, rim - y - 60) * 0.8 + (y < 4 ? 160 : 0) + Math.abs(off) * 60;
          if (cost < least) {
            least = cost;
            best = [px, THREE.MathUtils.clamp(y, 14, 120), pz];
          }
        }
      }
      const [vx, vy, vz] = best!;
      this.terrain.addPad(vx, vz, 560, vy);
      this.villages.push({ pos: new THREE.Vector3(vx, vy, vz), done: false });
      this.homes.add(makeVillage(vx, vy, vz, i + 1));
      x = vx;
      z = vz;
    }
    this.pos.copy(from).add(tmp.set(0, 40, -520));
    this.fwd.set(0, 0, -1);
    this.speed = CRUISE;
    this.sack = plan.stops * plan.perStop;
    this.delivered = this.hits = this.stop = 0;
    this.t = this.modeT = this.bank = this.rollT = this.rollCool = this.flareCool = this.magic = 0;
    this.flares = FLARES_PER_STOP;
    this.early = false;
    this.mode = 'fly';
    this.active = this.group.visible = this.homes.visible = true;
    this.place(0);
  }

  end() {
    this.active = this.group.visible = this.homes.visible = false;
    this.mode = 'gone';
    this.villages = [];
    this.samples.length = 0;
    for (const g of this.gifts) {
      g.life = 0;
      g.mesh.visible = false;
    }
    for (const v of [...this.homes.children]) {
      this.homes.remove(v);
      v.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose();
      });
    }
  }

  /** Out of sight, but the tally stays for the results. */
  leaveScene() {
    this.active = this.group.visible = false;
    for (const g of this.gifts) {
      g.life = 0;
      g.mesh.visible = false;
    }
  }

  /** Still worth shooting at. */
  get inPlay() {
    return this.active && (this.mode === 'fly' || this.mode === 'deliver');
  }

  /** 1 = untouched, 0 = he has had enough. */
  get cheer() {
    return Math.max(0, 1 - this.hits / this.plan.hits);
  }

  get next() {
    return this.villages[this.stop] ?? null;
  }

  /** Off home, fast. `early`: he has had enough, or there's nobody left to guard him. */
  leave(early: boolean, ev: EscortEvents) {
    if (!this.inPlay) return;
    this.mode = 'leave';
    this.modeT = 0;
    this.early = early;
    ev.leaving(early);
  }
  get leftEarly() {
    return this.early;
  }

  // ---- squads: the host flies him and reports it, the others draw him

  /** For the squad. */
  report() {
    const r = (n: number, k: number) => Math.round(n * k) / k;
    return [
      MODES.indexOf(this.mode), ...this.pos.toArray().map((n) => r(n, 10)), ...this.fwd.toArray().map((n) => r(n, 1e3)),
      Math.round(this.speed), r(this.bank, 100), this.stop, this.sack, this.delivered, r(this.cheer, 100), Math.ceil(this.magic),
    ];
  }

  /** The host's report, stamped with its clock. Damaged ones are ignored. */
  hear(at: number, row: unknown) {
    const last = this.samples[this.samples.length - 1];
    if (!this.active || !numbers(row, 14) || (last && at <= last.at)) return;
    const [mode, x, y, z, dx, dy, dz, speed, bank, stop, sack, delivered, cheer, magic] = row;
    if (!MODES[mode] || !(stop >= 0 && stop <= this.villages.length)) return;
    const pos = new THREE.Vector3(x, y, z);
    // He doesn't glide through a teleport.
    if (last && pos.distanceTo(last.pos) > 60 + (speed * (at - last.at)) / 700) this.samples.length = 0;
    this.clock.hear(at, !last);
    this.samples.push({ at, pos, fwd: new THREE.Vector3(dx, dy, dz).normalize(), bank });
    if (this.samples.length > 20) this.samples.shift();
    if (last) {
      // What he dropped and what he lost since then, for show.
      for (let i = Math.min(8, delivered - this.delivered); i > 0 && this.next; i--) this.throwGift(true, this.next.pos);
      for (let i = Math.min(8, this.sack + this.delivered - sack - delivered); i > 0; i--) this.throwGift(false);
    }
    this.mode = MODES[mode];
    this.speed = speed;
    this.stop = stop;
    this.sack = sack;
    this.delivered = delivered;
    this.hits = this.plan.hits * (1 - cheer);
    this.magic = magic;
    this.villages.forEach((v, i) => (v.done = i < stop));
    this.group.visible = this.mode !== 'gone';
  }

  /** `update` for pilots who aren't the host: fly along the reports. */
  follow(dt: number) {
    if (!this.active) return;
    this.t += dt;
    this.magic = Math.max(0, this.magic - dt);
    this.rollT = Math.max(0, this.rollT - dt);
    this.updateGifts(dt);
    const s = this.samples;
    if (!s.length) return;
    const at = this.clock.now - DELAY;
    while (s.length > 2 && s[1].at <= at) s.shift();
    const [a, b] = s;
    if (b && at < b.at) {
      const k = THREE.MathUtils.clamp((at - a.at) / (b.at - a.at), 0, 1);
      this.pos.lerpVectors(a.pos, b.pos, k);
      this.fwd.lerpVectors(a.fwd, b.fwd, k).normalize();
      this.bank = a.bank + (b.bank - a.bank) * k;
    } else {
      const l = b ?? a;
      this.fwd.copy(l.fwd);
      this.pos.copy(l.pos).addScaledVector(l.fwd, (this.speed * THREE.MathUtils.clamp(at - l.at, 0, GUESS)) / 1000);
      this.bank = l.bank;
    }
    this.place(dt);
  }

  roll(side: number) {
    this.rollT = ROLL_TIME;
    this.rollSide = side;
  }

  /** `guard`: the nearest pilot, so he never runs away from them. */
  update(dt: number, guard: THREE.Vector3, missiles: Missiles, ev: EscortEvents) {
    if (!this.active) return;
    this.t += dt;
    this.modeT += dt;
    this.rollCool -= dt;
    this.flareCool -= dt;
    this.magic = Math.max(0, this.magic - dt);
    this.updateGifts(dt);
    if (this.mode === 'gone') return;

    const chasing = this.inPlay ? missiles.list.filter((m) => m.active && m.mate === this) : [];
    if (this.mode === 'leave') {
      // Up and away, past the moon.
      want.set(this.fwd.x, 0, this.fwd.z).normalize().setY(0.55).normalize();
      this.speed = Math.min(1500, this.speed + dt * (120 + this.modeT * 260));
      if (this.modeT > 6) {
        this.mode = 'gone';
        this.group.visible = false;
        ev.gone();
        return;
      }
    } else this.steer(dt, guard, chasing.length, ev);

    // A limited turn, like everyone else.
    const px = this.fwd.x;
    const pz = this.fwd.z;
    this.fwd.lerp(want, Math.min(1, TURN * dt * (this.mode === 'deliver' ? 2 : 1.6))).normalize();
    const yaw = (pz * this.fwd.x - px * this.fwd.z) / Math.max(dt, 1e-4);
    this.bank += (THREE.MathUtils.clamp(-yaw * 1.4, -1, 1) - this.bank) * Math.min(1, dt * 3);
    this.pos.addScaledVector(this.fwd, this.speed * dt);
    if (this.rollT > 0) {
      this.rollT = Math.max(0, this.rollT - dt);
      this.pos.addScaledVector(this.right, this.rollSide * 55 * dt);
    }
    this.pos.y = Math.max(this.pos.y, this.terrain.ground(this.pos.x, this.pos.z) + 45);
    this.place(dt);
    if (chasing.length) this.defend(chasing, missiles, ev);
  }

  private steer(dt: number, guard: THREE.Vector3, chased: number, ev: EscortEvents) {
    const v = this.next!;
    const flat = Math.hypot(v.pos.x - this.pos.x, v.pos.z - this.pos.z);
    if (this.mode === 'fly' && flat < CIRCLE + 260) {
      this.mode = 'deliver';
      this.modeT = 0;
      // What's left is shared fairly between the villages still to come.
      this.toDrop = Math.round(this.sack / (this.villages.length - this.stop));
      this.dropT = 1.2;
      ev.arrived(this.stop);
    }
    if (this.mode === 'deliver') {
      // Round the village, dropping as he goes.
      const a = Math.atan2(this.pos.x - v.pos.x, this.pos.z - v.pos.z) + 0.75;
      let y = v.pos.y + OVER;
      for (let d = 0; d <= 450; d += 150) y = Math.max(y, this.terrain.ground(this.pos.x + this.fwd.x * d, this.pos.z + this.fwd.z * d) + 120);
      want.set(v.pos.x + Math.sin(a) * CIRCLE, y, v.pos.z + Math.cos(a) * CIRCLE).sub(this.pos).normalize();
      this.dropT -= dt;
      const left = DELIVER - 1.5 - this.modeT;
      if (this.toDrop > 0 && this.dropT <= 0) {
        this.dropT = Math.max(0.12, left / this.toDrop);
        this.toDrop--;
        this.sack--;
        this.delivered++;
        this.throwGift(true, v.pos);
        ev.dropped();
      }
      if (this.modeT > DELIVER && this.toDrop <= 0) {
        v.done = true;
        const served = this.stop++;
        this.hits = Math.max(0, this.hits - 1);
        this.flares = FLARES_PER_STOP;
        this.mode = 'fly';
        this.modeT = 0;
        if (this.stop >= this.villages.length) {
          ev.served(served);
          this.leave(false, ev);
          return;
        }
        ev.served(served);
      }
      this.speed += (150 - this.speed) * Math.min(1, dt);
      return;
    }
    // On the way: straight for the next village, above every ridge, weaving.
    want.set(v.pos.x - this.pos.x, 0, v.pos.z - this.pos.z).normalize();
    let high = v.pos.y + OVER - 60;
    for (let d = 0; d <= 1500; d += 250) high = Math.max(high, this.terrain.ground(this.pos.x + want.x * d, this.pos.z + want.z * d) + 150);
    const sway = chased ? 0.6 : 0.2;
    tmp.crossVectors(want, UP);
    want.addScaledVector(tmp, Math.sin(this.t * (chased ? 1.7 : 0.6)) * sway);
    want.y = THREE.MathUtils.clamp((high - this.pos.y) / 500 + (chased ? Math.cos(this.t * 1.3) * 0.25 : 0), -0.4, 0.75);
    want.normalize();
    // Never leaves his guards behind, and hurries when they're ahead.
    const gap = tmp.subVectors(guard, this.pos);
    const behind = -gap.dot(this.fwd);
    const pace = behind > 1500 ? 140 : behind > 700 ? 168 : behind < -700 ? 206 : CRUISE;
    this.speed += (pace - this.speed) * Math.min(1, dt * 0.8);
  }

  private defend(chasing: Missile[], missiles: Missiles, ev: EscortEvents) {
    let near = chasing[0];
    let dist = Infinity;
    let close = 0;
    for (const m of chasing) {
      const d = m.pos.distanceTo(this.pos);
      if (d < 800) close++;
      if (d < dist) {
        dist = d;
        near = m;
      }
    }
    if (close >= 2 && this.flares > 0 && this.flareCool <= 0) {
      this.flares--;
      this.flareCool = FLARE_EVERY;
      missiles.mateFlares(this, true);
      ev.flares();
    } else if (dist < ROLL_FROM && this.rollCool <= 0) {
      this.rollCool = ROLL_EVERY;
      this.roll(Math.random() < 0.5 ? -1 : 1);
      if (Math.random() < 0.7) near.mate = null; // shaken off
      ev.rolled(this.rollSide);
    } else if (dist < TELEPORT_FROM && this.magic <= 0) {
      this.teleport(missiles, ev);
    }
  }

  /** Christmas magic: gone in a swirl of snow, back a few hundred metres on. */
  private teleport(missiles: Missiles, ev: EscortEvents) {
    const from = this.pos.clone();
    const side = Math.random() < 0.5 ? -1 : 1;
    const to = from.clone().addScaledVector(this.right, side * (260 + Math.random() * 120)).addScaledVector(this.fwd, 150 + Math.random() * 150);
    to.y = Math.max(from.y + 40, this.terrain.ground(to.x, to.z) + 140);
    this.magic = TELEPORT_EVERY;
    this.pos.copy(to);
    for (const m of missiles.list) if (m.mate === this) m.mate = null;
    ev.teleport(from, to);
    this.place(0);
  }

  /** A missile got through. */
  struck(ev: EscortEvents) {
    if (!this.inPlay) return;
    this.hits++;
    const lost = Math.min(this.plan.lose, Math.max(0, this.sack - this.toDropNow));
    this.sack -= lost;
    for (let i = 0; i < lost; i++) this.throwGift(false);
    ev.hit(lost);
    if (this.hits >= this.plan.hits) this.leave(true, ev);
  }
  /** Promised to the village he's over: those can't be lost any more. */
  private get toDropNow() {
    return this.mode === 'deliver' ? this.toDrop : 0;
  }

  private throwGift(chute: boolean, over?: THREE.Vector3) {
    const g = this.gifts.find((x) => x.life <= 0) ?? this.gifts[0];
    g.life = chute ? 16 : 4;
    g.chute = chute;
    g.spin = Math.random() * 6;
    g.mesh.position.copy(this.pos).addScaledVector(this.fwd, -6);
    g.mesh.rotation.set(0, g.spin, 0);
    g.mesh.children.forEach((c) => (c.visible = chute));
    g.mesh.visible = true;
    if (over) g.vel.subVectors(over, this.pos).setY(0).multiplyScalar(0.07).add(tmp.set((Math.random() - 0.5) * 12, -9, (Math.random() - 0.5) * 12));
    else g.vel.copy(this.fwd).multiplyScalar(this.speed * 0.5).add(tmp.randomDirection().multiplyScalar(30));
  }

  private updateGifts(dt: number) {
    for (const g of this.gifts) {
      if (g.life <= 0) continue;
      g.life -= dt;
      if (!g.chute) {
        g.vel.y -= 40 * dt;
        g.mesh.rotation.x += dt * 5;
      } else {
        g.vel.y += (-15 - g.vel.y) * Math.min(1, dt);
        g.mesh.rotation.z = Math.sin(this.t * 1.8 + g.spin) * 0.2;
      }
      g.mesh.position.addScaledVector(g.vel, dt);
      if (g.life <= 0 || g.mesh.position.y < this.terrain.ground(g.mesh.position.x, g.mesh.position.z)) {
        g.life = 0;
        g.mesh.visible = false;
      }
    }
  }

  /** Axes and models from where he's heading. */
  private place(dt: number) {
    this.heading = Math.atan2(-this.fwd.x, -this.fwd.z);
    bz.copy(this.fwd).negate();
    by.copy(UP).applyAxisAngle(this.fwd, -this.bank);
    bx.crossVectors(by, bz).normalize();
    by.crossVectors(bz, bx);
    this.right.copy(bx);
    this.up.copy(by);
    this.group.quaternion.setFromRotationMatrix(basis.makeBasis(bx, by, bz));
    if (this.rollT > 0) this.group.rotateZ(-this.rollSide * (1 - this.rollT / ROLL_TIME) * Math.PI * 2);
    this.group.position.copy(this.pos);
    if (dt > 0) {
      this.deer.forEach((d, i) => {
        const p = this.t * 9 + Math.floor(i / 2) * 0.9;
        d.position.y = Math.sin(p) * 0.35;
        d.rotation.x = Math.cos(p) * 0.13;
      });
      this.nose.scale.setScalar(4.2 + Math.sin(this.t * 5) * 0.8);
    }
  }
}

interface Gift {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  chute: boolean;
  spin: number;
}

// ---------------------------------------------------------------- models, built in code

type Part = [THREE.BufferGeometry, THREE.ColorRepresentation];
function build(parts: Part[]) {
  const geo = mergeNonIndexed(parts.map(([g, c]) => colorize(g, c)));
  geo.computeVertexNormals();
  return geo;
}
function box(w: number, h: number, d: number, x: number, y: number, z: number, tilt = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (tilt) g.rotateX(tilt);
  g.translate(x, y, z);
  return g;
}

/** Nose along -Z, like the jets. */
function sleighGeometry() {
  const side = new THREE.Shape();
  side.moveTo(-4.6, 0);
  side.lineTo(3.6, 0);
  side.quadraticCurveTo(5.4, 0.4, 5.4, 2.6);
  side.quadraticCurveTo(4.6, 1.5, 3, 1.6);
  side.lineTo(-1.6, 1.7);
  side.quadraticCurveTo(-3.4, 1.9, -4.2, 4.2);
  side.lineTo(-5.4, 4);
  side.closePath();
  const body = new THREE.ExtrudeGeometry(side, { depth: 4, bevelEnabled: false, curveSegments: 5 });
  body.rotateY(Math.PI / 2); // shape x -> -z
  body.translate(-2, 0, 0);
  const ball = (r: number, x: number, y: number, z: number, sy = 1) => {
    const g = new THREE.SphereGeometry(r, 8, 6);
    g.scale(1, sy, 1);
    g.translate(x, y, z);
    return g;
  };
  const hat = new THREE.ConeGeometry(0.75, 1.7, 7);
  hat.rotateX(0.35);
  hat.translate(0, 5.6, 0.5);
  const parts: Part[] = [
    [body, '#b3202a'],
    // Gold rails and runners.
    [box(0.3, 0.3, 9.6, -2.1, 1.75, 0), '#e8bd4a'], [box(0.3, 0.3, 9.6, 2.1, 1.75, 0), '#e8bd4a'],
    [box(0.35, 0.35, 11.5, -1.8, -0.9, 0), '#e8bd4a'], [box(0.35, 0.35, 11.5, 1.8, -0.9, 0), '#e8bd4a'],
    [box(0.25, 1.1, 0.25, -1.8, -0.4, -2.5), '#c79a34'], [box(0.25, 1.1, 0.25, 1.8, -0.4, -2.5), '#c79a34'],
    [box(0.25, 1.1, 0.25, -1.8, -0.4, 2.8), '#c79a34'], [box(0.25, 1.1, 0.25, 1.8, -0.4, 2.8), '#c79a34'],
    // The man himself.
    [ball(1.25, 0, 2.6, 0.4, 1.1), '#d0232e'], [box(2.6, 0.35, 2.5, 0, 2.1, 0.4), '#1c1a1a'],
    [ball(0.75, 0, 4.4, 0.3), '#f0b896'], [ball(0.7, 0, 4, -0.15, 1.15), '#ffffff'],
    [box(1.7, 0.35, 1.7, 0, 4.95, 0.35), '#ffffff'], [hat, '#d0232e'], [ball(0.3, 0, 6.4, 0.95), '#ffffff'],
    [box(0.5, 0.5, 2.2, -0.9, 3, -0.8, 0.2), '#d0232e'], [box(0.5, 0.5, 2.2, 0.9, 3, -0.8, 0.2), '#d0232e'],
    // The sack, and what sticks out of it.
    [ball(1.9, 0, 2.9, 3, 1.15), '#8a5a34'], [box(1, 1, 1, -0.7, 5, 2.7), '#2f9e54'], [box(0.9, 1.2, 0.9, 0.6, 5.1, 3.2), '#3b7fd4'], [box(0.8, 0.8, 0.8, 0.2, 5.3, 2.2), '#e8bd4a'],
  ];
  // Reins.
  for (const x of [-1.9, 1.9]) parts.push([box(0.1, 0.1, 30, x, 2, -18), '#5a3a22']);
  return build(parts);
}

function reindeerGeometry() {
  const coat = '#8d5f3c';
  const parts: Part[] = [
    [box(1.1, 1.3, 3, 0, 1.9, 0), coat], [box(0.9, 0.8, 0.5, 0, 1.9, 1.65), '#e9dccb'],
    [box(0.6, 1.7, 0.7, 0, 2.9, -1.5, -0.5), coat], [box(0.65, 0.7, 1.4, 0, 3.6, -2.2), coat], [box(0.45, 0.45, 0.4, 0, 3.5, -3), '#3a2618'],
    [box(1.25, 0.35, 0.5, 0, 2, -0.9), '#c22a30'], [box(1.25, 1.4, 0.2, 0, 1.9, -0.6), '#c22a30'],
  ];
  // Galloping legs: front pair reaching, back pair kicking.
  for (const x of [-0.4, 0.4]) {
    parts.push([box(0.28, 1.8, 0.3, x, 0.7, -1.8, 0.8), '#6f492d'], [box(0.28, 1.8, 0.3, x, 0.7, 1.8, -0.8), '#6f492d']);
    parts.push([box(0.14, 1.5, 0.14, x * 1.5, 4.6, -1.7, -0.3), '#d9c7a4'], [box(0.7, 0.13, 0.13, x * 2.2, 4.7, -1.75), '#d9c7a4'], [box(0.13, 0.7, 0.13, x * 2.9, 5, -1.75), '#d9c7a4']);
  }
  return build(parts);
}

/** Wrapped boxes in three colours, each hanging from a parachute. */
function giftGeometry() {
  return [['#c8303a', '#f3d06a'], ['#2f9e54', '#ffffff'], ['#3b7fd4', '#f3d06a']].map(([paper, ribbon]) => {
    const chute = new THREE.SphereGeometry(3.6, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2.3);
    chute.translate(0, 4.4, 0);
    const parts: Part[] = [
      [box(2.6, 2.6, 2.6, 0, 0, 0), paper], [box(2.7, 2.7, 0.5, 0, 0, 0), ribbon], [box(0.5, 2.7, 2.7, 0, 0, 0), ribbon],
      [box(1.3, 0.5, 0.5, 0, 1.6, 0), ribbon], [chute, '#fbf6ec'],
    ];
    for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) parts.push([box(0.08, 4, 0.08, x * 1.3, 3.2, z * 1.3), '#cfc8ba']);
    return build(parts);
  });
}

const lit = new THREE.MeshBasicMaterial({ vertexColors: true });
const walls = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 });
let halo: THREE.Texture | null = null;

/** Houses round a big Christmas tree. The same village on every device. */
function makeVillage(x: number, y: number, z: number, seed: number) {
  let s = seed * 7919;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const solid: Part[] = [];
  const bright: Part[] = [];
  const put = (list: Part[], g: THREE.BufferGeometry, c: string, a: number, hx: number, hz: number) => {
    g.rotateY(a);
    g.translate(hx, 0, hz);
    list.push([g, c]);
  };
  const paints = ['#8c4a3a', '#a8794a', '#6e7f8c', '#9a8f7a', '#7a4f56'];
  for (let i = 0; i < 17; i++) {
    const a = (i / 17) * Math.PI * 2 + rnd() * 0.25;
    const r = 62 + (i % 3) * 42 + rnd() * 16;
    const hx = Math.sin(a) * r;
    const hz = Math.cos(a) * r;
    const w = 13 + rnd() * 6;
    const d = 16 + rnd() * 8;
    const h = 9 + rnd() * 4;
    const roof = new THREE.CylinderGeometry(0.01, w * 0.78, h * 0.75, 4, 1);
    roof.rotateY(Math.PI / 4);
    roof.scale(1, 1, d / w);
    roof.translate(0, h + h * 0.37, 0);
    put(solid, box(w, h + 4, d, 0, h / 2 - 2, 0), paints[i % paints.length], a, hx, hz);
    put(solid, roof, '#eef4f8', a, hx, hz);
    put(solid, box(2.2, 7, 2.2, w * 0.25, h + 5, d * 0.15), '#5b4a44', a, hx, hz);
    for (const wx of [-0.27, 0.27]) for (const wz of [-1, 1]) put(bright, box(2.6, 3, 0.4, wx * w, h * 0.5, (wz * d) / 2), '#ffd27a', a, hx, hz);
    for (const wz of [-0.25, 0.25]) for (const wx of [-1, 1]) put(bright, box(0.4, 3, 2.6, (wx * w) / 2, h * 0.5, wz * d), '#ffc45e', a, hx, hz);
  }
  // A church with a steeple, so the village shows from far off.
  put(solid, box(16, 20, 28, 0, 8, 0), '#d8d2c6', 0.4, -30, -22);
  put(solid, box(10, 40, 10, 0, 18, -16), '#d8d2c6', 0.4, -30, -22);
  const spire = new THREE.ConeGeometry(8, 24, 4);
  spire.rotateY(Math.PI / 4);
  spire.translate(0, 50, -16);
  put(solid, spire, '#6b8290', 0.4, -30, -22);
  put(bright, box(3, 6, 10.6, 0, 26, -16), '#ffd27a', 0.4, -30, -22);
  // The tree.
  for (const [r, h, at] of [[17, 22, 15], [13, 19, 28], [8.5, 16, 40]]) {
    const g = new THREE.ConeGeometry(r, h, 9);
    g.translate(0, at, 0);
    solid.push([g, '#1f5a38']);
  }
  solid.push([box(4, 9, 4, 0, 2, 0), '#5a3a22']);
  const colors = ['#ff5a4a', '#ffd24a', '#5ac8ff', '#ff8ad0', '#8aff8a'];
  for (let i = 0; i < 46; i++) {
    const t = i / 46;
    const r = 16.5 * (1 - t) + 0.8;
    bright.push([box(1.5, 1.5, 1.5, Math.sin(i * 2.4) * r, 8 + t * 40, Math.cos(i * 2.4) * r), colors[i % 5]]);
  }
  bright.push([box(4, 4, 4, 0, 50, 0), '#fff2b0']);
  const g = new THREE.Group();
  g.add(new THREE.Mesh(build(solid), walls), new THREE.Mesh(build(bright), lit));
  halo ??= radialTexture([[0, 'rgba(255,205,130,0.42)'], [0.35, 'rgba(255,170,80,0.13)'], [0.7, 'rgba(255,150,60,0.02)'], [1, 'rgba(255,140,50,0)']]);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
  // High enough that the snow doesn't slice it off.
  glow.scale.setScalar(400);
  glow.position.y = 105;
  g.add(glow);
  g.position.set(x, y, z);
  return g;
}
