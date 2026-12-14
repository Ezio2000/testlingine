import { surfaceBaker, surfaces } from '@ningine/presets/materials';

// 各章共用基础材质，晶洞、星岩和云石追加各自的采样方式。
const recipes = {
  ...surfaces,
  cavestone: { strength: 7, body: /* glsl */ `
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
` },
  starstone: { strength: 5, body: /* glsl */ `
  float w = fbm(uv, 3.0, 5, 0.55);
  float vein = pow(1.0 - abs(sin((uv.x * 2.0 - uv.y * 3.0 + w * 3.0) * 3.14159)), 16.0);
  float star = step(0.993, hash12(floor(uv * uSize)));
  float d = fbm(uv + 0.6, 12.0, 3, 0.5);
  h = d * 0.7 + w * 0.3;
  c = mix(mix(pal(d * 0.6 + w * 0.3), uC2 * 1.4, vein * 0.8), vec3(1.0), star);
  g = max(vein * 0.6, star); r = mix(0.75, 0.25, g);
` },
  cloudstone: { strength: 4, body: /* glsl */ `
  vec2 q = vec2(fbm(uv, 3.0, 4, 0.5), fbm(uv + 5.2, 3.0, 4, 0.5));
  float sw = fbm(uv + q * 0.35, 4.0, 5, 0.5);
  float d = fbm(uv + 1.3, 16.0, 3, 0.5);
  h = sw * 0.7 + d * 0.3;
  c = pal(sw * 1.1 - 0.05 + d * 0.15);
  r = 0.8; g = 0.0;
` },
};

export type Recipe = keyof typeof recipes;
export const generateTextures = surfaceBaker(recipes);
