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
Surf triplanar(sampler2DArray A, sampler2DArray N, float layer, vec3 p, vec3 n, float scale, float sharp) {
  vec3 w = pow(abs(n), vec3(sharp));
  w /= (w.x + w.y + w.z);
  Surf s; s.albedo = vec3(0.0); s.rough = 0.0; s.height = 0.0; s.glow = 0.0;
  vec3 nx = vec3(0.0), ny = vec3(0.0), nz = vec3(0.0);
  if (w.x > 0.02) {
    vec2 uv = p.zy * scale;
    vec4 a = texture(A, vec3(uv, layer)); vec4 t = texture(N, vec3(uv, layer));
    s.albedo += a.rgb * w.x; s.rough += a.a * w.x; s.height += t.b * w.x; s.glow += t.a * w.x;
    vec3 tn = vec3(t.xy * 2.0 - 1.0, 1.0);
    tn = vec3(tn.xy + n.zy, abs(tn.z) * n.x);
    nx = tn.zyx;
  }
  if (w.y > 0.02) {
    vec2 uv = p.xz * scale;
    vec4 a = texture(A, vec3(uv, layer)); vec4 t = texture(N, vec3(uv, layer));
    s.albedo += a.rgb * w.y; s.rough += a.a * w.y; s.height += t.b * w.y; s.glow += t.a * w.y;
    vec3 tn = vec3(t.xy * 2.0 - 1.0, 1.0);
    tn = vec3(tn.xy + n.xz, abs(tn.z) * n.y);
    ny = tn.xzy;
  }
  if (w.z > 0.02) {
    vec2 uv = p.xy * scale;
    vec4 a = texture(A, vec3(uv, layer)); vec4 t = texture(N, vec3(uv, layer));
    s.albedo += a.rgb * w.z; s.rough += a.a * w.z; s.height += t.b * w.z; s.glow += t.a * w.z;
    vec3 tn = vec3(t.xy * 2.0 - 1.0, 1.0);
    tn = vec3(tn.xy + n.xy, abs(tn.z) * n.z);
    nz = tn.xyz;
  }
  float tot = (w.x > 0.02 ? w.x : 0.0) + (w.y > 0.02 ? w.y : 0.0) + (w.z > 0.02 ? w.z : 0.0);
  s.albedo /= tot; s.rough /= tot; s.height /= tot; s.glow /= tot;
  s.n = normalize(nx * w.x + ny * w.y + nz * w.z);
  return s;
}
`;
