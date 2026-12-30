import * as THREE from 'three';
import type { Input } from './input';

const BELLY = 8; // metres from the jet's centre to whatever it can hit
const PITCH_RATE = 0.95; // radians/s at full stick
const CEILING = 3200;
const MAX_ROLL = 1.15; // ~66 degrees
const MAX_PITCH = 1.2;
const CRUISE = 210; // m/s
const BOOST = 330;
const ROLL_TIME = 1.05; // seconds for a barrel roll
const ROLL_SLIDE = 38; // metres a second sideways, at its fastest
const LOOP_RATE = 1.8; // radians/s round a loop...
const LOOP_RADIUS = 140; // ...unless that makes it wider than this
const REST = 2; // seconds between moves
const PULL_OVER = 1.6; // seconds of holding the nose up before it goes on into a loop

export type Trick = 'left' | 'right' | 'loop';
/** Why a move didn't start. */
export type Refusal = 'busy' | 'low' | 'high';

/** A jet as others see it: this device's Player, or a teammate's. */
export interface Jet {
  pos: THREE.Vector3;
  fwd: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  speed: number;
  heading: number;
}

/**
 * Arcade flight: the stick banks and pitches the jet, bank turns it, and it levels
 * itself gently when you let go. It never flips upside down by steering, which keeps
 * touch play easy; barrel rolls and loops are set moves, flown for you (`trick`).
 */
export class Player {
  pos = new THREE.Vector3(0, 650, 0);
  heading = 0;
  pitch = 0;
  roll = 0;
  speed = CRUISE;
  boosting = false;
  lowAlt = false;
  pulling = false;
  breaking = false;
  /** Set when the jet hit land or sea this frame. The game blows it up; in menus it just skips off. */
  struck = false;
  /** The move being flown, if any. */
  move: Trick | null = null;
  /** Extra roll on top of `roll`, from a barrel roll. */
  spin = 0;
  /** Barrel rolls begun so far: each gives a missile one chance to be fooled. */
  rolls = 0;
  private moveT = 0;
  private from = 0; // pitch (loop) as the move began
  private pulled = 0; // seconds the stick has been held right back
  private rest = 0;
  private righting = 0; // spin left to take out after a broken-off loop
  /** Automatic pull-up near the ground, radians/s (0 = none). */
  pullUp = 1.5;
  /** Height of the ground (land or sea) under a point; set by the game. */
  ground: (x: number, z: number) => number = () => 0;
  quat = new THREE.Quaternion();
  fwd = new THREE.Vector3(0, 0, -1);
  right = new THREE.Vector3(1, 0, 0);
  up = new THREE.Vector3(0, 1, 0);
  private euler = new THREE.Euler(0, 0, 0, 'YXZ');

  reset() {
    this.pos.set(0, 650, 0);
    this.heading = this.pitch = this.roll = 0;
    this.speed = CRUISE;
    this.steady();
  }

  /** Drop any move at once: a new life or a new scene. */
  steady() {
    this.move = null;
    this.spin = this.moveT = this.rest = this.righting = this.pulled = 0;
  }

  /** In a barrel roll. */
  get rolling() {
    return this.move === 'left' || this.move === 'right';
  }

  /** Upside down, part way round a loop. */
  get inverted() {
    return Math.cos(this.pitch) < 0;
  }

  /** Pitch and spin for a view that mustn't tumble: only a hint of the move. */
  get calmPitch() {
    if (this.move !== 'loop') return this.pitch;
    const left = 1 - (this.pitch - this.from) / (Math.PI * 2 - this.from);
    return this.from * left + 0.3 * (Math.sin(this.pitch) - Math.sin(this.from) * left);
  }

  /** The nose has been held up long enough, wings near level, to carry on over the top. */
  get pullingOver() {
    return !this.move && this.pulled >= PULL_OVER && this.pitch > 1.1 && Math.abs(this.roll) < 0.4;
  }

  /** Begin a barrel roll or a loop. Returns why not, if it can't. */
  trick(t: Trick): Refusal | null {
    if (this.move || this.rest > 0 || this.righting) return 'busy';
    const over = (d: number) => this.pos.y - this.ground(this.pos.x - Math.sin(this.heading) * d, this.pos.z - Math.cos(this.heading) * d);
    if (t === 'loop') {
      // Room at the bottom, where it comes out level a little further on, and at the top.
      const radius = this.speed / this.loopRate;
      const dip = radius * (1 - Math.cos(this.pitch));
      const no = Math.min(over(0), over(150), over(300), over(450)) < dip + 70 ? 'low' : this.pos.y + radius * (1 + Math.cos(this.pitch)) > CEILING + 100 ? 'high' : null;
      if (no) {
        this.pulled = -Infinity; // don't ask again until the stick is let go
        return no;
      }
    } else if (over(0) < 30) return 'low';
    this.move = t;
    if (t !== 'loop') this.rolls++;
    this.moveT = 0;
    this.from = this.pitch;
    return null;
  }

  private get loopRate() {
    return Math.max(LOOP_RATE, this.speed / LOOP_RADIUS);
  }

  /** A hit breaks off a loop: roll upright from wherever it had got to. */
  breakOff() {
    if (this.move !== 'loop') return;
    this.pitch = THREE.MathUtils.euclideanModulo(this.pitch + Math.PI, Math.PI * 2) - Math.PI;
    if (this.inverted) {
      // The same attitude, said the other way round: facing back, and on its back.
      this.pitch = Math.sign(this.pitch) * Math.PI - this.pitch;
      this.heading += Math.PI;
      this.spin = this.righting = Math.PI;
    }
    this.move = null;
    this.rest = REST;
  }

  private flyLoop(dt: number) {
    this.moveT += dt;
    // Ease in, so the nose comes up rather than snapping.
    const rate = this.loopRate * Math.min(1, 0.25 + this.moveT * 2.5);
    this.pitch += rate * dt;
    this.roll *= Math.exp(-dt * 7);
    // Slower over the top, and it costs some speed.
    this.speed += (CRUISE * (0.86 - 0.16 * Math.sin(Math.min(Math.PI, this.pitch / 2))) - this.speed) * Math.min(1, dt * 0.9);
    this.boosting = this.lowAlt = false;
    this.pulling = this.breaking = true;
    if (this.pitch >= Math.PI * 2) {
      this.pitch -= Math.PI * 2; // out level, whatever climb it began from
      this.pulled = 0;
      this.move = null;
      this.rest = REST;
    }
    this.advance(dt);
  }

  private flyRoll(dt: number) {
    this.moveT += dt;
    const k = Math.min(1, this.moveT / ROLL_TIME);
    const way = this.move === 'right' ? 1 : -1;
    this.spin = -way * Math.PI * 2 * k * k * (3 - 2 * k);
    // Slide aside, level with the horizon.
    const slide = way * ROLL_SLIDE * Math.sin(k * Math.PI) * dt;
    this.pos.x += Math.cos(this.heading) * slide;
    this.pos.z -= Math.sin(this.heading) * slide;
    this.speed -= this.speed * 0.05 * dt;
    if (k >= 1) {
      this.spin = 0;
      this.move = null;
      this.rest = REST;
    }
  }

  update(dt: number, input: Pick<Input, 'x' | 'y' | 'boost'> & { pull?: number; aiming?: boolean }) {
    // (The mouse points where to go, so it never means a loop.)
    if (input.y > 0.8 && !input.aiming) this.pulled += dt;
    else this.pulled = 0;
    this.rest = Math.max(0, this.rest - dt);
    if (this.righting) this.spin = this.righting = Math.max(0, this.righting - dt * 5);
    if (this.move === 'loop') return this.flyLoop(dt);
    const rolling = this.move !== null;
    if (rolling) this.flyRoll(dt);
    // A roll holds its course: the taps that began it don't turn the jet.
    const targetRoll = rolling ? 0 : -input.x * MAX_ROLL;
    this.roll += (targetRoll - this.roll) * Math.min(1, dt * 4.5);

    // Pulling back while banked mostly tightens the turn instead of climbing.
    const bankAmt = Math.abs(Math.sin(this.roll));
    // (The mouse asks for that part on its own, to turn hard without climbing.)
    const tight = Math.max(0, input.y, input.pull ?? 0);
    const pull = tight * bankAmt;
    if (input.y > 0) this.pitch += input.y * PITCH_RATE * (1 - 0.75 * bankAmt) * dt;
    else if (input.y < 0) this.pitch += input.y * PITCH_RATE * dt;
    else this.pitch -= this.pitch * Math.min(1, dt * 0.5);

    // Terrain and ceiling assists: look ahead along the flight path so a
    // ridge coming up is flagged (and gently pulled away from) in time.
    const p = this.pos;
    const fx = -Math.sin(this.heading) * this.speed;
    const fz = -Math.cos(this.heading) * this.speed;
    const gNow = this.ground(p.x, p.z);
    const gNear = Math.max(gNow, this.ground(p.x + fx * 0.6, p.z + fz * 0.6), this.ground(p.x + fx * 1.2, p.z + fz * 1.2));
    const gFar = Math.max(gNear, this.ground(p.x + fx * 2.5, p.z + fz * 2.5));
    // Height a full-stick pull-out of this dive would use up, and what a second's delay adds.
    const dive = Math.max(0, -this.pitch);
    const pullOut = (this.speed / PITCH_RATE) * (1 - Math.cos(dive));
    const sink = this.speed * Math.sin(dive);
    const clear = p.y - gNear;
    this.lowAlt = clear < 50 + pullOut + sink || (p.y - gFar < 140 && gFar > gNow + 20);
    if (clear < 45 + pullOut * 1.3 + sink * 0.3 && this.pitch < 0.35) this.pitch += this.pullUp * dt;
    if (this.pos.y > CEILING) this.pitch = Math.min(this.pitch, -0.05);
    // (Steeper than it may be only after a broken-off loop: ease back.)
    const steepest = Math.max(MAX_PITCH, Math.abs(this.pitch) - 2 * dt);
    this.pitch = THREE.MathUtils.clamp(this.pitch, -steepest, steepest);

    // Bank to turn; turning is a little tighter when slow.
    const turnK = 0.8 * (CRUISE / Math.max(this.speed, 150)) ** 0.5;
    this.heading += Math.sin(this.roll) * (turnK + pull * 0.75) * dt;
    this.pulling = pull > 0.4;
    // A "hard break": banked well over and pulling, or a full-stick pull.
    this.breaking = (bankAmt > 0.4 && tight > 0.25) || input.y > 0.8 || rolling;

    this.boosting = input.boost;
    const target = (input.boost ? BOOST : CRUISE) - this.pitch * 40 - pull * 35;
    this.speed += (target - this.speed) * Math.min(1, dt * 0.9);
    this.advance(dt);
  }

  /** Move along the nose, and notice the ground. */
  private advance(dt: number) {
    this.updateBasis();
    this.pos.addScaledVector(this.fwd, this.speed * dt);
    const floor = this.ground(this.pos.x, this.pos.z) + BELLY;
    this.struck = this.pos.y < floor;
    if (this.struck) {
      this.pos.y = floor;
      this.pitch = Math.max(this.pitch, 0.35);
    }
  }

  /** Scripted flight (refueling, carrier approach): place the jet directly. */
  setPose(pos: THREE.Vector3, heading: number, pitch: number, roll: number, speed: number) {
    this.pos.copy(pos);
    this.heading = heading;
    this.pitch = pitch;
    this.roll = roll;
    this.speed = speed;
    this.steady();
    this.boosting = this.lowAlt = this.pulling = this.breaking = false;
    this.updateBasis();
  }

  private updateBasis() {
    this.euler.set(this.pitch, this.heading, this.roll + this.spin);
    this.quat.setFromEuler(this.euler);
    this.fwd.set(0, 0, -1).applyQuaternion(this.quat);
    this.right.set(1, 0, 0).applyQuaternion(this.quat);
    this.up.set(0, 1, 0).applyQuaternion(this.quat);
  }

  /** Compass heading in degrees, 0 = start direction, increasing to the right. */
  get compass() {
    return (((-this.heading * 180) / Math.PI) % 360 + 360) % 360;
  }
}

/** Low-poly jet, nose along -Z, about 15 m long. Built in code: no model files. */
export function makeJetGeometry(finColor = '#b3403a', bodyColor = '#8f9aa6', wingColor = '#a3adb8'): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: THREE.ColorRepresentation) => parts.push(colorize(g, color));

  const body = new THREE.CylinderGeometry(0.9, 1.1, 11, 8);
  body.rotateX(Math.PI / 2);
  add(body, bodyColor);

  const nose = new THREE.ConeGeometry(0.9, 4, 8);
  nose.rotateX(-Math.PI / 2);
  nose.translate(0, 0, -7.5);
  add(nose, '#6e7782');

  const canopy = new THREE.SphereGeometry(0.75, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  canopy.scale(1, 0.8, 2.4);
  canopy.translate(0, 0.6, -3.2);
  add(canopy, '#1d2a38');

  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, -2.5);
  wingShape.lineTo(6.2, 2.4);
  wingShape.lineTo(6.2, 3.6);
  wingShape.lineTo(0, 3.8);
  const wing = new THREE.ExtrudeGeometry(wingShape, { depth: 0.22, bevelEnabled: false });
  wing.rotateX(Math.PI / 2);
  const wingL = wing.clone();
  wingL.scale(-1, 1, 1);
  wing.translate(0.6, 0, 0);
  wingL.translate(-0.6, 0, 0);
  add(wing, wingColor);
  add(wingL, wingColor);

  const tailShape = new THREE.Shape();
  tailShape.moveTo(0, 0);
  tailShape.lineTo(2.6, 1.4);
  tailShape.lineTo(2.6, 2.3);
  tailShape.lineTo(0, 2.4);
  const tail = new THREE.ExtrudeGeometry(tailShape, { depth: 0.18, bevelEnabled: false });
  tail.rotateX(Math.PI / 2);
  const tailL = tail.clone();
  tailL.scale(-1, 1, 1);
  tail.translate(0.5, 0, 3.0);
  tailL.translate(-0.5, 0, 3.0);
  add(tail, wingColor);
  add(tailL, wingColor);

  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(2.8, 3.2);
  finShape.lineTo(3.9, 3.2);
  finShape.lineTo(3.4, 0);
  const fin = new THREE.ExtrudeGeometry(finShape, { depth: 0.18, bevelEnabled: false });
  fin.rotateY(-Math.PI / 2);
  fin.translate(0.09, 0.6, 2.0);
  add(fin, finColor);

  const nozzle = new THREE.CylinderGeometry(0.85, 0.7, 1.2, 8, 1, true);
  nozzle.rotateX(Math.PI / 2);
  nozzle.translate(0, 0, 6.0);
  add(nozzle, '#22262b');

  const merged = mergeNonIndexed(parts);
  merged.computeVertexNormals();
  return merged;
}

/** Non-indexed copy of `g` with every vertex painted `color`. */
export function colorize(g: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  const c = new THREE.Color(color);
  const out = g.index ? g.toNonIndexed() : g;
  const n = out.getAttribute('position').count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) cols.set([c.r, c.g, c.b], i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return out;
}

export function mergeNonIndexed(geos: THREE.BufferGeometry[]) {
  let total = 0;
  for (const g of geos) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let o = 0;
  for (const g of geos) {
    const p = g.getAttribute('position').array as Float32Array;
    const c = g.getAttribute('color').array as Float32Array;
    pos.set(p, o * 3);
    col.set(c, o * 3);
    o += g.getAttribute('position').count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}
