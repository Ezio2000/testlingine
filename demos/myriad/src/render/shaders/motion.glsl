if (uMotion == SWAY) {
  float sway = sin(uTime * 1.7 + aSeed * 6.0 + position.x * 1.5) * 0.035 + sin(uTime * 3.1 + aSeed * 3.0) * 0.015;
  transformed.x += sway * (position.y + 1.0);
  transformed.z += sway * 0.7 * (position.y + 1.0);
}
if (uMotion == FLAP) {
  float flap = sin(uTime * 9.0 + aSeed * 5.0) * 0.6;
  float k = clamp(position.x + 0.5, 0.0, 1.0);
  transformed.y += sin(flap) * k * 0.9;
}
