// 第五章 · 天空群岛：浮岛之间只有木桥和压在浮空石上的平台。
// 狂风能把敌人吹下天空；烧断木桥、炸碎浮空石，桥上和平台上的一切都会坠入云海。
import type { LevelBuilder } from '../builder';
import type { LevelSpec } from '../types';

const W = 36, D = 28;

export const sky: LevelSpec = {
  id: 'sky',
  name: '天空群岛',
  hint: '狂风能把敌人吹下浮岛，浮空石碎了平台就会坠落',
  theme: 'sky',
  size: [W, D],
  seed: 53,
  climate: { ambient: 14, humidity: 0.1 },
  tools: ['gust', 'ember', 'boulder', 'tesla', 'keg'],
  energy: { start: 20, regen: 1.32, max: 45 },
  hpScale: 1.05,
  pause: 15,
  waves: [
    { groups: [{ kind: 'goblin', count: 10, every: 0.9 }] },
    { groups: [{ kind: 'bat', count: 8, every: 0.8 }, { kind: 'goblin', count: 8, every: 0.8, delay: 3 }] },
    { groups: [{ kind: 'ogre', count: 3, every: 2.5 }, { kind: 'goblin', count: 8, every: 0.8, delay: 3 }] },
    { groups: [{ kind: 'wyvern', count: 2, every: 5 }, { kind: 'goblin', count: 14, every: 0.55, delay: 1 }] },
    { groups: [{ kind: 'drummer', count: 2, every: 5 }, { kind: 'goblin', count: 16, every: 0.5, delay: 1 }, { kind: 'bat', count: 10, every: 0.6, delay: 5 }] },
    { groups: [{ kind: 'wyvern', count: 4, every: 3 }, { kind: 'ogre', count: 5, every: 1.8, delay: 2 }, { kind: 'drummer', count: 3, every: 2, delay: 4 }, { kind: 'goblin', count: 14, every: 0.45, delay: 6 }] },
  ],
  camera: { pitch: 1.0, zoom: 0.86 },
  build(b: LevelBuilder) {
    /** 矩形浮岛：四角被侵蚀，底部向内收成倒锥 */
    const isle = (x0: number, z0: number, x1: number, z1: number, top: number) => {
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        const edge = Math.min(x - x0, x1 - x, z - z0, z1 - z);
        const corner = Math.min(x - x0, x1 - x) + Math.min(z - z0, z1 - z);
        if (corner === 0 || (corner === 1 && b.noise(x, z, 0.5, 2, 5) > 0.5)) continue;
        const depth = 1.3 + edge * 1.1 + b.noise(x, z, 0.45, 2, 9) * 1.4;
        b.col(x, z, top, 'Grass', 'Bedrock', { bottom: top - depth });
      }
    };
    isle(1, 4, 7, 11, 2);
    isle(2, 17, 8, 23, 2);
    isle(13, 9, 21, 18, 2);
    isle(25, 2, 31, 8, 3);
    isle(26, 15, 33, 23, 3);
    // 中央岛东侧的台阶
    for (let z = 14; z <= 17; z++) { b.col(20, z, 2.5, 'Cobble', 'Bedrock', { bottom: -1 }); b.col(21, z, 3, 'Cobble', 'Bedrock', { bottom: -0.5 }); }
    b.bridge(7, 10, 13, 10, 2.16);
    b.bridge(8, 17, 13, 17, 2.16);
    b.bridge(21, 16, 26, 16, 3.16);
    b.bridge(28, 8, 28, 15, 3.16);
    // 中央岛到东北岛：两块压在浮空石上的平台（两端补上桥台）
    for (const [x, z, h] of [[21, 9, 2], [21, 10, 2], [25, 8, 3], [25, 9, 3]] as const) if (!b.column(x, z)) b.col(x, z, h, 'Cobble', 'Bedrock', { bottom: h - 1.4 });
    b.floater(22, 9, 23, 10, 2.5);
    b.floater(24, 8, 24, 9, 3);
    for (const [x, z] of [[3, 6], [5, 9], [15, 11], [18, 16], [27, 3], [31, 21], [16, 15], [4, 20]] as const) b.tree(x, z);
    for (let i = 0; i < 11; i++) b.deco('cloud', b.rng.range(-10, W + 10), b.rng.range(-11, -7), b.rng.range(-10, D + 10), b.rng.range(2, 3.6));
    for (let i = 0; i < 12; i++) b.deco('rock', b.rng.range(-4, W + 4), b.rng.range(-2, 6), b.rng.range(-4, D + 4), b.rng.range(0.4, 1.2));
    b.heart(30, 19);
    b.rift(3, 7);
    b.rift(4, 20);
    b.rift(1, 1, true, 5);
    b.rift(34, 1, true, 5);
    b.killY = -10;
  },
};
