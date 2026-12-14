// 第三章 · 霜湖：敌人从北岸出发，最近的路是横穿冰封的湖面。
// 冰在 3 度以上就会化——火种、火药都能在冰上开出窟窿，冰面上的一切随之坠入湖底。霜灵会让周围的冰更冷。
import type { LevelBuilder } from '../builder';

export function frost(b: LevelBuilder): void {
  const { width: W, depth: D } = b;
  const lake = (x: number, z: number) => {
    const dx = (x + 0.5 - 16) / 10.5, dz = (z + 0.5 - 12.5) / 7.2;
    return dx * dx + dz * dz + (b.noise(x, z, 0.35, 2, 3) - 0.5) * 0.35 < 1;
  };
  for (let z = 0; z < D; z++) {
    for (let x = 0; x < W; x++) {
      if (lake(x, z)) { b.liquid(x, z, 'ice', 0.3); continue; }
      const n = b.noise(x, z, 0.16, 3);
      const rim = Math.min(x, z, W - 1 - x, D - 1 - z);
      let h = 0.5 + Math.round((n - 0.4) * 4) * 0.25 + (rim < 2 ? 0.75 : 0);
      if (Math.hypot(x - 16, z - 23) < 3) h = 1.5;
      b.col(x, z, Math.max(0.5, h), 'Snow', 'Bedrock');
    }
  }
  // 湖心的两座小岛
  for (const [cx, cz, r] of [[11, 11, 1.5], [21, 14, 1.8]] as const) {
    for (let z = Math.floor(cz - r); z <= Math.ceil(cz + r); z++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (Math.hypot(x + 0.5 - cx, z + 0.5 - cz) <= r) b.col(x, z, 0.9, 'Snow', 'Bedrock', { bottom: -2.5 });
    }
    b.tree(Math.floor(cx), Math.floor(cz), 'Pine');
  }
  // 岸边的松林
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const c = b.column(x, z);
    if (!c || c.top > 1.4 || Math.hypot(x - 16, z - 23) < 3.5) continue;
    if (b.noise(x, z, 0.3, 2, 21) > 0.6 && b.rng.chance(0.55)) b.tree(x, z, 'Pine');
  }
  b.heart(16, 23);
  b.rift(6, 0);
  b.rift(25, 0);
  b.rift(2, 2, true, 4);
  b.rift(29, 2, true, 4);
}
