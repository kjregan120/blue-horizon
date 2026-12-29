import * as THREE from 'three';

import { CloudVolumes } from './cloudvolumes';
import { cloudNoise, COLS, DENSITY, dice, FAMILIES, type Family, rough, ROWS, SHAPES } from './cloudshapes';
import type { Mood } from './moods';

// Pixels across one shape; half as tall. Phones make do with fewer.
const CELL = matchMedia('(pointer: coarse)').matches ? 256 : 512;
const STRIPS = 4; // each shape is sculpted over this many frames; must divide its height
const NEAR = 220;
const FAR = 34;
const BOX = 9000;
const SORT_EVERY = 0.35; // seconds

const BAKE = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  varying vec2 vAt;
  ${DENSITY}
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
  private noise = cloudNoise();
  /** The same clouds as solid mist, for devices that can afford it. */
  private volumes: CloudVolumes;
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
        uFlat: { value: 1 },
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
        uniform vec3 uCam; uniform float uCover; uniform float uRing; uniform float uFlat; uniform float uRoll; uniform vec3 uSun;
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
          if (vFar < 0.5 ? aKind.w > uCover || uFlat < 0.5 : uRing < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // a clearer day: not out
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
    // Seen through the main camera, near clouds are solid; the mirror still gets the cards.
    mesh.onBeforeRender = (_r, _s, camera) => {
      this.mat.uniforms.uFlat.value = this.volumes.drawnFor === camera ? 0 : 1;
      this.mat.uniformsNeedUpdate = true;
    };
    scene.add(mesh);
    this.volumes = new CloudVolumes(scene, this.noise, this.place.subarray(0, NEAR * 4), this.kind.subarray(0, NEAR * 4), BOX);
  }

  setMood(m: Mood, sun: THREE.Vector3) {
    const u = this.mat.uniforms;
    u.uSun.value.copy(sun);
    u.uLit.value.set(m.cloudLit);
    u.uShade.value.set(m.cloudShade);
    u.uCover.value = (m.cover ?? 1) * 0.85;
    this.volumes.setMood(m, sun, u.uCover.value);
  }

  set detail(d: number) {
    this.mat.uniforms.uDetail.value = d;
    this.volumes.detail = d;
  }

  /** The far ring. With a short view, hazed-out mountains would cut holes in it. */
  set horizon(on: boolean) {
    this.mat.uniforms.uRing.value = on ? 1 : 0;
  }

  /** Sculpts part of a shape each frame until all are done, so loading never stalls. */
  bake(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, land: THREE.Object3D | undefined) {
    this.volumes.draw(renderer, camera, land);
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
    quad.material.dispose();
    this.chisel = undefined;
  }

  private makeChisel() {
    const mat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      uniforms: { uNoise: { value: this.noise }, uBlobs: { value: rough(0).blobs }, uShape: { value: 0 }, uWear: { value: new THREE.Vector4() } },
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
      this.volumes.sort(this.order, NEAR);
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
