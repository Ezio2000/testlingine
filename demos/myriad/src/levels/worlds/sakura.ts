// 第九章 · 樱寺：三层台地的寺院花园。锦鲤池、竹林、石灯笼、两座木塔。
// 狂风推倒石灯笼，火落进苔藓里；木塔的柱子烧断，整座塔一层层塌下来。
import type { LevelBuilder } from '../builder';
import type { LevelSpec } from '../types';

const W = 32, D = 26;

export const sakura: LevelSpec = {
  id: 'sakura',
  name: '樱寺',
  hint: '吹倒石灯笼会点燃苔藓；烧断柱子，木塔就会塌',
  theme: 'sakura',
  size: [W, D],
  seed: 97,
  climate: { ambient: 19, humidity: 0.1 },
  tools: ['gust', 'ember', 'bramble', 'water', 'keg', 'boulder'],
  energy: { start: 22, regen: 1.44, max: 50 },
  hpScale: 1.1,
  pause: 15,
  waves: [
    { groups: [{ kind: 'goblin', count: 12, every: 0.7 }] },
    { groups: [{ kind: 'imp', count: 6, every: 1.2 }, { kind: 'goblin', count: 10, every: 0.6, delay: 2 }] },
    { groups: [{ kind: 'ogre', count: 3, every: 2.4 }, { kind: 'bat', count: 6, every: 0.9, delay: 2 }] },
    { groups: [{ kind: 'drummer', count: 2, every: 3 }, { kind: 'goblin', count: 14, every: 0.5, delay: 1 }, { kind: 'imp', count: 5, every: 1.1, delay: 5 }] },
    { groups: [{ kind: 'ogre', count: 6, every: 1.6 }, { kind: 'imp', count: 10, every: 0.7, delay: 2 }, { kind: 'bat', count: 10, every: 0.6, delay: 6 }] },
    { groups: [{ kind: 'drummer', count: 4, every: 2.5 }, { kind: 'ogre', count: 8, every: 1.3, delay: 1 }, { kind: 'goblin', count: 24, every: 0.3, delay: 4 }, { kind: 'imp', count: 10, every: 0.7, delay: 9 }] },
  ],
  camera: { yaw: 0.55, pitch: 0.96 },
  build(b: LevelBuilder) {
    const level = (z: number) => (z < 9 ? 3 : z < 17 ? 1.75 : 0.5);
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        const path = Math.abs(x + 0.5 - (16 + Math.sin(z * 0.35) * 5)) < 1.2;
        b.col(x, z, level(z), path ? 'Cobble' : b.noise(x, z, 0.3, 2, 3) > 0.62 ? 'Grass' : 'Moss');
      }
    }
    // 台阶：三处，每处两格，每级约 0.4
    for (const x of [5, 6, 15, 16, 26, 27]) {
      b.col(x, 16, 1.3, 'Cobble', 'Bedrock', { style: 'stair' }); b.col(x, 15, 1.75, 'Cobble');
      b.col(x, 17, 0.9, 'Cobble', 'Bedrock', { style: 'stair' });
      b.col(x, 8, 2.6, 'Cobble', 'Bedrock', { style: 'stair' }); b.col(x, 9, 2.2, 'Cobble', 'Bedrock', { style: 'stair' });
    }
    // 锦鲤池与小木桥
    const pond = (cx: number, cz: number, rx: number, rz: number, lvl: number) => {
      for (let z = Math.floor(cz - rz); z <= Math.ceil(cz + rz); z++) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx, dz = (z + 0.5 - cz) / rz;
        if (dx * dx + dz * dz < 1) b.liquid(x, z, 'shallow', lvl, lvl - 0.55);
      }
    };
    pond(9, 21, 4, 2.4, 0.5);
    pond(24, 12, 3.4, 2.2, 1.75);
    b.bridge(9, 18, 9, 23, 0.5 + 0.16);
    b.bridge(21, 12, 27, 12, 1.75 + 0.16);
    // 木塔
    b.pagoda(10, 12, 3);
    b.pagoda(23, 4, 4);
    // 竹林
    for (let z = 10; z <= 15; z++) for (let x = 27; x <= 30; x++) if (b.rng.chance(0.45)) {
      const c = b.column(x, z);
      if (c && c.top > 1) b.prefab('Bamboo', x + 0.5, c.top, z + 0.5, { hint: 'bamboo', rot: b.rng.range(0, 6) });
    }
    for (let z = 18; z <= 24; z++) for (let x = 25; x <= 30; x++) if (b.rng.chance(0.3)) {
      const c = b.column(x, z);
      if (c) b.prefab('Bamboo', x + 0.5, c.top, z + 0.5, { hint: 'bamboo', rot: b.rng.range(0, 6) });
    }
    // 樱花树
    for (const [x, z] of [[3, 3], [7, 5], [12, 2], [28, 2], [2, 11], [17, 11], [3, 19], [14, 24], [20, 20], [21, 6], [30, 7]] as const) b.tree(x, z);
    // 沿路的石灯笼（离树和木塔都有两格以上）
    for (const [x, z] of [[14.5, 5.5], [18.5, 2.5], [14.5, 10.5], [19.5, 14.5], [16.5, 21.5], [22.5, 23.5]] as const) {
      const c = b.column(Math.floor(x), Math.floor(z));
      if (c) b.prefab('Lantern', x, c.top, z, { hint: 'lantern' });
    }
    b.heart(16, 3);
    b.rift(4, 25);
    b.rift(16, 25);
    b.rift(27, 25);
    b.rift(1, 24, true, 4);
  },
};
