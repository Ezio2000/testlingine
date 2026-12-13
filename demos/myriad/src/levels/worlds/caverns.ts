// 第八章 · 晶洞：地底的迷宫，只有晶簇、发光苔藓和孢子在暗处发亮。
// 晶簇导电，带电时灼伤周围的敌人；孢子菇像火药桶一样一点就炸。地下河上只有两座桥。
import type { LevelBuilder } from '../builder';
import type { LevelSpec } from '../types';

const W = 32, D = 26;

export const caverns: LevelSpec = {
  id: 'caverns',
  name: '晶洞',
  hint: '晶簇导电，孢子菇一点就炸；泉眼让敌人湿透，电流顺势蔓延',
  theme: 'caverns',
  size: [W, D],
  seed: 83,
  climate: { ambient: 12, humidity: 0.2 },
  kit: { ballista: 2, flamer: 2, tesla: 2, water: 2, keg: 2, well: 1, wall: 8 },
  hpScale: 1.15,
  swarm: 1.4,
  pause: 10,
  waves: [
    { groups: [{ kind: 'slime', count: 12, every: 0.7 }] },
    { groups: [{ kind: 'beetle', count: 6, every: 1.4 }, { kind: 'bat', count: 6, every: 0.9, delay: 3 }] },
    { groups: [{ kind: 'golem', count: 2, every: 4 }, { kind: 'slime', count: 10, every: 0.6, delay: 2 }] },
    { groups: [{ kind: 'beetle', count: 6, every: 1.2 }, { kind: 'imp', count: 5, every: 1.3, delay: 3 }] },
    { groups: [{ kind: 'golem', count: 4, every: 2.5 }, { kind: 'bat', count: 12, every: 0.6, delay: 2 }, { kind: 'slime', count: 14, every: 0.4, delay: 6 }] },
    { groups: [{ kind: 'golem', count: 5, every: 2 }, { kind: 'beetle', count: 10, every: 0.8, delay: 2 }, { kind: 'ogre', count: 4, every: 2, delay: 6 }, { kind: 'bat', count: 10, every: 0.5, delay: 10 }] },
  ],
  camera: { pitch: 1.02 },
  build(b: LevelBuilder) {
    // 隧道：几条折线，宽两三格
    const paths: [number, number][][] = [
      [[0, 4], [8, 5], [14, 4], [20, 6], [25, 9], [28, 13]],
      [[0, 12], [6, 11], [10, 14], [14, 13], [19, 13], [24, 12], [28, 13]],
      [[0, 21], [7, 20], [13, 22], [19, 19], [23, 16], [28, 13]],
      [[8, 5], [10, 14]], [[19, 13], [19, 19]], [[20, 6], [19, 13]],
    ];
    const near = (x: number, z: number) => {
      let best = 99;
      for (const p of paths) for (let i = 0; i + 1 < p.length; i++) {
        const [ax, az] = p[i]!, [bx, bz] = p[i + 1]!;
        const vx = bx - ax, vz = bz - az, wx = x + 0.5 - ax, wz = z + 0.5 - az;
        const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / (vx * vx + vz * vz)));
        best = Math.min(best, Math.hypot(wx - vx * t, wz - vz * t));
      }
      return best;
    };
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        const d = near(x, z);
        const hall = Math.hypot(x - 28, z - 13) < 4;
        const width = 1.3 + b.noise(x, z, 0.3, 2, 3) * 0.9;
        if (d < width || hall) {
          const glow = b.noise(x, z, 0.35, 2, 7) > 0.55;
          b.col(x, z, hall ? 1 : 0.5, glow ? 'Moss' : 'Cobble', 'Bedrock');
        } else {
          b.col(x, z, 3.5 + Math.round(b.noise(x, z, 0.25, 2, 19) * 4) * 0.25, null, 'Bedrock', { style: 'cave' });
        }
      }
    }
    // 东侧大厅的台阶
    for (let z = 10; z <= 16; z++) { const c = b.column(24, z); if (c && c.top < 1) b.col(24, z, 0.75, 'Cobble'); }
    // 地下河：自北向南切过隧道，只有两座桥
    for (let z = 0; z < D; z++) for (const x of [15, 16]) {
      const c = b.column(x, z);
      if (c && c.top < 2) b.liquid(x, z, 'deep', 0.3, -1.6);
    }
    b.bridge(14, 4, 17, 4, 0.66);
    b.slab(14, 21, 17, 22, 0.62, 'Stone', { thick: 0.12, hint: 'slab' });
    // 晶簇与孢子菇
    for (let z = 1; z < D - 1; z++) for (let x = 1; x < W - 1; x++) {
      const c = b.column(x, z);
      if (!c || c.top > 1.2 || Math.hypot(x - 28, z - 13) < 2.5) continue;
      const nearWall = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => (b.column(x + dx!, z + dz!)?.top ?? 0) > 2);
      if (!nearWall) continue;
      const r = b.rng.next();
      if (r < 0.1) b.prefab('CrystalCluster', x + 0.5, c.top, z + 0.5, { hint: 'crystal', rot: b.rng.range(0, 6) });
      else if (r < 0.15) b.prefab('SporeCap', x + 0.5, c.top, z + 0.5, { hint: 'spore' });
    }
    b.heart(28, 13);
    b.rift(0, 4);
    b.rift(0, 12);
    b.rift(0, 21);
    b.rift(2, 24, true, 3);
  },
};
