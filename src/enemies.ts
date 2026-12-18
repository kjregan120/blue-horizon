import * as THREE from 'three';
import { makeJetGeometry, type Player } from './player';
import { makeHeavyGeometry } from './props';
import { radialTexture } from './fx';

export const ENEMY_RADIUS = 14; // generous hit sphere: friendly to touch aiming

type State = 'attack' | 'extend';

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

export class Enemy {
  mesh: THREE.Mesh;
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

  constructor(scene: THREE.Scene, max = 14) {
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

  private ready(e: Enemy, kind: Kind, wave: number) {
    const t = TYPES[kind];
    e.kind = kind;
    e.mesh.geometry = this.geos[kind];
    e.mesh.scale.setScalar(t.scale);
    e.radius = t.radius;
    e.hp = e.maxHp = t.hp;
    e.flares = t.flares;
    e.speed = 175 + Math.random() * 35 + Math.min(wave, 8) * 6 + t.speed;
    e.turnRate = (0.6 + Math.min(wave, 6) * 0.06 + Math.random() * 0.15) * t.turn;
    e.state = 'attack';
    e.timer = e.bank = e.flash = 0;
    e.fireCooldown = (4 + Math.random() * 5) * this.reload;
    e.alive = true;
    e.mesh.visible = true;
  }

  /** One bandit taking off from a given spot (the airbase). */
  launch(kind: Kind, pos: THREE.Vector3, dir: THREE.Vector3, wave: number) {
    const e = this.list.find((x) => !x.alive);
    if (!e) return;
    this.ready(e, kind, wave);
    e.pos.copy(pos);
    e.dir.copy(dir).normalize();
  }

  get aliveCount() {
    let n = 0;
    for (const e of this.list) if (e.alive) n++;
    return n;
  }

  clear() {
    for (const e of this.list) {
      e.alive = false;
      e.mesh.visible = false;
    }
    this.updateGlow();
  }

  /** Spawn a wave of bandits ahead of the player, spread across the windscreen. */
  spawnWave(kinds: string, player: Player, wave: number) {
    let spawned = 0;
    for (const e of this.list) {
      if (spawned >= kinds.length) break;
      if (e.alive) continue;
      const ang = player.heading + (Math.random() - 0.5) * 1.3;
      const dist = 2600 + Math.random() * 1400;
      e.pos.set(
        player.pos.x - Math.sin(ang) * dist,
        THREE.MathUtils.clamp(player.pos.y + (Math.random() - 0.5) * 500, 250, 2200),
        player.pos.z - Math.cos(ang) * dist,
      );
      e.pos.y = Math.max(e.pos.y, this.ground(e.pos.x, e.pos.z) + 250);
      e.dir.subVectors(player.pos, e.pos).normalize();
      this.ready(e, kinds[spawned] as Kind, wave);
      spawned++;
    }
  }

  /**
   * `tryFire` is asked when a bandit has the player in its sights; it returns
   * true if a missile actually left the rail.
   */
  update(dt: number, player: Player, wave: number, tryFire: (e: Enemy) => boolean) {
    for (const e of this.list) {
      if (!e.alive) continue;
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
    this.updateGlow();
  }
}
