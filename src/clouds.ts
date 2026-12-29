import * as THREE from 'three';

import type { Mood } from './moods';

const COLS = 4;
const ROWS = 4;
const SHAPES = COLS * ROWS;
// Pixels across one shape; half as tall. Phones make do with fewer.
const CELL = matchMedia('(pointer: coarse)').matches ? 256 : 512;
const STRIPS = 4; // each shape is sculpted over this many frames; must divide its height
const BLOBS = 14;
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

/** The families of cloud. `cells` are the pictures each one owns. */
const FAMILIES = {
  /** Fair-weather heaps, no two alike. */
  heap: { cells: [0, 1, 2, 3, 4], size: [220, 680] },
  /** Tall, leaning towers. */
  tower: { cells: [5, 6, 7], size: [700, 1250] },
  /** Long, low banks. */
  bank: { cells: [8, 9, 10], size: [450, 1050] },
  /** Torn scraps, half see-through. */
  scrap: { cells: [11, 12, 13, 14, 15], size: [140, 460] },
};
type Family = keyof typeof FAMILIES;
const familyOf = (cell: number) => (Object.keys(FAMILIES) as Family[]).find((k) => FAMILIES[k].cells.includes(cell))!;

/** The rough mass of one cloud, before the wind gets at it, and how it is worn: warp, thickness, softness, base. */
function rough(cell: number) {
  const r = dice(4000 + cell * 97);
  const kind = familyOf(cell);
  const blobs: THREE.Vector4[] = [];
  const add = (x: number, y: number, z: number, s: number) => blobs.push(new THREE.Vector4(x, y, z, s));
  const peak = (r() - 0.5) * 0.9;
  for (let i = 0; i < BLOBS; i++) {
    const t = r() * 2 - 1;
    const z = (r() - 0.5) * 0.35;
    if (kind === 'heap') {
      const lift = Math.max(0, 1 - Math.abs(t * 0.6 - peak) * 1.5);
      add(t * (0.5 + r() * 0.25), 0.2 + lift * r() * 0.38, z, 0.09 + 0.11 * lift + r() * r() * 0.12);
    } else if (kind === 'tower') {
      const up = i / (BLOBS - 1);
      add(peak * 0.7 * up + (r() - 0.5) * (1.1 - 0.75 * up), 0.18 + up * (0.35 + r() * 0.27), z, 0.1 + r() * 0.1);
    } else if (kind === 'bank') {
      add(((i + r()) / BLOBS) * 1.5 - 0.75, 0.24 + r() * 0.12, z, 0.1 + r() * 0.13);
    } else {
      add(t * 0.55, 0.42 + t * peak * 0.35 + (r() - 0.5) * 0.22, z, 0.08 + r() * 0.13);
    }
  }
  const wear = { heap: [0.16, 1.5, 2.4, 0.9], tower: [0.18, 1.6, 2.6, 0.95], bank: [0.22, 1.35, 1.8, 0.65], scrap: [0.45, 1.1, 1.2, 0] }[kind];
  return { blobs, wear: new THREE.Vector4(...(wear as [number, number, number, number])) };
}

const BAKE = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  uniform sampler3D uNoise; uniform vec4 uBlobs[${BLOBS}]; uniform float uShape; uniform vec4 uWear;
  varying vec2 vAt;
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    return texture(uNoise, (i + f * f * (3.0 - 2.0 * f) + 0.5) / 32.0).r;
  }
  float lump(vec3 p) { return texture(uNoise, p / 5.0).g; }
  float density(vec3 p) {
    // Wind first: bend the whole mass so no round outline survives.
    vec3 o = vec3(uShape * 5.3, uShape * 2.9, uShape * 7.7);
    vec3 bend = vec3(noise(p * 3.1 + o), noise(p * 3.1 + o + 11.0), noise(p * 3.1 + o + 23.0)) - 0.5;
    vec3 q = p + bend * uWear.x;
    float m = 0.0;
    for (int i = 0; i < ${BLOBS}; i++) {
      vec3 d = (q - uBlobs[i].xyz) / (uBlobs[i].w * 1.7);
      float k = max(0.0, 1.0 - dot(d, d));
      m += k * k;
    }
    // Nothing may reach the edge of the picture, or the cloud would end in a straight cut.
    m *= (1.0 - smoothstep(0.62, 0.95, abs(p.x))) * (1.0 - smoothstep(0.72, 0.96, p.y)) * smoothstep(0.03, 0.14, p.y);
    if (m <= 0.01) return 0.0;
    m = m / (0.8 + m) * 1.3;
    // Cauliflower: round heads on round heads. Low down and at the fringes it turns to threads.
    vec3 s = p + bend * 0.12 + o;
    float heads = lump(s * 4.7) * 0.36 + lump(s.zxy * 9.7) * 0.29 + lump(s.yzx * 20.0) * 0.21 + lump(s * 41.0) * 0.14;
    float threads = noise(s * 9.0 + bend * 5.0) * 0.5 + noise(s.yzx * 21.0 + bend * 9.0) * 0.3 + noise(s * 47.0) * 0.2;
    float worn = mix(1.0 - threads, heads * 0.8 + threads * 0.2, uWear.w * smoothstep(0.1, 0.4, p.y));
    worn = smoothstep(0.22, 0.8, worn);
    float base = mix(1.0, smoothstep(0.08, 0.26, q.y + (threads - 0.5) * 0.2), step(0.1, uWear.w));
    float d = m * uWear.y - (1.0 - worn) * 1.1;
    return clamp(d * uWear.z, 0.0, 1.0) * base;
  }
  // How much light gets here from a direction; some of it by bouncing around inside.
  float light(vec3 p, vec3 d) {
    float t = 0.0, s = 0.04;
    for (int i = 0; i < 4; i++) { p += d * s; t += density(p) * s; s *= 1.6; }
    return 0.65 * exp(-t * 10.0) + 0.35 * exp(-t * 2.4);
  }
  void main() {
    vec3 p = vec3(vAt.x * 2.0 - 1.0, vAt.y, 0.5);
    float through = 1.0;
    vec3 sum = vec3(0.0);
    const float STEP = 1.0 / 40.0;
    for (int i = 0; i < 40; i++) {
      float d = density(p);
      if (d > 0.01) {
        float k = 1.0 - exp(-d * d * STEP * 34.0 - d * STEP * 3.0);
        sum += through * k * vec3(light(p, vec3(1.0, 0.0, 0.0)), light(p, vec3(-1.0, 0.0, 0.0)), light(p, vec3(0.0, 1.0, 0.0)));
        through *= 1.0 - k;
        if (through < 0.02) break;
      }
      p.z -= STEP;
    }
    gl_FragColor = vec4(sum, 1.0 - through) * smoothstep(0.0, 0.1, min(min(vAt.x, 1.0 - vAt.x), min(vAt.y, 1.0 - vAt.y)));
  }`;

/**
 * Clouds. Sixteen shapes of four families are sculpted once, in 3D, into one picture that keeps the light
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
    // Each cloud: x, height, z, size; then shape, mirrored, far off or not, turn in the queue.
    // They keep company: every group has a middle, a spread and a favourite family, with open sky between.
    const own = dice(41);
    const groups = Array.from({ length: 17 }, () => {
      const roll = own();
      const kind: Family = roll < 0.45 ? 'heap' : roll < 0.62 ? 'tower' : roll < 0.85 ? 'bank' : 'scrap';
      return { x: (own() - 0.5) * BOX, z: (own() - 0.5) * BOX, wide: 700 + own() * 1500, base: 800 + own() * 450, kind };
    });
    for (let i = 0; i < NEAR; i++) {
      const [a, b, c, d] = [Math.random(), Math.random(), Math.random(), Math.random()];
      const g = groups[Math.floor(own() ** 1.4 * groups.length)];
      const loner = own() < 0.12;
      // Towers are rare even at home; scraps drift around everything.
      const pick = own();
      const kind: Family = pick < 0.42 ? 'scrap' : g.kind === 'tower' && pick > 0.62 ? 'heap' : loner ? 'heap' : g.kind;
      const { cells, size } = FAMILIES[kind];
      const s = size[0] + (size[1] - size[0]) * a * a;
      const away = Math.sqrt(d) * g.wide * (kind === 'scrap' ? 1.5 : 1);
      const x = loner ? (b - 0.5) * BOX : g.x + Math.sin(b * 6.2832) * away * 1.5;
      const z = loner ? (d - 0.5) * BOX : g.z + Math.cos(b * 6.2832) * away;
      // Clouds of one group share a floor, where the damp air starts to condense.
      const y = kind === 'scrap' ? g.base + c * 900 : g.base + s * 0.36 + c * 70;
      this.place.set([x, y, z, s], i * 4);
      this.kind.set([cells[Math.floor(own() * cells.length)], own() < 0.5 ? -1 : 1, 0, own()], i * 4);
    }
    // A ring of towers on the horizon that never comes closer.
    for (let i = 0; i < FAR; i++) {
      const a = ((i + own() * 0.9) / FAR) * Math.PI * 2;
      const s = 900 + own() * own() * 1500;
      this.place.set([Math.sin(a) * 9000, 250 + s * 0.3 + own() * 500, Math.cos(a) * 9000, s], (NEAR + i) * 4);
      this.kind.set([Math.floor(own() * 11), own() < 0.5 ? -1 : 1, 1, own()], (NEAR + i) * 4);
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
          vAlpha = vFar > 0.5 ? 0.7 : (1.0 - smoothstep(${BOX * 0.33}.0, ${BOX * 0.5}.0, length(rel))) * smoothstep(60.0, 400.0, -mvPosition.z);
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
            a = clamp(a + grain * 2.2 * a * (1.0 - a), 0.0, 1.0);
          }
          vec3 w = vSun * vSun;
          float fromSide = vSun.x > 0.0 ? side.r : side.g;
          float open = dot(side, vec3(0.33, 0.33, 0.34));
          float front = vSun.z > 0.0 ? 0.3 + 0.75 * open : 0.75 * open + 0.1;
          float lit = fromSide * w.x + side.b * w.y + front * w.z;
          lit = lit * 0.72 + side.b * 0.36 - 0.08;
          // Undersides sit in the cloud's own shadow; thick middles are greyer than thin rims.
          lit = (lit - 0.12) * 1.12 * mix(0.45, 1.0, smoothstep(0.12, 0.62, vUv.y)) + grain * 0.1;
          lit = clamp(lit, 0.0, 1.0);
          vec3 col = mix(uShade, uLit, lit);
          // Thin edges glow when the sun is behind them.
          vec3 dir = normalize((vec4(vFogView, 0.0) * viewMatrix).xyz);
          col += uHzGlow * pow(max(dot(dir, uHzSun), 0.0), 14.0) * (1.0 - a) * 0.4;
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
    u.uCover.value = (m.cover ?? 1) * 0.85;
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
    const { blobs, wear } = rough(k);
    quad.material.uniforms.uBlobs.value = blobs;
    quad.material.uniforms.uWear.value = wear;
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
    const bytes = new Uint8Array(32 ** 3 * 2);
    const r = dice(5);
    for (let i = 0; i < bytes.length; i += 2) bytes[i] = r() * 255;
    // Second channel: how close the nearest of 5 x 5 x 5 scattered points is, wrapping round.
    const N = 5;
    const pts = Array.from({ length: N ** 3 }, () => [r(), r(), r()]);
    for (let i = 0; i < 32 ** 3; i++) {
      const x = ((i % 32) / 32) * N;
      const y = ((Math.floor(i / 32) % 32) / 32) * N;
      const z = (Math.floor(i / 1024) / 32) * N;
      let best = 9;
      for (let c = Math.floor(z) - 1; c <= z + 1; c++) for (let b = Math.floor(y) - 1; b <= y + 1; b++) for (let a = Math.floor(x) - 1; a <= x + 1; a++) {
        const p = pts[((a + N) % N) + N * ((b + N) % N) + N * N * ((c + N) % N)];
        best = Math.min(best, (a + p[0] - x) ** 2 + (b + p[1] - y) ** 2 + (c + p[2] - z) ** 2);
      }
      bytes[i * 2 + 1] = 255 * Math.max(0, 1 - best * 1.1);
    }
    const noise = new THREE.Data3DTexture(bytes, 32, 32, 32);
    noise.format = THREE.RGFormat;
    noise.minFilter = noise.magFilter = THREE.LinearFilter;
    noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
    noise.unpackAlignment = 1;
    noise.needsUpdate = true;
    const mat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      uniforms: { uNoise: { value: noise }, uBlobs: { value: rough(0).blobs }, uShape: { value: 0 }, uWear: { value: new THREE.Vector4() } },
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
