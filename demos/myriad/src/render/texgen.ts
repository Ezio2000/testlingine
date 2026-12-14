// 程序化贴图：每个配方是一个可平铺的 GLSL 函数，输出颜色、高度、粗糙度与自发光遮罩。
// 一次渲染（MRT）写入两张纹理数组：反照率+粗糙度（sRGB）与法线+高度+发光（线性）。
import {
  Color, GLSL3, LinearMipmapLinearFilter, LinearFilter, Mesh, NoColorSpace, OrthographicCamera, PlaneGeometry,
  RawShaderMaterial, RepeatWrapping, Scene, SRGBColorSpace, WebGLArrayRenderTarget, type WebGLRenderer,
} from 'three';
import type { Layer, Recipe } from '../levels/themes';
import { NOISE } from '@ningine/renderer-three';

const RECIPES: Recipe[] = [
  'grass', 'drygrass', 'moss', 'sand', 'snow', 'cobble', 'ash', 'dirt', 'rock', 'sandstone', 'basalt', 'marble',
  'cavestone', 'starstone', 'cloudstone', 'plank', 'bark', 'metal', 'brick', 'ice', 'crystal', 'lava', 'leaves', 'bamboo', 'roof',
];
const STRENGTH: Partial<Record<Recipe, number>> = {
  grass: 5, drygrass: 5, moss: 6, sand: 4, snow: 3, cobble: 9, ash: 5, dirt: 6, rock: 8, sandstone: 7, basalt: 8,
  marble: 3, cavestone: 7, starstone: 5, cloudstone: 4, plank: 6, bark: 9, metal: 6, brick: 9, ice: 3, crystal: 6,
  lava: 7, leaves: 7, bamboo: 4, roof: 8,
};

const FRAG = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vUv;
layout(location = 0) out vec4 outA;
layout(location = 1) out vec4 outN;
uniform int uRecipe;
uniform vec3 uC0, uC1, uC2;
uniform float uP, uSize, uStrength;
${NOISE}
vec3 pal(float t) { t = clamp(t, 0.0, 1.0); return t < 0.5 ? mix(uC0, uC1, t * 2.0) : mix(uC1, uC2, t * 2.0 - 1.0); }

void rGrass(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float lo = fbm(uv, 3.0, 4, 0.5);
  float mid = fbm(uv + 0.27, 12.0, 3, 0.5);
  float b1 = streak(vec2(uv.x + uv.y, uv.y), vec2(70.0, 14.0));
  float b2 = streak(vec2(uv.x - uv.y, uv.x), vec2(70.0, 14.0));
  float b3 = streak(uv.yx, vec2(90.0, 12.0));
  float bl = smoothstep(0.5, 0.95, max(max(b1, b2), b3));
  h = bl * 0.75 + lo * 0.25;
  c = pal(lo * 0.75 + mid * 0.25 + (bl - 0.4) * 0.45) * (0.72 + 0.38 * bl);
  r = 0.88 - bl * 0.1; g = 0.0;
  if (uP > 0.5) {
    vec4 f = voronoi(uv, vec2(22.0), 1.0);
    float d = smoothstep(0.12, 0.06, f.x) * step(0.86, f.z);
    vec3 fc = uP > 1.5 ? vec3(1.0, 0.74, 0.84) : mix(vec3(1.0, 0.93, 0.62), vec3(1.0), step(0.93, f.z));
    c = mix(c, fc, d); h = max(h, d * 0.8);
  }
}
void rDryGrass(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float lo = fbm(uv, 3.0, 4, 0.5);
  float b1 = streak(vec2(uv.x + uv.y, uv.y), vec2(56.0, 8.0));
  float b2 = streak(vec2(uv.x - uv.y, uv.x), vec2(56.0, 8.0));
  float bl = smoothstep(0.45, 0.95, max(b1, b2));
  float bare = smoothstep(0.56, 0.38, fbm(uv + 3.1, 5.0, 3, 0.5));
  h = bl * 0.7 + lo * 0.3 - bare * 0.3;
  vec3 dirt = mix(uC0 * 0.55, uC0 * 0.85, lo);
  c = mix(pal(lo * 0.6 + bl * 0.5), dirt, bare * (1.0 - bl));
  r = 0.92; g = 0.0;
}
void rMoss(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  vec4 v = voronoi(uv, vec2(14.0), 1.0);
  float cushion = 1.0 - smoothstep(0.0, 0.75, v.x);
  float d = fbm(uv, 8.0, 5, 0.55);
  float fine = gnoise(uv * 96.0, vec2(96.0));
  h = cushion * 0.55 + d * 0.35 + fine * 0.1;
  c = pal(h * 0.9 + (v.z - 0.5) * 0.15) * (0.7 + 0.4 * smoothstep(0.02, 0.2, v.w));
  r = 0.95; g = 0.0;
  if (uP > 0.5 && uP < 1.5) {
    vec4 s = voronoi(uv + 0.5, vec2(30.0), 1.0);
    float sp = smoothstep(0.11, 0.03, s.x) * step(0.72, s.z);
    g = sp; c = mix(c, uC2 * 1.3, sp);
  }
  if (uP > 1.5) {
    vec4 s = voronoi(uv + 0.2, vec2(18.0), 1.0);
    float pe = smoothstep(0.16, 0.08, s.x) * step(0.74, s.z);
    c = mix(c, vec3(1.0, 0.72, 0.82), pe); h = max(h, pe * 0.7);
  }
}
void rSand(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float w = fbm(uv, 2.0, 3, 0.5);
  float rip = pow(sin((uv.y * 18.0 + w * 5.0) * 6.2831853) * 0.5 + 0.5, 1.6);
  float grain = hash12(floor(uv * uSize));
  float lo = fbm(uv + 1.7, 4.0, 4, 0.5);
  h = rip * 0.6 + lo * 0.3 + grain * 0.1;
  c = pal(0.35 + lo * 0.35 + rip * 0.2 + (grain - 0.5) * 0.15);
  r = 0.95; g = 0.0;
}
void rSnow(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float d = fbm(uv, 3.0, 5, 0.5);
  float drift = fbm(uv + 2.3, 6.0, 3, 0.5);
  float sp = step(0.996, hash12(floor(uv * uSize)));
  h = d * 0.7 + drift * 0.3;
  c = mix(pal(0.55 + (h - 0.5) * 0.9), vec3(1.0), sp * 0.6);
  r = mix(0.7, 0.15, sp); g = sp * 0.3 * uP;
}
void rCobble(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  vec4 v = voronoi(uv, vec2(7.0), 0.8);
  float stone = smoothstep(0.015, 0.09, v.w);
  float dome = 1.0 - v.x * 0.8;
  float d = fbm(uv, 16.0, 3, 0.5);
  h = stone * (0.55 + 0.35 * dome) + d * 0.1;
  c = mix(uC0 * 0.5 * (0.8 + d * 0.4), pal(0.3 + v.z * 0.6) * (0.85 + d * 0.3), stone);
  r = mix(0.95, 0.72, stone); g = 0.0;
}
void rAsh(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float d = fbm(uv, 4.0, 5, 0.55);
  vec4 v = voronoi(uv, vec2(5.0), 1.0);
  float crack = 1.0 - smoothstep(0.0, 0.035, v.w);
  h = d * 0.8 - crack * 0.3;
  g = crack * smoothstep(0.45, 0.8, fbm(uv + 4.0, 3.0, 2, 0.5)) * 0.8;
  c = mix(pal(d * 0.9) * (1.0 - crack * 0.6), vec3(1.0, 0.35, 0.08), g * 0.5);
  r = 0.95;
}
void rDirt(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float d = fbm(uv, 4.0, 5, 0.5);
  vec4 v = voronoi(uv, vec2(26.0), 1.0);
  float peb = smoothstep(0.42, 0.25, v.x) * step(0.55, v.z);
  h = d * 0.6 + peb * 0.4;
  c = mix(pal(d * 0.8 + 0.1), pal(0.75 + v.z * 0.25), peb * 0.8);
  r = 0.93; g = 0.0;
}
void rRock(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float w = fbm(uv, 3.0, 4, 0.5);
  float s = sin((uv.y * 7.0 + w * 1.6) * 6.2831853) * 0.5 + 0.5;
  vec4 v = voronoi(uv, vec2(4.0, 6.0), 1.0);
  float crack = 1.0 - smoothstep(0.0, 0.045, v.w);
  float d = fbm(uv + 0.7, 12.0, 4, 0.5);
  h = s * 0.35 + d * 0.45 + (1.0 - v.x) * 0.2 - crack * 0.4;
  c = pal(0.2 + s * 0.35 + d * 0.4 + (v.z - 0.5) * 0.2) * (1.0 - crack * 0.55);
  r = 0.85; g = 0.0;
}
void rSandstone(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float w = fbm(uv, 2.0, 3, 0.5);
  float t = uv.y * 9.0 + w * 1.2;
  float band = hash12(vec2(mod(floor(t), 9.0), 3.0));
  float edge = smoothstep(0.0, 0.1, fract(t)) * smoothstep(1.0, 0.85, fract(t));
  float d = fbm(uv + 0.4, 14.0, 4, 0.5);
  vec4 pit = voronoi(uv, vec2(18.0), 1.0);
  float hole = smoothstep(0.18, 0.08, pit.x) * step(0.75, pit.z);
  h = edge * 0.4 + d * 0.5 - hole * 0.4;
  c = pal(band * 0.8 + d * 0.25) * (0.82 + edge * 0.18) * (1.0 - hole * 0.35);
  r = 0.9; g = 0.0;
}
void rBasalt(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  vec4 v = voronoi(uv, vec2(6.0), 0.6);
  float face = smoothstep(0.0, 0.06, v.w);
  float d = fbm(uv, 10.0, 4, 0.5);
  h = face * (0.7 + d * 0.3);
  c = pal(v.z * 0.5 + d * 0.4) * mix(0.45, 1.0, face);
  r = mix(0.55, 0.8, face); g = 0.0;
}
void rMarble(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float w = fbm(uv, 3.0, 5, 0.55);
  float vein = pow(1.0 - abs(sin((uv.x * 3.0 + uv.y * 2.0 + w * 2.5) * 3.14159)), 10.0);
  vec4 tile = voronoi(uv, vec2(2.0), 0.0);
  float seam = 1.0 - smoothstep(0.0, 0.015, tile.w);
  h = 0.6 - vein * 0.1 - seam * 0.5;
  c = mix(mix(uC2, uC0, vein * 0.7 + w * 0.15), uC1, seam * 0.6);
  r = 0.32 + seam * 0.4; g = 0.0;
}
void rCavestone(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float d = fbm(uv, 4.0, 5, 0.55);
  vec4 v = voronoi(uv, vec2(5.0), 1.0);
  float crack = 1.0 - smoothstep(0.0, 0.04, v.w);
  vec4 s = voronoi(uv + 0.3, vec2(28.0), 1.0);
  float spark = smoothstep(0.09, 0.02, s.x) * step(0.82, s.z);
  // 一部分裂缝里流着发光的晶脉
  float vein = (1.0 - smoothstep(0.0, 0.025, v.w)) * smoothstep(0.52, 0.7, fbm(uv + 2.3, 3.0, 3, 0.5));
  float lit = max(spark, vein * 0.85);
  h = d * 0.75 + (1.0 - v.x) * 0.25 - crack * 0.35;
  c = mix(pal(d * 0.85 + (v.z - 0.5) * 0.2) * (1.0 - crack * 0.5), vec3(0.55, 0.8, 1.0), lit);
  g = max(spark, vein * 0.75); r = mix(0.85, 0.3, lit);
}
void rStarstone(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float w = fbm(uv, 3.0, 5, 0.55);
  float vein = pow(1.0 - abs(sin((uv.x * 2.0 - uv.y * 3.0 + w * 3.0) * 3.14159)), 16.0);
  float star = step(0.993, hash12(floor(uv * uSize)));
  float d = fbm(uv + 0.6, 12.0, 3, 0.5);
  h = d * 0.7 + w * 0.3;
  c = mix(mix(pal(d * 0.6 + w * 0.3), uC2 * 1.4, vein * 0.8), vec3(1.0), star);
  g = max(vein * 0.6, star); r = mix(0.75, 0.25, g);
}
void rCloudstone(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  vec2 q = vec2(fbm(uv, 3.0, 4, 0.5), fbm(uv + 5.2, 3.0, 4, 0.5));
  float sw = fbm(uv + q * 0.35, 4.0, 5, 0.5);
  float d = fbm(uv + 1.3, 16.0, 3, 0.5);
  h = sw * 0.7 + d * 0.3;
  c = pal(sw * 1.1 - 0.05 + d * 0.15);
  r = 0.8; g = 0.0;
}
void rPlank(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float rows = 4.0;
  float y = uv.y * rows; float b = floor(y); float fy = fract(y);
  float seam = smoothstep(0.0, 0.05, fy) * smoothstep(1.0, 0.95, fy);
  float bh = hash12(vec2(b, 7.0));
  float grain = streak(vec2(uv.x + bh, uv.y), vec2(3.0, 120.0));
  float grain2 = streak(vec2(uv.x + bh * 2.0, uv.y), vec2(8.0, 260.0));
  float endx = fract(uv.x * 2.0 + bh);
  float joint = smoothstep(0.0, 0.015, endx) * smoothstep(1.0, 0.985, endx);
  float knot = smoothstep(0.1, 0.0, length((vec2(fract(uv.x * 2.0 + bh * 3.0), fy) - 0.5) * vec2(2.4, 1.0))) * step(0.72, bh);
  h = seam * joint * (0.6 + grain * 0.3 + grain2 * 0.1) - knot * 0.2;
  c = pal(grain * 0.6 + grain2 * 0.25 + bh * 0.3) * (0.5 + 0.5 * seam * joint);
  c = mix(c, uC0 * 0.6, knot);
  r = 0.75; g = 0.0;
  if (uP > 1.5) {
    vec2 q = fract(uv * 2.0);
    float border = step(0.08, q.x) * step(q.x, 0.92) * step(0.08, q.y) * step(q.y, 0.92);
    float diag = smoothstep(0.06, 0.03, abs(q.x - q.y));
    float brace = max(1.0 - border, diag * border);
    c = mix(c, pal(0.85) * 0.9, brace * 0.6); h = max(h, brace * 0.85);
  } else if (uP > 0.5) c *= 0.85;
}
void rBark(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float r1 = streak(uv.yx, vec2(4.0, 22.0));
  float r2 = streak(uv.yx + 0.3, vec2(8.0, 50.0));
  float ridges = r1 * 0.65 + r2 * 0.35;
  float crev = smoothstep(0.42, 0.3, ridges);
  float d = fbm(uv, 8.0, 3, 0.5);
  h = ridges * 0.8 + d * 0.2;
  c = pal(ridges * 0.8 + d * 0.2) * (1.0 - crev * 0.5);
  r = 0.9; g = 0.0;
}
void rMetal(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float br = streak(uv, vec2(2.0, 220.0)) * 0.5 + streak(uv + 0.5, vec2(1.0, 90.0)) * 0.5;
  vec2 q = fract(uv * 2.0);
  float seam = smoothstep(0.0, 0.015, q.x) * smoothstep(1.0, 0.985, q.x) * smoothstep(0.0, 0.015, q.y) * smoothstep(1.0, 0.985, q.y);
  float rivet = 0.0;
  rivet = max(rivet, smoothstep(0.03, 0.015, length(q - vec2(0.07, 0.07))));
  rivet = max(rivet, smoothstep(0.03, 0.015, length(q - vec2(0.93, 0.07))));
  rivet = max(rivet, smoothstep(0.03, 0.015, length(q - vec2(0.07, 0.93))));
  rivet = max(rivet, smoothstep(0.03, 0.015, length(q - vec2(0.93, 0.93))));
  float rust = smoothstep(0.55, 0.75, fbm(uv, 4.0, 5, 0.55));
  h = seam * 0.5 + br * 0.15 + rivet * 0.5;
  vec3 rc = uP > 1.5 ? vec3(0.12, 0.08, 0.06) : uP > 0.5 ? vec3(0.25, 0.5, 0.42) : vec3(0.42, 0.22, 0.1);
  c = mix(pal(0.45 + (br - 0.5) * 0.4) * (0.6 + 0.4 * seam), rc, rust * 0.8);
  c = mix(c, pal(0.9), rivet * 0.5);
  r = mix(0.36, 0.9, rust); g = 0.0;
}
void rBrick(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float rows = 4.0;
  float y = uv.y * rows; float row = floor(y);
  float x = uv.x * 2.0 + mod(row, 2.0) * 0.5;
  vec2 cell = vec2(floor(x), row);
  vec2 f = vec2(fract(x), fract(y));
  float bh = hash12(mod(cell, vec2(2.0, rows)) + 3.0);
  float dx = min(f.x, 1.0 - f.x) / 2.0, dy = min(f.y, 1.0 - f.y) / rows;
  float dd = min(dx, dy) + (fbm(uv, 16.0, 3, 0.5) - 0.5) * 0.012;
  float block = smoothstep(0.004, 0.014, dd);
  float bevel = smoothstep(0.0, 0.03, dd);
  float d = fbm(uv + bh, 10.0, 4, 0.5);
  h = block * (0.5 + bevel * 0.3 + d * 0.2);
  c = mix(uC0 * 0.55, pal(0.3 + bh * 0.5 + (d - 0.5) * 0.4), block);
  r = mix(0.95, 0.8, block); g = 0.0;
}
void rIce(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  vec4 v = voronoi(uv, vec2(4.0), 1.0);
  float crack = 1.0 - smoothstep(0.0, 0.012, v.w);
  vec4 v2 = voronoi(uv + 0.5, vec2(9.0), 1.0);
  float crack2 = 1.0 - smoothstep(0.0, 0.008, v2.w);
  float d = fbm(uv, 3.0, 4, 0.5);
  float bub = smoothstep(0.05, 0.02, voronoi(uv + 0.21, vec2(30.0), 1.0).x) * 0.6;
  h = 0.6 - crack * 0.25 - crack2 * 0.1 + d * 0.1;
  c = mix(pal(0.35 + d * 0.4 + v.z * 0.15), vec3(1.0), max(crack * 0.8, crack2 * 0.4) + bub * 0.5);
  r = 0.06 + crack * 0.3; g = 0.0;
}
void rCrystal(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  vec4 v = voronoi(uv, vec2(5.0), 1.0);
  float edge = 1.0 - smoothstep(0.0, 0.03, v.w);
  h = 0.4 + v.z * 0.5 - edge * 0.2;
  c = mix(pal(0.25 + v.z * 0.6), uC2, edge);
  g = edge * 0.9 + v.z * 0.25; r = 0.08;
}
void rLava(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  vec4 v = voronoi(uv, vec2(5.0), 0.9);
  float crack = 1.0 - smoothstep(0.0, 0.09, v.w);
  float d = fbm(uv, 8.0, 4, 0.5);
  h = (1.0 - crack) * (0.6 + d * 0.4);
  c = mix(uC0 * (0.7 + d * 0.6), uC1, crack);
  g = crack * (0.6 + d * 0.4);
  r = mix(0.9, 0.4, crack);
}
void rLeaves(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  vec4 v = voronoi(uv, vec2(12.0), 1.0);
  vec4 v2 = voronoi(uv + 0.37, vec2(20.0), 1.0);
  float leaf = smoothstep(0.55, 0.25, v.x);
  float leaf2 = smoothstep(0.5, 0.2, v2.x) * 0.9;
  float L = max(leaf, leaf2);
  h = L * 0.8 + 0.1;
  float t = leaf > leaf2 ? v.z : v2.z;
  c = pal(0.2 + t * 0.7) * (0.35 + 0.65 * L);
  r = 0.7; g = 0.0;
}
void rBamboo(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float y = fract(uv.y * 3.0);
  float node = smoothstep(0.06, 0.0, y) + smoothstep(0.94, 1.0, y);
  float lines = streak(uv.yx, vec2(3.0, 60.0));
  h = 0.6 + node * 0.3 + lines * 0.1;
  c = pal(0.45 + lines * 0.3 - node * 0.3 + fbm(uv, 4.0, 3, 0.5) * 0.2);
  r = 0.45; g = 0.0;
}
void rRoof(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  float y = uv.y * 6.0; float row = floor(y); float fy = fract(y);
  float x = uv.x * 6.0 + mod(row, 2.0) * 0.5; float fx = fract(x);
  float curve = sin(fx * 3.14159);
  h = curve * 0.6 + (1.0 - fy) * 0.3;
  c = pal(0.3 + curve * 0.4 + hash12(vec2(mod(floor(x), 6.0), mod(row, 6.0))) * 0.2) * (0.6 + 0.4 * smoothstep(0.0, 0.15, fy));
  r = 0.6; g = 0.0;
}
void recipe(vec2 uv, out vec3 c, out float h, out float r, out float g) {
  c = vec3(0.5); h = 0.5; r = 0.8; g = 0.0;
  if (uRecipe == 0) rGrass(uv, c, h, r, g);
  else if (uRecipe == 1) rDryGrass(uv, c, h, r, g);
  else if (uRecipe == 2) rMoss(uv, c, h, r, g);
  else if (uRecipe == 3) rSand(uv, c, h, r, g);
  else if (uRecipe == 4) rSnow(uv, c, h, r, g);
  else if (uRecipe == 5) rCobble(uv, c, h, r, g);
  else if (uRecipe == 6) rAsh(uv, c, h, r, g);
  else if (uRecipe == 7) rDirt(uv, c, h, r, g);
  else if (uRecipe == 8) rRock(uv, c, h, r, g);
  else if (uRecipe == 9) rSandstone(uv, c, h, r, g);
  else if (uRecipe == 10) rBasalt(uv, c, h, r, g);
  else if (uRecipe == 11) rMarble(uv, c, h, r, g);
  else if (uRecipe == 12) rCavestone(uv, c, h, r, g);
  else if (uRecipe == 13) rStarstone(uv, c, h, r, g);
  else if (uRecipe == 14) rCloudstone(uv, c, h, r, g);
  else if (uRecipe == 15) rPlank(uv, c, h, r, g);
  else if (uRecipe == 16) rBark(uv, c, h, r, g);
  else if (uRecipe == 17) rMetal(uv, c, h, r, g);
  else if (uRecipe == 18) rBrick(uv, c, h, r, g);
  else if (uRecipe == 19) rIce(uv, c, h, r, g);
  else if (uRecipe == 20) rCrystal(uv, c, h, r, g);
  else if (uRecipe == 21) rLava(uv, c, h, r, g);
  else if (uRecipe == 22) rLeaves(uv, c, h, r, g);
  else if (uRecipe == 23) rBamboo(uv, c, h, r, g);
  else rRoof(uv, c, h, r, g);
}
void main() {
  vec3 c, cc; float h, r, g, hx, hy, rr, gg;
  recipe(vUv, c, h, r, g);
  float e = 1.0 / uSize;
  recipe(fract(vUv + vec2(e, 0.0)), cc, hx, rr, gg);
  recipe(fract(vUv + vec2(0.0, e)), cc, hy, rr, gg);
  vec3 n = normalize(vec3((h - hx) * uStrength * uSize / 512.0, (h - hy) * uStrength * uSize / 512.0, 1.0));
  outA = vec4(srgbToLinear(clamp(c, 0.0, 1.0)), clamp(r, 0.03, 1.0));
  outN = vec4(n.xy * 0.5 + 0.5, clamp(h, 0.0, 1.0), clamp(g, 0.0, 1.0));
}
`;

const VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export interface TextureSet {
  target: WebGLArrayRenderTarget;
  /** 层名（材料名或特殊名）→ 层号 */
  index: Map<string, number>;
  size: number;
  dispose(): void;
}

/** 生成一组纹理层。layers 的键是名字（通常是材料名）。 */
export function generateTextures(renderer: WebGLRenderer, layers: [string, Layer][], size: number): TextureSet {
  // 相同配方与颜色的层合并
  const unique: Layer[] = [];
  const keyOf = (l: Layer) => `${l.recipe}|${l.colors.join()}|${l.param ?? 0}`;
  const keys = new Map<string, number>();
  const index = new Map<string, number>();
  for (const [name, layer] of layers) {
    const k = keyOf(layer);
    if (!keys.has(k)) { keys.set(k, unique.length); unique.push(layer); }
    index.set(name, keys.get(k)!);
  }
  const target = new WebGLArrayRenderTarget(size, size, unique.length, { count: 2, depthBuffer: false });
  const [albedo, normal] = target.textures as [typeof target.texture, typeof target.texture];
  for (const t of target.textures) {
    t.wrapS = t.wrapT = RepeatWrapping;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }
  albedo.colorSpace = SRGBColorSpace;
  normal.colorSpace = NoColorSpace;
  const material = new RawShaderMaterial({
    glslVersion: GLSL3, vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false,
    uniforms: {
      uRecipe: { value: 0 }, uC0: { value: new Color() }, uC1: { value: new Color() }, uC2: { value: new Color() },
      uP: { value: 0 }, uSize: { value: size }, uStrength: { value: 6 },
    },
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new Scene();
  scene.add(quad);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const prev = renderer.getRenderTarget();
  unique.forEach((layer, i) => {
    const u = material.uniforms;
    u.uRecipe!.value = Math.max(0, RECIPES.indexOf(layer.recipe));
    // 颜色按 sRGB 数值传入，配方内部再转线性
    (u.uC0!.value as Color).set(layer.colors[0]).convertLinearToSRGB();
    (u.uC1!.value as Color).set(layer.colors[1]).convertLinearToSRGB();
    (u.uC2!.value as Color).set(layer.colors[2]).convertLinearToSRGB();
    u.uP!.value = layer.param ?? 0;
    u.uStrength!.value = STRENGTH[layer.recipe] ?? 6;
    renderer.setRenderTarget(target, i);
    renderer.render(scene, camera);
  });
  renderer.setRenderTarget(prev);
  material.dispose();
  quad.geometry.dispose();
  return { target, index, size, dispose: () => target.dispose() };
}
