import * as THREE from 'three';
import type { Player } from './player';
import { CARRIER_HALF_LEN, CarrierGroup, DECK_HALF_W, DECK_Y, WIRES_Z } from './carrier';
import { DROGUE, makeTanker } from './props';

type Stick = { x: number; y: number; boost: boolean };

const fwd = new THREE.Vector3();
const right = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3();

function frame(heading: number) {
  fwd.set(-Math.sin(heading), 0, -Math.cos(heading));
  right.set(Math.cos(heading), 0, -Math.sin(heading));
}

/** Slow, smooth turbulence so holding position takes small corrections. */
function gust(t: number, seed: number) {
  return Math.sin(t * 0.63 + seed) * 0.6 + Math.sin(t * 1.71 + seed * 2.3) * 0.4;
}

// ---------------------------------------------------------------- refueling

/**
 * Formation flying behind the tanker. The stick slides the jet left/right/up/down
 * relative to the basket while it closes in on its own; keep the basket inside the
 * ring until the tanks are full.
 */
export class Refuel {
  readonly tanker: THREE.Group;
  /** Alignment tolerance (metres) to make and keep contact. */
  static readonly TOL = 3.2;
  static readonly BREAK = 5.5;
  static readonly TIME = 45;
  readonly speed = 185;
  pos = new THREE.Vector3();
  heading = 0;
  ox = 0;
  oy = 0;
  oz = 0;
  contact = false;
  disconnects = 0;
  timeLeft = 0;
  private vx = 0;
  private vy = 0;
  private roll = 0;
  private t = 0;

  constructor(scene: THREE.Scene) {
    this.tanker = makeTanker();
    scene.add(this.tanker);
  }

  /** Off-axis distance from the basket. */
  get miss() {
    return Math.hypot(this.ox, this.oy);
  }

  /** Multiplies the gusts: rough weather makes it harder to hold. */
  wind = 1;

  begin(player: Player, minAlt = 700) {
    this.heading = player.heading;
    frame(this.heading);
    this.ox = (Math.random() < 0.5 ? -1 : 1) * (14 + Math.random() * 10);
    this.oy = -(8 + Math.random() * 8);
    this.oz = 140;
    this.vx = this.vy = this.roll = 0;
    this.contact = false;
    this.disconnects = 0;
    this.timeLeft = Refuel.TIME;
    // Tanker sits ahead so the player starts at the chosen offset.
    this.pos.copy(player.pos).setY(Math.max(minAlt, THREE.MathUtils.clamp(player.pos.y, 700, 1800)));
    this.pos.addScaledVector(fwd, DROGUE.z + this.oz).addScaledVector(right, -this.ox);
    this.pos.y -= DROGUE.y + this.oy;
    this.tanker.visible = true;
    this.place(player);
  }

  end() {
    this.tanker.visible = false;
  }

  /** Returns fuel added this frame. */
  update(dt: number, input: Stick, player: Player) {
    this.t += dt;
    this.timeLeft -= dt;
    frame(this.heading);
    this.pos.addScaledVector(fwd, this.speed * dt);
    const k = Math.min(1, dt * 2.5);
    this.vx += (input.x * 10 - this.vx) * k;
    this.vy += (input.y * 7 - this.vy) * k;
    this.ox = THREE.MathUtils.clamp(this.ox + (this.vx + gust(this.t, 1) * 1.1 * this.wind) * dt, -60, 60);
    this.oy = THREE.MathUtils.clamp(this.oy + (this.vy + gust(this.t, 4) * 0.8 * this.wind) * dt, -60, 40);
    this.roll += (-input.x * 0.25 - this.roll) * Math.min(1, dt * 4);

    let fuel = 0;
    if (this.contact) {
      this.oz += (9 - this.oz) * Math.min(1, dt * 3);
      fuel = 28 * dt;
      if (this.miss > Refuel.BREAK) {
        this.contact = false;
        this.disconnects++;
        this.oz = 32;
      }
    } else {
      this.oz = Math.max(12, this.oz - (input.boost ? 20 : 10) * dt);
      if (this.oz <= 12.5 && this.miss < Refuel.TOL) this.contact = true;
    }
    this.place(player);
    return fuel;
  }

  private place(player: Player) {
    frame(this.heading);
    this.tanker.position.copy(this.pos);
    this.tanker.rotation.set(0, this.heading, 0);
    // Basket in world space, then the jet behind it at the current offsets.
    tmp.copy(this.pos).addScaledVector(right, DROGUE.x).addScaledVector(UP, DROGUE.y).addScaledVector(fwd, -DROGUE.z);
    tmp.addScaledVector(right, this.ox).addScaledVector(UP, this.oy).addScaledVector(fwd, -this.oz);
    player.setPose(tmp, this.heading, 0, this.roll, this.speed);
  }

  /** Basket position in world space (for the HUD). */
  drogueWorld(out: THREE.Vector3) {
    frame(this.heading);
    return out.copy(this.pos).addScaledVector(right, DROGUE.x).addScaledVector(UP, DROGUE.y).addScaledVector(fwd, -DROGUE.z);
  }
}

// ---------------------------------------------------------------- catapult launch

const HOLD = 2.8; // seconds at full power before it goes
const TRACK = 92; // metres of deck
const SHOVE = 33; // metres a second, every second
const CLIMB_SPEED = 210;
const CLIMB = 3.4; // seconds of climbing away before you have it

/** Thrown off the bow at the start of a mission. Flown for you; a few seconds in all. */
export class Launch {
  stage: 'hold' | 'run' | 'climb' | 'done' = 'done';
  /** 1 while the wheels are down, falling to 0 as they fold away. */
  gear = 0;
  private t = 0;
  private z = 0;
  private from = 0;
  private y = 0;
  private x = 0;
  private speed = 0;
  private pitch = 0;

  begin(player: Player, carrier: CarrierGroup) {
    this.stage = 'hold';
    this.t = this.speed = this.pitch = 0;
    this.gear = 1;
    this.x = player.pos.x;
    this.y = DECK_Y + 3;
    this.z = this.from = player.pos.z + 216;
    carrier.sail(this.x, this.z);
    this.place(player);
  }

  /** `go`: fire or boost, for a pilot who won't wait. */
  update(dt: number, go: boolean, input: Stick, player: Player) {
    this.t += dt;
    const was = this.stage;
    const next = (stage: Launch['stage']) => {
      this.stage = stage;
      this.t = 0;
    };
    if (this.stage === 'hold') {
      if (this.t > HOLD || (go && this.t > 0.6)) next('run');
    } else if (this.stage === 'run') {
      this.speed += SHOVE * dt;
      if (this.from - this.z > TRACK) next('climb');
    } else if (this.stage === 'climb') {
      this.speed += (CLIMB_SPEED - this.speed) * Math.min(1, dt * 0.6);
      // A small dip off the bow, then up.
      this.pitch += (0.32 - this.pitch) * Math.min(1, dt * 1.1);
      this.y += (Math.sin(this.pitch) * this.speed - 5 * Math.exp(-this.t * 2.5)) * dt;
      this.gear = THREE.MathUtils.clamp(1.7 - this.t, 0, 1);
      const steering = Math.abs(input.x) > 0.3 || input.y > 0.3; // (pushing down can wait)
      if (this.t > CLIMB || (this.t > 1.8 && steering)) next('done');
    }
    this.z -= this.speed * Math.cos(this.pitch) * dt;
    this.place(player);
    player.boosting = this.stage === 'hold' || this.stage === 'run' || (this.stage === 'climb' && this.t < 1.5);
    return this.stage !== was;
  }

  private place(player: Player) {
    player.setPose(tmp.set(this.x, this.y, this.z), 0, this.pitch, 0, this.speed);
  }
}

// ---------------------------------------------------------------- carrier approach

export type Outcome = 'flying' | 'trap' | 'bolter' | 'crash';

const GLIDE = Math.tan(THREE.MathUtils.degToRad(3.5));
const STERN_D = CARRIER_HALF_LEN - WIRES_Z; // stern is this far behind the wires
const BOW_D = -(CARRIER_HALF_LEN + WIRES_Z);

/**
 * Final approach to the carrier. Speed is set for you; the stick steers the line-up
 * (left/right) and the glide (up/down). Touch down on the deck near the wires.
 * `d` is the distance to the wires along the deck, `lat` the line-up error and
 * `h` the height of the wheels above the deck.
 */
export class Approach {
  /** The ship, and the ones around it. */
  readonly carrier = new CarrierGroup();
  heading = 0;
  wires = new THREE.Vector3();
  d = 0;
  lat = 0;
  h = 0;
  vLat = 0;
  vH = 0;
  speed = 75;
  outcome: Outcome = 'flying';
  reason = '';
  grade = '';
  touch = { d: 0, lat: 0, sink: 0 };
  /** Boxes to fly through, as distances to the wires, far to near. */
  static readonly GATES = [1600, 1440, 1280, 1120, 960, 820, 680, 540, 400, 270, 150];
  /** Index of the next box; GATES.length once they're all behind you. */
  gate = 0;
  /** Difficulty: how firmly the jet settles onto the path when you let go of the stick (0 = not at all). */
  guide = 0.5;
  private overDeck = false;
  private roll = 0;
  private t = 0;

  constructor(scene: THREE.Scene) {
    scene.add(this.carrier);
  }

  static glide(d: number) {
    return Math.max(0, d) * GLIDE;
  }

  /** Half-width and half-height of a box. Far ones are bigger. Any path through them all reaches the deck. */
  static gateSize(d: number): [number, number] {
    return [10 + d * 0.011, 5 + d * 0.0075];
  }

  /** Where the jet is heading: its offset from the path's centre when it gets to `dk`. */
  missAt(dk: number) {
    const t = Math.max(0, this.d - dk) / Math.max(this.speed, 1);
    return { x: this.lat + this.vLat * t, y: this.h + this.vH * t - Approach.glide(dk) };
  }

  /** Multiplies the gusts. */
  wind = 1;

  begin(player: Player) {
    this.heading = player.heading;
    frame(this.heading);
    this.d = 1800;
    this.gate = 0;
    this.overDeck = false;
    this.lat = (Math.random() < 0.5 ? -1 : 1) * (22 + Math.random() * 18);
    this.h = Approach.glide(this.d) + 15 + Math.random() * 20;
    this.vLat = 0;
    this.vH = -this.speed * GLIDE;
    this.speed = 75;
    this.roll = 0;
    this.t = 0;
    this.outcome = 'flying';
    this.reason = this.grade = '';
    // Wires sit `d` ahead of the player, on the deck.
    this.wires.copy(player.pos).setY(DECK_Y).addScaledVector(fwd, this.d).addScaledVector(right, -this.lat);
    this.carrier.position.copy(this.wires).setY(0).addScaledVector(fwd, WIRES_Z);
    this.carrier.rotation.set(0, this.heading, 0);
    this.carrier.show();
    this.place(player);
  }

  end() {
    this.carrier.visible = false;
  }

  update(dt: number, input: Stick, player: Player) {
    this.t += dt;
    if (this.outcome === 'flying') {
      const k = Math.min(1, dt * 1.5);
      let side = input.x * 16;
      let climb = input.y * 8;
      // Hands off near the path: ease onto it and hold it. Easy does this from anywhere.
      const err = this.h - Approach.glide(this.d);
      const [gw, gh] = Approach.gateSize(this.d);
      if (this.guide >= 1 || (Math.abs(this.lat) < gw && Math.abs(err) < gh)) {
        if (Math.abs(input.x) < 0.05) side = THREE.MathUtils.clamp(-this.lat * 0.35, -9, 9) * this.guide;
        if (Math.abs(input.y) < 0.05) climb = THREE.MathUtils.clamp(-err * 0.35, -4, 4) * this.guide;
      }
      this.vLat += (side - this.vLat) * k;
      const wantV = -this.speed * GLIDE + climb;
      if (this.d < STERN_D && Math.abs(this.lat) <= DECK_HALF_W && input.y < 0.5) {
        // Over the deck: settle onto it before it runs out. Pulling up hard still waves off.
        const sink = this.h / (Math.max(8, this.d + 25) / this.speed);
        this.vH += (Math.min(wantV, -Math.min(11, sink)) - this.vH) * Math.min(1, dt * 7);
      } else this.vH += (wantV - this.vH) * k;
      this.lat += (this.vLat + gust(this.t, 2) * 1.4 * this.wind) * dt;
      this.h += (this.vH + gust(this.t, 7) * 0.9 * this.wind) * dt;
      this.d -= this.speed * dt;
      this.roll += (-input.x * 0.5 - this.roll) * Math.min(1, dt * 4);
      while (this.gate < Approach.GATES.length && this.d < Approach.GATES[this.gate]) this.gate++;
      this.judge();
    } else if (this.outcome === 'trap') {
      // Caught a wire: hard stop down the deck.
      this.speed = Math.max(0, this.speed - 62 * dt);
      this.d -= this.speed * dt;
      this.vLat = this.vH = 0;
      this.roll *= 1 - Math.min(1, dt * 4);
    } else if (this.outcome === 'bolter') {
      // Missed the wires: full power and climb away.
      this.speed = Math.min(150, this.speed + 40 * dt);
      this.vH += (12 - this.vH) * Math.min(1, dt);
      this.d -= this.speed * dt;
      this.h += this.vH * dt;
      this.roll *= 1 - Math.min(1, dt * 4);
    }
    if (this.outcome !== 'crash') this.place(player);
  }

  private judge() {
    const onDeckWidth = Math.abs(this.lat) <= DECK_HALF_W;
    if (this.h <= -DECK_Y + 2 && (this.d > STERN_D || !onDeckWidth)) return this.crash('TOO LOW · IN THE WATER');
    if (this.d > STERN_D) return;
    if (this.d < BOW_D || (this.d < -40 && !onDeckWidth)) {
      // Off the end, or flying past alongside.
      this.outcome = 'bolter';
      this.grade = 'BOLTER';
      this.h = Math.max(this.h, 0.5);
      return;
    }
    if (!this.overDeck) {
      // Crossing the stern. A little low still scrapes aboard; well below deck height doesn't.
      this.overDeck = true;
      if (onDeckWidth && this.h < -6) return this.crash('TOO LOW · HIT THE STERN');
      if (onDeckWidth) this.h = Math.max(this.h, 0);
    }
    if (this.h <= 0) {
      if (!onDeckWidth) return;
      const sink = -this.vH;
      this.touch = { d: this.d, lat: this.lat, sink };
      if (sink > 13) return this.crash('CAME DOWN TOO HARD');
      if (this.d < -40) {
        this.outcome = 'bolter';
        this.grade = 'BOLTER';
        this.h = 0.5;
        return;
      }
      this.h = 0;
      this.outcome = 'trap';
      // Wires sit across ~40 m of deck, so landing a little long or short is fine.
      const e = Math.abs(this.d) / 60 + Math.abs(this.lat) / 8 + Math.max(0, sink - 6) / 3;
      this.grade = e < 0.6 ? 'A' : e < 1.2 ? 'B' : e < 2 ? 'C' : 'D';
      return;
    }
  }

  private crash(reason: string) {
    this.outcome = 'crash';
    this.reason = reason;
    this.grade = 'CRASH';
  }

  private place(player: Player) {
    frame(this.heading);
    tmp.copy(this.wires).addScaledVector(fwd, -this.d).addScaledVector(right, this.lat).addScaledVector(UP, this.h + 3);
    const sp = Math.max(this.speed, 1);
    const heading = this.heading - Math.atan2(this.vLat, sp);
    const pitch = Math.atan2(this.vH, sp) + (this.outcome === 'trap' ? 0.03 : 0.07);
    player.setPose(tmp, heading, pitch, this.roll, this.speed);
  }

  /** World point on the ideal glide path `d` metres from the wires, at eye height. */
  pathPoint(d: number, out: THREE.Vector3) {
    frame(this.heading);
    return out.copy(this.wires).addScaledVector(fwd, -d).addScaledVector(UP, Approach.glide(d) + 3);
  }

  /** Unit vectors of the deck frame (for the HUD's guide gates). */
  axes(f: THREE.Vector3, r: THREE.Vector3) {
    frame(this.heading);
    f.copy(fwd);
    r.copy(right);
  }
}
