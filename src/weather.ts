import * as THREE from 'three';

const DROPS = 900;
const BOX = 70;

/** Rain streaks around the cockpit plus lightning: only drawn in a storm. */
export class Storm {
  /** Current brightness of a lightning flash, 0..1. */
  flash = 0;
  /** Called when thunder should roll, with a 0..1 closeness. */
  onThunder: (near: number) => void = () => {};
  private on = false;
  private rain: THREE.LineSegments;
  private mat: THREE.ShaderMaterial;
  private bolt: THREE.Mesh;
  private next = 4;
  private t = 9;
  private thunderIn = -1;
  private near = 0;
  private fallen = 0;
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(scene: THREE.Scene) {
    const pos = new Float32Array(DROPS * 6);
    const tail = new Float32Array(DROPS * 2);
    for (let i = 0; i < DROPS; i++) {
      for (let k = 0; k < 3; k++) pos[i * 6 + k] = pos[i * 6 + 3 + k] = Math.random() * BOX;
      tail[i * 2 + 1] = 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aTail', new THREE.BufferAttribute(tail, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uCam: { value: new THREE.Vector3() },
        uStreak: { value: new THREE.Vector3() },
        uFall: { value: 0 },
        uBox: { value: BOX },
      },
      vertexShader: /* glsl */ `
        attribute float aTail;
        uniform vec3 uCam; uniform vec3 uStreak; uniform float uFall; uniform float uBox;
        varying float vA;
        void main() {
          vec3 rel = mod(position - vec3(0.0, uFall, 0.0) - uCam, uBox) - uBox * 0.5;
          vA = (1.0 - smoothstep(uBox * 0.25, uBox * 0.5, length(rel))) * (1.0 - aTail * 0.8);
          gl_Position = projectionMatrix * viewMatrix * vec4(uCam + rel + uStreak * aTail, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() { gl_FragColor = vec4(0.8, 0.87, 0.93, vA * 0.4); }`,
    });
    this.rain = new THREE.LineSegments(geo, this.mat);
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 10;
    this.rain.visible = false;
    scene.add(this.rain);

    this.bolt = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ color: '#eef4ff', fog: false, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.bolt.frustumCulled = false;
    this.bolt.visible = false;
    scene.add(this.bolt);
  }

  set(on: boolean) {
    this.on = on;
    this.rain.visible = on;
    this.bolt.visible = false;
    this.flash = 0;
    this.t = 9;
    this.next = 4;
    this.thunderIn = -1;
  }

  /** `vel` is the camera's velocity, so rain streaks past in the right direction. */
  update(dt: number, camera: THREE.PerspectiveCamera, vel: THREE.Vector3) {
    if (!this.on) return;
    this.fallen = (this.fallen + 25 * dt) % BOX;
    const u = this.mat.uniforms;
    u.uCam.value.copy(camera.position);
    u.uFall.value = this.fallen;
    u.uStreak.value.copy(vel).setY(vel.y + 25).multiplyScalar(0.016);

    this.next -= dt;
    if (this.next <= 0) {
      this.next = 6 + Math.random() * 9;
      this.strike(camera);
    }
    this.t += dt;
    // One bright pulse and a softer echo.
    const pulse = Math.max(0, 1 - this.t * 7) + 0.5 * Math.max(0, 1 - Math.abs(this.t - 0.26) * 8);
    this.flash = this.calm ? 0 : pulse * (0.35 + 0.65 * this.near);
    this.bolt.visible = this.t < 0.34 && !this.calm;
    (this.bolt.material as THREE.MeshBasicMaterial).opacity = Math.min(1, 1.4 - this.t * 3.5);
    if (this.thunderIn > 0) {
      this.thunderIn -= dt;
      if (this.thunderIn <= 0) this.onThunder(this.near);
    }
  }

  private strike(camera: THREE.PerspectiveCamera) {
    this.near = Math.random();
    this.t = 0;
    const dist = 4200 - this.near * 2200;
    this.thunderIn = 0.5 + (1 - this.near) * 1.8;
    // Somewhere across the view ahead.
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).setY(0).normalize();
    f.applyAxisAngle(THREE.Object3D.DEFAULT_UP, (Math.random() - 0.5) * 1.2);
    const side = new THREE.Vector3(-f.z, 0, f.x);
    const at = camera.position.clone().addScaledVector(f, dist).setY(2100);
    const pts: number[] = [];
    const idx: number[] = [];
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      const w = 9 * (1 - i / steps) + 3;
      pts.push(at.x - side.x * w, at.y, at.z - side.z * w, at.x + side.x * w, at.y, at.z + side.z * w);
      if (i < steps) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      at.addScaledVector(side, (Math.random() - 0.5) * 220);
      at.y -= 2100 / steps;
    }
    this.bolt.geometry.dispose();
    this.bolt.geometry = new THREE.BufferGeometry();
    this.bolt.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.bolt.geometry.setIndex(idx);
  }
}

const FLAKES = 1500;
const SNOW_BOX = 90;

/** Snow drifting past the jet: short streaks at speed, so it still reads as flakes. */
export class Snow {
  private flakes: THREE.LineSegments;
  private mat: THREE.ShaderMaterial;
  private fallen = 0;

  constructor(scene: THREE.Scene) {
    const pos = new Float32Array(FLAKES * 6);
    const tail = new Float32Array(FLAKES * 2);
    for (let i = 0; i < FLAKES; i++) {
      for (let k = 0; k < 3; k++) pos[i * 6 + k] = pos[i * 6 + 3 + k] = Math.random() * SNOW_BOX;
      tail[i * 2 + 1] = 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aTail', new THREE.BufferAttribute(tail, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uCam: { value: new THREE.Vector3() }, uStreak: { value: new THREE.Vector3() }, uFall: { value: 0 }, uBox: { value: SNOW_BOX } },
      vertexShader: /* glsl */ `
        attribute float aTail;
        uniform vec3 uCam; uniform vec3 uStreak; uniform float uFall; uniform float uBox;
        varying float vA;
        void main() {
          vec3 sway = vec3(sin(uFall * 0.4 + position.y), 0.0, cos(uFall * 0.3 + position.x)) * 1.5;
          vec3 rel = mod(position + sway - vec3(0.0, uFall, 0.0) - uCam, uBox) - uBox * 0.5;
          float d = length(rel);
          vA = (1.0 - smoothstep(uBox * 0.2, uBox * 0.5, d)) * smoothstep(3.0, 12.0, d);
          gl_Position = projectionMatrix * viewMatrix * vec4(uCam + rel + uStreak * aTail, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() { gl_FragColor = vec4(0.95, 0.97, 1.0, vA * 0.75); }`,
    });
    this.flakes = new THREE.LineSegments(geo, this.mat);
    this.flakes.frustumCulled = false;
    this.flakes.renderOrder = 10;
    this.flakes.visible = false;
    scene.add(this.flakes);
  }

  set(on: boolean) {
    this.flakes.visible = on;
  }

  update(dt: number, camera: THREE.PerspectiveCamera, vel: THREE.Vector3) {
    if (!this.flakes.visible) return;
    this.fallen = (this.fallen + 7 * dt) % (SNOW_BOX * 20);
    const u = this.mat.uniforms;
    u.uCam.value.copy(camera.position);
    u.uFall.value = this.fallen;
    u.uStreak.value.copy(vel).setY(vel.y + 7).multiplyScalar(0.0045);
  }
}
