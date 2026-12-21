import * as THREE from 'three';
import type { Jet } from './player';
import { numbers } from './net';
import { Enemy } from './enemies';
import type { Effects } from './fx';
import { makeAirbaseGeometry, makeBatteryGeometry, makeCommandJetGeometry, makeDestroyerGeometry } from './props';

export type BossKind = 'ship' | 'battery' | 'airbase' | 'jet';

interface BossType {
  name: string;
  orders: string;
  make: () => THREE.BufferGeometry;
  radius: number;
  speed: number;
  /** Height of the aim point above the model's base. */
  aimY: number;
  /** Half-size of the area that smokes and burns, along and across. */
  burn: [number, number];
  /** Seconds between missiles: base plus random. */
  reload: [number, number];
}

export const BOSSES: Record<BossKind, BossType> = {
  ship: { name: 'DESTROYER', orders: 'SINK IT', make: makeDestroyerGeometry, radius: 40, speed: 7, aimY: 9, burn: [60, 10], reload: [4.5, 2.5] },
  battery: { name: 'COASTAL BATTERY', orders: 'TAKE IT OUT', make: makeBatteryGeometry, radius: 48, speed: 0, aimY: 14, burn: [35, 35], reload: [3.8, 2] },
  airbase: { name: 'AIRBASE', orders: 'FLATTEN IT', make: makeAirbaseGeometry, radius: 62, speed: 0, aimY: 10, burn: [70, 40], reload: [5.5, 2.5] },
  jet: { name: 'COMMAND JET', orders: 'BRING IT DOWN', make: makeCommandJetGeometry, radius: 38, speed: 165, aimY: 0, burn: [15, 35], reload: [3.6, 2] },
};

type Ground = (x: number, z: number) => number;

const toP = new THREE.Vector3();
const launch = new THREE.Vector3();
const at = new THREE.Vector3();
const UP = THREE.Object3D.DEFAULT_UP;

/**
 * The mission's big target. It wears an Enemy so guns, missiles, lock-on and
 * the radar treat it like any bandit.
 */
export class Boss {
  e: Enemy;
  maxHp = 100;
  kind: BossKind = 'ship';
  /** Difficulty: multiplies the time between missiles. */
  reload = 1;
  /** Seconds since it was destroyed; 0 while it's alive. */
  wrecked = 0;
  private geos = new Map<BossKind, THREE.BufferGeometry>();
  private mat: THREE.MeshStandardMaterial;
  heading = 0;
  private bank = 0;
  private fireCooldown = 6;
  private smokeT = 0;
  private turnCool = 0;
  private scrambleT = 0;
  private scrambles = 0;
  private fallSpeed = 0;
  /** Squads: where the host last said it was, moved on since. */
  private reported = new THREE.Vector3();

  constructor(scene: THREE.Scene, private fx: Effects) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.2, flatShading: true });
    this.e = new Enemy(new THREE.BufferGeometry(), mat);
    this.mat = this.e.mesh.material as THREE.MeshStandardMaterial;
    this.e.boss = true;
    scene.add(this.e.mesh);
  }

  get alive() {
    return this.e.alive;
  }
  get type() {
    return BOSSES[this.kind];
  }

  /** Place the target with its base at (x, y, z). `heading` copies the host's instead of picking one. */
  spawn(kind: BossKind, player: Jet, hp: number, x: number, y: number, z: number, heading?: number) {
    const e = this.e;
    const t = BOSSES[kind];
    this.kind = kind;
    if (!this.geos.has(kind)) this.geos.set(kind, t.make());
    e.mesh.geometry = this.geos.get(kind)!;
    this.mat.color.set('#ffffff');
    // Ships cross your path, the battery's guns face you, the runway lies
    // across your nose and the command jet heads off to one side.
    const turn = { ship: Math.PI / 2 + (Math.random() - 0.5) * 0.8, battery: Math.PI, airbase: 1.1, jet: 0.9 }[kind];
    this.heading = heading ?? player.heading + turn;
    e.radius = t.radius;
    e.speed = t.speed;
    e.pos.set(x, y + t.aimY, z);
    this.reported.copy(e.pos);
    e.dir.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
    e.hp = e.maxHp = this.maxHp = hp;
    e.alive = true;
    e.flash = 0;
    e.mesh.visible = true;
    e.mesh.position.set(x, y, z);
    e.mesh.rotation.set(0, this.heading, 0, 'YXZ');
    this.bank = this.wrecked = this.fallSpeed = this.turnCool = 0;
    this.fireCooldown = 5;
    this.scrambleT = 9;
    this.scrambles = 6;
  }

  /** Would a jet at `p` hit the structure? (The command jet is handled as a mid-air collision.) */
  touches(p: THREE.Vector3) {
    if (!this.e.mesh.visible || this.kind === 'jet' || (this.kind === 'ship' && this.wrecked > 0)) return false;
    at.copy(p).sub(this.e.mesh.position).applyAxisAngle(UP, -this.heading);
    if (this.kind === 'ship') return Math.abs(at.x) < 12 && Math.abs(at.z) < 80 && at.y < 24;
    if (this.kind === 'battery') return Math.hypot(at.x, at.z) < 50 && at.y < 26;
    return at.x > -64 && at.x < 14 && Math.abs(at.z) < 96 && at.y < 22;
  }

  hide() {
    this.e.alive = false;
    this.e.mesh.visible = false;
    this.wrecked = 0;
  }

  destroy() {
    this.e.alive = false;
    this.wrecked = 0.001;
    if (this.kind !== 'ship') this.mat.color.set('#4a4542'); // scorched
  }

  /** A random point on the burning structure, in world space. */
  private burnPoint() {
    const [along, across] = this.type.burn;
    at.set((Math.random() - 0.5) * 2 * across, 4 + Math.random() * 14, (Math.random() - 0.5) * 2 * along);
    return at.applyAxisAngle(UP, this.heading).add(this.e.mesh.position);
  }

  /**
   * `tryFire` launches a missile and returns whether it left the rail.
   * `scramble` is asked for a fresh bandit (airbase only).
   */
  update(
    dt: number,
    player: Jet,
    tryFire: (from: Enemy, dir: THREE.Vector3) => boolean,
    ground: Ground,
    scramble: (from: THREE.Vector3, dir: THREE.Vector3) => void,
  ) {
    const e = this.e;
    if (!e.mesh.visible) return;
    if (this.wrecked > 0) {
      this.updateWreck(dt, ground);
      return;
    }

    if (this.kind === 'ship') this.sail(dt, ground);
    else if (this.kind === 'jet') this.fly(dt, player, ground);
    else if (this.kind === 'airbase') {
      this.scrambleT -= dt;
      if (this.scrambleT <= 0 && this.scrambles > 0) {
        this.scrambleT = 13;
        this.scrambles--;
        // Off the end of the runway, nose up.
        at.set(75, 60, -380).applyAxisAngle(UP, this.heading).add(e.mesh.position);
        scramble(at, launch.copy(e.dir).setY(0.35).normalize());
      }
    }

    this.showDamage(dt);

    // Missiles once you're in range.
    this.fireCooldown -= dt;
    const dist = toP.subVectors(player.pos, e.pos).length();
    if (this.fireCooldown <= 0 && dist < 4200 && dist > 500) {
      launch.copy(toP).divideScalar(dist);
      if (this.kind !== 'jet') launch.y = Math.max(launch.y, 0.5);
      launch.normalize();
      const [base, extra] = this.type.reload;
      this.fireCooldown = tryFire(e, launch) ? (base + Math.random() * extra) * this.reload : 1;
    }
  }

  /** Its position and health, for the squad. */
  report() {
    const r = (n: number, k: number) => Math.round(n * k) / k;
    return [...this.e.pos.toArray().map((n) => r(n, 10)), r(this.heading, 1e3), r(this.bank, 1e3), r(this.e.hp, 10)];
  }

  /** The host's report. */
  hear(row: unknown) {
    if (!this.alive || !numbers(row, 6)) return;
    const [x, y, z, heading, bank, hp] = row;
    this.reported.set(x, y, z);
    this.heading = heading;
    this.bank = bank;
    this.e.hp = Math.min(this.e.hp, hp);
  }

  /** `update` for pilots who aren't the host: it moves so steadily that easing towards the reports is enough. */
  follow(dt: number, ground: Ground) {
    const e = this.e;
    if (!e.mesh.visible) return;
    if (this.wrecked > 0) {
      this.updateWreck(dt, ground);
      return;
    }
    if (this.type.speed) {
      e.dir.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
      this.reported.addScaledVector(e.dir, e.speed * dt);
      e.pos.addScaledVector(e.dir, e.speed * dt).lerp(this.reported, Math.min(1, dt * 3));
      e.mesh.position.copy(e.pos);
      if (this.kind === 'ship') e.mesh.position.y = 0;
      e.mesh.rotation.set(0, this.heading, this.bank, 'YXZ');
    }
    this.showDamage(dt);
  }

  private showDamage(dt: number) {
    const e = this.e;
    // Burning once badly hurt.
    if (e.hp < this.maxHp * 0.5) {
      this.smokeT += dt * (e.hp < this.maxHp * 0.25 ? 16 : 7);
      while (this.smokeT >= 1) {
        this.smokeT -= 1;
        this.fx.trail(this.burnPoint(), true);
      }
    }

    if (e.flash > 0) {
      e.flash -= dt;
      this.mat.emissive.setRGB(1, 0.55, 0.2);
      this.mat.emissiveIntensity = Math.max(0, e.flash * 4);
    } else if (this.mat.emissiveIntensity !== 0) this.mat.emissiveIntensity = 0;
  }

  private sail(dt: number, ground: Ground) {
    const e = this.e;
    // Come about before running aground.
    this.turnCool -= dt;
    if (this.turnCool <= 0 && ground(e.pos.x + e.dir.x * 160, e.pos.z + e.dir.z * 160) > -6) {
      this.turnCool = 20;
      this.heading += Math.PI;
      e.dir.negate();
      e.mesh.rotation.y = this.heading;
    }
    e.pos.addScaledVector(e.dir, e.speed * dt);
    e.mesh.position.set(e.pos.x, 0, e.pos.z);
  }

  private fly(dt: number, player: Jet, ground: Ground) {
    const e = this.e;
    toP.subVectors(player.pos, e.pos);
    // Wide, stately turns that keep it in the fight: come back when far, else cruise.
    const want = Math.atan2(-toP.x, -toP.z);
    const off = Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading));
    const rate = Math.hypot(toP.x, toP.z) > 2600 ? THREE.MathUtils.clamp(off, -1, 1) * 0.16 : 0.05;
    this.heading += rate * dt;
    this.bank += (rate * 2.2 - this.bank) * Math.min(1, dt);
    e.dir.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
    const floor = Math.max(
      ground(e.pos.x, e.pos.z),
      ground(e.pos.x + e.dir.x * 800, e.pos.z + e.dir.z * 800),
      ground(e.pos.x + e.dir.x * 1600, e.pos.z + e.dir.z * 1600),
    );
    const alt = Math.max(1000, floor + 350);
    e.pos.y += THREE.MathUtils.clamp((alt - e.pos.y) * 0.4, -30, 60) * dt;
    e.pos.addScaledVector(e.dir, e.speed * dt);
    e.mesh.position.copy(e.pos);
    e.mesh.rotation.set(0, this.heading, this.bank, 'YXZ');
    launch.set(1, 0, 0).applyQuaternion(e.mesh.quaternion);
    this.fx.wingtips(e.pos, launch, e.dir, e.speed * dt, 4, 5, 49);
  }

  private updateWreck(dt: number, ground: Ground) {
    const e = this.e;
    const m = e.mesh;
    this.wrecked += dt;
    const t = this.wrecked;
    this.mat.emissiveIntensity = 0;
    if (this.kind === 'ship') {
      m.position.y -= dt * 2.2;
      m.rotation.z = Math.min(0.35, t * 0.05);
      m.rotation.x = Math.min(0.12, t * 0.02);
      if (t > 12) m.visible = false;
    } else if (this.kind === 'jet') {
      // Rolls over and goes down trailing fire.
      this.fallSpeed += 38 * dt;
      m.position.addScaledVector(e.dir, e.speed * dt);
      m.position.y -= this.fallSpeed * dt;
      m.rotation.z += dt * 0.35;
      m.rotation.x = Math.max(-0.9, m.rotation.x - dt * 0.2);
      for (let i = 0; i < 3; i++) this.fx.trail(this.burnPoint(), true);
      if (m.position.y < Math.max(0, ground(m.position.x, m.position.z))) {
        this.fx.explode(m.position, launch.set(0, 25, 0), 2.6);
        m.visible = false;
        return;
      }
    }
    if (Math.random() < dt * 6 && t < 6) this.fx.explode(this.burnPoint(), launch.set(0, 6, 0));
    if (Math.random() < dt * 14) this.fx.trail(this.burnPoint(), true);
  }
}
