import * as THREE from 'three';
import type { Player } from './player';

const BACK = 28; // metres behind the jet, along its own path
const ABOVE = 7.5;
const FOLLOW = 9; // how closely the camera keeps up with turns, 1/s
const LEAN = 0.25; // how much of the jet's bank the view shares
const CLEAR = 9; // metres between the camera and the ground

const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const want = new THREE.Quaternion();
const from = new THREE.Vector3();
const facing = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

/** The view from behind your own jet. It trails a little, so you see the jet bank and climb. */
export class ChaseView {
  /** How far the view leans, like the jet's own roll. */
  roll = 0;
  private quat = new THREE.Quaternion();
  private share = 0; // 1 in a loop: how far the view rolls right along with the jet
  private lift = 0;
  private fresh = true;

  /** The next picture starts straight behind the jet (a new life, a new scene, just switched on). */
  cut() {
    this.fresh = true;
    this.share = 0;
  }

  /** `push` 0..1 moves the camera back while boosting. `calm`: stay upright while the jet loops. */
  place(camera: THREE.PerspectiveCamera, player: Player, dt: number, push: number, ground: (x: number, z: number) => number, calm = false) {
    if (calm) player.calmView(want, LEAN);
    else {
      // Over the top with the jet in a loop, then ease back to leaning only a little.
      const looping = player.move === 'loop';
      this.share = THREE.MathUtils.clamp(this.share + (looping ? dt * 4 : -dt * 1.2), 0, 1);
      want.setFromEuler(euler.set(player.pitch, player.heading, player.roll * (LEAN + (1 - LEAN) * this.share)));
    }
    if (this.fresh) this.quat.copy(want);
    else this.quat.slerp(want, 1 - Math.exp(-dt * FOLLOW));
    camera.quaternion.copy(this.quat);
    camera.position.set(0, ABOVE, BACK + push * 6).applyQuaternion(this.quat).add(player.pos);
    // A ridge the jet has just cleared can be higher than the camera: rise at once, sink back slowly.
    const short = ground(camera.position.x, camera.position.z) + CLEAR - camera.position.y;
    this.lift = Math.max(0, short, this.fresh ? 0 : this.lift - dt * 25);
    camera.position.y += this.lift;
    this.roll = euler.setFromQuaternion(this.quat).z;
    this.fresh = false;
  }

  /** Jet lost: hang back and turn to watch it go down. `t` is seconds since. */
  watchFall(camera: THREE.PerspectiveCamera, player: Player, jet: THREE.Vector3, t: number, dt: number, ground: (x: number, z: number) => number) {
    from.set(0, ABOVE + t * 6, BACK).applyQuaternion(this.quat).add(player.pos).addScaledVector(player.fwd, player.speed * 0.45 * t);
    from.y = Math.max(from.y, ground(from.x, from.z) + 25);
    camera.position.copy(from);
    want.setFromRotationMatrix(facing.lookAt(from, jet, UP));
    this.quat.slerp(want, 1 - Math.exp(-dt * 4));
    camera.quaternion.copy(this.quat);
    this.roll = 0;
    this.fresh = true;
  }
}
