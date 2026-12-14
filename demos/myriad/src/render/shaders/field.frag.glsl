uniform float uTime;
varying vec2 vCoord;
#ifdef CLOUD
uniform vec3 uColor, uShade;
uniform vec2 uCenter;
#include <common>
#include <fog_pars_fragment>
#elif defined(PATH)
uniform float uAlpha;
#endif

void main() {
#ifdef RIFT
  vec2 p = vCoord * 2.0 - 1.0;
  float r = length(p);
  float sw = sin(atan(p.y, p.x) * 3.0 + r * 9.0 - uTime * 4.0) * 0.5 + 0.5;
  vec3 c = mix(vec3(0.55, 0.15, 0.9), vec3(1.0, 0.45, 0.85), sw) * (0.4 + sw * 0.8);
  c = mix(c, vec3(0.02, 0.0, 0.05), smoothstep(0.45, 0.0, r));
  float alpha = smoothstep(1.0, 0.0, r) * (0.35 + sw * 0.65) * smoothstep(1.0, 0.75, r);
  gl_FragColor = vec4(c * 1.6, alpha);
#elif defined(PATH)
  float lane = abs(vCoord.y);
  float phase = fract(vCoord.x * 0.78 - uTime * 0.85 + lane * 0.24);
  float arrow = smoothstep(0.36, 0.42, phase) * (1.0 - smoothstep(0.59, 0.65, phase));
  vec3 fill = mix(vec3(0.94, 0.24, 0.16), vec3(1.0, 0.96, 0.71), arrow);
  vec3 color = mix(fill, vec3(0.19, 0.045, 0.08), smoothstep(0.68, 0.82, lane));
  gl_FragColor = vec4(color, (1.0 - smoothstep(0.88, 1.0, lane)) * uAlpha);
#elif defined(CLOUD)
  vec2 p = vCoord * 0.045 + vec2(uTime * 0.008, uTime * 0.005);
  float c = fbm3(vec3(p, uTime * 0.01)) * 0.7 + fbm3(vec3(p * 2.7, uTime * 0.02)) * 0.3;
  vec3 col = mix(uShade, uColor, 0.4 + smoothstep(0.35, 0.75, c) * 0.6);
  gl_FragColor = vec4(col, (0.55 + smoothstep(0.35, 0.75, c) * 0.45) * smoothstep(140.0, 60.0, length(vCoord - uCenter)));
  #include <fog_fragment>
#endif
}
