import * as THREE from 'three';
import type { Player } from './player';
import type { Enemy } from './enemies';
import { MAX_HEIGHT } from './terrain';

const MAX = 160;
const RATE = 1 / 16;
const MUZZLE = 1150; // m/s added to the jet's own speed
const LIFE = 1.3;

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
const one = new THREE.Vector3(1, 1, 1);
const NEG_Z = new THREE.Vector3(0, 0, -1);
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

/** Twin wing guns firing pooled tracer rounds. */
export class Guns {
  private bullets: Bullet[] = [];
  private mesh: THREE.InstancedMesh;
  /** Height of the ground under a point; set by the game. */
  ground: (x: number, z: number) => number = () => 0;
  private cool = 0;
  private side = 1;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(0.35, 0.35, 16);
    const mat = new THREE.MeshBasicMaterial({ color: '#ffcf6a', fog: false, toneMapped: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX; i++) {
      this.bullets.push({ pos: new THREE.Vector3(), prev: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0 });
      this.mesh.setMatrixAt(i, hidden);
    }
    scene.add(this.mesh);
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
      // Converge on the crosshair at ~450 m.
      const aim = toC.copy(player.pos).addScaledVector(player.fwd, 450).sub(b.pos).normalize();
      b.vel.copy(aim).multiplyScalar(MUZZLE + player.speed);
      // Spread the first step across the frame so tracers don't clump.
      b.pos.addScaledVector(b.vel, Math.random() * dt);
      b.prev.copy(b.pos);
      b.life = LIFE;
      fired++;
    }
    if (!firing) this.cool = Math.max(this.cool, 0);

    for (let i = 0; i < MAX; i++) {
      const b = this.bullets[i];
      if (b.life <= 0) continue;
      b.life -= dt;
      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);

      // Swept hit test: segment vs. sphere.
      seg.subVectors(b.pos, b.prev);
      const len2 = seg.lengthSq();
      for (const e of enemies) {
        if (!e.alive) continue;
        toC.subVectors(e.pos, b.prev);
        const t = THREE.MathUtils.clamp(toC.dot(seg) / len2, 0, 1);
        const dx = b.prev.x + seg.x * t - e.pos.x;
        const dy = b.prev.y + seg.y * t - e.pos.y;
        const dz = b.prev.z + seg.z * t - e.pos.z;
        if (dx * dx + dy * dy + dz * dz < e.radius * e.radius) {
          b.life = 0;
          onHit(e, b.pos);
          break;
        }
      }
      if (b.pos.y < 0 || (b.pos.y < MAX_HEIGHT && b.pos.y < this.ground(b.pos.x, b.pos.z))) b.life = 0;

      if (b.life > 0) {
        q.setFromUnitVectors(NEG_Z, toC.copy(b.vel).normalize());
        m.compose(b.pos, q, one);
        this.mesh.setMatrixAt(i, m);
      } else {
        this.mesh.setMatrixAt(i, hidden);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    return fired;
  }

  clear() {
    for (let i = 0; i < MAX; i++) {
      this.bullets[i].life = 0;
      this.mesh.setMatrixAt(i, hidden);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
