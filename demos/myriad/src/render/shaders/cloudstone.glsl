vec2 q = vec2(fbm(uv, 3.0, 4, 0.5), fbm(uv + 5.2, 3.0, 4, 0.5));
float sw = fbm(uv + q * 0.35, 4.0, 5, 0.5);
float d = fbm(uv + 1.3, 16.0, 3, 0.5);
h = sw * 0.7 + d * 0.3;
c = pal(sw * 1.1 - 0.05 + d * 0.15);
r = 0.8; g = 0.0;
