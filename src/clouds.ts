import * as THREE from 'three';

import type { Mood } from './moods';

const COLS = 2;
const ROWS = 4;
const SHAPES = COLS * ROWS;
// Pixels across one shape; half as tall. Phones make do with fewer.
const CELL = matchMedia('(pointer: coarse)').matches ? 256 : 512;
const STRIPS = 4; // each shape is sculpted over this many frames
const BLOBS = 9;
const NEAR = 220;
const FAR = 34;
const BOX = 9000;
const SORT_EVERY = 0.35; // seconds

/** Our own random numbers, so clouds never change what the rest of the game rolls. */
function dice(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One shape: a row of heaps on a flat base, tallest near the middle. */
function heaps(shape: number) {
  const r = dice(900 + shape * 31);
  const wide = 0.42 + 0.3 * ((shape * 0.37) % 1);
  const tall = 0.65 + 0.35 * ((shape * 0.61) % 1);
  const lean = (r() - 0.5) * 0.5;
  return Array.from({ length: BLOBS }, (_, i) => {
    const t = (i / (BLOBS - 1)) * 2 - 1;
    const mid = Math.max(0, 1 - Math.abs(t - lean) * 0.85);
    const size = (0.13 + 0.17 * mid * tall) * (0.8 + r() * 0.4);
    const y = 0.2 + mid * tall * (0.1 + 0.3 * r());
    return new THREE.Vector4(t * wide + (r() - 0.5) * 0.1, Math.min(y, 0.9 - size), (r() - 0.5) * 0.3, size);
  });
}

const BAKE = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  uniform sampler3D uNoise; uniform vec4 uBlobs[${BLOBS}]; uniform float uShape;
  varying vec2 vAt;
  float noise(vec3 p) { return texture(uNoise, p / 32.0).r; }
  float billow(vec3 p) {
    float sum = 0.0, amp = 0.5;
    for (int i = 0; i < 4; i++) { sum += amp * (1.0 - abs(noise(p) * 2.0 - 1.0)); p = p.yzx * 2.13 + 3.7; amp *= 0.5; }
    return sum;
  }
  float body(vec3 p) {
    float m = 0.0;
    for (int i = 0; i < ${BLOBS}; i++) m = max(m, 1.0 - length(p - uBlobs[i].xyz) / (uBlobs[i].w * 1.25));
    return m;
  }
  float density(vec3 p) {
    float m = body(p);
    if (m <= 0.0) return 0.0;
    float b = billow(p * 7.0 + uShape * 9.1);
    float base = smoothstep(0.1, 0.2, p.y + (b - 0.5) * 0.12);
    return clamp((m * 1.5 + b * 0.95 - 0.95) * 5.0, 0.0, 1.0) * base;
  }
  // How much light gets here from a direction; some of it by bouncing around inside.
  float light(vec3 p, vec3 d) {
    float t = 0.0, s = 0.035;
    for (int i = 0; i < 4; i++) { p += d * s; t += density(p) * s; s *= 1.6; }
    return 0.65 * exp(-t * 11.0) + 0.35 * exp(-t * 2.6);
  }
  void main() {
    vec3 p = vec3(vAt.x * 2.0 - 1.0, vAt.y, 0.5);
    float through = 1.0;
    vec3 sum = vec3(0.0);
    const float STEP = 1.0 / 40.0;
    for (int i = 0; i < 40; i++) {
      float d = density(p);
      if (d > 0.01) {
        float k = 1.0 - exp(-d * STEP * 26.0);
        sum += through * k * vec3(light(p, vec3(1.0, 0.0, 0.0)), light(p, vec3(-1.0, 0.0, 0.0)), light(p, vec3(0.0, 1.0, 0.0)));
        through *= 1.0 - k;
        if (through < 0.02) break;
      }
      p.z -= STEP;
    }
    gl_FragColor = vec4(sum, 1.0 - through);
  }`;

/**
 * Heaped clouds. Eight shapes are sculpted once, in 3D, into one picture that keeps the light
 * falling on each from the right (red), left (green) and above (blue). In flight a cloud is a
 * flat card that mixes those by where the sun is, so any time of day costs the same.
 */
export class Clouds {
  private mat: THREE.ShaderMaterial;
  private geo = new THREE.InstancedBufferGeometry();
  private place = new Float32Array((NEAR + FAR) * 4);
  private kind = new Float32Array((NEAR + FAR) * 4);
  private order: { i: number; d: number }[] = [];
  private nextSort = -1;
  private atlas = new THREE.WebGLRenderTarget(COLS * CELL, (ROWS * CELL) / 2, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  private baked = 0;
  private watching = false;
  private chisel?: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor(scene: THREE.Scene, ripples: THREE.Texture) {
    // Each cloud: x, height, z, size; then shape, mirrored, far off or not.
    const own = dice(41);
    for (let i = 0; i < NEAR; i++) {
      const s = 180 + Math.random() * 420;
      const x = (Math.random() - 0.5) * BOX;
      const y = 700 + Math.random() * 1500;
      this.place.set([x, y, (Math.random() - 0.5) * BOX, s * 1.2], i * 4);
      this.kind.set([Math.floor(own() * SHAPES), own() < 0.5 ? -1 : 1, 0, own()], i * 4);
    }
    // A ring of towers on the horizon that never comes closer.
    for (let i = 0; i < FAR; i++) {
      const a = ((i + own() * 0.9) / FAR) * Math.PI * 2;
      const s = 900 + own() * own() * 1500;
      this.place.set([Math.sin(a) * 9000, 250 + s * 0.3 + own() * 500, Math.cos(a) * 9000, s], (NEAR + i) * 4);
      this.kind.set([Math.floor(own() * SHAPES), own() < 0.5 ? -1 : 1, 1, own()], (NEAR + i) * 4);
    }
    for (let i = 0; i < NEAR + FAR; i++) this.order.push({ i, d: 0 });

    const card = new THREE.PlaneGeometry(1, 1);
    this.geo.index = card.index;
    this.geo.setAttribute('position', card.getAttribute('position'));
    this.geo.setAttribute('uv', card.getAttribute('uv'));
    for (const name of ['aPlace', 'aKind']) this.geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array((NEAR + FAR) * 4), 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.instanceCount = NEAR + FAR;

    this.mat = new THREE.ShaderMaterial({
      fog: true,
      transparent: true,
      depthWrite: false,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uCam: { value: new THREE.Vector3() },
        uRoll: { value: 0 },
        uCover: { value: 1 },
        uRing: { value: 1 },
        uSun: { value: new THREE.Vector3(0, 1, 0) },
        uLit: { value: new THREE.Color() },
        uShade: { value: new THREE.Color() },
        uDetail: { value: 2 },
        uAtlas: { value: this.atlas.texture },
        uRipples: { value: ripples },
      },
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        attribute vec4 aPlace; attribute vec4 aKind;
        uniform vec3 uCam; uniform float uCover; uniform float uRing; uniform float uRoll; uniform vec3 uSun;
        varying vec2 vUv; varying vec2 vCell; varying vec2 vGrain; varying float vAlpha; varying float vFar; varying vec3 vSun;
        void main() {
          vFar = aKind.z;
          vec2 rel = mod(aPlace.xz - uCam.xz + ${BOX / 2}.0, ${BOX}.0) - ${BOX / 2}.0;
          vec3 wp = vFar > 0.5 ? vec3(uCam.x + aPlace.x, aPlace.y + uCam.y * 0.8, uCam.z + aPlace.z) : vec3(uCam.x + rel.x, aPlace.y, uCam.z + rel.y);
          vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
          vAlpha = vFar > 0.5 ? 0.9 : (1.0 - smoothstep(${BOX * 0.33}.0, ${BOX * 0.5}.0, length(rel))) * smoothstep(60.0, 400.0, -mvPosition.z);
          vec2 o = position.xy * aPlace.w * vec2(2.0, 1.0);
          float c = cos(uRoll), s = sin(uRoll);
          mvPosition.xy += vec2(c * o.x - s * o.y, s * o.x + c * o.y);
          // The sun as this card sees it: right, up, towards the viewer.
          vec3 l = (viewMatrix * vec4(uSun, 0.0)).xyz;
          vSun = vec3((c * l.x + s * l.y) * aKind.y, c * l.y - s * l.x, l.z);
          vUv = vec2((uv.x - 0.5) * aKind.y + 0.5, uv.y);
          vCell = vec2(mod(aKind.x, ${COLS}.0), floor(aKind.x / ${COLS}.0));
          vGrain = uv * vec2(2.0, 1.0) * aPlace.w / 620.0 + aKind.w * 7.0;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
          if (vFar < 0.5 ? aKind.w > uCover : uRing < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // a clearer day: not out
        }`,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform vec3 uLit; uniform vec3 uShade; uniform float uDetail;
        uniform sampler2D uAtlas; uniform sampler2D uRipples;
        varying vec2 vUv; varying vec2 vCell; varying vec2 vGrain; varying float vAlpha; varying float vFar; varying vec3 vSun;
        void main() {
          vec4 t = texture2D(uAtlas, (vCell + vUv) / vec2(${COLS}.0, ${ROWS}.0));
          float a = t.a;
          if (a * vAlpha < 0.01) discard;
          vec3 side = t.rgb / a;
          float grain = 0.0;
          if (uDetail > 0.5) {
            // Fray the edges up close, where the picture runs out of pixels.
            grain = texture2D(uRipples, vGrain).a - 0.5;
            a = clamp(a + grain * 1.6 * a * (1.0 - a), 0.0, 1.0);
          }
          vec3 w = vSun * vSun;
          float fromSide = vSun.x > 0.0 ? side.r : side.g;
          float open = dot(side, vec3(0.33, 0.33, 0.34));
          float front = vSun.z > 0.0 ? 0.35 + 0.75 * open : 0.55 * open + 0.6 * (1.0 - a);
          float lit = fromSide * w.x + side.b * w.y + front * w.z;
          lit = clamp((lit * 0.8 + side.b * 0.3 - 0.16) * 1.25 + grain * 0.12, 0.0, 1.0);
          vec3 col = mix(uShade, uLit, lit);
          // Thin edges glow when the sun is behind them.
          vec3 dir = normalize((vec4(vFogView, 0.0) * viewMatrix).xyz);
          col += uHzGlow * pow(max(dot(dir, uHzSun), 0.0), 10.0) * (1.0 - a) * 1.4;
          gl_FragColor = vec4(col, a * vAlpha);
          #include <colorspace_fragment>
          if (vFar > 0.5) {
            vec3 air = skyTone(normalize(vec3(dir.x, max(dir.y, 0.0), dir.z)));
            gl_FragColor.a *= smoothstep(0.0, 0.05, dir.y);
            gl_FragColor.rgb = film(mix(gl_FragColor.rgb, linearToOutputTexel(vec4(air, 1.0)).rgb, 0.55));
          } else {
            #include <fog_fragment>
          }
        }`,
    });
    const mesh = new THREE.Mesh(this.geo, this.mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    scene.add(mesh);
  }

  setMood(m: Mood, sun: THREE.Vector3) {
    const u = this.mat.uniforms;
    u.uSun.value.copy(sun);
    u.uLit.value.set(m.cloudLit);
    u.uShade.value.set(m.cloudShade);
    u.uCover.value = m.cover ?? 1;
  }

  set detail(d: number) {
    this.mat.uniforms.uDetail.value = d;
  }

  /** The far ring. With a short view, hazed-out mountains would cut holes in it. */
  set horizon(on: boolean) {
    this.mat.uniforms.uRing.value = on ? 1 : 0;
  }

  /** Sculpts part of a shape each frame until all are done, so loading never stalls. */
  bake(renderer: THREE.WebGLRenderer) {
    if (!this.watching) {
      this.watching = true;
      // A phone that took the graphics memory back also lost the shapes.
      renderer.domElement.addEventListener('webglcontextrestored', () => (this.baked = 0));
    }
    if (this.baked >= SHAPES * STRIPS) return;
    const k = Math.floor(this.baked / STRIPS);
    const strip = this.baked++ % STRIPS;
    const quad = (this.chisel ??= this.makeChisel());
    quad.material.uniforms.uBlobs.value = heaps(k);
    quad.material.uniforms.uShape.value = k;
    const h = CELL / 2;
    const auto = renderer.autoClear;
    const old = renderer.getRenderTarget();
    this.atlas.viewport.set((k % COLS) * CELL, Math.floor(k / COLS) * h, CELL, h);
    this.atlas.scissor.set((k % COLS) * CELL, Math.floor(k / COLS) * h + (strip * h) / STRIPS, CELL, h / STRIPS);
    this.atlas.scissorTest = true;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.atlas);
    renderer.render(quad, new THREE.Camera());
    renderer.setRenderTarget(old);
    renderer.autoClear = auto;
    if (this.baked < SHAPES * STRIPS) return;
    quad.geometry.dispose();
    quad.material.uniforms.uNoise.value.dispose();
    quad.material.dispose();
    this.chisel = undefined;
  }

  private makeChisel() {
    const bytes = new Uint8Array(32 ** 3);
    const r = dice(5);
    for (let i = 0; i < bytes.length; i++) bytes[i] = r() * 255;
    const noise = new THREE.Data3DTexture(bytes, 32, 32, 32);
    noise.format = THREE.RedFormat;
    noise.minFilter = noise.magFilter = THREE.LinearFilter;
    noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
    noise.unpackAlignment = 1;
    noise.needsUpdate = true;
    const mat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      uniforms: { uNoise: { value: noise }, uBlobs: { value: heaps(0) }, uShape: { value: 0 } },
      vertexShader: 'varying vec2 vAt; void main() { vAt = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: BAKE,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    return quad;
  }

  update(time: number, camera: THREE.Vector3, roll: number) {
    this.mat.uniforms.uCam.value.copy(camera);
    this.mat.uniforms.uRoll.value = roll;
    if (time >= this.nextSort || time < this.nextSort - SORT_EVERY) {
      this.nextSort = time + SORT_EVERY;
      this.sort(camera);
    }
  }

  /** Farthest first, so near clouds cover the ones behind. */
  private sort(camera: THREE.Vector3) {
    const near = (v: number) => v - Math.floor(v / BOX + 0.5) * BOX;
    for (const o of this.order) {
      const j = o.i * 4;
      o.d = o.i >= NEAR ? 1e12 + this.place[j + 3] : near(this.place[j] - camera.x) ** 2 + near(this.place[j + 2] - camera.z) ** 2 + (this.place[j + 1] - camera.y) ** 2;
    }
    this.order.sort((a, b) => b.d - a.d);
    for (const [name, from] of [['aPlace', this.place], ['aKind', this.kind]] as const) {
      const at = this.geo.getAttribute(name) as THREE.InstancedBufferAttribute;
      this.order.forEach((o, n) => { for (let c = 0; c < 4; c++) at.array[n * 4 + c] = from[o.i * 4 + c]; });
      at.needsUpdate = true;
    }
  }
}
