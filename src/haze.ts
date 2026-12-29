import * as THREE from 'three';

/** The air, shared by the sky and by everything the fog touches. `World.setMood` fills it in. */
export const haze = {
  uHzHorizon: { value: new THREE.Color() },
  uHzZenith: { value: new THREE.Color() },
  uHzSun: { value: new THREE.Vector3(0, 1, 0) },
  uHzGlow: { value: new THREE.Color() },
  /** Extra haze lying low over valleys and water, per metre. */
  uHzMist: { value: 0 },
};

/** The sky's colour in a direction (linear), and the finishing touch every pixel gets (display colour). */
export const SKY_GLSL = /* glsl */ `
  uniform vec3 uHzHorizon; uniform vec3 uHzZenith; uniform vec3 uHzSun; uniform vec3 uHzGlow; uniform float uHzMist;
  vec3 skyTone(vec3 d) {
    float h = clamp(d.y, 0.0, 1.0);
    float s = max(dot(d, uHzSun), 0.0);
    return mix(uHzHorizon, uHzZenith, pow(h, 0.55)) + uHzGlow * (pow(s, 12.0) + 0.28 * pow(s, 3.0) * (1.0 - h));
  }
  vec3 film(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = clamp(mix(vec3(l), c, 1.08), 0.0, 1.0);
    c = mix(c, c * c * (3.0 - 2.0 * c), 0.3);
    return c * mix(vec3(0.97, 1.0, 1.04), vec3(1.03, 1.0, 0.96), l);
  }`;

const chunks = THREE.ShaderChunk as Record<string, string>;

chunks.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vFogView;
#endif`;

chunks.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogView = mvPosition.xyz;
#endif`;

chunks.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor; uniform float fogNear; uniform float fogFar;
  varying vec3 vFogView;
  ${SKY_GLSL}
  // How much of a layer of air that thins out over 'scale' metres lies between two heights, 0..1.
  float hzLayer(float a, float b, float scale) {
    float d = b - a;
    return abs(d) < 1.0 ? exp(-a / scale) : scale * (exp(-a / scale) - exp(-b / scale)) / d;
  }
#endif`;

chunks.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  vec3 hzRay = (vec4(vFogView, 0.0) * viewMatrix).xyz;
  float hzDist = max(length(hzRay), 0.001);
  vec3 hzDir = hzRay / hzDist;
  float hzFrom = max(cameraPosition.y, 0.0);
  float hzTo = max(cameraPosition.y + hzRay.y, 0.0);
  float hzThick = max(hzDist - fogNear * 0.4, 0.0) * 1.25 / fogFar * (0.3 + 0.7 * hzLayer(hzFrom, hzTo, 900.0));
  hzThick += hzDist * uHzMist * hzLayer(hzFrom, hzTo, 110.0);
  // Whatever the air is like, nothing is left at the edge of the drawn world.
  float hzK = max(1.0 - exp(-hzThick), smoothstep(fogFar * 0.65, fogFar, hzDist));
  vec3 hzSky = skyTone(normalize(vec3(hzDir.x, max(hzDir.y, 0.0) * mix(0.4, 1.0, hzK), hzDir.z)));
  gl_FragColor.rgb = film(mix(gl_FragColor.rgb, linearToOutputTexel(vec4(hzSky, 1.0)).rgb, hzK));
#endif`;

// Every material shares these values, so one change of mood reaches them all.
// A material with its own onBeforeCompile must add `haze` to its uniforms itself.
THREE.Material.prototype.onBeforeCompile = function (shader) {
  Object.assign(shader.uniforms, haze);
};
