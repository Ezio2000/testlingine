float variation = fract(vSeed * 7.31);
#define EDGE (1.0 - abs(dot(normalize(vNormal), -normalize(vViewPosition))))
if (uMode == BARREL) {
  // 木桶：两道铁箍、上下桶口
  float y = abs(vLocal.y);
  float band = smoothstep(0.02, 0.0, abs(y - 0.33)) + smoothstep(0.03, 0.0, abs(y - 0.46));
  alb = mix(alb, vec3(0.16, 0.15, 0.15), clamp(band, 0.0, 1.0));
  rough = mix(rough, 0.35, band);
  float lid = smoothstep(0.48, 0.5, y);
  alb = mix(alb, uTint * 0.4, lid * 0.6);
} else if (uMode == COIL) {
  float c = sb.g;
  gEmissive += uGlow * (0.25 + c * 3.5) * (0.8 + 0.2 * sin(uTime * 30.0));
  rough = 0.3;
} else if (uMode == HEATED) {
  float n = vnoise3(vTexPos * 3.0 + vec3(0.0, uTime * 0.8, 0.0));
  float hot = smoothstep(0.3, 0.9, s.glow + n * 0.6);
  alb = mix(vec3(0.05, 0.03, 0.02), alb, 0.4);
  gEmissive += uGlow * (0.45 + 1.5 * hot) * (0.75 + 0.25 * sin(uTime * 11.0 + vSeed * 9.0));
  rough = 0.8;
} else if (uMode == CRYSTAL) {
  float rim = pow(EDGE, 2.0);
  alb = mix(alb, uTint, 0.5);
  gEmissive += uGlow * (0.35 + rim * 1.6 + s.glow * 1.2) * (0.85 + 0.15 * sin(uTime * 2.0 + vSeed * 4.0));
  gEmissive += uGlow * sb.g * 2.5;
  rough = 0.12;
} else if (uMode == WATER) {
  float rim = pow(EDGE, 3.0);
  alb = uTint * 0.35;
  gEmissive += vec3(0.6, 0.9, 1.0) * rim * 0.8;
  rough = 0.05;
} else if (uMode == FOLIAGE) {
  alb *= 0.85 + variation * 0.3;
  float rim = pow(EDGE, 3.0);
  gEmissive += uGlow * (0.4 + rim);
  rough = 0.75;
} else if (uMode == RUNE) {
  float rune = smoothstep(0.6, 0.85, s.glow + vnoise3(vTexPos * 4.0) * 0.4);
  gEmissive += uGlow * rune * 2.2 * (0.6 + 0.4 * sin(uTime * 3.0 + vSeed * 5.0));
} else if (uMode == WING) {
  alb = uTint * (0.6 + s.height * 0.5);
  rough = 0.7;
}
#undef EDGE
