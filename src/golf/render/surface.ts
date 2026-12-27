import * as THREE from 'three';
import type { Part } from '../sim/parts';
import { fracture } from './fracture';

/**
 * Procedural surface detail for the instanced house parts. The shared standard
 * materials are patched so the fragment shader works out brick pitting and
 * mortar shadow, roof tile lips, wood grain and plaster mottling from each
 * instance's own box coordinates. No extra draw calls: one
 * per-instance attribute (`aSurf`) carries the half size, the surface class and
 * a seed. The detail multiplies the per-instance colour, so damage tinting,
 * hit flashes and the weak point glow all still show through. The one texture
 * is for faces that have been broken (fracture.ts); `aBreak` says which.
 */

const enum Surf {
  Plain = 0,
  Brick = 1,
  Stone = 2,
  Plaster = 3,
  Tile = 4,
  Wood = 5,
  Leaf = 6,
}

function surfClass(p: Part): number {
  switch (p.mat) {
    case 'brick':
    case 'oldBrick':
      return Surf.Brick;
    case 'foundation':
    case 'lintel':
    case 'slab':
      return Surf.Stone;
    case 'plaster':
      return Surf.Plaster;
    case 'tile':
      return Surf.Tile;
    case 'frame':
    case 'door':
    case 'deck':
    case 'timber':
    case 'floor':
    case 'wood':
    case 'fence':
      return Surf.Wood;
    case 'hedge':
      return Surf.Leaf;
    default:
      return Surf.Plain;
  }
}

/** A steady 0..1 number per part, so a rebuilt or restored house looks the same. */
function seedOf(id: number): number {
  let h = (id + 1) * 0x9e3779b1;
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return ((h >>> 0) % 9973) / 9973;
}

/** Per-instance (half x, half y, half z, class + seed) for one instanced mesh. */
export function surfaceAttribute(list: Part[]): THREE.InstancedBufferAttribute {
  const a = new Float32Array(list.length * 4);
  list.forEach((p, i) => {
    a[i * 4] = p.hx;
    a[i * 4 + 1] = p.hy;
    a[i * 4 + 2] = p.hz;
    // The class is the whole part, the seed the fraction (kept clear of 0 and 1).
    a[i * 4 + 3] = surfClass(p) + 0.04 + seedOf(p.id) * 0.92;
  });
  return new THREE.InstancedBufferAttribute(a, 4);
}

/** Which faces are broken, and the corners knocked off them: shared by the picture and its shadow. */
const BREAK_BITS = /* glsl */ `
vec3 breakP(float b) { return mod(floor(vec3(b, b / 4.0, b / 16.0)), 2.0); }
vec3 breakN(float b) { return mod(floor(vec3(b / 2.0, b / 8.0, b / 32.0)), 2.0); }
`;
const JAG_HEAD = /* glsl */ `
attribute float aBreak;
${BREAK_BITS}`;
const JAG_BODY = /* glsl */ `
if (aBreak > 0.5) {
  // Every corner of a broken face stands a different way in. The bevel's vertices at one corner move as one.
  vec3 js = sign(position);
  vec3 jr = fract(sin(vec3(dot(js, vec3(2.7, 5.1, 9.3)), dot(js, vec3(8.3, 3.7, 1.9)), dot(js, vec3(4.1, 9.7, 6.1))) + aSurf.w * 91.7) * 43758.5453);
  vec3 jon = mix(breakN(aBreak), breakP(aBreak), step(0.0, js));
  transformed -= js * jon * jr * min(aSurf.xyz * 0.6, vec3(0.17));
}
`;

const VERT_HEAD = /* glsl */ `
attribute vec4 aSurf;
flat varying float vBreak;
varying vec3 vSurfPos;
flat varying vec4 vSurf;
varying vec2 vSurfW;
`;

const VERT_BODY = /* glsl */ `
vSurfPos = position;
vSurf = aSurf;
vBreak = aBreak;
{
  #ifdef USE_INSTANCING
    mat4 surfM = modelMatrix * instanceMatrix;
  #else
    mat4 surfM = modelMatrix;
  #endif
  // World height (dust low on the wall) and how far down the slope a roof tile fragment sits.
  vSurfW = vec2((surfM * vec4(position, 1.0)).y, -sign(surfM[2].y) * position.z / max(aSurf.z, 0.001));
}
`;

/** Barrels across one roof tile: the geometry (scene.ts) and the shading above agree on it. */
export const TILE_BARRELS = 3;

const FRAG_HEAD = /* glsl */ `
#define TILE_BARRELS ${TILE_BARRELS.toFixed(1)}
uniform highp sampler2DArray uFracture;
uniform float uDrawing;
flat varying float vBreak;
${BREAK_BITS}
varying vec3 vSurfPos;
flat varying vec4 vSurf;
varying vec2 vSurfW;
float surfHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float surfNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(surfHash(i), surfHash(i + vec3(1, 0, 0)), f.x), mix(surfHash(i + vec3(0, 1, 0)), surfHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(surfHash(i + vec3(0, 0, 1)), surfHash(i + vec3(1, 0, 1)), f.x), mix(surfHash(i + vec3(0, 1, 1)), surfHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
// Noise under a detail that fades out by k: not worked out where none of it is left to see.
float surfFade(vec3 x, float k) {
  return k > 0.0 ? surfNoise(x) : 0.5;
}
float surfRand(float s, float k) {
  return fract(sin(s * 91.345 + k * 47.853) * 43758.5453);
}
// Reorders v as (along the longest side, the middle side, the thinnest side) of a box with half size h.
vec3 surfSort(vec3 h, vec3 v) {
  if (h.x >= h.y && h.x >= h.z) return h.y >= h.z ? v.xyz : v.xzy;
  if (h.y >= h.z) return h.x >= h.z ? v.yxz : v.yzx;
  return h.x >= h.y ? v.zxy : v.zyx;
}
`;

const FRAG_BODY = /* glsl */ `
// Relief of a broken face, as seen by the camera: tilts the normal further down.
vec3 surfBump = vec3(0.0);
{
  float sKind = floor(vSurf.w + 0.001);
  if (sKind > 0.5) {
    float sSeed = floor(fract(vSurf.w) * 2048.0 + 0.5) / 2048.0;
    vec3 sH = vSurf.xyz;
    vec3 sP = vSurfPos;
    // Distance to the nearest edge of the box face this fragment is on.
    vec3 sD = max(sH - abs(sP), 0.0);
    float sEdge = sD.x + sD.y + sD.z - max(sD.x, max(sD.y, sD.z)) - min(sD.x, min(sD.y, sD.z));
    // Metres per pixel: fine detail fades out before it can shimmer.
    vec3 sDx = dFdx(sP);
    vec3 sDy = dFdy(sP);
    float sPx = length(abs(sDx) + abs(sDy));
    float sFine = 1.0 - smoothstep(0.006, 0.02, sPx);
    float sMid = 1.0 - smoothstep(0.03, 0.12, sPx);
    vec3 sO = sP + sSeed * vec3(37.1, 17.3, 53.7);
    float r1 = surfRand(sSeed, 1.0);
    float r2 = surfRand(sSeed, 2.0);
    float r3 = surfRand(sSeed, 3.0);
    float sDust = (1.0 - smoothstep(0.15, 1.9, vSurfW.x)) * (0.55 + 0.45 * r3);
    vec3 sDet = vec3(1.0);
    if (sKind < 1.5) {
      // Brick: each one its own tone, now and then an odd one, pitted face, shadowed border.
      float tone = 1.0 + (r1 - 0.5) * 0.17;
      tone *= r2 > 0.9 ? 1.1 : r2 < 0.11 ? 0.86 : 1.0;
      float warm = (r3 - 0.5) * 0.07;
      sDet = tone * vec3(1.0 + warm, 1.0, 1.0 - warm);
      sDet *= 1.0 + (surfFade(sO * 5.0, sMid) - 0.5) * 0.1 * sMid;
      sDet *= 1.0 - smoothstep(0.6, 0.9, surfFade(sO * 22.0, sFine)) * 0.14 * sFine;
      float mortar = 1.0 - smoothstep(0.0, 0.032 + sPx, sEdge);
      sDet *= mix(vec3(1.0), vec3(0.6, 0.6, 0.63), mortar);
      // Light along the top arris, shadow under the bottom one: each brick stands out of its joint.
      float bev = sP.y / max(sH.y, 0.001);
      sDet *= 1.0 + (smoothstep(0.62, 0.86, bev) * 0.12 - smoothstep(-0.6, -0.88, bev) * 0.16) * sMid * (1.0 - mortar);
      sDet *= mix(vec3(1.0), vec3(0.88, 0.86, 0.82), sDust);
    } else if (sKind < 2.5) {
      // Cast stone and concrete: mottled, lightly pitted, grubby near the ground.
      sDet = vec3(1.0 + (r1 - 0.5) * 0.07);
      sDet *= 1.0 + (surfFade(sO * 3.5, sMid) - 0.5) * 0.1 * sMid;
      sDet *= 1.0 - smoothstep(0.6, 0.9, surfFade(sO * 20.0, sFine)) * 0.1 * sFine;
      sDet *= 1.0 - (1.0 - smoothstep(0.0, 0.025 + sPx * 1.5, sEdge)) * 0.16;
      sDet *= mix(vec3(1.0), vec3(0.9, 0.87, 0.82), sDust);
    } else if (sKind < 3.5) {
      // Plaster: soft trowel marks and a faint shadow at the joints.
      sDet = vec3(1.0 + (surfFade(sO * 2.6, sMid) - 0.5) * 0.09 * sMid);
      sDet *= 1.0 - (1.0 - smoothstep(0.0, 0.03 + sPx * 1.5, sEdge)) * 0.07;
    } else if (sKind < 4.5) {
      // Roof tile: a row of clay barrels, dark in the valleys, its own shade, a dark lower lip, pale weathered streaks down the slope.
      float tone = 1.0 + (r1 - 0.5) * 0.2;
      float warm = (r2 - 0.5) * 0.1;
      sDet = tone * vec3(1.0 + warm, 1.0, 1.0 - warm);
      float down = vSurfW.y;
      sDet *= 1.0 - smoothstep(0.55, 1.0, down) * 0.26;
      sDet *= 1.0 + smoothstep(-0.2, -1.0, down) * 0.06;
      float barrel = abs(sin(sP.x / max(sH.x, 0.001) * 3.14159265 * TILE_BARRELS * 0.5));
      sDet *= mix(0.52, 1.1, smoothstep(0.0, 0.75, barrel));
      float sStreak = 1.0 - smoothstep(0.01, 0.035, sPx);
      float streak = surfFade(vec3(sO.x * 9.0, sO.z * 1.4, sSeed * 9.0), sStreak);
      sDet *= 1.0 + smoothstep(0.5, 0.85, streak) * 0.11 * sStreak;
      sDet *= 1.0 - (1.0 - smoothstep(0.0, 0.02 + sPx * 1.5, sEdge)) * 0.14;
    } else if (sKind > 5.5) {
      // Hedge: clipped once, years ago. Dusty leaves over dark gaps.
      float lf = surfNoise(sO * 9.0);
      float lw = surfNoise(sO * 2.1);
      sDet = mix(vec3(0.42, 0.44, 0.4), vec3(1.32, 1.26, 1.05), smoothstep(0.3, 0.72, lf * 0.6 + lw * 0.45));
      sDet *= mix(vec3(1.0), vec3(1.35, 1.1, 0.8), smoothstep(0.62, 0.8, lw));
      sDet *= 0.55 + 0.45 * smoothstep(0.0, 1.1, vSurfW.x);
    } else {
      // Wood: boards across the wide faces, fine grain along the length.
      vec3 q = surfSort(sH, sP);
      vec3 hq = surfSort(sH, sH);
      float boards = step(0.35, hq.y);
      float bw = 0.16;
      float bi = floor(q.y / bw);
      float bf = abs(fract(q.y / bw) - 0.5) * 2.0;
      float bt = surfRand(sSeed + bi * 0.071, 4.0);
      sDet = vec3(1.0 + (mix(r1, bt, boards) - 0.5) * 0.08);
      sDet *= 1.0 - boards * smoothstep(1.0 - (0.012 + sPx) / bw * 2.0, 1.0, bf) * 0.13 * sMid;
      float g = surfFade(vec3(q.x * 1.7 + bt * 9.0 * boards, q.y * 46.0, q.z * 46.0) + sSeed * 23.0, sFine);
      sDet *= 1.0 + (g - 0.5) * 0.14 * sFine;
      sDet *= 1.0 + (surfFade(vec3(q.x * 0.9, q.y * 9.0, q.z * 9.0) + sSeed * 5.0, sMid) - 0.5) * 0.07 * sMid;
    }
    vec3 sVx = dFdx(vViewPosition);
    vec3 sVy = dFdy(vViewPosition);
    if (vBreak > 0.5) {
      // Something was torn off this piece: past a ragged line back from each broken face it shows its inside.
      vec3 bD = min(mix(vec3(9.0), sH - sP, breakP(vBreak)), mix(vec3(9.0), sH + sP, breakN(vBreak)));
      float bNear = min(bD.x, min(bD.y, bD.z));
      if (bNear < 0.24) {
        float bLayer = sKind < 1.5 ? 0.0 : sKind < 2.5 ? 1.0 : sKind < 3.5 ? 2.0 : 3.0;
        bool bX = sD.x < sD.y && sD.x < sD.z;
        bool bY = !bX && sD.y < sD.z;
        #define FACE(v) (bX ? v.zy : bY ? v.xz : v.xy)
        vec2 bFx = FACE(sDx);
        vec2 bFy = FACE(sDy);
        vec4 bT = textureGrad(uFracture, vec3(FACE(sP) / 1.2 + vec2(r1, r2), bLayer), bFx / 1.2, bFy / 1.2);
        // How far in it goes: up to most of the way through a brick's height, less where the break is shallow.
        float bReach = 0.014 + min(0.17, 0.9 * min(sH.x, min(sH.y, sH.z))) * smoothstep(0.28, 0.8, bT.w * 0.72 + r3 * 0.28);
        float bK = 1.0 - smoothstep(-0.008 - sPx * 0.5, 0.008 + sPx * 0.5, bNear - bReach);
        vec3 bFresh = sKind < 1.5 ? vec3(1.36, 1.5, 1.4) : sKind < 2.5 ? vec3(1.08, 1.06, 1.02) : sKind < 3.5 ? vec3(1.1, 1.1, 1.12) : vec3(1.55, 1.5, 1.35);
        // Fresh clay and torn wood are paler than a skin that has stood in the sun, dusty in the hollows.
        float bPale = sKind < 1.5 ? 0.38 - 0.26 * smoothstep(0.3, 0.62, bT.w) : sKind > 4.5 ? 0.25 : 0.0;
        vec3 bBase = max(diffuseColor.rgb, vec3(0.004));
        bFresh = mix(bFresh, dot(bBase, vec3(0.3, 0.6, 0.1)) * vec3(2.7, 2.05, 1.4) / bBase, bPale);
        // In the inspection view the colour is the load on the part: a break leaves it alone.
        bFresh = mix(bFresh, vec3(1.0), uDrawing);
        bFresh *= 1.0 + ((bT.z - 0.5) * 0.8 + (bT.w - 0.5) * 0.5) * (sKind > 1.5 && sKind < 2.5 ? 0.55 : 1.0);
        // The finished skin stands proud of the break: a dark line under its lip.
        float bLip = bK * (1.0 - smoothstep(0.0, 0.03 + sPx, bReach - bNear)) * step(0.02, bNear);
        sDet = mix(sDet, bFresh * (1.0 - 0.42 * bLip), bK);
        vec2 bS = (bT.xy - 0.502) * (sKind > 1.5 && sKind < 2.5 ? 0.8 : 2.8) * bK;
        // The same step along the face, turned from the part's own space to the camera's.
        float bDet = bFx.x * bFy.y - bFx.y * bFy.x;
        if (abs(bDet) > 1e-12) surfBump = (sVx * (bS.y * bFy.x - bS.x * bFy.y) + sVy * (bS.x * bFx.y - bS.y * bFx.x)) / bDet;
      }
    }
    diffuseColor.rgb *= sDet;
  }
}
`;

const FRAG_NORMAL = /* glsl */ `
normal = normalize(normal + surfBump);
`;

/**
 * The inside of the house, shared by every material that draws house parts: a box (the rooms,
 * from the foundation to the wall tops) and how dark it is in there. The walls stay solid, so a
 * player only sees in through glass and through holes they have knocked; light from outside
 * barely reaches the back of a room, so the inside reads darker than the sunlit facade and a hole
 * reads as a hole from the tee. The broken faces of the bricks around it shade from lit at the
 * facade to dark at the inside face. The roof keeps the light out: as it comes down, the inside
 * brightens (see GolfRenderer.update).
 */
export interface InteriorShade {
  uInMin: { value: THREE.Vector3 };
  uInMax: { value: THREE.Vector3 };
  /** 0 (no shade) .. 1 (full shade). */
  uInDark: { value: number };
  /** Lamplight in the rooms: its colour, already dimmed for the hour. */
  uInLamp: { value: THREE.Color };
}

export function interiorShade(): InteriorShade {
  return { uInMin: { value: new THREE.Vector3(1, 1, 1) }, uInMax: { value: new THREE.Vector3(-1, -1, -1) }, uInDark: { value: 0 }, uInLamp: { value: new THREE.Color(0) } };
}

const IN_VERT_HEAD = /* glsl */ `
varying vec3 vInWorld;
`;

const IN_VERT_BODY = /* glsl */ `
#ifdef USE_INSTANCING
  vInWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vInWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif
`;

const IN_FRAG_HEAD = /* glsl */ `
varying vec3 vInWorld;
uniform vec3 uInMin;
uniform vec3 uInMax;
uniform float uInDark;
uniform vec3 uInLamp;
`;

// Signed distance into the room box (positive inside). The inside faces of the walls sit on its
// boundary and are fully shaded; a brick's broken face shades over its last 14 cm into the room.
const IN_FRAG_BODY = /* glsl */ `
{
  vec3 inD = min(vInWorld - uInMin, uInMax - vInWorld);
  float inDepth = min(inD.x, min(inD.y, inD.z));
  float inK = smoothstep(-0.14, 0.0, inDepth) * uInDark;
  // Deeper in, darker still: the back of a room gets the least light.
  float inBack = clamp((uInMax.z - vInWorld.z) / max(0.01, uInMax.z - uInMin.z), 0.0, 1.0);
  outgoingLight *= mix(vec3(1.0), mix(vec3(0.42, 0.39, 0.36), vec3(0.24, 0.22, 0.21), inBack), inK);
  // Lamps left on: a pool of warm light in every storey, strongest under the ceiling.
  float inStorey = fract((vInWorld.y - uInMin.y) / 2.7);
  outgoingLight += diffuseColor.rgb * uInLamp * smoothstep(0.0, 0.25, inDepth) * uInDark * (0.45 + 0.85 * inStorey);
  // Under the eaves the wall is out of the sky's light.
  float eave = smoothstep(uInMax.y - 1.0, uInMax.y + 0.05, vInWorld.y) * (1.0 - smoothstep(uInMax.y + 0.02, uInMax.y + 0.12, vInWorld.y)) * smoothstep(-0.75, -0.4, inDepth);
  outgoingLight *= 1.0 - eave * 0.38 * uInDark * (1.0 - inK);
}
`;

function addInterior(shader: THREE.WebGLProgramParametersWithUniforms, shade: InteriorShade): void {
  Object.assign(shader.uniforms, shade);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${IN_VERT_HEAD}`)
    .replace('#include <project_vertex>', `#include <project_vertex>\n${IN_VERT_BODY}`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${IN_FRAG_HEAD}`)
    .replace('#include <opaque_fragment>', `${IN_FRAG_BODY}\n#include <opaque_fragment>`);
}

/** Adds the procedural detail (and, given one, the interior shade) to a standard material used by instanced house parts. `drawing` is 1 while the house is coloured by load. */
export function patchSurface(mat: THREE.MeshStandardMaterial, drawing: { value: number }, shade?: InteriorShade): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFracture = fracture;
    shader.uniforms.uDrawing = drawing;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_HEAD}${JAG_HEAD}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BODY}${JAG_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEAD}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_BODY}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAG_NORMAL}`);
    if (shade) addInterior(shader, shade);
  };
  mat.customProgramCacheKey = () => (shade ? 'golf-surface-7-in' : 'golf-surface-7');
}

/** The shadow of the same pieces, with the same corners gone: without it a broken face stands in the shade of what it lost. */
export function surfaceShadow(): THREE.MeshDepthMaterial {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aSurf;\n${JAG_HEAD}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${JAG_BODY}`);
  };
  mat.customProgramCacheKey = () => 'golf-surface-shadow-2';
  return mat;
}

/** The interior shade alone, for house materials without the procedural detail (furniture). */
export function patchInterior(mat: THREE.Material, shade: InteriorShade): void {
  mat.onBeforeCompile = (shader) => addInterior(shader, shade);
  mat.customProgramCacheKey = () => 'golf-interior-2';
}
