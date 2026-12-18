/**
 * Unified input. `x` = bank (-1 left .. 1 right), `y` = pitch (-1 nose down .. 1 nose up).
 * Phones: floating joystick on the left half, GUN / BOOST buttons on the right.
 * Keyboard: W/S pitch, A/D bank (arrows too), Space guns, F missile, R flare, Shift boost.
 */
export class Input {
  x = 0;
  y = 0;
  fire = false;
  boost = false;
  invertPitch = false;
  /** One-shot presses, cleared by `take*()`. */
  private missileQueued = false;
  private flareQueued = false;

  private keys = new Set<string>();
  private kx = 0;
  private ky = 0;
  private sx = 0;
  private sy = 0;
  private stickId: number | null = null;
  private ox = 0;
  private oy = 0;
  private fireTouch = false;
  private boostTouch = false;

  private touchRoot = document.getElementById('touch')!;
  private zone = document.getElementById('stick-zone')!;
  private base = document.getElementById('stick-base')!;
  private knob = document.getElementById('stick-knob')!;

  constructor() {
    addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (!e.repeat && (e.code === 'KeyF' || e.code === 'KeyL')) this.missileQueued = true;
      if (!e.repeat && (e.code === 'KeyR' || e.code === 'Semicolon')) this.flareQueued = true;
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());

    if (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) this.showTouch();
    addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') this.showTouch(); }, { capture: true });

    this.zone.addEventListener('pointerdown', (e) => this.stickDown(e));
    this.zone.addEventListener('pointermove', (e) => this.stickMove(e));
    this.zone.addEventListener('pointerup', (e) => this.stickUp(e));
    this.zone.addEventListener('pointercancel', (e) => this.stickUp(e));

    this.holdButton('btn-fire', (v) => (this.fireTouch = v));
    this.holdButton('btn-boost', (v) => (this.boostTouch = v));
    this.holdButton('btn-missile', (v) => { if (v) this.missileQueued = true; });
    this.holdButton('btn-flare', (v) => { if (v) this.flareQueued = true; });
    addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private showTouch() {
    this.touchRoot.hidden = false;
  }

  private radius() {
    return Math.min(66, innerHeight * 0.14);
  }

  private stickDown(e: PointerEvent) {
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

  update(dt: number) {
    const k = this.keys;
    const tx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const ty = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    // Ramp keys so the keyboard feels analog.
    const ramp = Math.min(1, dt * 10);
    this.kx += (tx - this.kx) * ramp;
    this.ky += (ty - this.ky) * ramp;

    const touching = this.stickId !== null;
    const rx = touching ? this.sx : this.kx;
    const ry = touching ? this.sy : this.ky;
    this.x = shape(rx);
    this.y = shape(ry) * (this.invertPitch ? -1 : 1);
    this.fire = this.fireTouch || k.has('Space') || k.has('KeyJ');
    this.boost = this.boostTouch || k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyK');
  }
}

/** Dead zone plus a gentle curve for fine aiming near center. */
function shape(v: number) {
  const a = Math.abs(v);
  if (a < 0.08) return 0;
  const t = (a - 0.08) / 0.92;
  return Math.sign(v) * Math.pow(t, 1.5);
}
