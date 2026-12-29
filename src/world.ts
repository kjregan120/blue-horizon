import * as THREE from 'three';

import { Clouds } from './clouds';
import { haze, SKY_GLSL } from './haze';
import { MOODS, type Mood, type MoodName } from './moods';
import { rippleTexture } from './textures';
import { Snow, Storm } from './weather';

const tinted = ([c, k]: [string, number]) => new THREE.Color(c).multiplyScalar(k);

/** Sky dome, endless ocean and clouds, all following the camera. */
export class World {
  private sky: THREE.Mesh;
  private ocean: THREE.Mesh;
  private clouds: Clouds;
  private oceanMat: THREE.ShaderMaterial;
  private skyMat: THREE.ShaderMaterial;
  private hemi = new THREE.HemisphereLight();
  private sun = new THREE.DirectionalLight();
  private fog = new THREE.Fog('#b9d2e8', 900, 7000);
  private viewLimit = Infinity;
  readonly storm: Storm;
  private snow: Snow;
  mood: Mood = MOODS.noon;
  /** What can stand in front of a cloud. */
  land?: THREE.Object3D;

  constructor(scene: THREE.Scene) {
    scene.fog = this.fog;
    scene.add(this.hemi, this.sun);
    this.storm = new Storm(scene);
    this.snow = new Snow(scene);

    const ripples = rippleTexture();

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
        uWisps: { value: new THREE.Color() },
        uWispy: { value: 0 },
        uAurora: { value: 0 },
        uDetail: { value: 2 },
        uTime: { value: 0 },
        uRipples: { value: ripples },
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
        uniform vec3 uWisps; uniform float uWispy; uniform float uTime; uniform sampler2D uRipples;
        uniform float uAurora; uniform float uDetail;
        varying vec3 vDir;
        float stars(vec3 d) {
          vec3 p = d * 90.0;
          vec3 c = floor(p);
          float r = fract(sin(dot(c, vec3(12.99, 78.23, 37.72))) * 43758.5);
          float spot = 1.0 - smoothstep(0.06, 0.22, length(p - c - 0.5));
          return spot * smoothstep(0.972, 1.0, r);
        }
        // Northern lights: folded curtains seen from below, summed from their green hems up to violet tips.
        vec3 aurora(vec3 d) {
          float patchy = smoothstep(0.3, 0.62, textureLod(uRipples, d.xz / (d.y + 0.3) * 0.07 + uTime * 0.0006, 0.0).a);
          if (patchy <= 0.0) return vec3(0.0);
          float count = uDetail > 1.5 ? 14.0 : uDetail > 0.5 ? 11.0 : 7.0;
          float soft = uDetail > 1.5 ? 9.0 : 5.0; // fewer layers need wider curtains, or they turn grainy
          float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          vec3 sum = vec3(0.0);
          for (float i = 0.0; i < count; i += 1.0) {
            float up = (i + grain) / count;
            vec2 p = d.xz * (1.0 + up * 0.55) / (d.y + 0.16);
            vec2 q = vec2(p.x * 0.8 + p.y * 0.6, p.y * 0.8 - p.x * 0.6);
            // Long folds across the sky, drifting slowly; fine pleats run along them.
            float fold = textureLod(uRipples, q * vec2(0.028, 0.05) + vec2(uTime * 0.0011, 0.0), 0.0).a;
            float edge = abs(fract(q.y * 0.36 + fold * 1.9) - 0.5) * 2.0;
            if (edge > 0.55) continue; // between curtains: nothing to add
            float pleat = textureLod(uRipples, vec2(q.x * 0.16 - uTime * 0.004, fold * 0.8), 0.0).a;
            float ray = textureLod(uRipples, vec2(q.x * 0.55 + uTime * 0.006, fold * 1.3 + 0.4), 0.0).a;
            float sheet = pow(1.0 - edge, soft) * smoothstep(0.32, 0.7, pleat) * (0.3 + 1.4 * smoothstep(0.3, 0.72, ray));
            vec3 tint = mix(vec3(0.10, 0.95, 0.48), vec3(0.42, 0.22, 0.95), smoothstep(0.2, 0.9, up));
            sum += tint * sheet * exp(-up * 2.1) * smoothstep(0.0, 0.08, up);
          }
          sum *= patchy * 5.0 / count;
          sum *= soft / 9.0;
          return sum / (1.0 + 0.7 * max(sum.g, sum.b));
        }
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);
          float s = max(dot(d, uHzSun), 0.0);
          vec3 col = skyTone(d);
          if (uStars > 0.0) col += vec3(0.85, 0.92, 1.0) * stars(d) * uStars * smoothstep(0.04, 0.35, h);
          col += uDisc * smoothstep(uDiscEdge, uDiscEdge + 0.0004, s);
          if (uAurora > 0.0 && d.y > 0.02) col += aurora(d) * uAurora * smoothstep(0.02, 0.2, d.y) * (1.0 - 0.75 * pow(s, 8.0));
          // High, thin cloud: streaks combed out by the wind, on a layer far above.
          vec2 q = d.xz / (h + 0.14) * 0.16 + uTime * 0.0004;
          float bend = texture2D(uRipples, q * 0.35).a - 0.5;
          float streak = texture2D(uRipples, vec2(q.x * 0.45 + q.y * 0.3, q.y * 1.7 - q.x * 1.1) + bend * 0.16).a;
          float patchy = texture2D(uRipples, q * 0.5 + 0.37).a;
          float wisp = smoothstep(0.46, 0.95, streak * 0.55 + patchy * 0.5) * uWispy * smoothstep(0.03, 0.22, h);
          col = mix(col, uWisps + uHzGlow * pow(s, 6.0), wisp);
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
        uAurora: { value: 0 },
        uFoam: { value: new THREE.Color() },
        uChop: { value: 1 },
        uDetail: { value: 2 },
        uRipples: { value: ripples },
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
        uniform float uTime; uniform float uChop; uniform float uDetail; uniform float uAurora;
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

          // The northern lights, smeared down the waves.
          if (uAurora > 0.0) {
            vec2 q = r.xz / (abs(r.y) + 0.3) * 0.07;
            sky += vec3(0.07, 0.5, 0.36) * uAurora * 0.35 * smoothstep(0.48, 0.8, texture2D(uRipples, q + uTime * 0.0006, 3.0).a);
          }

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

    this.clouds = new Clouds(scene, ripples);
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
    s.uWisps.value.set(m.cloudLit);
    s.uWispy.value = m.wisps;
    s.uAurora.value = m.aurora ?? 0;
    const o = this.oceanMat.uniforms;
    o.uSun.value.copy(sunDir);
    o.uDeep.value.set(m.deep);
    o.uShallow.value.set(m.shallow);
    o.uChop.value = m.chop;
    o.uAurora.value = m.aurora ?? 0;
    o.uFoam.value.set(m.skyLight).multiplyScalar(m.fill * 0.3).add(tinted([m.sun, m.sunPower * 0.16]));
    o.uGlitter.value.copy(tinted(m.glitter));
    this.clouds.setMood(m, sunDir);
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
    this.skyMat.uniforms.uDetail.value = d;
    this.clouds.detail = d;
  }

  /** Slow devices draw less terrain: bring the haze in to match. */
  limitView(far: number) {
    this.viewLimit = far;
    this.fog.far = Math.min(far, this.mood.fogFar);
    this.fog.near = this.mood.fogNear;
    this.clouds.horizon = far > 4000;
  }

  /** Work for the graphics chip before each picture. */
  prepare(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
    this.clouds.bake(renderer, camera, this.land);
  }

  update(time: number, camera: THREE.PerspectiveCamera, roll: number, dt: number, vel: THREE.Vector3) {
    this.storm.update(dt, camera, vel);
    this.snow.update(dt, camera, vel);
    this.skyMat.uniforms.uFlash.value = this.storm.flash * 0.5;
    this.hemi.intensity = this.mood.fill * (1 + this.storm.flash * 1.2);
    this.sky.position.copy(camera.position);
    this.ocean.position.set(Math.round(camera.position.x / 100) * 100, 0, Math.round(camera.position.z / 100) * 100);
    this.oceanMat.uniforms.uTime.value = time;
    this.skyMat.uniforms.uTime.value = time;
    this.clouds.update(time, camera.position, roll);
  }
}
