import { preventZoom } from './zoom';
import { MouseAim, type MouseUse } from './aim';
import type { Player, Trick } from './player';
import { settings } from './settings';

const TILT_BANK = 28; // degrees of phone tilt for full stick
const TILT_PITCH = 20;
const DEG = 180 / Math.PI;
/** A double tap: the first no longer than this, the second begun this soon after it (ms). */
const TAP = 180;
const TWICE = 270;

/**
 * Unified input. `x` = bank (-1 left .. 1 right), `y` = pitch (-1 nose down .. 1 nose up).
 * Phones: floating joystick on the left half, GUN / BOOST buttons on the right.
 * Or tilt: turn the phone like a wheel to bank, lean its top toward you to climb.
 * Mouse: the jet follows an aim circle (aim.ts); left guns, right missile, wheel press flare.
 * Keyboard: W/S pitch, A/D bank (arrows too), Space guns, F missile, R flare, Shift boost, hold C to check six, V view.
 */
export class Input {
  x = 0;
  y = 0;
  fire = false;
  boost = false;
  /** Tightens a turn without climbing; only the mouse uses it. */
  pull = 0;
  /** The VIEW button or V: cockpit or outside. */
  onView: () => void = () => {};
  readonly mouse = new MouseAim(document.getElementById('game')!, document.getElementById('mouse-hint')!);
  /** Tilt steering was set level again by a tap on the left side. */
  onRecenter: (() => void) | null = null;
  /** One-shot presses, cleared by `take*()`. */
  private missileQueued = false;
  private flareQueued = false;

  private trickQueued: Trick | null = null;
  /** The last quick tap or flick: which way, when it began and when it was let go. */
  private tap = { way: '', at: 0, up: 0 };
  private flick: Trick | 'down' | '' = '';

  private keys = new Set<string>();
  private kx = 0;
  private ky = 0;
  private sx = 0;
  private sy = 0;
  private stickId: number | null = null;
  private ox = 0;
  private oy = 0;
  // Tilt: raw bank and lean in degrees, and the lean the player holds as level.
  private tiltBank = 0;
  private tiltLean = 0;
  private level: number | null = null;
  private tiltSeen = false;
  private listening = false;
  private tx = 0;
  private ty = 0;
  private fireTouch = false;
  /** The SIX button is a toggle on phones: holding a button up top is awkward. */
  private sixTouch = false;
  private sixBtn = document.getElementById('btn-six')!;
  private boostTouch = false;

  private touchRoot = document.getElementById('touch')!;
  private zone = document.getElementById('stick-zone')!;
  private base = document.getElementById('stick-base')!;
  private knob = document.getElementById('stick-knob')!;

  constructor() {
    addEventListener('keydown', (e) => {
      // Leave keys alone on buttons and sliders, so menus work from the keyboard.
      const onControl = e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement;
      if (!onControl && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (!e.repeat && (e.code === 'KeyF' || e.code === 'KeyL')) this.missileQueued = true;
      if (!e.repeat && (e.code === 'KeyR' || e.code === 'Semicolon')) this.flareQueued = true;
      if (!e.repeat && !(e.target instanceof HTMLInputElement) && e.code === 'KeyV') this.onView();
      if (!e.repeat && !onControl) this.tapDown(this.wayOf(e.code));
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      this.tapUp(this.wayOf(e.code));
    });
    addEventListener('blur', () => this.keys.clear());

    if (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) this.showTouch();
    addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') this.showTouch(); }, { capture: true });

    this.zone.addEventListener('pointerdown', (e) => this.stickDown(e));
    this.zone.addEventListener('pointermove', (e) => this.stickMove(e));
    this.zone.addEventListener('pointerup', (e) => this.stickUp(e));
    this.zone.addEventListener('pointercancel', (e) => this.stickUp(e));

    this.mouse.onMissile = () => (this.missileQueued = true);
    this.mouse.onFlare = () => (this.flareQueued = true);

    this.holdButton('btn-fire', (v) => (this.fireTouch = v));
    this.holdButton('btn-boost', (v) => (this.boostTouch = v));
    this.holdButton('btn-missile', (v) => { if (v) this.missileQueued = true; });
    this.holdButton('btn-flare', (v) => { if (v) this.flareQueued = true; });
    this.holdButton('btn-view', (v) => { if (v) this.onView(); });
    this.holdButton('btn-six', (v) => { if (v) this.setSix(!this.sixTouch); });
    addEventListener('contextmenu', (e) => e.preventDefault());
    preventZoom();
  }

  /** Looking back over the tail: C held, or the SIX button switched on. */
  get lookBack() {
    return this.keys.has('KeyC') || this.sixTouch;
  }

  /** Switch the SIX button on or off (off when the fight is over). */
  setSix(on: boolean) {
    this.sixTouch = on;
    this.sixBtn.classList.toggle('on', on);
  }

  private showTouch() {
    this.touchRoot.hidden = false;
  }

  /** Steering by tilt right now? Without sensor readings the joystick keeps working. */
  get tilting() {
    return settings.steer === 'tilt' && this.tiltSeen;
  }

  /**
   * Start listening to the motion sensor; call from a tap (iPhones ask permission).
   * Resolves false if this device or page has no sensor to offer.
   */
  async startTilt(): Promise<boolean> {
    if (typeof DeviceOrientationEvent === 'undefined') return false;
    const ask = (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission;
    if (ask && !this.tiltSeen) {
      try {
        if ((await ask.call(DeviceOrientationEvent)) !== 'granted') return false;
      } catch {
        return false;
      }
    }
    if (!this.listening) {
      this.listening = true;
      addEventListener('deviceorientation', (e) => this.readTilt(e));
    }
    for (let i = 0; i < 10 && !this.tiltSeen; i++) await new Promise((r) => setTimeout(r, 100));
    return this.tiltSeen;
  }

  /** However the phone is held now becomes level flight. */
  recenter() {
    this.level = null;
    this.tx = this.ty = 0;
  }

  private readTilt(e: DeviceOrientationEvent) {
    if (e.beta === null || e.gamma === null) return;
    // Which way is up, first along the phone's own axes, then along the screen's.
    const b = e.beta / DEG;
    const g = e.gamma / DEG;
    const ux = -Math.cos(b) * Math.sin(g);
    const uy = Math.sin(b);
    const uz = Math.cos(b) * Math.cos(g);
    const a = (screen.orientation?.angle ?? Number(window.orientation ?? 0)) / DEG;
    const right = ux * Math.cos(a) - uy * Math.sin(a);
    const up = ux * Math.sin(a) + uy * Math.cos(a);
    this.tiltBank = -Math.asin(Math.max(-1, Math.min(1, right))) * DEG;
    this.tiltLean = Math.atan2(uz, up) * DEG;
    this.tiltSeen = true;
  }

  private radius() {
    return Math.min(66, innerHeight * 0.14);
  }

  private stickDown(e: PointerEvent) {
    if (this.tilting) {
      this.recenter();
      this.onRecenter?.();
      return;
    }
    if (this.stickId !== null) return;
    this.stickId = e.pointerId;
    this.zone.setPointerCapture(e.pointerId);
    this.ox = e.clientX;
    this.oy = e.clientY;
    this.base.style.left = `${this.ox}px`;
    this.base.style.top = `${this.oy}px`;
    this.base.style.bottom = 'auto';
    this.base.style.marginTop = '-66px';
    this.base.classList.add('active');
    this.stickMove(e);
  }

  private stickMove(e: PointerEvent) {
    if (e.pointerId !== this.stickId) return;
    const r = this.radius();
    let dx = e.clientX - this.ox;
    let dy = e.clientY - this.oy;
    const len = Math.hypot(dx, dy);
    if (len > r) {
      dx = (dx / len) * r;
      dy = (dy / len) * r;
    }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    this.sx = dx / r;
    this.sy = -dy / r;
  }

  private stickUp(e: PointerEvent) {
    if (e.pointerId !== this.stickId) return;
    this.stickId = null;
    this.sx = this.sy = 0;
    this.knob.style.transform = '';
    this.base.removeAttribute('style');
    this.base.classList.remove('active');
  }

  private holdButton(id: string, set: (v: boolean) => void) {
    const el = document.getElementById(id)!;
    const on = (e: PointerEvent) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.add('down');
      set(true);
    };
    const off = () => {
      el.classList.remove('down');
      set(false);
    };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('lostpointercapture', off);
  }

  /** Which move a steering key asks for. The loop's is whichever pulls the nose up. */
  private wayOf(code: string): Trick | 'down' | '' {
    if (code === 'KeyA' || code === 'ArrowLeft') return 'left';
    if (code === 'KeyD' || code === 'ArrowRight') return 'right';
    const up = code === 'KeyW' || code === 'ArrowUp';
    if (!up && code !== 'KeyS' && code !== 'ArrowDown') return '';
    return up === (settings.stickUp !== 'dive') ? 'loop' : 'down';
  }

  /** Two quick taps the same way, with nothing else between, ask for a move. */
  private tapDown(way: Trick | 'down' | '') {
    if (!way) return;
    const now = performance.now();
    const t = this.tap;
    if (t.way === way && t.up && t.up - t.at < TAP && now - t.at < TWICE && way !== 'down') {
      this.trickQueued = way;
      this.tap = { way: '', at: 0, up: 0 };
    } else this.tap = { way, at: now, up: 0 };
  }

  private tapUp(way: string) {
    if (way && this.tap.way === way) this.tap.up = performance.now();
  }

  /** The thumb stick flicked to its edge and let back counts as a tap. */
  private readFlick() {
    const y = this.sy * (settings.stickUp === 'dive' ? -1 : 1);
    const across = Math.abs(this.sx) > Math.abs(y);
    const far = Math.max(Math.abs(this.sx), Math.abs(y));
    const way: Trick | 'down' = across ? (this.sx > 0 ? 'right' : 'left') : y > 0 ? 'loop' : 'down';
    if (this.flick) {
      if (far < 0.45 || way !== this.flick) {
        this.tapUp(this.flick);
        this.flick = '';
      }
    } else if (far > 0.8) this.tapDown((this.flick = way));
  }

  /** A barrel roll or loop asked for since last time. */
  takeTrick() {
    const v = this.trickQueued;
    this.trickQueued = null;
    return v;
  }

  takeMissile() {
    const v = this.missileQueued;
    this.missileQueued = false;
    return v;
  }

  takeFlare() {
    const v = this.flareQueued;
    this.flareQueued = false;
    return v;
  }

  /** The mouse is steering toward its circle right now. */
  get aiming() {
    return this.mouse.held && this.pointing;
  }
  private pointing = false;

  update(dt: number, use: MouseUse, player: Player) {
    this.readFlick();
    const k = this.keys;
    const tx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const ty = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    // Ramp keys so the keyboard feels analog.
    const ramp = Math.min(1, dt * 10);
    this.kx += (tx - this.kx) * ramp;
    this.ky += (ty - this.ky) * ramp;

    // Keys take over from the mouse for as long as they're held.
    const byMouse = this.mouse.held && use !== 'off' && !tx && !ty && this.stickId === null;
    this.mouse.update(dt, byMouse ? use : 'off', player);
    this.pointing = byMouse && use === 'aim';
    this.pull = byMouse ? this.mouse.pull : 0;

    const up = settings.stickUp === 'dive' ? -1 : 1;
    if (byMouse) {
      this.x = this.mouse.x;
      this.y = this.mouse.y;
    } else if (this.tilting && !tx && !ty) {
      this.level ??= this.tiltLean;
      // Leaning the top of the phone toward you looks up, like moving a window.
      const lean = ((this.level - this.tiltLean + 540) % 360) - 180;
      const ease = Math.min(1, dt * 14);
      this.tx += (clamp(this.tiltBank / TILT_BANK) - this.tx) * ease;
      this.ty += (clamp(lean / TILT_PITCH) - this.ty) * ease;
      this.x = shape(this.tx);
      this.y = shape(this.ty);
    } else {
      const touching = this.stickId !== null;
      this.x = shape(touching ? this.sx : this.kx);
      this.y = shape(touching ? this.sy : this.ky) * up;
    }
    this.fire = this.fireTouch || this.mouse.fire || k.has('Space') || k.has('KeyJ');
    this.boost = this.boostTouch || k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyK');
  }
}

const clamp = (v: number) => Math.max(-1, Math.min(1, v));

/** Dead zone plus a gentle curve for fine aiming near center. */
function shape(v: number) {
  const a = Math.abs(v);
  if (a < 0.08) return 0;
  const t = (a - 0.08) / 0.92;
  return Math.sign(v) * Math.pow(t, 1.5);
}
