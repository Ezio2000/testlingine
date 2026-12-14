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
