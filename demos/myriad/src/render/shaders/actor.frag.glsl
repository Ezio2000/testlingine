vec4 sa, sb; readState(vPoint, sa, sb);
gEmissive = vec3(0.0); gRough = 0.55;
vec3 vd = normalize(vViewPosition);
float rim = pow(1.0 - abs(dot(normalize(vNormal), vd)), 2.5);
if (int(vPart + 0.5) == EYE) { gEmissive += diffuseColor.rgb * 2.2; gRough = 0.2; }
if (int(vPart + 0.5) == FIRE) {
  float n = vnoise3(vObj * 3.0 + vec3(0.0, uTime * 1.5, 0.0));
  gEmissive += diffuseColor.rgb * (1.2 + 2.0 * smoothstep(0.4, 0.9, n));
  float cr = smoothstep(0.45, 0.55, vnoise3(vObj * 5.0 + uTime * 0.3));
  gEmissive += vec3(1.0, 0.5, 0.12) * cr * 2.5;
}
if (int(vPart + 0.5) == GEL) { gEmissive += diffuseColor.rgb * rim * 0.9; gRough = 0.12; }
gEmissive += diffuseColor.rgb * rim * 0.25;
// 状态
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.04, 0.035), sa.b * 0.85);
diffuseColor.rgb *= 1.0 - sa.a * 0.25;
gRough = mix(gRough, 0.15, sa.a * 0.6);
float frost = sb.r;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.9, 1.0), frost * 0.8);
gEmissive += vec3(0.5, 0.8, 1.0) * frost * rim * 1.5;
float flick = 0.6 + 0.4 * sin(uTime * 17.0 + vSeed * 30.0);
gEmissive += vec3(1.0, 0.4, 0.08) * sa.g * flick * 1.8;
gEmissive += vec3(1.0, 0.35, 0.08) * pow(sa.r, 1.5) * 1.5;
gEmissive += vec3(0.55, 0.85, 1.0) * sb.g * (0.5 + 0.5 * sin(uTime * 45.0 + vObj.y * 20.0)) * 2.5;
gEmissive += vec3(1.0) * sb.b * 2.0;
