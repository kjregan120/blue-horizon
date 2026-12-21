import * as THREE from 'three';
import { makeJetGeometry, type Jet } from './player';
import { makeHeavyGeometry } from './props';
import { radialTexture } from './fx';
import { Clock, numbers } from './net';

export const ENEMY_RADIUS = 14; // generous hit sphere: friendly to touch aiming

/** Most bandits in the air at once. Only squads get near it. */
export const MAX_BANDITS = 24;

const DELAY = 160; // ms in the past that the host's bandits are drawn, to glide between its reports
const GUESS = 250; // ms flown on when reports stop
const JUMP = 400; // metres between two reports: moved, not flown
const GHOST = 1500; // ms the host gets to confirm a bandit we shot down

type State = 'attack' | 'extend';

/** One of the host's reports of a bandit. */
interface Sample {
  at: number;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  bank: number;
}

/** F fighter, D dart, H heavy, A ace. Waves are written as strings of these. */
export type Kind = 'F' | 'D' | 'H' | 'A';
interface Type {
  name: string;
  /** Short HUD tag next to the target box. */
  tag: string;
  hp: number;
  speed: number; // added to the base speed
  turn: number; // multiplies the turn rate
  scale: number;
  radius: number;
  /** Wingtip distance, for vapor trails. */
  span: number;
  /** Multiplies the pause between missile shots. */
  reload: number;
  reach: number; // metres it will fire from
  flares: number;
  /** Score multiplier. */
  worth: number;
}
export const TYPES: Record<Kind, Type> = {
  F: { name: 'FIGHTERS', tag: '', hp: 5, speed: 0, turn: 1, scale: 1.15, radius: ENEMY_RADIUS, span: 7.2, reload: 1, reach: 2600, flares: 0, worth: 1 },
  D: { name: 'DARTS', tag: 'DRT', hp: 3, speed: 65, turn: 1.1, scale: 1, radius: 13, span: 4.8, reload: 1.7, reach: 2000, flares: 0, worth: 1.5 },
  H: { name: 'HEAVIES', tag: 'HVY', hp: 14, speed: -35, turn: 0.6, scale: 1.7, radius: 24, span: 22, reload: 0.65, reach: 3300, flares: 0, worth: 3 },
  A: { name: 'ACES', tag: 'ACE', hp: 8, speed: 25, turn: 1.5, scale: 1.2, radius: ENEMY_RADIUS, span: 7.2, reload: 0.8, reach: 2600, flares: 1, worth: 4 },
};

const KINDS = Object.keys(TYPES) as Kind[];

export class Enemy {
  mesh: THREE.Mesh;
  /** The same on every device in a squad. The mission's big target is 0. */
  id = 0;
  /** Whom it's after. */
  prey!: Jet;
  /** Flying to the host's reports instead of its own mind. */
  samples: Sample[] = [];
  pos = new THREE.Vector3();
  dir = new THREE.Vector3(0, 0, 1);
  speed = 190;
  hp = 5;
  maxHp = 5;
  kind: Kind = 'F';
  /** Decoys left: each one beats a missile. */
  flares = 0;
  alive = false;
  state: State = 'attack';
  timer = 0;
  bank = 0;
  flash = 0;
  /** Distance flown since the last contrail puff. */
  trailDist = 0;
  jink = new THREE.Vector3();
  turnRate = 0.7;
  fireCooldown = 5;
  radius = ENEMY_RADIUS;
  /** The mission's big target: not flown by the fighter AI. */
  boss = false;

  constructor(geo: THREE.BufferGeometry, mat: THREE.MeshStandardMaterial) {
    this.mesh = new THREE.Mesh(geo, mat.clone());
    this.mesh.visible = false;
  }
}

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpC = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const basis = new THREE.Matrix4();
const bx = new THREE.Vector3();
const by = new THREE.Vector3();
const bz = new THREE.Vector3();

export class Enemies {
  list: Enemy[] = [];
  private geos: Record<Kind, THREE.BufferGeometry>;
  private glow: THREE.Points;
  /** Height of the ground under a point; set by the game. */
  ground: (x: number, z: number) => number = () => 0;
  /** Difficulty: multiplies the time between missiles. */
  reload = 1;

  private lastId = 0;
  private clock = new Clock();
  private lastAt = -Infinity;
  /** Shot down here, but the host hasn't said so yet: id → when to believe the host again. */
  private ghosts = new Map<number, number>();

  constructor(scene: THREE.Scene, max = MAX_BANDITS) {
    const dart = makeJetGeometry('#f0a02c', '#b88a5a', '#c99a66');
    dart.scale(0.68, 0.85, 1.15);
    this.geos = {
      F: makeJetGeometry(),
      D: dart,
      H: makeHeavyGeometry(),
      A: makeJetGeometry('#f2c230', '#2c3038', '#363b45'),
    };
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35, flatShading: true });
    for (let i = 0; i < max; i++) {
      const e = new Enemy(this.geos.F, mat);
      scene.add(e.mesh);
      this.list.push(e);
    }
    // Engine glow for every bandit in one draw call; it's how you see them at night.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.glow = new THREE.Points(g, new THREE.PointsMaterial({
      size: 7, sizeAttenuation: true, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
      map: radialTexture([[0, 'rgba(255,240,210,1)'], [0.25, 'rgba(255,160,70,0.8)'], [1, 'rgba(255,80,20,0)']]),
    }));
    this.glow.frustumCulled = false;
    scene.add(this.glow);
    this.updateGlow();
  }

  private updateGlow() {
    const at = this.glow.geometry.getAttribute('position') as THREE.BufferAttribute;
    this.list.forEach((e, i) => {
      if (!e.alive) at.setXYZ(i, 0, -9999, 0);
      else {
        tmpA.copy(e.pos).addScaledVector(e.dir, -8 * TYPES[e.kind].scale);
        at.setXYZ(i, tmpA.x, tmpA.y, tmpA.z);
      }
    });
    at.needsUpdate = true;
  }

  private dress(e: Enemy, kind: Kind, id: number) {
    const t = TYPES[kind];
    e.id = id;
    e.kind = kind;
    e.mesh.geometry = this.geos[kind];
    e.mesh.scale.setScalar(t.scale);
    e.radius = t.radius;
    e.hp = e.maxHp = t.hp;
    e.flares = t.flares;
    e.bank = e.flash = 0;
    e.samples.length = 0;
    e.alive = true;
    e.mesh.visible = true;
  }

  private ready(e: Enemy, kind: Kind, wave: number, prey: Jet) {
    const t = TYPES[kind];
    this.dress(e, kind, ++this.lastId);
    e.prey = prey;
    e.speed = 175 + Math.random() * 35 + Math.min(wave, 8) * 6 + t.speed;
    e.turnRate = (0.6 + Math.min(wave, 6) * 0.06 + Math.random() * 0.15) * t.turn;
    e.state = 'attack';
    e.timer = 0;
    e.fireCooldown = (4 + Math.random() * 5) * this.reload;
  }

  /** One bandit taking off from a given spot (the airbase). */
  launch(kind: Kind, pos: THREE.Vector3, dir: THREE.Vector3, wave: number, prey: Jet) {
    const e = this.list.find((x) => !x.alive);
    if (!e) return;
    this.ready(e, kind, wave, prey);
    e.pos.copy(pos);
    e.dir.copy(dir).normalize();
  }

  get aliveCount() {
    let n = 0;
    for (const e of this.list) if (e.alive) n++;
    return n;
  }

  find(id: number) {
    return this.list.find((e) => e.alive && e.id === id);
  }

  clear() {
    this.ghosts.clear();
    this.lastAt = -Infinity;
    for (const e of this.list) {
      e.alive = false;
      e.mesh.visible = false;
    }
    this.updateGlow();
  }

  /** Spawn a wave of bandits, each ahead of the jet that `next` gives it, spread across the windscreen. */
  spawnWave(kinds: string, next: () => Jet, wave: number) {
    let spawned = 0;
    for (const e of this.list) {
      if (spawned >= kinds.length) break;
      if (e.alive) continue;
      const player = next();
      const ang = player.heading + (Math.random() - 0.5) * 1.3;
      const dist = 2600 + Math.random() * 1400;
      e.pos.set(
        player.pos.x - Math.sin(ang) * dist,
        THREE.MathUtils.clamp(player.pos.y + (Math.random() - 0.5) * 500, 250, 2200),
        player.pos.z - Math.cos(ang) * dist,
      );
      e.pos.y = Math.max(e.pos.y, this.ground(e.pos.x, e.pos.z) + 250);
      e.dir.subVectors(player.pos, e.pos).normalize();
      this.ready(e, kinds[spawned] as Kind, wave, player);
      spawned++;
    }
  }

  /**
   * `tryFire` is asked when a bandit has its prey in its sights; it returns
   * true if a missile actually left the rail.
   */
  update(dt: number, wave: number, tryFire: (e: Enemy) => boolean) {
    for (const e of this.list) {
      if (!e.alive) continue;
      const player = e.prey;
      const toP = tmpA.subVectors(player.pos, e.pos);
      const dist = toP.length();

      // Desired direction.
      const desired = tmpB;
      if (e.state === 'attack') {
        desired.copy(player.pos).addScaledVector(player.fwd, player.speed * 0.8).sub(e.pos).normalize();
        e.fireCooldown -= dt;
        if (e.fireCooldown <= 0 && dist > 700 && dist < TYPES[e.kind].reach && e.dir.dot(tmpC.copy(toP).divideScalar(dist)) > 0.94) {
          if (tryFire(e)) e.fireCooldown = (Math.max(4, 10 - wave * 0.6) + Math.random() * 4) * TYPES[e.kind].reload * this.reload;
          else e.fireCooldown = 1;
        }
        if (dist < 380) {
          e.state = 'extend';
          e.timer = 2.5 + Math.random() * 2;
          e.jink.set(Math.random() - 0.5, (Math.random() - 0.4) * 0.6, Math.random() - 0.5).normalize();
        }
      } else {
        desired.copy(e.dir).addScaledVector(e.jink, 0.6).normalize();
        e.timer -= dt;
        if (e.timer <= 0) e.state = 'attack';
      }
      // Terrain avoidance: climb when the ground ahead comes up.
      const gHere = this.ground(e.pos.x, e.pos.z);
      const gAhead = Math.max(gHere, this.ground(e.pos.x + e.dir.x * 500, e.pos.z + e.dir.z * 500));
      const clear = e.pos.y - gAhead;
      if (clear < 200) desired.y = Math.max(desired.y, 0.35 + (200 - clear) / 300);
      if (e.pos.y > 2600) desired.y = Math.min(desired.y, -0.25);
      desired.y = THREE.MathUtils.clamp(desired.y, -0.7, 0.7);
      desired.normalize();

      // Steer with a limited turn rate, and bank into the turn.
      const prevX = e.dir.x;
      const prevZ = e.dir.z;
      e.dir.lerp(desired, Math.min(1, e.turnRate * dt)).normalize();
      const yawRate = (prevZ * e.dir.x - prevX * e.dir.z) / Math.max(dt, 1e-4);
      const targetBank = THREE.MathUtils.clamp(-yawRate * 1.6, -1.25, 1.25);
      e.bank += (targetBank - e.bank) * Math.min(1, dt * 3);

      e.pos.addScaledVector(e.dir, e.speed * dt);
      if (e.pos.y < gHere + 30) e.pos.y = gHere + 30;

      // Fell far behind or away? Bring it back in front.
      if (dist > 6500) {
        const ang = player.heading + (Math.random() - 0.5) * 1.0;
        e.pos.set(player.pos.x - Math.sin(ang) * 3500, player.pos.y + (Math.random() - 0.5) * 300, player.pos.z - Math.cos(ang) * 3500);
        e.pos.y = Math.max(e.pos.y, 250, this.ground(e.pos.x, e.pos.z) + 250);
        e.dir.subVectors(player.pos, e.pos).normalize();
        e.state = 'attack';
      }

      this.show(e, dt);
    }
    this.updateGlow();
  }

  /** Put the model where the bandit is. */
  private show(e: Enemy, dt: number) {
    // Orientation: nose along dir, rolled by bank.
    bz.copy(e.dir).negate();
    by.copy(UP).applyAxisAngle(e.dir, e.bank);
    bx.crossVectors(by, bz).normalize();
    by.crossVectors(bz, bx);
    basis.makeBasis(bx, by, bz);
    e.mesh.quaternion.setFromRotationMatrix(basis);
    e.mesh.position.copy(e.pos);

    const mat = e.mesh.material as THREE.MeshStandardMaterial;
    if (e.flash > 0) {
      e.flash -= dt;
      mat.emissive.setRGB(1, 0.55, 0.2);
      mat.emissiveIntensity = Math.max(0, e.flash * 8);
    } else if (mat.emissiveIntensity !== 0) {
      mat.emissiveIntensity = 0;
    }
  }

  // ---- squads: the host flies the bandits and reports them, the others draw them

  /** Every live bandit, for the squad. */
  report() {
    const r = (n: number, k: number) => Math.round(n * k) / k;
    return this.list.filter((e) => e.alive).map((e) => [
      e.id, KINDS.indexOf(e.kind), ...e.pos.toArray().map((n) => r(n, 10)), ...e.dir.toArray().map((n) => r(n, 1e3)),
      r(e.bank, 100), r(e.hp, 10), e.flares, Math.round(e.speed),
    ]);
  }

  /** The host's report, stamped with its clock. Damaged rows are ignored. */
  hear(at: number, rows: unknown[]) {
    if (at <= this.lastAt) return;
    this.clock.hear(at, this.lastAt === -Infinity);
    this.lastAt = at;
    const now = performance.now();
    const there = new Set<number>();
    for (const row of rows) {
      if (!numbers(row, 12)) continue;
      const [id, kind, x, y, z, dx, dy, dz, bank, hp, flares, speed] = row;
      const ghost = this.ghosts.get(id);
      if (!KINDS[kind] || (ghost && now < ghost)) continue;
      there.add(id);
      let e = this.find(id);
      const fresh = !e;
      if (!e) {
        e = this.list.find((s) => !s.alive);
        if (!e) continue;
        this.dress(e, KINDS[kind], id);
        e.hp = hp;
        e.flares = flares;
      }
      // Our own hits may not have reached the host yet, and nothing heals.
      e.hp = Math.min(e.hp, hp);
      e.flares = Math.min(e.flares, flares);
      e.speed = speed;
      const pos = new THREE.Vector3(x, y, z);
      const last = e.samples[e.samples.length - 1];
      if (last && last.pos.distanceTo(pos) > JUMP) e.samples.length = 0;
      e.samples.push({ at, pos, dir: new THREE.Vector3(dx, dy, dz).normalize(), bank });
      if (e.samples.length > 20) e.samples.shift();
      if (fresh) {
        e.pos.copy(pos);
        e.dir.copy(e.samples[0].dir);
      }
    }
    for (const e of this.list) {
      if (e.alive && !there.has(e.id)) e.alive = e.mesh.visible = false;
    }
  }

  /** We shot this one down: keep it gone until the host agrees, or doesn't. */
  ghost(e: Enemy) {
    this.ghosts.set(e.id, performance.now() + GHOST);
  }

  /** `update` for pilots who aren't the host: fly along the reports. */
  follow(dt: number) {
    const at = this.clock.now - DELAY;
    for (const e of this.list) {
      if (!e.alive || !e.samples.length) continue;
      const s = e.samples;
      while (s.length > 2 && s[1].at <= at) s.shift();
      const [a, b] = s;
      if (b && at < b.at) {
        const k = THREE.MathUtils.clamp((at - a.at) / (b.at - a.at), 0, 1);
        e.pos.lerpVectors(a.pos, b.pos, k);
        e.dir.lerpVectors(a.dir, b.dir, k).normalize();
        e.bank = a.bank + (b.bank - a.bank) * k;
      } else {
        const l = b ?? a;
        e.pos.copy(l.pos).addScaledVector(l.dir, (e.speed * THREE.MathUtils.clamp(at - l.at, 0, GUESS)) / 1000);
        e.dir.copy(l.dir);
        e.bank = l.bank;
      }
      this.show(e, dt);
    }
    this.updateGlow();
  }
}
