import * as THREE from 'three';

import { haze, SKY_GLSL } from './haze';
import { MOODS, type Mood, type MoodName } from './moods';
import { rippleTexture } from './textures';
import { Snow, Storm } from './weather';

const tinted = ([c, k]: [string, number]) => new THREE.Color(c).multiplyScalar(k);

/** Sky dome, endless ocean and a wrapping cloud field, all following the camera. */
export class World {
  private sky: THREE.Mesh;
  private ocean: THREE.Mesh;
  private clouds: THREE.InstancedMesh;
  private oceanMat: THREE.ShaderMaterial;
  private cloudMat: THREE.ShaderMaterial;
  private skyMat: THREE.ShaderMaterial;
  private hemi = new THREE.HemisphereLight();
  private sun = new THREE.DirectionalLight();
  private fog = new THREE.Fog('#b9d2e8', 900, 7000);
  private viewLimit = Infinity;
  readonly storm: Storm;
  private snow: Snow;
  mood: Mood = MOODS.noon;

  constructor(scene: THREE.Scene) {
    scene.fog = this.fog;
    scene.add(this.hemi, this.sun);
    this.storm = new Storm(scene);
    this.snow = new Snow(scene);

    // ---- sky ----
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uDisc: { value: new THREE.Color() },
        uDiscEdge: { value: 0.9993 },
        uStars: { value: 0 },
        uFlash: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: /* glsl */ `
        ${SKY_GLSL}
        uniform vec3 uDisc; uniform float uDiscEdge; uniform float uStars; uniform float uFlash;
        varying vec3 vDir;
        float stars(vec3 d) {
          vec3 p = d * 90.0;
          vec3 c = floor(p);
          float r = fract(sin(dot(c, vec3(12.99, 78.23, 37.72))) * 43758.5);
          float spot = 1.0 - smoothstep(0.06, 0.22, length(p - c - 0.5));
          return spot * smoothstep(0.972, 1.0, r);
        }
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);
          float s = max(dot(d, uHzSun), 0.0);
          vec3 col = skyTone(d);
          if (uStars > 0.0) col += vec3(0.85, 0.92, 1.0) * stars(d) * uStars * smoothstep(0.04, 0.35, h);
          col += uDisc * smoothstep(uDiscEdge, uDiscEdge + 0.0004, s);
          col += vec3(0.55, 0.62, 0.75) * uFlash;
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
          gl_FragColor.rgb = film(gl_FragColor.rgb);
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(10000, 32, 16), this.skyMat);
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    // ---- ocean: one big quad, waves done per pixel ----
    this.oceanMat = new THREE.ShaderMaterial({
      fog: true,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uTime: { value: 0 },
        uSun: { value: new THREE.Vector3() },
        uGlitter: { value: new THREE.Color() },
        uDeep: { value: new THREE.Color() },
        uShallow: { value: new THREE.Color() },
        uFoam: { value: new THREE.Color() },
        uChop: { value: 1 },
        uDetail: { value: 2 },
        uRipples: { value: rippleTexture() },
        uChart: { value: null },
      },
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform float uTime; uniform float uChop; uniform float uDetail;
        uniform vec3 uSun; uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uFoam; uniform vec3 uGlitter;
        uniform sampler2D uRipples; uniform sampler2D uChart;
        varying vec3 vWorld;
        // Ripples 'size' metres across the tile, turned by 'a' and drifting with the wind.
        vec2 ripple(vec2 p, float size, float a, float speed) {
          float c = cos(a), s = sin(a);
          vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y) / size;
          vec2 g = texture2D(uRipples, q + vec2(uTime * speed / size, 0.0)).xy * 2.0 - 1.0;
          return vec2(c * g.x + s * g.y, c * g.y - s * g.x);
        }
        void main() {
          vec2 p = vWorld.xz;
          vec3 toCam = cameraPosition - vWorld;
          float dist = length(toCam);
          vec3 v = toCam / dist;
          vec4 weather = texture2D(uRipples, p / 2900.0 + uTime * 0.0012);
          float gust = 0.55 + 0.9 * smoothstep(0.3, 0.75, weather.a);
          vec2 g = ripple(p, 830.0, 0.4, 9.0) * 0.05 + ripple(p, 236.0, 2.3, 6.0) * 0.10;
          if (uDetail > 0.5) g += ripple(p, 71.0, 1.1, 4.0) * 0.12;
          if (uDetail > 1.5) g += ripple(p, 19.0, 3.9, 2.4) * 0.11 * (1.0 - smoothstep(300.0, 1500.0, dist));
          g *= gust * uChop;
          vec3 n = normalize(vec3(-g.x, 1.0, -g.y));

          // Far off, waves hide their own backs: the sea never turns into a mirror.
          float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
          fres *= mix(1.0, 0.72, smoothstep(300.0, 4000.0, dist));
          vec3 r = reflect(-v, n);
          vec3 sky = skyTone(normalize(vec3(r.x, abs(r.y) + 0.03, r.z)));

          float bed = texture2D(uChart, (p / 32.0 + 0.5) / 512.0).r * 63.75 - 40.0;
          float shelf = smoothstep(-32.0, -5.0, bed + (weather.a - 0.5) * 9.0);
          vec3 body = mix(uDeep, uShallow, shelf * 0.85) * (0.85 + 0.3 * weather.a);
          vec3 col = mix(body, sky, fres);

          // Sun on the water: tight sparkles up close, a broad path far away.
          float rough = mix(0.075, 0.19, smoothstep(100.0, 5000.0, dist)) * (0.7 + 0.3 * uChop);
          float a2 = rough * rough;
          float nh = max(dot(n, normalize(uSun + v)), 0.0);
          float lobe = nh * nh * (a2 - 1.0) + 1.0;
          col += uGlitter * min(a2 / (lobe * lobe) * 0.024, 3.0);

          // Surf along the shore, white horses when it blows.
          // Two sizes of froth at odd angles, so no pattern shows from the air.
          float froth = texture2D(uRipples, p / 47.0 + vec2(uTime * 0.02, uTime * 0.013)).a * 0.5
            + texture2D(uRipples, vec2(p.x * 0.83 + p.y * 0.56, p.y * 0.83 - p.x * 0.56) / 173.0 - uTime * 0.006).a * 0.5;
          float surf = smoothstep(-7.0, -1.5, bed + 1.6 * sin(uTime * 0.8 + weather.a * 30.0)) * (1.0 - smoothstep(4.0, 12.0, bed)) * smoothstep(0.42, 0.56, froth);
          float crests = smoothstep(1.3, 2.5, uChop * gust) * smoothstep(0.59, 0.74, froth) * (1.0 - smoothstep(700.0, 2600.0, dist)) * 0.6;
          col = mix(col, uFoam, max(surf * 0.8, crests));
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    const oceanGeo = new THREE.PlaneGeometry(30000, 30000);
    oceanGeo.rotateX(-Math.PI / 2);
    this.ocean = new THREE.Mesh(oceanGeo, this.oceanMat);
    this.ocean.frustumCulled = false;
    scene.add(this.ocean);

    // ---- clouds: billboards that wrap around the camera in the shader ----
    const COUNT = 220;
    const BOX = 9000;
    this.cloudMat = new THREE.ShaderMaterial({
      fog: true,
      transparent: true,
      depthWrite: false,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uCam: { value: new THREE.Vector3() }, uBox: { value: BOX }, uRoll: { value: 0 }, uLit: { value: new THREE.Color() }, uShade: { value: new THREE.Color() } },
      ]),
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        uniform vec3 uCam; uniform float uBox; uniform float uRoll;
        varying vec2 vUv; varying float vAlpha; varying float vSeed;
        void main() {
          vUv = uv;
          vec3 base = vec3(instanceMatrix[3]);
          float s = instanceMatrix[0][0];
          vSeed = fract(base.x * 0.0137 + base.z * 0.0071);
          vec2 rel = mod(base.xz - uCam.xz + uBox * 0.5, uBox) - uBox * 0.5;
          vec3 wp = vec3(uCam.x + rel.x, base.y, uCam.z + rel.y);
          vAlpha = 1.0 - smoothstep(uBox * 0.33, uBox * 0.5, length(rel));
          vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
          vec2 o = position.xy * s * vec2(2.0, 0.9);
          float c = cos(uRoll), sn = sin(uRoll);
          mvPosition.xy += vec2(c * o.x - sn * o.y, sn * o.x + c * o.y);
          vAlpha *= smoothstep(60.0, 400.0, -mvPosition.z);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform vec3 uLit; uniform vec3 uShade;
        varying vec2 vUv; varying float vAlpha; varying float vSeed;
        void main() {
          vec2 p = vUv - 0.5;
          float a = 0.0;
          // a few overlapping puffs make a lumpy cloud
          for (int i = 0; i < 4; i++) {
            float fi = float(i);
            vec2 c = vec2(sin(vSeed * 40.0 + fi * 2.1) * 0.22, cos(vSeed * 23.0 + fi * 1.7) * 0.08);
            a = max(a, 1.0 - smoothstep(0.08, 0.28 + 0.04 * fi, length(p - c)));
          }
          a *= 1.0 - smoothstep(0.25, 0.5, length(p));
          vec3 col = mix(uShade, uLit, smoothstep(0.2, 0.75, vUv.y));
          gl_FragColor = vec4(col, a * vAlpha * 0.9);
          if (gl_FragColor.a < 0.01) discard;
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.clouds = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this.cloudMat, COUNT);
    const m = new THREE.Matrix4();
    for (let i = 0; i < COUNT; i++) {
      const s = 180 + Math.random() * 420;
      m.makeScale(s, s, s);
      m.setPosition((Math.random() - 0.5) * BOX, 700 + Math.random() * 1500, (Math.random() - 0.5) * BOX);
      this.clouds.setMatrixAt(i, m);
    }
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = 5;
    scene.add(this.clouds);
    this.setMood('noon');
  }

  setMood(name: MoodName) {
    const m = (this.mood = MOODS[name]);
    const sunDir = new THREE.Vector3(...m.sunDir).normalize();
    const horizon = new THREE.Color(m.horizon);
    this.hemi.color.set(m.skyLight);
    this.hemi.groundColor.set(m.groundLight);
    this.sun.color.set(m.sun);
    this.sun.intensity = m.sunPower;
    this.sun.position.copy(sunDir);
    this.fog.color.copy(horizon);
    haze.uHzHorizon.value.copy(horizon);
    haze.uHzZenith.value.set(m.zenith);
    haze.uHzSun.value.copy(sunDir);
    haze.uHzGlow.value.copy(tinted(m.glow));
    haze.uHzMist.value = m.mist;
    const s = this.skyMat.uniforms;
    s.uDisc.value.copy(tinted(m.disc));
    s.uDiscEdge.value = m.discEdge;
    s.uStars.value = m.stars;
    const o = this.oceanMat.uniforms;
    o.uSun.value.copy(sunDir);
    o.uDeep.value.set(m.deep);
    o.uShallow.value.set(m.shallow);
    o.uChop.value = m.chop;
    o.uFoam.value.set(m.skyLight).multiplyScalar(m.fill * 0.3).add(tinted([m.sun, m.sunPower * 0.16]));
    o.uGlitter.value.copy(tinted(m.glitter));
    this.cloudMat.uniforms.uLit.value.set(m.cloudLit);
    this.cloudMat.uniforms.uShade.value.set(m.cloudShade);
    this.storm.set(m.storm);
    this.snow.set(!!m.snow);
    this.limitView(this.viewLimit);
  }

  /** The terrain's chart of the coast, for shallows and surf. */
  set coast(chart: THREE.Texture) {
    this.oceanMat.uniforms.uChart.value = chart;
  }

  /** How fine the ripples get: 2 all of them, 0 only the broad ones. */
  set detail(d: number) {
    this.oceanMat.uniforms.uDetail.value = d;
  }

  /** Slow devices draw less terrain: bring the haze in to match. */
  limitView(far: number) {
    this.viewLimit = far;
    this.fog.far = Math.min(far, this.mood.fogFar);
    this.fog.near = this.mood.fogNear;
  }

  update(time: number, camera: THREE.PerspectiveCamera, roll: number, dt: number, vel: THREE.Vector3) {
    this.storm.update(dt, camera, vel);
    this.snow.update(dt, camera, vel);
    this.skyMat.uniforms.uFlash.value = this.storm.flash * 0.5;
    this.hemi.intensity = this.mood.fill * (1 + this.storm.flash * 1.2);
    this.sky.position.copy(camera.position);
    this.ocean.position.set(Math.round(camera.position.x / 100) * 100, 0, Math.round(camera.position.z / 100) * 100);
    this.oceanMat.uniforms.uTime.value = time;
    this.cloudMat.uniforms.uCam.value.copy(camera.position);
    this.cloudMat.uniforms.uRoll.value = roll;
  }
}
