// 第七章 · 千阶城：四层台地叠成的古城，层与层之间只有几道石阶。
// 一条石砌高架桥从二层街道的上方跨过——桥上、桥下都能走（多层导航）。
// 木楼板搭在木柱上，烧掉柱子，楼板会砸到下面的街上；巨石顺着台阶滚下去。
import type { LevelBuilder } from '../builder';
import type { LevelSpec } from '../types';

const W = 30, D = 30;
const TIERS = [0.5, 2, 3.5, 5];

export const citadel: LevelSpec = {
  id: 'citadel',
  name: '千阶城',
  hint: '高架桥上和桥下都是路；巨石会顺着台阶滚下去',
  theme: 'citadel',
  size: [W, D],
  seed: 71,
  climate: { ambient: 24, humidity: 0.05 },
  tools: ['boulder', 'keg', 'ember', 'wall', 'gust'],
  energy: { start: 22, regen: 1.38, max: 50 },
  hpScale: 1.15,
  pause: 15,
  waves: [
    { groups: [{ kind: 'goblin', count: 12, every: 0.8 }] },
    { groups: [{ kind: 'ogre', count: 3, every: 2.5 }, { kind: 'goblin', count: 10, every: 0.6, delay: 2 }] },
    { groups: [{ kind: 'drummer', count: 2, every: 5 }, { kind: 'goblin', count: 16, every: 0.5, delay: 1 }] },
    { groups: [{ kind: 'golem', count: 2, every: 4 }, { kind: 'bat', count: 8, every: 0.8, delay: 2 }, { kind: 'ogre', count: 3, every: 2, delay: 4 }] },
    { groups: [{ kind: 'golem', count: 3, every: 3 }, { kind: 'drummer', count: 3, every: 3, delay: 1 }, { kind: 'goblin', count: 18, every: 0.4, delay: 3 }] },
    { groups: [{ kind: 'ogre', count: 5, every: 1.6 }, { kind: 'golem', count: 3, every: 2.8, delay: 2 }, { kind: 'goblin', count: 16, every: 0.4, delay: 5 }, { kind: 'bat', count: 8, every: 0.7, delay: 9 }] },
  ],
  camera: { yaw: -0.85, pitch: 0.92, zoom: 0.82 },
  build(b: LevelBuilder) {
    const tier = (x: number, z: number) => (x >= 22 && z >= 22 ? 3 : x >= 15 && z >= 15 ? 2 : x >= 8 && z >= 8 ? 1 : 0);
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        const t = tier(x, z);
        const garden = b.noise(x, z, 0.3, 2, 13) > 0.6;
        b.col(x, z, TIERS[t]!, t === 0 ? (garden ? 'Cobble' : 'Grass') : garden ? 'Grass' : 'Cobble');
      }
    }
    // 石阶：每两层之间两道（西面一道、南面一道），每级 0.5
    const stairs = (cells: [number, number][], heights: number[]) => cells.forEach(([x, z], i) => b.col(x, z, heights[i % heights.length]!, 'Cobble', 'Bedrock', { style: 'stair' }));
    for (const z of [11, 12]) stairs([[6, z], [7, z]], [1, 1.5]);
    for (const x of [17, 18]) stairs([[x, 6], [x, 7]], [1, 1.5]);
    for (const z of [19, 20]) stairs([[13, z], [14, z]], [2.5, 3]);
    for (const x of [24, 25]) stairs([[x, 13], [x, 14]], [2.5, 3]);
    for (const z of [25, 26]) stairs([[20, z], [21, z]], [4, 4.5]);
    for (const x of [26, 27]) stairs([[x, 20], [x, 21]], [4, 4.5]);
    // 民居：高出街面的石屋，形成街巷
    const houses: [number, number, number, number][] = [[2, 2, 3, 3], [10, 2, 12, 3], [2, 15, 3, 17], [10, 10, 11, 11], [17, 9, 19, 10], [9, 22, 10, 24], [17, 17, 18, 18], [23, 16, 24, 17], [16, 23, 17, 25], [27, 24, 28, 25]];
    for (const [x0, z0, x1, z1] of houses) {
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) b.col(x, z, TIERS[tier(x, z)]! + 1.8, null, 'Bedrock', { style: 'house' });
    }
    // 高架桥：比二层还高一点，从一层街道上方跨过（桥下净空两格，魔像也钻得过去），西端有两级台座
    for (const z of [17, 18]) { b.col(8, z, 3, 'Cobble', 'Bedrock', { style: 'stair' }); b.col(9, z, 3.75, 'Cobble', 'Bedrock', { style: 'stair' }); }
    b.slab(10, 17, 14, 18, 4.4, 'Stone', { thick: 0.15, hint: 'slab' });
    for (const x of [11, 13]) b.pillar(x + 0.5, 16.75, 2, 4.1, 'Stone', 0.18);
    // 木楼板（会塌的）
    b.mezzanine(12, 9, 13, 10, 2, 3.2);
    b.mezzanine(4, 8, 5, 9, 0.5, 1.7);
    // 台阶旁的石灯笼（推倒会点着草）
    for (const [x, z] of [[5.5, 13.7], [7.5, 6.5], [16.3, 5.4], [19.7, 5.4], [12.6, 21.4], [23.4, 12.4]] as const) {
      const c = b.column(Math.floor(x), Math.floor(z))!;
      b.prefab('Lantern', x, c.top, z, { hint: 'lantern' });
    }
    for (const [x, z] of [[4, 5], [6, 21], [13, 5], [26, 10], [20, 20], [3, 26], [12, 27]] as const) b.tree(x, z);
    for (const [x, z] of [[18.6, 12.3], [19.2, 12.9], [11.3, 25.8]] as const) b.prefab('Barrel', x, b.column(Math.floor(x), Math.floor(z))!.top, z, { hint: 'barrel' });
    b.heart(26, 26);
    b.rift(0, 0);
    b.rift(0, 14);
    b.rift(14, 0);
    b.rift(1, 28, true, 6);
  },
};
