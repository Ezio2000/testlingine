// 第二章 · 赤岩峡谷：三条峡谷穿过台地。薄砂岩墙能被火药炸开（新的捷径——对敌我都是），
// 横跨峡谷的石拱炸塌后，碎石会堵住峡谷；营地的火药桶和木哨塔一点就着。
import type { LevelBuilder } from '../builder';
import type { LevelSpec } from '../types';

const W = 34, D = 24;

export const canyon: LevelSpec = {
  id: 'canyon',
  name: '赤岩峡谷',
  hint: '炸塌石拱堵住峡谷，或者炸穿砂岩墙另开一条路',
  theme: 'canyon',
  size: [W, D],
  seed: 23,
  climate: { ambient: 32, humidity: 0 },
  tools: ['keg', 'boulder', 'ember', 'wall', 'gust'],
  energy: { start: 18, regen: 1.26, max: 45 },
  hpScale: 1.0,
  pause: 14,
  waves: [
    { groups: [{ kind: 'goblin', count: 8, every: 0.9 }] },
    { groups: [{ kind: 'goblin', count: 8, every: 0.8 }, { kind: 'beetle', count: 3, every: 2.5, delay: 4 }] },
    { groups: [{ kind: 'ogre', count: 3, every: 3 }, { kind: 'goblin', count: 10, every: 0.7, delay: 2 }] },
    { groups: [{ kind: 'drummer', count: 2, every: 6 }, { kind: 'goblin', count: 14, every: 0.55, delay: 1 }, { kind: 'beetle', count: 4, every: 2, delay: 6 }] },
    { groups: [{ kind: 'ogre', count: 5, every: 2.2 }, { kind: 'beetle', count: 5, every: 1.8, delay: 3 }, { kind: 'goblin', count: 12, every: 0.5, delay: 8 }] },
    { groups: [{ kind: 'drummer', count: 3, every: 4 }, { kind: 'ogre', count: 6, every: 1.6, delay: 2 }, { kind: 'goblin', count: 18, every: 0.4, delay: 4 }, { kind: 'beetle', count: 6, every: 1.4, delay: 9 }] },
  ],
  build(b: LevelBuilder) {
    const mesa = (x: number, z: number) => {
      // 两道台地带把地图分成北、中、南三条峡谷，中间留几处横向通道
      const band1 = z >= 7 && z <= 9, band2 = z >= 14 && z <= 16;
      const gap1 = (x >= 9 && x <= 10) || (x >= 21 && x <= 22);
      const gap2 = (x >= 14 && x <= 15) || (x >= 26 && x <= 27);
      const edgeN = z <= 1 && x > 4, edgeS = z >= D - 2 && x > 3;
      const blob = b.noise(x, z, 0.25, 2, 4) > 0.7 && x > 3 && x < W - 6 && z > 2 && z < D - 3;
      return ((band1 && !gap1) || (band2 && !gap2) || edgeN || edgeS || blob) && x < W - 5;
    };
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        if (mesa(x, z)) {
          const h = 3 + Math.round(b.noise(x, z, 0.2, 2, 9) * 3) * 0.5;
          b.col(x, z, h, null, 'Bedrock', { style: 'mesa' });
          continue;
        }
        const dry = b.noise(x, z, 0.22, 3, 17) > 0.55;
        const plateau = Math.hypot(x - 30, z - 12) < 3.4 || x >= W - 4;
        b.col(x, z, plateau ? 1 : 0, dry && !plateau ? 'DryGrass' : 'Sand');
      }
    }
    // 东端台地的坡道
    for (let z = 9; z <= 15; z++) b.col(W - 6, z, 0.5, 'Sand');
    // 可炸开的薄砂岩墙：封住两处横向通道
    for (const [x0, z0, z1] of [[21, 7, 9], [14, 14, 16]] as const) {
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x0 + 1; x++) b.col(x, z, 2.5, null, 'Sandstone', { style: 'thin' });
    }
    // 石拱：横跨北峡谷和南峡谷
    b.arch(16, 2, 16, 6, 0, 4);
    b.arch(8, 17, 8, 21, 0, 4);
    b.arch(25, 10, 25, 13, 0, 3);
    // 火药桶营地
    for (const [x, z] of [[15.2, 5.2], [15.8, 5.7], [15.1, 6.3], [9.3, 16.9], [9.9, 17.4], [24.2, 13.3], [24.7, 13.6], [12.5, 11.6], [13.1, 11.2]] as const) {
      b.prefab('Barrel', x, 0, z, { hint: 'barrel' });
    }
    for (const [x, z] of [[12, 10.6], [13.2, 10.4]] as const) b.prefab('Crate', x, 0, z, { hint: 'crate' });
    // 木哨塔：四根柱子、一层平台、平台上两只火药桶
    b.mezzanine(18, 11, 19, 12, 0, 2.6);
    b.prefab('Barrel', 18.7, 2.6, 11.7, { hint: 'barrel' });
    // 零星的枯树
    for (const [x, z] of [[4, 3], [6, 12], [3, 20], [19, 19], [27, 4]] as const) b.tree(x, z);
    b.heart(30, 12);
    b.rift(0, 4);
    b.rift(0, 11);
    b.rift(0, 19);
  },
};
