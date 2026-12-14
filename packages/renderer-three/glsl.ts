// 共享的 GLSL：可平铺噪声、沃罗诺伊、三平面采样。
export const NOISE = /* glsl */ `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float hash13(vec3 p3) { p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
// 周期梯度噪声：p 的周期为 per，返回约 [0,1]
float gnoise(vec2 p, vec2 per) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 a = hash22(mod(i, per)) * 2.0 - 1.0;
  vec2 b = hash22(mod(i + vec2(1.0, 0.0), per)) * 2.0 - 1.0;
  vec2 c = hash22(mod(i + vec2(0.0, 1.0), per)) * 2.0 - 1.0;
  vec2 d = hash22(mod(i + vec2(1.0, 1.0), per)) * 2.0 - 1.0;
  float v = mix(mix(dot(a, f), dot(b, f - vec2(1.0, 0.0)), u.x), mix(dot(c, f - vec2(0.0, 1.0)), dot(d, f - vec2(1.0, 1.0)), u.x), u.y);
  return 0.5 + 0.7 * v;
}
float fbm(vec2 uv, float base, int oct, float gain) {
  float s = 0.0, a = 0.5, n = 0.0, per = base;
  for (int i = 0; i < 7; i++) {
    if (i >= oct) break;
    s += a * gnoise(uv * per + float(i) * 17.17, vec2(per));
    n += a; a *= gain; per *= 2.0;
  }
  return s / n;
}
// 各向异性噪声：x 方向拉长的条纹
float streak(vec2 uv, vec2 freq) { return gnoise(uv * freq, freq); }
// 周期沃罗诺伊：F1、F2、格子哈希、到边界的距离
vec4 voronoi(vec2 uv, vec2 per, float jitter) {
  vec2 p = uv * per;
  vec2 i = floor(p), f = fract(p);
  float F1 = 8.0, F2 = 8.0, id = 0.0;
  vec2 mr = vec2(0.0), mg = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = 0.5 + (hash22(mod(i + g, per)) - 0.5) * jitter;
    vec2 r = g + o - f;
    float d = dot(r, r);
    if (d < F1) { F2 = F1; F1 = d; id = hash12(mod(i + g, per)); mr = r; mg = g; }
    else if (d < F2) F2 = d;
  }
  float ed = 8.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 g = mg + vec2(float(x), float(y));
    vec2 o = 0.5 + (hash22(mod(i + g, per)) - 0.5) * jitter;
    vec2 r = g + o - f;
    vec2 dd = r - mr;
    if (dot(dd, dd) > 1e-5) ed = min(ed, dot(0.5 * (mr + r), normalize(dd)));
  }
  return vec4(sqrt(F1), sqrt(F2), id, ed);
}
float sat(float x) { return clamp(x, 0.0, 1.0); }
vec3 srgbToLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
// 3D 值噪声（世界空间的宏观变化、火焰闪烁）
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i), n100 = hash13(i + vec3(1,0,0)), n010 = hash13(i + vec3(0,1,0)), n110 = hash13(i + vec3(1,1,0));
  float n001 = hash13(i + vec3(0,0,1)), n101 = hash13(i + vec3(1,0,1)), n011 = hash13(i + vec3(0,1,1)), n111 = hash13(i + vec3(1,1,1));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}
float fbm3(vec3 p) { return vnoise3(p) * 0.5 + vnoise3(p * 2.03 + 3.1) * 0.25 + vnoise3(p * 4.01 + 7.7) * 0.125 + vnoise3(p * 8.05 + 1.3) * 0.0625; }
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
