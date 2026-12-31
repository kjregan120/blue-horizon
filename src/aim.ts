import * as THREE from 'three';
import { settings } from './settings';
import type { Player } from './player';

const CONE = THREE.MathUtils.degToRad(25); // how far the circle can lead the nose
const LOST = 1; // radians: the jet was moved (a new life, a new scene), so start again from its nose
const MAX_ROLL = 1.15; // the jet's own limits, see Player
const PITCH_RATE = 0.95;
const STEEP = 1.15; // no pointing straight up or down
const TURN = 3.2; // how eagerly the nose closes on the circle, 1/s
const CLIMB = 4.5;
const STICK_PX = 170; // gentle flying: this much movement is full stick
const JUMP = 180; // px: browsers now and then report a wild jump

export type MouseUse = 'aim' | 'stick' | 'off';

/**
 * Flying with the mouse. The mouse moves an aim circle and the jet steers its own
 * nose onto it, with the same stick and the same limits as any other pilot.
 * The browser hands over the mouse ("pointer lock") only after a click or a key.
 */
export class MouseAim {
  /** Where the player points, in the world. */
  readonly dir = new THREE.Vector3(0, 0, -1);
  /** Stick values: x and y as in Input, `pull` tightens a turn without climbing. */
  x = 0;
  y = 0;
  pull = 0;
  /** The mouse belongs to the game right now. */
  held = false;
  fire = false;
  /** The browser took the mouse back (Esc, another window). */
  onLost: () => void = () => {};
  onMissile: () => void = () => {};
  onFlare: () => void = () => {};

  private wanted = false;
  private letGo = false;
  private refused = 0;
  private retry = 0;
  private skip = false;
  /** The last pointer used was a mouse, not a finger. */
  private mouse = matchMedia('(any-pointer: fine)').matches && !matchMedia('(pointer: coarse)').matches;
  private dx = 0;
  private dy = 0;
  private fresh = true;
  // Gentle flying: where the joystick has drifted to.
  private gx = 0;
  private gy = 0;

  constructor(private el: HTMLElement, private hint: HTMLElement) {
    addEventListener('pointerdown', (e) => {
      this.mouse = e.pointerType === 'mouse';
      this.showHint();
    }, { capture: true });
    // The click that hands over the mouse is not a shot: `held` is still false.
    el.addEventListener('mousedown', () => { if (this.wanted && !this.held && this.mouse) this.ask(); });
    document.addEventListener('pointerlockchange', () => this.changed());
    document.addEventListener('pointerlockerror', () => this.failed());
    document.addEventListener('mousemove', (e) => {
      if (!this.held) return;
      if (this.skip) {
        this.skip = false;
        return;
      }
      this.dx += THREE.MathUtils.clamp(e.movementX, -JUMP, JUMP);
      this.dy += THREE.MathUtils.clamp(e.movementY, -JUMP, JUMP);
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.held) return;
      e.preventDefault(); // the wheel button would start scrolling
      if (e.button === 0) this.fire = true;
      else if (e.button === 1) this.onFlare();
      else if (e.button === 2) this.onMissile();
    });
    document.addEventListener('mouseup', (e) => { if (e.button === 0) this.fire = false; });
    addEventListener('blur', () => (this.fire = false));
  }

  /** Should the game have the mouse? Asks for it, or gives the cursor back. */
  want(on: boolean) {
    if (on === this.wanted) return;
    this.wanted = on;
    clearTimeout(this.retry);
    if (on) {
      this.refused = 0;
      if (this.mouse) this.ask();
    } else {
      this.fire = false;
      if (this.held) {
        this.letGo = true;
        document.exitPointerLock();
      }
    }
    this.showHint();
  }

  private ask() {
    if (!this.el.requestPointerLock) return this.failed();
    try {
      // Older browsers return nothing; a refusal also arrives as an event.
      (this.el.requestPointerLock() as Promise<void> | undefined)?.catch(() => {});
    } catch {
      this.failed();
    }
  }

  private changed() {
    const had = this.held;
    this.held = document.pointerLockElement === this.el;
    this.fire = false;
    this.dx = this.dy = 0;
    this.fresh = this.skip = true;
    if (this.held) {
      this.refused = 0;
      if (!this.wanted) { // it came through after the player had moved on
        this.letGo = true;
        document.exitPointerLock();
      }
    } else if (had) {
      if (!this.letGo && this.wanted) this.onLost();
      this.letGo = false;
    }
    this.showHint();
  }

  private failed() {
    this.refused++;
    // Chrome says no for about a second after Esc: try once more by itself.
    clearTimeout(this.retry);
    if (this.refused === 1) this.retry = window.setTimeout(() => { if (this.wanted && !this.held && this.mouse) this.ask(); }, 1400);
    this.showHint();
  }

  private showHint() {
    this.hint.hidden = !(this.wanted && !this.held && this.mouse);
    this.hint.textContent = this.refused > 4 ? 'THE MOUSE CAN’T BE USED HERE · FLY WITH THE KEYBOARD' : 'CLICK TO FLY WITH THE MOUSE';
  }

  /** Point the circle where the nose is. */
  reset() {
    this.fresh = true;
    this.x = this.y = this.pull = this.gx = this.gy = 0;
  }

  /** Swing the circle by these angles; returns where it points now (heading, pitch). */
  private turn(left: number, up: number) {
    const yaw = Math.atan2(-this.dir.x, -this.dir.z) + left;
    const pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(this.dir.y, -1, 1)) + up, -STEEP, STEEP);
    this.dir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    return [yaw, pitch];
  }

  update(dt: number, use: MouseUse, player: Player) {
    const k = settings.mouseSpeed * 0.0004; // radians per pixel
    const flip = settings.mouseUp === 'dive' ? -1 : 1;
    const dx = this.dx;
    const dy = this.dy * flip;
    this.dx = this.dy = 0;
    if (use === 'off') return this.reset();

    if (use === 'stick') {
      // Refuelling, landing and loops: a gentle joystick that drifts back to the centre.
      this.fresh = true; // the circle starts again from the nose afterwards
      const s = settings.mouseSpeed / 5 / STICK_PX;
      const ease = Math.exp(-dt * 1.6);
      this.x = this.gx = THREE.MathUtils.clamp(this.gx * ease + dx * s, -1, 1);
      this.y = this.gy = THREE.MathUtils.clamp(this.gy * ease - dy * s, -1, 1);
      this.pull = 0;
      return;
    }
    this.gx = this.gy = 0;

    const started = this.fresh;
    if (started) {
      this.fresh = false;
      // From the angles: after a restart, fwd is a frame behind them.
      const c = Math.cos(player.pitch);
      this.dir.set(-Math.sin(player.heading) * c, Math.sin(player.pitch), -Math.cos(player.heading) * c);
    }
    // Along the horizon, so a long pull to the right is a level turn and not a dive.
    // (The view leans less while the mouse flies, so this still looks like right.)
    this.turn(-(dx * k) / Math.max(0.35, Math.sqrt(1 - this.dir.y * this.dir.y)), -dy * k);
    const off = started ? 0 : this.dir.angleTo(player.fwd);
    if (off > LOST) {
      this.dir.copy(player.fwd);
    } else if (off > CONE) {
      // Slide it back along the arc to the edge of the cone.
      const a = Math.sin(CONE);
      const b = Math.sin(off - CONE);
      this.dir.multiplyScalar(a).addScaledVector(player.fwd, b).normalize();
    }
    const [yaw, pitch] = this.turn(0, 0);

    // Turn: how fast the heading should change, and the bank and pull that give it.
    let left = (yaw - player.heading) % (Math.PI * 2);
    if (left > Math.PI) left -= Math.PI * 2;
    else if (left < -Math.PI) left += Math.PI * 2;
    const want = left * TURN;
    const base = 0.8 * (210 / Math.max(player.speed, 150)) ** 0.5; // turn rate at full bank, as in Player
    this.pull = THREE.MathUtils.clamp((Math.abs(want) - base * 0.75) / 0.65, 0, 1);
    const bank = Math.abs(Math.sin(player.roll));
    const roll = Math.asin(THREE.MathUtils.clamp(want / (base + this.pull * bank * 0.75), -Math.sin(MAX_ROLL), Math.sin(MAX_ROLL)));
    // Lead the bank a little: the jet takes a moment to roll.
    this.x = THREE.MathUtils.clamp(-(player.roll + (roll - player.roll) * 2) / MAX_ROLL, -1, 1);

    // Climb: a banked jet answers the stick more slowly on the way up.
    const rate = ((pitch - player.pitch) * CLIMB) / PITCH_RATE;
    this.y = THREE.MathUtils.clamp(rate > 0 ? rate / (1 - 0.75 * bank) : rate, -1, 1);
  }
}
