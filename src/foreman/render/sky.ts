import * as THREE from 'three';
import type { Mood } from './mood';
import { noiseTexture } from './noise';

const VERT = /* glsl */ `
varying vec3 vD;
void main() {
  vD = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uLow; uniform vec3 uGlow; uniform vec3 uLit; uniform vec3 uShade; uniform vec3 uGround;
uniform vec3 uSun; uniform float uGlowK; uniform float uCloud; uniform float uTime;
uniform sampler2D uNoise;
varying vec3 vD;
float cloudAt(vec2 p) {
  float a = texture2D(uNoise, p * vec2(0.055, 0.1) + vec2(uTime * 0.0011, 0.0)).b;
  float b = texture2D(uNoise, p * vec2(0.17, 0.31) + vec2(uTime * 0.0019, 0.37)).b;
  float c = texture2D(uNoise, p * vec2(0.5, 0.92) + vec2(uTime * 0.003, 0.71)).b;
  return a * 0.58 + b * 0.29 + c * 0.13;
}
void main() {
  vec3 d = normalize(vD);
  float t = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uLow, uMid, smoothstep(0.0, 0.24, t));
  c = mix(c, uTop, smoothstep(0.12, 0.85, t));
  float s = max(0.0, dot(d, uSun));
  // The horizon burns on the sun's side and cools away from it.
  float side = 0.5 + 0.5 * dot(normalize(d.xz + 1e-4), normalize(uSun.xz));
  c = mix(c, uGlow, (1.0 - smoothstep(0.0, 0.3, t)) * side * side * 0.55 * uGlowK);
  c += uGlow * (pow(s, 6.0) * 0.16 + pow(s, 60.0) * 0.4) * uGlowK;
  // Cloud on a flat ceiling, so it runs away to the horizon in long bars.
  vec2 p = d.xz / (t + 0.085);
  float n = cloudAt(p);
  float edge = 0.72 - uCloud * 0.3;
  float dens = smoothstep(edge, edge + 0.2, n) * smoothstep(0.015, 0.12, t) * (1.0 - smoothstep(0.55, 0.95, t) * 0.6);
  if (dens > 0.002) {
    float toSun = cloudAt(p + normalize(uSun.xz) * 0.55);
    float lit = clamp(0.55 + (n - toSun) * 3.4 + pow(s, 4.0) * 0.4, 0.0, 1.0);
    vec3 cc = mix(uShade, uLit, lit);
    c = mix(c, mix(cc, c, 0.12 + 0.3 * (1.0 - t)), dens * 0.9);
  }
  c += uGlow * smoothstep(0.9994, 0.99975, s) * 2.5;
  // Below the horizon: the ground, for the reflections made from this dome.
  c = mix(c, uGround, smoothstep(0.0, -0.05, d.y));
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
}`;

export interface Sky {
  mesh: THREE.Mesh;
  update(t: number): void;
}

/** The sky dome: a three-step gradient, a sun, and bars of cloud lit from the sun's side. One draw, no geometry to speak of. */
export function buildSky(m: Mood, radius = 1100): Sky {
  const time = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(m.top) },
      uMid: { value: new THREE.Color(m.mid) },
      uLow: { value: new THREE.Color(m.low) },
      uGlow: { value: new THREE.Color(m.glow) },
      uLit: { value: new THREE.Color(m.cloudLit) },
      uShade: { value: new THREE.Color(m.cloudShade) },
      uGround: { value: new THREE.Color(m.fillGround).multiplyScalar(0.8) },
      uSun: { value: new THREE.Vector3(...m.sky).normalize() },
      uGlowK: { value: m.glowK },
      uCloud: { value: m.cloud },
      uNoise: { value: noiseTexture() },
      uTime: time,
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 20), mat);
  // After everything solid, so only the sky you can see is worked out.
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;
  return { mesh, update: (t) => void (time.value = t) };
}

/** What shiny things see: the sky dome, blurred for roughness. Made once per light. */
export function skyReflections(renderer: THREE.WebGLRenderer, m: Mood): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  const sky = buildSky(m, 50);
  scene.add(sky.mesh);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0.02, 0.1, 100);
  pmrem.dispose();
  sky.mesh.geometry.dispose();
  (sky.mesh.material as THREE.Material).dispose();
  return rt;
}

/** Gives metal and glass under `root` the sky to reflect. Matt things keep the plain light: they would cost the same and show nothing. */
export function reflect(root: THREE.Object3D, env: THREE.Texture, strength = 1): void {
  root.traverse((o) => {
    const mats = (o as THREE.Mesh).material;
    if (!mats) return;
    for (const mat of Array.isArray(mats) ? mats : [mats]) {
      const s = mat as THREE.MeshStandardMaterial;
      if (!s.isMeshStandardMaterial || (s.metalness < 0.2 && s.roughness > 0.45)) continue;
      s.envMap = env;
      s.envMapIntensity = strength;
      s.needsUpdate = true;
    }
  });
}
