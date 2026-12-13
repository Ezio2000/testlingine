// 第四章 · 雷泽：雨夜的沼泽，一切都湿透了，火在这里没有用。
// 浅水和古代金属废墟会导电；落雷随时劈下。把敌人引进水里，再让雷塔放电。
import type { LevelBuilder } from '../builder';
import type { LevelSpec } from '../types';

const W = 34, D = 24;

export const swamp: LevelSpec = {
  id: 'swamp',
  name: '雷泽',
  hint: '水会导电，金属会导电，湿透的敌人也会',
  theme: 'swamp',
  size: [W, D],
  seed: 41,
  climate: { ambient: 17, humidity: 0.85 },
  tools: ['tesla', 'boulder', 'wall', 'gust'],
  energy: { start: 20, regen: 1.32, max: 45 },
  hpScale: 1.05,
  pause: 15,
  hazards: [{ kind: 'lightning', every: 15, start: 40 }],
  waves: [
    { groups: [{ kind: 'slime', count: 10, every: 0.8 }] },
    { groups: [{ kind: 'goblin', count: 10, every: 0.7 }, { kind: 'slime', count: 6, every: 0.8, delay: 3 }] },
    { groups: [{ kind: 'beetle', count: 5, every: 1.8 }, { kind: 'bat', count: 6, every: 1, delay: 3 }] },
    { groups: [{ kind: 'imp', count: 6, every: 1.2 }, { kind: 'slime', count: 12, every: 0.5, delay: 2 }] },
    { groups: [{ kind: 'ogre', count: 4, every: 2.4 }, { kind: 'beetle', count: 6, every: 1.5, delay: 2 }, { kind: 'goblin', count: 12, every: 0.5, delay: 5 }] },
    { groups: [{ kind: 'slime', count: 20, every: 0.35 }, { kind: 'beetle', count: 8, every: 1.2, delay: 3 }, { kind: 'bat', count: 10, every: 0.6, delay: 7 }] },
  ],
  build(b: LevelBuilder) {
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        const n = b.noise(x, z, 0.17, 4);
        const heart = Math.hypot(x - 29, z - 12) < 3.6;
        const start = x < 3;
        if (heart || start || n > 0.58) {
          const h = heart ? 1.0 : 0.5 + (n > 0.68 ? 0.25 : 0);
          b.col(x, z, h, 'Moss', 'Bedrock');
        } else if (n < 0.3 && x > 6 && x < W - 6) {
          b.liquid(x, z, 'deep', 0.3, -1.4);
        } else {
          b.liquid(x, z, 'shallow', 0.3, -0.25);
        }
      }
    }
    // 古代金属废墟：立柱与倒伏的横梁，彼此相连成导体网
    const ruins: [number, number][] = [[8, 6], [9, 16], [14, 10], [17, 4], [18, 18], [23, 9], [24, 15], [27, 6], [27, 18]];
    for (const [x, z] of ruins) {
      const top = b.height(x, z);
      b.box('Metal', x + 0.5, Math.max(0, top) + 0.9, z + 0.5, 0.26, 0.9 + (x % 3) * 0.15, 0.26, { hint: 'ruin', block: true });
    }
    for (const [x0, z0, x1] of [[12, 13, 15], [19, 7, 22], [20, 20, 23]] as const) {
      b.box('Metal', (x0 + x1) / 2 + 0.5, 0.35, z0 + 0.5, (x1 - x0 + 1) / 2, 0.14, 0.18, { hint: 'ruin' });
    }
    // 腐朽的木栈道（湿透了，点不着）
    b.bridge(3, 11, 7, 11, 0.62);
    b.bridge(24, 12, 26, 12, 0.62);
    // 枯树
    for (let z = 0; z < D; z++) for (let x = 3; x < W - 4; x++) {
      const c = b.column(x, z);
      if (c && b.rng.chance(0.08)) b.tree(x, z);
    }
    b.heart(29, 12);
    b.rift(0, 5);
    b.rift(0, 18);
    b.rift(3, 1, true, 4);
  },
};
