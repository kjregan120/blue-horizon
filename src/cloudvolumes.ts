import * as THREE from 'three';

import { COLS, DENSITY, dice, rough, ROWS, SHAPES } from './cloudshapes';
import type { Mood } from './moods';

// One shape in the block of all shapes: twice as wide as it is tall or deep.
const W = 128;
const H = 64;
const D = 64;
const LIGHT_LAYERS = 8; // per frame, after the sun has moved
const REACH = 40; // metres: how the veil starts around the camera
const CLEAR = 420;

/** Steps through a cloud as deep as it is tall, and the picture's share of the screen's pixels each way. */
const LEVELS = [null, { steps: 20, scale: 0.4 }, { steps: 34, scale: 0.5 }] as const;

const FLAT = 'varying vec2 vAt; void main() { vAt = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

// Reading one shape out of the block, without touching its neighbours.
const LOOKUP = /* glsl */ `
  vec3 spot(vec3 p, vec2 cell) {
    vec3 u = clamp(vec3(p.x * 0.5 + 0.5, p.y, p.z + 0.5), vec3(${0.5 / W}, ${0.5 / H}, ${0.5 / D}), vec3(${1 - 0.5 / W}, ${1 - 0.5 / H}, ${1 - 0.5 / D}));
    return vec3((cell + u.xy) / vec2(${COLS}.0, ${ROWS}.0), u.z);
  }`;

const passMaterial = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
  new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, blending: THREE.NoBlending, vertexShader: FLAT, fragmentShader, uniforms });

/** The haze every other thing in the world gets, for a colour we mix ourselves. */
const haze = () => THREE.ShaderChunk.fog_fragment
  .replace('(vec4(vFogView, 0.0) * viewMatrix).xyz', 'dir * mean')
  .replaceAll('gl_FragColor', 'c')
  .replaceAll('linearToOutputTexel', 'sRGBTransferOETF');

/**
 * Clouds with a real inside. Every shape is sculpted once into a block of numbers, its own
 * shadows are worked out whenever the sun moves, and each picture looks through the blocks in
 * steps. That happens in a smaller picture, which is then laid into the scene at the clouds'
 * own distance, so jets and ridges pass in front of them or vanish inside.
 */
export class CloudVolumes {
  /** The camera whose last picture had solid clouds in it, if any. */
  drawnFor: THREE.Camera | null = null;
  private level: 0 | 1 | 2 = 0;
  private ready = false;
  private watching = false;
  private sculpted = 0;
  private lit = 0;
  private body?: THREE.WebGL3DRenderTarget;
  private block?: THREE.WebGL3DRenderTarget;
  private quad = new THREE.Mesh<THREE.PlaneGeometry, THREE.Material>(new THREE.PlaneGeometry(2, 2));
  private eye = new THREE.Camera();
  private sculptMat: THREE.ShaderMaterial;
  private lightMat: THREE.ShaderMaterial;
  private yaw: number[];
  private suns = Array.from({ length: SHAPES }, () => new THREE.Vector3());

  private land = new THREE.Scene();
  private landDepth = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
  private picture = new THREE.WebGLRenderTarget(4, 4, { count: 2, depthBuffer: false });
  private inside = new THREE.Scene();
  private geo = new THREE.InstancedBufferGeometry();
  private mat: THREE.ShaderMaterial;
  private overlay: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private turn: Float32Array;
  private cover = 1;
  private size = new THREE.Vector2();
  private oldClear = new THREE.Color();

  constructor(scene: THREE.Scene, noise: THREE.Texture, private place: Float32Array, private kind: Float32Array, box: number) {
    const r = dice(77);
    this.yaw = Array.from({ length: SHAPES }, () => r() * Math.PI * 2);
    this.turn = new Float32Array(place.length);
    this.quad.frustumCulled = false;
    this.land.overrideMaterial = new THREE.MeshBasicMaterial({ colorWrite: false });
    this.inside.fog = scene.fog;
    this.picture.textures[1].type = THREE.HalfFloatType;

    this.sculptMat = passMaterial(
      `precision highp sampler3D; varying vec2 vAt; uniform float uLayer; ${DENSITY}
       void main() { gl_FragColor = vec4(density(vec3(vAt.x * 2.0 - 1.0, vAt.y, uLayer - 0.5)), 0.0, 0.0, 1.0); }`,
      { uNoise: { value: noise }, uBlobs: { value: rough(0).blobs }, uShape: { value: 0 }, uWear: { value: new THREE.Vector4() }, uLayer: { value: 0 } },
    );
    this.lightMat = passMaterial(
      /* glsl */ `
      precision highp float; precision highp sampler3D;
      varying vec2 vAt; uniform sampler3D uBody; uniform float uLayer; uniform vec3 uSuns[${SHAPES}];
      ${LOOKUP}
      void main() {
        vec2 grid = vAt * vec2(${COLS}.0, ${ROWS}.0), cell = floor(grid), u = grid - cell;
        vec3 p = vec3(u.x * 2.0 - 1.0, u.y, uLayer - 0.5);
        vec3 sun = uSuns[int(cell.y) * ${COLS} + int(cell.x)];
        float t = 0.0, s = 0.03; vec3 q = p;
        for (int i = 0; i < 8; i++) { q += sun * s; t += texture(uBody, spot(q, cell)).r * s; s *= 1.35; }
        float above = 0.0; q = p; s = 0.06;
        for (int i = 0; i < 4; i++) { q.y += s; above += texture(uBody, spot(q, cell)).r * s; s *= 1.4; }
        float direct = 0.62 * exp(-t * 14.0) + 0.38 * exp(-t * 3.0);
        gl_FragColor = vec4(texture(uBody, spot(p, cell)).r, direct * 0.72 + exp(-above * 7.0) * 0.28, 0.0, 1.0);
      }`,
      { uBody: { value: null }, uLayer: { value: 0 }, uSuns: { value: this.suns } },
    );

    const cube = new THREE.BoxGeometry(1, 1, 1);
    this.geo.index = cube.index;
    this.geo.setAttribute('position', cube.getAttribute('position'));
    for (const name of ['aPlace', 'aKind', 'aTurn']) this.geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(place.length), 4).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      fog: true,
      side: THREE.BackSide, // so a cloud is still drawn from inside
      depthTest: false,
      depthWrite: false,
      transparent: true,
      // Nearest first: each cloud only fills what those in front let through.
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneMinusDstAlphaFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneMinusDstAlphaFactor,
      blendDstAlpha: THREE.OneFactor,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uBlock: { value: null }, uNoise: { value: noise }, uLand: { value: this.landDepth.depthTexture },
        uFwd: { value: new THREE.Vector3() }, uRange: { value: new THREE.Vector2() }, uSize: { value: new THREE.Vector2() },
        uSteps: { value: 30 }, uLit: { value: new THREE.Color() }, uShade: { value: new THREE.Color() },
      },
      vertexShader: /* glsl */ `
        in vec4 aPlace; in vec4 aKind; in vec4 aTurn;
        out vec3 vRay; flat out vec3 vFrom; flat out vec4 vTurn; flat out vec4 vCloud;
        void main() {
          vec2 rel = mod(aPlace.xz - cameraPosition.xz + ${box / 2}.0, ${box}.0) - ${box / 2}.0;
          vec3 mid = vec3(rel.x, aPlace.y - cameraPosition.y, rel.y);
          vec3 p = position * vec3(2.0 * aKind.y, 1.0, 1.0); // a mirrored cloud keeps its faces the right way out
          vRay = mid + vec3(dot(aTurn.xy, p.xz), p.y, dot(aTurn.zw, p.xz)) * aPlace.w;
          vec3 from = -mid / aPlace.w;
          vFrom = vec3(dot(aTurn.xz, from.xz), from.y, dot(aTurn.yw, from.xz));
          vTurn = aTurn;
          vCloud = vec4(mod(aKind.x, ${COLS}.0), floor(aKind.x / ${COLS}.0), aPlace.w, 1.0 - smoothstep(${(box * 0.36).toFixed(1)}, ${(box * 0.48).toFixed(1)}, length(rel)));
          gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + vRay, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        precision highp sampler3D;
        layout(location = 0) out vec4 outColor; layout(location = 1) out vec4 outFar;
        in vec3 vRay; flat in vec3 vFrom; flat in vec4 vTurn; flat in vec4 vCloud;
        uniform sampler3D uBlock; uniform sampler3D uNoise; uniform sampler2D uLand;
        uniform vec3 uFwd; uniform vec2 uRange; uniform vec2 uSize; uniform float uSteps; uniform vec3 uLit; uniform vec3 uShade;
        #include <fog_pars_fragment>
        ${LOOKUP}
        void main() {
          vec3 dir = normalize(vRay);
          float size = vCloud.z;
          vec3 d = vec3(dot(vTurn.xz, dir.xz), dir.y, dot(vTurn.yw, dir.xz));
          d += vec3(equal(d, vec3(0.0))) * 1e-5;
          vec3 half_ = vec3(1.0, 0.5, 0.5);
          vec3 a = (-half_ - vFrom) / d, b = (half_ - vFrom) / d;
          vec3 lo = min(a, b), hi = max(a, b);
          float t0 = max(max(lo.x, max(lo.y, lo.z)), 0.0), t1 = min(hi.x, min(hi.y, hi.z));
          // Stop at the land.
          float z = texture(uLand, gl_FragCoord.xy / uSize).r * 2.0 - 1.0;
          if (z < 0.99999) t1 = min(t1, 2.0 * uRange.x * uRange.y / (uRange.y + uRange.x - z * (uRange.y - uRange.x)) / dot(dir, uFwd) / size);
          if (t1 <= t0) discard;

          float away = t0 * size;
          float count = ceil(clamp((t1 - t0) * mix(uSteps, uSteps * 0.4, smoothstep(900.0, 4000.0, away)), 5.0, 64.0));
          float dt = (t1 - t0) / count;
          float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float fine = 1.0 - smoothstep(500.0, 1800.0, away);
          float through = 1.0, light = 0.0, sum = 0.0;
          for (float i = 0.0; i < count; i += 1.0) {
            float t = t0 + (i + grain) * dt;
            vec3 p = vFrom + d * t; p.y += 0.5;
            vec2 m = texture(uBlock, spot(p, vCloud.xy)).rg;
            if (m.r < 0.01) continue;
            // The block is a soft mould; round heads bite its skin into shape: two sizes that go
            // with the cloud's own, and one that is the same for all, so big ones look big.
            float big = texture(uNoise, p * 1.25 + p.zxy * 0.4 + vCloud.x * 0.31).g, mid = texture(uNoise, p.zxy * 2.3 + vCloud.y * 0.17).g;
            float rag = big * 0.46 + mid * 0.32;
            rag += fine > 0.0 ? mix(0.11, texture(uNoise, p.yzx * size / 95.0).g * 0.22, fine) : 0.11;
            float mist = clamp((m.r * 1.25 - (1.0 - rag) * 1.12 + 0.13) * 2.6, 0.0, 1.0);
            if (mist < 0.004) continue;
            // Mist thins out right around the jet, or the pilot would see nothing at all.
            float veil = mix(0.1, 1.0, smoothstep(${REACH}.0, ${CLEAR}.0, t * size));
            float k = 1.0 - exp(-(mist * mist * 34.0 + mist * 3.0) * dt * veil);
            light += through * k * m.g * (0.58 + 0.26 * big + 0.34 * mid); // hollows between the heads are darker
            sum += through * k * t;
            through *= 1.0 - k;
            if (through < 0.02) break;
          }
          float alpha = (1.0 - through);
          if (alpha < 0.004) discard;
          light /= alpha;
          float mean = sum / alpha * size;
          alpha = min(alpha * 1.02, 1.0) * vCloud.w;
          vec3 col = mix(uShade, uLit, clamp((light - 0.1) * 1.08, 0.0, 1.0));
          col += uHzGlow * pow(max(dot(dir, uHzSun), 0.0), 10.0) * (0.15 + through) * 0.22;
          vec4 c = sRGBTransferOETF(vec4(col, 1.0));
          HAZE
          outColor = vec4(c.rgb * alpha, alpha);
          outFar = vec4(mean * alpha, 0.0, 0.0, alpha);
        }`.replace('HAZE', haze()),
    });
    const clouds = new THREE.Mesh(this.geo, this.mat);
    clouds.frustumCulled = false;
    this.inside.add(clouds);

    // Lays the finished picture into the scene.
    this.overlay = new THREE.Mesh(this.quad.geometry, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uColor: { value: this.picture.textures[0] }, uFar: { value: this.picture.textures[1] }, uRange: this.mat.uniforms.uRange, uLens: { value: new THREE.Vector2() } },
      vertexShader: FLAT,
      fragmentShader: /* glsl */ `
        varying vec2 vAt; uniform sampler2D uColor; uniform sampler2D uFar; uniform vec2 uRange; uniform vec2 uLens;
        void main() {
          vec4 c = texture2D(uColor, vAt);
          vec4 f = texture2D(uFar, vAt);
          if (c.a < 0.004 || f.a < 0.004) discard;
          float z = f.r / f.a / length(vec3((vAt * 2.0 - 1.0) * uLens, 1.0));
          gl_FragDepth = clamp((uRange.y - uRange.x * uRange.y / z) / (uRange.y - uRange.x), 0.0, 1.0);
          gl_FragColor = c;
        }`,
    }));
    this.overlay.frustumCulled = false;
    this.overlay.renderOrder = 5.5; // after the flat ones on the horizon
    this.overlay.visible = false;
    this.overlay.onBeforeRender = (_r, _s, camera) => {
      // The mirror looks the other way: this picture is not for it.
      this.overlay.material.uniforms.uLens.value.set(0, 0);
      if (camera === this.drawnFor) this.overlay.material.uniforms.uLens.value.copy(this.lens(camera as THREE.PerspectiveCamera));
    };
    this.overlay.layers.set(1);
    scene.add(this.overlay);
  }

  private lensAt = new THREE.Vector2();
  private lens(c: THREE.PerspectiveCamera) {
    return this.lensAt.set(c.projectionMatrixInverse.elements[0], c.projectionMatrixInverse.elements[5]);
  }

  /** 0 leaves the clouds flat. Phones stay flat unless the player asks for High. */
  set detail(d: number) {
    const flat = new URLSearchParams(location.search).get('clouds') === 'flat';
    const phone = matchMedia('(pointer: coarse)').matches;
    this.level = flat || (phone && d < 2) ? 0 : (d as 0 | 1 | 2);
  }

  setMood(m: Mood, sun: THREE.Vector3, cover: number) {
    this.cover = cover * 0.72; // solid clouds fill more sky than cards
    this.mat.uniforms.uLit.value.set(m.cloudLit);
    this.mat.uniforms.uShade.value.set(m.cloudShade);
    // A shape's shadows only hold for one heading, so all of its clouds share it. Half of them
    // are mirrored across the sun's own line, which leaves the light where it was.
    const flat = Math.hypot(sun.x, sun.z) || 1;
    const sx = sun.x / flat;
    const sz = sun.z / flat;
    this.suns.forEach((s, i) => {
      const c = Math.cos(this.yaw[i]);
      const n = Math.sin(this.yaw[i]);
      s.set(c * sun.x - n * sun.z, sun.y, n * sun.x + c * sun.z);
    });
    for (let i = 0; i < this.place.length; i += 4) {
      const c = Math.cos(this.yaw[this.kind[i]]);
      const n = Math.sin(this.yaw[this.kind[i]]);
      const t = [c, n, -n, c];
      if (this.kind[i + 1] < 0) {
        const [a, b, d, e] = [2 * sx * sx - 1, 2 * sx * sz, 2 * sx * sz, 2 * sz * sz - 1];
        this.turn.set([a * t[0] + b * t[2], a * t[1] + b * t[3], d * t[0] + e * t[2], d * t[1] + e * t[3]], i);
      } else this.turn.set(t, i);
    }
    this.lit = 0;
  }

  /** `order` is farthest first; here the nearest must lead. */
  sort(order: { i: number }[], near: number) {
    let n = 0;
    const [p, k, t] = ['aPlace', 'aKind', 'aTurn'].map((name) => this.geo.getAttribute(name) as THREE.InstancedBufferAttribute);
    for (let o = order.length - 1; o >= 0; o--) {
      const j = order[o].i * 4;
      if (order[o].i >= near || this.kind[j + 3] > this.cover) continue;
      for (let c = 0; c < 4; c++) {
        p.array[n * 4 + c] = this.place[j + c];
        k.array[n * 4 + c] = this.kind[j + c];
        t.array[n * 4 + c] = this.turn[j + c];
      }
      n++;
    }
    p.needsUpdate = k.needsUpdate = t.needsUpdate = true;
    this.geo.instanceCount = n;
  }

  /** Before each picture: goes on sculpting, or draws the clouds for `camera`. */
  draw(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, land: THREE.Object3D | undefined) {
    this.drawnFor = null;
    this.overlay.visible = false;
    const level = LEVELS[this.level];
    if (!level || !(renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'))) return;
    if (!this.watching) {
      this.watching = true;
      renderer.domElement.addEventListener('webglcontextrestored', () => { this.sculpted = this.lit = 0; this.ready = false; });
    }
    const auto = renderer.autoClear;
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.oldClear);
    renderer.autoClear = false;
    this.sculpt(renderer);
    if (this.ready) {
      renderer.setClearColor(0x000000, 0);
      renderer.getDrawingBufferSize(this.size).multiplyScalar(level.scale).floor();
      this.landDepth.setSize(this.size.x, this.size.y);
      this.picture.setSize(this.size.x, this.size.y);
      const u = this.mat.uniforms;
      u.uSteps.value = level.steps;
      u.uSize.value.copy(this.size);
      u.uRange.value.set(camera.near, camera.far);
      camera.getWorldDirection(u.uFwd.value);
      // The land's own tiles, without taking them out of the scene they belong to.
      this.land.children = land?.children ?? [];
      renderer.setRenderTarget(this.landDepth);
      renderer.clear();
      renderer.render(this.land, camera);
      renderer.setRenderTarget(this.picture);
      renderer.clear();
      renderer.render(this.inside, camera);
      this.overlay.visible = true;
      this.drawnFor = camera;
      camera.layers.enable(1);
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(this.oldClear, alpha);
    renderer.autoClear = auto;
  }

  private sculpt(renderer: THREE.WebGLRenderer) {
    const make = (format: THREE.PixelFormat) => {
      const t = new THREE.WebGL3DRenderTarget(W * COLS, H * ROWS, D, { format, depthBuffer: false });
      t.texture.minFilter = t.texture.magFilter = THREE.LinearFilter;
      return t;
    };
    this.body ??= make(THREE.RedFormat);
    this.block ??= make(THREE.RGFormat);
    if (this.sculpted < SHAPES) {
      const k = this.sculpted++;
      const { blobs, wear } = rough(k);
      const u = this.sculptMat.uniforms;
      u.uBlobs.value = blobs;
      // A soft mould: it thickens slowly towards the middle, so the folds cut in later can go deep.
      wear.z *= 0.42;
      u.uWear.value = wear;
      u.uShape.value = k;
      this.quad.material = this.sculptMat;
      this.body.viewport.set((k % COLS) * W, Math.floor(k / COLS) * H, W, H);
      for (let z = 0; z < D; z++) this.layer(renderer, this.body, this.sculptMat, z);
      return;
    }
    if (this.lit >= D) return;
    this.lightMat.uniforms.uBody.value = this.body.texture;
    this.mat.uniforms.uBlock.value = this.block.texture;
    this.quad.material = this.lightMat;
    for (let n = 0; n < LIGHT_LAYERS; n++) this.layer(renderer, this.block, this.lightMat, this.lit++);
    if (this.lit >= D) this.ready = true;
  }

  private layer(renderer: THREE.WebGLRenderer, target: THREE.WebGL3DRenderTarget, mat: THREE.ShaderMaterial, z: number) {
    mat.uniforms.uLayer.value = (z + 0.5) / D;
    renderer.setRenderTarget(target, z);
    renderer.render(this.quad, this.eye);
  }
}
