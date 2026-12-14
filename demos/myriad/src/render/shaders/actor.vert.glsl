// aAnim: x 挤压拉伸 y 相位 z 拍翅频率 w 保留
float sq = aAnim.x;
transformed.y *= sq;
transformed.xz *= inversesqrt(max(sq, 0.2));
if (int(aPart) == WING) {
  float f = sin(uTime * aAnim.z + aAnim.y * 6.28) * 0.75;
  float side = sign(transformed.x);
  float d = abs(transformed.x) - 0.6;
  if (d > 0.0) { transformed.y += sin(f) * d; transformed.x = side * (0.6 + d * cos(f)); }
}
vPart = aPart; vPoint = aPoint; vObj = position; vSeed = aAnim.y;
