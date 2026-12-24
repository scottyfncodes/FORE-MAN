import * as THREE from 'three';
import { noiseTexture } from '../../foreman/render/noise';

/**
 * Smoke, dust and fire: camera-facing puffs torn at the edges by the shared noise, lit on the sun's
 * side and shaded on the other, so a cloud has a shape instead of an outline. One draw for a pool.
 * Instance matrices carry only a position and a uniform scale; `data` carries what each one looks like.
 */
export interface Puffs {
  mesh: THREE.InstancedMesh;
  /** Per puff: seed (0..1), age (0..1), heat (0 smoke .. 1 fire), opacity. */
  data: Float32Array;
  attr: THREE.InstancedBufferAttribute;
  /** The light on it. */
  sun: { value: THREE.Vector3 };
  sunColor: { value: THREE.Color };
  shadeColor: { value: THREE.Color };
}

const VERT = /* glsl */ `
attribute vec4 aPuff;
varying vec2 vUv2;
varying vec3 vCol;
varying vec4 vPuff;
varying vec3 vSun;
uniform vec3 uSun;
void main() {
  vUv2 = position.xy;
  vPuff = aPuff;
  #ifdef USE_INSTANCING_COLOR
    vCol = instanceColor;
  #else
    vCol = vec3(1.0);
  #endif
  vSun = normalize((viewMatrix * vec4(uSun, 0.0)).xyz);
  float size = length(instanceMatrix[0].xyz);
  vec4 mv = viewMatrix * modelMatrix * vec4(instanceMatrix[3].xyz, 1.0);
  mv.xy += position.xy * size * 1.35;
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform sampler2D uNoise;
uniform vec3 uSunColor;
uniform vec3 uShadeColor;
varying vec2 vUv2;
varying vec3 vCol;
varying vec4 vPuff;
varying vec3 vSun;
void main() {
  float r2 = dot(vUv2, vUv2);
  if (r2 > 1.0) discard;
  float turn = vPuff.x * 6.283 + vPuff.y * (vPuff.x - 0.5) * 2.0;
  vec2 q = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * vUv2;
  vec2 at = q * 0.17 + vec2(vPuff.x * 7.13, vPuff.x * 3.71);
  float n = texture2D(uNoise, at).b;
  float fine = texture2D(uNoise, at * 3.1 + 0.3).b;
  float body = 1.0 - sqrt(r2) + (n - 0.5) * 1.15 + (fine - 0.5) * 0.4;
  float eat = 0.16 + vPuff.y * 0.42;
  float a = smoothstep(eat, eat + 0.34, body) * (1.0 - smoothstep(0.75, 1.0, r2)) * vPuff.w;
  if (a < 0.01) discard;
  // A ball's normal, roughened by the cloud in it.
  vec3 nn = normalize(vec3(vUv2 + (vec2(n, fine) - 0.5) * 1.1, sqrt(max(0.05, 1.0 - r2))));
  float lit = smoothstep(-0.55, 0.9, dot(nn, vSun) + (n - 0.5) * 0.7);
  vec3 c = vCol * mix(uShadeColor, uSunColor, lit);
  // Fire lights itself: white-yellow in the thick of it, red at the torn edge.
  vec3 fire = mix(vec3(1.0, 0.16, 0.02), vec3(1.0, 0.78, 0.32), smoothstep(eat + 0.1, eat + 0.75, body)) * (1.0 + 1.3 * smoothstep(eat + 0.45, eat + 1.0, body));
  c = mix(c, fire, vPuff.z);
  gl_FragColor = vec4(c, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function buildPuffs(max: number): Puffs {
  const geo = new THREE.PlaneGeometry(2, 2);
  const data = new Float32Array(max * 4);
  const attr = new THREE.InstancedBufferAttribute(data, 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aPuff', attr);
  const sun = { value: new THREE.Vector3(-1, 1, 1) };
  const sunColor = { value: new THREE.Color(1.25, 1.12, 0.95) };
  const shadeColor = { value: new THREE.Color(0.52, 0.5, 0.56) };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uNoise: { value: noiseTexture() }, uSun: sun, uSunColor: sunColor, uShadeColor: shadeColor },
    vertexShader: VERT,
    fragmentShader: FRAG,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, max);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // The colour buffer has to exist before the first compile, or the shader is built without it.
  mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  return { mesh, data, attr, sun, sunColor, shadeColor };
}

/** A shock wave seen face on: a hard leading edge with a soft wake inside it. Unit radius on a 2.3 plane. */
export function shockTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  r.addColorStop(0, 'rgba(255,255,255,0)');
  r.addColorStop(0.6, 'rgba(255,255,255,0)');
  r.addColorStop(0.8, 'rgba(255,255,255,0.2)');
  r.addColorStop(0.855, 'rgba(255,255,255,1)');
  r.addColorStop(0.875, 'rgba(255,255,255,1)');
  r.addColorStop(0.9, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/** A burn on the lawn: soot in the middle, a ragged scorched edge. */
export function scorchTexture(): THREE.CanvasTexture {
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const r = g.createRadialGradient(64, 64, 4, 64, 64, 50);
  r.addColorStop(0, 'rgba(20,15,12,0.85)');
  r.addColorStop(0.5, 'rgba(30,22,16,0.6)');
  r.addColorStop(1, 'rgba(50,34,22,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, n, n);
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2 + Math.random() * 0.2;
    const l = 30 + Math.random() * 32;
    g.strokeStyle = `rgba(24,17,12,${(0.15 + Math.random() * 0.3).toFixed(2)})`;
    g.lineWidth = 1 + Math.random() * 3.5;
    g.beginPath();
    g.moveTo(64 + Math.cos(a) * 14, 64 + Math.sin(a) * 14);
    g.lineTo(64 + Math.cos(a) * l, 64 + Math.sin(a) * l);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
