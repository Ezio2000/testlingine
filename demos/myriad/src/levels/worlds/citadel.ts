// 第七章 · 千阶城：四层台地叠成的古城，层与层之间只有几道石阶。
// 一条石砌高架桥从二层街道的上方跨过——桥上、桥下都能走（多层导航）。
// 木楼板搭在木柱上，烧掉柱子，楼板会砸到下面的街上；巨石顺着台阶滚下去。
import type { LevelBuilder } from '../builder';

const TIERS = [0.5, 2, 3.5, 5];

export function citadel(b: LevelBuilder): void {
  const { width: W, depth: D } = b;
  const tier = (x: number, z: number) => (x >= 22 && z >= 22 ? 3 : x >= 15 && z >= 15 ? 2 : x >= 8 && z >= 8 ? 1 : 0);
  for (let z = 0; z < D; z++) {
    for (let x = 0; x < W; x++) {
      const t = tier(x, z);
      const garden = b.noise(x, z, 0.3, 2, 13) > 0.6;
      b.col(x, z, TIERS[t]!, t === 0 ? (garden ? 'Cobble' : 'Grass') : garden ? 'Grass' : 'Cobble');
    }
  }
  // 石阶：每两层之间两道（西面一道、南面一道），每级 0.5
  const stairs = (cells: [number, number][], heights: number[]) => cells.forEach(([x, z], i) => b.col(x, z, heights[i % heights.length]!, 'Cobble', 'Bedrock'));
  for (const z of [11, 12]) stairs([[6, z], [7, z]], [1, 1.5]);
  for (const x of [17, 18]) stairs([[x, 6], [x, 7]], [1, 1.5]);
  for (const z of [19, 20]) stairs([[13, z], [14, z]], [2.5, 3]);
  for (const x of [24, 25]) stairs([[x, 13], [x, 14]], [2.5, 3]);
  for (const z of [25, 26]) stairs([[20, z], [21, z]], [4, 4.5]);
  for (const x of [26, 27]) stairs([[x, 20], [x, 21]], [4, 4.5]);
  // 民居：高出街面的石屋，形成街巷
  const houses: [number, number, number, number][] = [[2, 2, 3, 3], [10, 2, 12, 3], [2, 15, 3, 17], [10, 10, 11, 11], [17, 9, 19, 10], [9, 22, 10, 24], [17, 17, 18, 18], [23, 16, 24, 17], [16, 23, 17, 25], [27, 24, 28, 25]];
  for (const [x0, z0, x1, z1] of houses) {
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) b.col(x, z, TIERS[tier(x, z)]! + 1.8, null, 'Bedrock');
  }
  // 高架桥：比二层还高一点，从一层街道上方跨过（桥下净空两格，魔像也钻得过去），西端有两级台座
  for (const z of [17, 18]) { b.col(8, z, 3, 'Cobble', 'Bedrock'); b.col(9, z, 3.75, 'Cobble', 'Bedrock'); }
}
