import * as THREE from 'three';
import type { Jet, Player } from './player';
import type { Enemy } from './enemies';
import { radialTexture } from './fx';
import { MAX_HEIGHT } from './terrain';

const MAX = 160;
const RATE = 1 / 32;
/** Damage per round: many light rounds, so the stream looks solid without hitting harder. */
export const GUN_DAMAGE = 0.5;
const MUZZLE = 1150; // m/s added to the jet's own speed
const LIFE = 1.6;

interface Bullet {
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
}

const seg = new THREE.Vector3();
const toC = new THREE.Vector3();
const q = new THREE.Quaternion();
const m = new THREE.Matrix4();
const size = new THREE.Vector3();
const NEG_Z = new THREE.Vector3(0, 0, -1);
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

/** Twin wing guns firing pooled tracer rounds. */
export class Guns {
  private bullets: Bullet[] = [];
  private mesh: THREE.InstancedMesh;
  private glow: THREE.Points;
  private rounds = 0;
  /** A round hit the ground or burned out in the air; about a third of them flash. */
  onBurst: (at: THREE.Vector3) => void = () => {};
  /** Height of the ground under a point; set by the game. */
  ground: (x: number, z: number) => number = () => 0;
  /** Someone under guard: rounds bounce off. */
  ward: { pos: THREE.Vector3; radius: number; active: boolean } | null = null;
  onBounce: (at: THREE.Vector3) => void = () => {};
  private cool = 0;
  private side = 1;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(0.3, 0.3, 42);
    const mat = new THREE.MeshBasicMaterial({ color: '#ffb35c', fog: false, toneMapped: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX; i++) {
      this.bullets.push({ pos: new THREE.Vector3(), prev: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0 });
      this.mesh.setMatrixAt(i, hidden);
    }
    scene.add(this.mesh);
    // A red-hot glow on every round, the same size on screen however far away it is.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX * 3).fill(-9999), 3).setUsage(THREE.DynamicDrawUsage));
    this.glow = new THREE.Points(g, new THREE.PointsMaterial({
      size: 14, sizeAttenuation: false, transparent: true, depthWrite: false, fog: false, toneMapped: false,
      // Painted over, not added: adding light would wash out to white against a bright sky.
      map: radialTexture([[0, 'rgba(255,240,190,1)'], [0.22, 'rgba(255,140,40,1)'], [0.5, 'rgba(255,45,15,0.75)'], [1, 'rgba(255,20,0,0)']]),
    }));
    this.glow.frustumCulled = false;
    this.glow.renderOrder = 8;
    scene.add(this.glow);
  }

  /** Returns how many rounds were fired this frame (for sound). */
  update(dt: number, firing: boolean, player: Player, enemies: Enemy[], onHit: (e: Enemy, at: THREE.Vector3) => void) {
    let fired = 0;
    this.cool -= dt;
    while (firing && this.cool <= 0) {
      this.cool += RATE;
      const b = this.bullets.find((x) => x.life <= 0);
      if (!b) break;
      this.side = -this.side;
      b.pos.copy(player.pos)
        .addScaledVector(player.right, this.side * 3.2)
        .addScaledVector(player.up, -1.6)
        .addScaledVector(player.fwd, 6);
      // Converge on the crosshair at ~800 m.
      const aim = toC.copy(player.pos).addScaledVector(player.fwd, 800).sub(b.pos).normalize();
      b.vel.copy(aim).multiplyScalar(MUZZLE + player.speed);
      // Spread the first step across the frame so tracers don't clump.
      b.pos.addScaledVector(b.vel, Math.random() * dt);
      b.prev.copy(b.pos);
      b.life = LIFE;
      fired++;
    }
    if (!firing) this.cool = Math.max(this.cool, 0);

    const at = this.glow.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < MAX; i++) {
      const b = this.bullets[i];
      if (b.life <= 0) {
        at.setY(i, -9999);
        continue;
      }
      b.life -= dt;
      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);

      // Swept hit test: segment vs. sphere.
      seg.subVectors(b.pos, b.prev);
      const len2 = seg.lengthSq();
      let hit = false;
      for (const e of enemies) {
        if (!e.alive) continue;
        toC.subVectors(e.pos, b.prev);
        const t = THREE.MathUtils.clamp(toC.dot(seg) / len2, 0, 1);
        const dx = b.prev.x + seg.x * t - e.pos.x;
        const dy = b.prev.y + seg.y * t - e.pos.y;
        const dz = b.prev.z + seg.z * t - e.pos.z;
        if (dx * dx + dy * dy + dz * dz < e.radius * e.radius) {
          b.life = 0;
          hit = true;
          onHit(e, b.pos);
          break;
        }
      }
      if (b.life > 0 && this.ward?.active) {
        toC.subVectors(this.ward.pos, b.prev);
        const t = THREE.MathUtils.clamp(toC.dot(seg) / len2, 0, 1);
        toC.copy(b.prev).addScaledVector(seg, t).sub(this.ward.pos);
        if (toC.lengthSq() < this.ward.radius * this.ward.radius) {
          toC.normalize();
          if (b.vel.dot(toC) < 0) {
            b.vel.reflect(toC).multiplyScalar(0.7);
            b.pos.copy(this.ward.pos).addScaledVector(toC, this.ward.radius);
            b.life = Math.min(b.life, 0.35);
            this.onBounce(b.pos);
          }
        }
      }
      if (b.pos.y < 0 || (b.pos.y < MAX_HEIGHT && b.pos.y < this.ground(b.pos.x, b.pos.z))) b.life = 0;

      if (b.life > 0) {
        q.setFromUnitVectors(NEG_Z, toC.copy(b.vel).normalize());
        // Thicker and longer with distance, so the stream can be followed all the way out.
        const far = b.pos.distanceTo(player.pos);
        size.set(1 + far * 0.008, 1 + far * 0.008, 1 + far * 0.002);
        m.compose(b.pos, q, size);
        this.mesh.setMatrixAt(i, m);
        at.setXYZ(i, b.pos.x, b.pos.y, b.pos.z);
      } else {
        this.mesh.setMatrixAt(i, hidden);
        at.setY(i, -9999);
        if (!hit && ++this.rounds % 3 === 0) this.onBurst(b.pos);
      }
    }
    at.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    return fired;
  }

  /** One tracer from a teammate's guns, for show. */
  tracer(jet: Jet) {
    const b = this.bullets.find((x) => x.life <= 0);
    if (!b) return;
    this.side = -this.side;
    b.vel.copy(jet.fwd).multiplyScalar(MUZZLE + jet.speed);
    b.pos.copy(jet.pos).addScaledVector(jet.right, this.side * 3.2).addScaledVector(jet.fwd, 6 + Math.random() * 60);
    b.prev.copy(b.pos);
    b.life = LIFE;
  }

  clear() {
    for (let i = 0; i < MAX; i++) {
      this.bullets[i].life = 0;
      this.mesh.setMatrixAt(i, hidden);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    const at = this.glow.geometry.getAttribute('position') as THREE.BufferAttribute;
    (at.array as Float32Array).fill(-9999);
    at.needsUpdate = true;
  }
}
