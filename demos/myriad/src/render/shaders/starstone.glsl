float w = fbm(uv, 3.0, 5, 0.55);
float vein = pow(1.0 - abs(sin((uv.x * 2.0 - uv.y * 3.0 + w * 3.0) * 3.14159)), 16.0);
float star = step(0.993, hash12(floor(uv * uSize)));
float d = fbm(uv + 0.6, 12.0, 3, 0.5);
h = d * 0.7 + w * 0.3;
c = mix(mix(pal(d * 0.6 + w * 0.3), uC2 * 1.4, vein * 0.8), vec3(1.0), star);
g = max(vein * 0.6, star); r = mix(0.75, 0.25, g);
