// 第一章 · 翠谷：河谷、两座木桥、一处浅滩、东岸的森林和山丘。
// 烧掉木桥，敌人会改走浅滩；点燃西岸的干草，火会一路烧向森林。
import type { LevelBuilder } from '../builder';
import type { LevelSpec } from '../types';

const W = 32, D = 22;

export const vale: LevelSpec = {
  id: 'vale',
  name: '翠谷',
  hint: '时间不限：选装置点地面摆放，点已摆的装置可以拿起。摆好就开战，之后只管看',
  theme: 'vale',
  size: [W, D],
  seed: 11,
  climate: { ambient: 20, humidity: 0 },
  kit: { wall: 8, ballista: 3, keg: 3, ember: 2, boulder: 2 },
  hpScale: 1.0,
  swarm: 1.6,
  pause: 9,
  waves: [
    { groups: [{ kind: 'slime', count: 6, every: 1.3 }] },
    { groups: [{ kind: 'goblin', count: 8, every: 1.0 }] },
    { groups: [{ kind: 'slime', count: 6, every: 1.1 }, { kind: 'goblin', count: 6, every: 1.2, delay: 3 }] },
    { groups: [{ kind: 'goblin', count: 9, every: 0.9 }, { kind: 'ogre', count: 2, every: 4, delay: 5 }] },
    { groups: [{ kind: 'slime', count: 6, every: 0.8 }, { kind: 'goblin', count: 10, every: 0.8, delay: 2 }, { kind: 'ogre', count: 2, every: 3, delay: 6 }] },
    { groups: [{ kind: 'goblin', count: 14, every: 0.6 }, { kind: 'ogre', count: 3, every: 2.5, delay: 3 }] },
  ],
  build(b: LevelBuilder) {
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        const n = b.noise(x, z, 0.13);
        let h: number;
        if (x < 13) h = 0.5 + Math.round((n - 0.45) * 4) * 0.25;
        else if (x <= 17) h = 0.5;
        else h = 0.5 + Math.min(1.75, Math.max(0, (x - 17) * 0.22 + (n - 0.5) * 1.4));
        h = Math.max(0.25, Math.round(h * 4) / 4);
        // 心核所在的台地
        if (Math.hypot(x - 27.5, z - 10.5) < 3.2) h = 2.0;
        const dry = x < 12 && b.noise(x, z, 0.2, 2, 5) > 0.52;
        b.col(x, z, h, dry ? 'DryGrass' : 'Grass');
      }
    }
    // 由北向南的河：深水三格宽，南端有一片浅滩
    for (let z = 0; z < D; z++) {
      for (let x = 14; x <= 16; x++) {
        const ford = z >= 18 && z <= 19;
        b.liquid(x, z, ford ? 'shallow' : 'deep', 0.25, ford ? -0.1 : -0.9);
      }
    }
    // 河岸铺沙
    for (let z = 0; z < D; z++) {
      b.col(13, z, 0.5, 'Sand');
      b.col(17, z, 0.5, 'Sand');
    }
    // 两座木桥：两端搭在河岸上
    b.bridge(13, 5, 17, 5, 0.5 + 0.16);
    b.bridge(13, 15, 17, 15, 0.5 + 0.16);
    // 东岸森林
    for (let z = 0; z < D; z++) {
      for (let x = 19; x < W; x++) {
        if (Math.hypot(x - 27.5, z - 10.5) < 3.6) continue;
        const f = b.noise(x, z, 0.21, 3, 33);
        if (f > 0.56 && b.rng.chance(0.62)) b.tree(x, z);
      }
    }
    // 西岸零星的树与磨坊旁的火药桶
    for (const [x, z] of [[4, 2], [7, 19], [10, 9], [3, 13]] as const) b.tree(x, z);
    const c = b.column(11, 4)!;
    b.prefab('Barrel', 11.3, c.top, 4.4, { hint: 'barrel' });
    b.prefab('Barrel', 11.9, c.top, 3.7, { hint: 'barrel' });
    b.prefab('Crate', 10.6, c.top, 3.6, { hint: 'crate' });
    b.heart(27, 10);
    b.rift(0, 5);
    b.rift(0, 16);
  },
};
