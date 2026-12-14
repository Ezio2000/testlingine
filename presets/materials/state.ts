import { NOISE } from '@ningine/renderer-three';
import type { Texture } from 'three';

/** 每点两个 RGBA8 像素。通道依次为热度、燃烧、焦黑、潮湿、霜冻、电量、闪光、存活。 */
export interface SurfaceUniforms {
  uState: { value: Texture };
  uTime: { value: number };
}

export interface AtlasUniforms extends SurfaceUniforms {
  uAlbedo: { value: Texture };
  uNormal: { value: Texture };
}

/** 着色器里按点编号取状态 */
export const SURFACE_STATE = /* glsl */ `
uniform sampler2D uState;
void readState(float id, out vec4 a, out vec4 b) {
  int i = int(id + 0.5);
  int columns = textureSize(uState, 0).x / 2;
  int x = (i % columns) * 2, y = i / columns;
  a = texelFetch(uState, ivec2(x, y), 0);
  b = texelFetch(uState, ivec2(x + 1, y), 0);
}
`;

/** 三平面采样纹理数组。返回反照率、粗糙度，并通过 whiteout 混合得到世界（或局部）空间法线。 */
export const TRIPLANAR = /* glsl */ `
struct Surf { vec3 albedo; float rough; vec3 n; float height; float glow; };
vec3 sampleAxis(sampler2DArray A, sampler2DArray N, float layer, vec2 uv, vec3 n, float w, inout Surf s) {
  if (w <= 0.02) return vec3(0.0);
  vec4 a = texture(A, vec3(uv, layer)), t = texture(N, vec3(uv, layer));
  s.albedo += a.rgb * w; s.rough += a.a * w; s.height += t.b * w; s.glow += t.a * w;
  return vec3(t.xy * 2.0 - 1.0 + n.xy, n.z);
}
Surf triplanar(sampler2DArray A, sampler2DArray N, float layer, vec3 p, vec3 n, float scale, float sharp) {
  vec3 w = pow(abs(n), vec3(sharp));
  w /= (w.x + w.y + w.z);
  Surf s; s.albedo = vec3(0.0); s.rough = 0.0; s.height = 0.0; s.glow = 0.0;
  vec3 nx = sampleAxis(A, N, layer, p.zy * scale, n.zyx, w.x, s).zyx;
  vec3 ny = sampleAxis(A, N, layer, p.xz * scale, n.xzy, w.y, s).xzy;
  vec3 nz = sampleAxis(A, N, layer, p.xy * scale, n.xyz, w.z, s);
  float tot = (w.x > 0.02 ? w.x : 0.0) + (w.y > 0.02 ? w.y : 0.0) + (w.z > 0.02 ? w.z : 0.0);
  s.albedo /= tot; s.rough /= tot; s.height /= tot; s.glow /= tot;
  s.n = normalize(nx * w.x + ny * w.y + nz * w.z);
  return s;
}
`;

export const ATLAS = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uAlbedo, uNormal;
uniform float uTime;
uniform vec3 uGlow;
${NOISE}
${TRIPLANAR}
${SURFACE_STATE}`;
