import * as THREE from 'three';
import { makeJetGeometry, type Player } from './player';

export const ENEMY_RADIUS = 14; // generous hit sphere: friendly to touch aiming

type State = 'attack' | 'extend';

export class Enemy {
  mesh: THREE.Mesh;
  pos = new THREE.Vector3();
  dir = new THREE.Vector3(0, 0, 1);
  speed = 190;
  hp = 5;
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
  /** Height of the ground under a point; set by the game. */
  ground: (x: number, z: number) => number = () => 0;

  constructor(scene: THREE.Scene, max = 14) {
    const geo = makeJetGeometry();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35, flatShading: true });
    for (let i = 0; i < max; i++) {
      const e = new Enemy(geo, mat);
      e.mesh.scale.setScalar(1.15);
      scene.add(e.mesh);
      this.list.push(e);
    }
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
  }

  /** Spawn `count` bandits ahead of the player, spread across the windscreen. */
  spawnWave(count: number, player: Player, wave: number) {
    let spawned = 0;
    for (const e of this.list) {
      if (spawned >= count) break;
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
      e.speed = 175 + Math.random() * 35 + wave * 6;
      e.turnRate = 0.6 + Math.min(wave, 6) * 0.06 + Math.random() * 0.15;
      e.hp = 5;
      e.state = 'attack';
      e.timer = 0;
      e.bank = 0;
      e.flash = 0;
      e.fireCooldown = 4 + Math.random() * 5;
      e.alive = true;
      e.mesh.visible = true;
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
        if (e.fireCooldown <= 0 && dist > 700 && dist < 2600 && e.dir.dot(tmpC.copy(toP).divideScalar(dist)) > 0.94) {
          if (tryFire(e)) e.fireCooldown = Math.max(4, 10 - wave * 0.6) + Math.random() * 4;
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
  }
}
