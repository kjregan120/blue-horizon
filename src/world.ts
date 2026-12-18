import * as THREE from 'three';

export const SUN_DIR = new THREE.Vector3(-0.45, 0.42, -0.78).normalize();
const FOG_COLOR = new THREE.Color('#b9d2e8');
const ZENITH = new THREE.Color('#2a64a8');
const DEEP = new THREE.Color('#0c3557');

/** Sky dome, endless ocean and a wrapping cloud field, all following the camera. */
export class World {
  private sky: THREE.Mesh;
  private ocean: THREE.Mesh;
  private clouds: THREE.InstancedMesh;
  private oceanMat: THREE.ShaderMaterial;
  private cloudMat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    scene.background = FOG_COLOR.clone();
    scene.fog = new THREE.Fog(FOG_COLOR.clone(), 900, 7000);

    const hemi = new THREE.HemisphereLight('#cfe6ff', '#3a5f85', 1.6);
    const sun = new THREE.DirectionalLight('#fff2dc', 2.2);
    sun.position.copy(SUN_DIR);
    scene.add(hemi, sun);

    // ---- sky ----
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uHorizon: { value: FOG_COLOR },
        uZenith: { value: ZENITH },
        uSun: { value: SUN_DIR },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uSun;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
          float s = max(dot(d, uSun), 0.0);
          col += vec3(1.0, 0.85, 0.6) * pow(s, 12.0) * 0.35;
          col += vec3(1.0, 0.95, 0.85) * smoothstep(0.9993, 0.9997, s) * 2.0;
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(10000, 32, 16), skyMat);
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    // ---- ocean: one big quad, waves done per pixel ----
    this.oceanMat = new THREE.ShaderMaterial({
      fog: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime: { value: 0 },
          uCam: { value: new THREE.Vector3() },
          uSun: { value: SUN_DIR },
          uDeep: { value: DEEP },
          uSky: { value: FOG_COLOR },
        },
      ]),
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
        uniform float uTime; uniform vec3 uCam; uniform vec3 uSun; uniform vec3 uDeep; uniform vec3 uSky;
        varying vec3 vWorld;
        vec2 wave(vec2 p, vec2 d, float f, float s, float a) {
          return d * cos(dot(p, d) * f + uTime * s) * a * f;
        }
        void main() {
          vec2 p = vWorld.xz;
          float dist = length(uCam - vWorld);
          float near = 1.0 - smoothstep(150.0, 1800.0, dist);
          float mid = 1.0 - smoothstep(600.0, 5000.0, dist);
          vec2 g = vec2(0.0);
          g += wave(p, normalize(vec2(1.0, 0.3)), 0.012, 0.8, 2.2) * (0.4 + 0.6 * mid);
          g += wave(p, normalize(vec2(-0.4, 1.0)), 0.021, 1.1, 1.4) * mid;
          g += wave(p, normalize(vec2(0.7, -0.8)), 0.05, 1.9, 0.6) * mid;
          g += wave(p, normalize(vec2(-0.9, -0.2)), 0.11, 2.7, 0.3) * near;
          g += wave(p, normalize(vec2(0.2, 0.9)), 0.27, 3.6, 0.14) * near;
          vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
          vec3 v = normalize(uCam - vWorld);
          float fres = pow(1.0 - max(dot(n, v), 0.0), 5.0);
          vec3 col = mix(uDeep, uSky, 0.08 + 0.85 * fres);
          vec3 r = reflect(-v, n);
          float spec = pow(max(dot(r, uSun), 0.0), 220.0);
          col += vec3(1.0, 0.93, 0.78) * spec * 2.0;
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
        { uCam: { value: new THREE.Vector3() }, uBox: { value: BOX }, uRoll: { value: 0 } },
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
          vec3 col = mix(vec3(0.72, 0.78, 0.86), vec3(1.0), smoothstep(0.2, 0.75, vUv.y));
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
  }

  update(time: number, camera: THREE.PerspectiveCamera, roll: number) {
    this.sky.position.copy(camera.position);
    this.ocean.position.set(Math.round(camera.position.x / 100) * 100, 0, Math.round(camera.position.z / 100) * 100);
    this.oceanMat.uniforms.uTime.value = time;
    this.oceanMat.uniforms.uCam.value.copy(camera.position);
    this.cloudMat.uniforms.uCam.value.copy(camera.position);
    this.cloudMat.uniforms.uRoll.value = roll;
  }
}
