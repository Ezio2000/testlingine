// 第十章 · 星陨之巅：六座浮岛盘旋而上，围着中央的心核尖塔。
// 浮岛之间是悬空的石阶、木桥和压在浮空石上的平台。流星不时落下；最后一波里有泰坦。
import type { LevelBuilder } from '../builder';
import type { LevelSpec } from '../types';

const W = 36, D = 30;
const CX = 18, CZ = 15;

export const summit: LevelSpec = {
  id: 'summit',
  name: '星陨之巅',
  hint: '一切手段都在你手里。泰坦太重了，吹不动——但能把它脚下的路拆掉',
  theme: 'summit',
  size: [W, D],
  seed: 113,
  climate: { ambient: -2, humidity: 0.1 },
  tools: ['boulder', 'ember', 'frost', 'tesla', 'keg', 'wall', 'water', 'bramble', 'gust', 'meteor'],
  energy: { start: 28, regen: 1.56, max: 60 },
  hpScale: 1.25,
  pause: 16,
  hazards: [{ kind: 'starfall', every: 12, start: 40 }],
  waves: [
    { groups: [{ kind: 'goblin', count: 14, every: 0.6 }, { kind: 'wisp', count: 4, every: 1.5, delay: 3 }] },
    { groups: [{ kind: 'golem', count: 3, every: 3 }, { kind: 'bat', count: 10, every: 0.6, delay: 2 }] },
    { groups: [{ kind: 'wyvern', count: 3, every: 3.5 }, { kind: 'imp', count: 8, every: 0.9, delay: 2 }, { kind: 'ogre', count: 4, every: 2, delay: 5 }] },
    { groups: [{ kind: 'drummer', count: 3, every: 3 }, { kind: 'goblin', count: 22, every: 0.35, delay: 1 }, { kind: 'beetle', count: 8, every: 1, delay: 6 }] },
    { groups: [{ kind: 'golem', count: 5, every: 2 }, { kind: 'wisp', count: 8, every: 0.9, delay: 2 }, { kind: 'wyvern', count: 4, every: 2.5, delay: 6 }] },
    { groups: [{ kind: 'ogre', count: 8, every: 1.2 }, { kind: 'imp', count: 12, every: 0.6, delay: 2 }, { kind: 'bat', count: 14, every: 0.45, delay: 6 }] },
    { groups: [{ kind: 'titan', count: 1, every: 1 }, { kind: 'golem', count: 4, every: 3, delay: 4 }, { kind: 'wyvern', count: 4, every: 3, delay: 8 }, { kind: 'goblin', count: 20, every: 0.4, delay: 12 }] },
  ],
  camera: { pitch: 1.02, zoom: 0.88 },
  build(b: LevelBuilder) {
    const disk = (cx: number, cz: number, r: number, top: number, cap: 'Snow' | 'Cobble' = 'Snow') => {
      for (let z = Math.floor(cz - r - 1); z <= Math.ceil(cz + r + 1); z++) for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
        const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
        if (d > r + (b.noise(x, z, 0.5, 2, 3) - 0.5) * 0.6) continue;
        b.col(x, z, top, cap, 'Bedrock', { bottom: top - 1.2 - (r - d) * 1.3 - b.noise(x, z, 0.5, 2, 9) });
      }
    };
    // 六座浮岛，依次升高
    const isles: [number, number, number][] = [];
    for (let k = 0; k < 6; k++) {
      const a = -Math.PI / 2 + k * (Math.PI / 3);
      const x = CX + Math.cos(a) * 11.5, z = CZ + Math.sin(a) * 10.5, top = 1 + k * 0.75;
      isles.push([x, z, top]);
      disk(x, z, 3, top);
    }
    disk(CX, CZ, 2.6, 5.5, 'Cobble');
    /** 悬空石阶：沿直线逐格铺设，高度逐渐变化 */
    const steps = (x0: number, z0: number, h0: number, x1: number, z1: number, h1: number) => {
      const n = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0)));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = Math.floor(x0 + (x1 - x0) * t), z = Math.floor(z0 + (z1 - z0) * t);
        const h = Math.round((h0 + (h1 - h0) * t) * 4) / 4;
        for (const [dx, dz] of [[0, 0], [1, 0], [0, 1]]) {
          const c = b.column(x + dx!, z + dz!);
          if (!c) b.col(x + dx!, z + dz!, h, 'Cobble', 'Bedrock', { bottom: h - 0.7, style: 'step' });
        }
      }
    };
    for (let k = 0; k < 5; k++) {
      const [x0, z0, h0] = isles[k]!, [x1, z1, h1] = isles[k + 1]!;
      steps(x0, z0, h0, x1, z1, h1);
    }
    const [lx, lz, lh] = isles[5]!;
    steps(lx, lz, lh, CX, CZ, 5.5);
    // 捷径：第二座岛到中央——一座木桥加两块浮空平台（拆掉它们，泰坦就得绕远路）
    b.floater(22, 13, 23, 14, 3.5);
    b.floater(20, 13, 21, 14, 4.25);
    for (let x = 24; x <= 25; x++) for (const z of [13, 14]) if (!b.column(x, z)) b.col(x, z, 2.75, 'Cobble', 'Bedrock', { bottom: 2 });
    for (const [x, z] of [[18, 3], [27, 9], [26, 21], [10, 20], [9, 10]] as const) b.tree(x, z);
    for (let i = 0; i < 10; i++) b.deco('cloud', b.rng.range(-10, W + 10), b.rng.range(-12, -8), b.rng.range(-10, D + 10), b.rng.range(2, 3.5));
    for (let i = 0; i < 16; i++) b.deco('rock', b.rng.range(-5, W + 5), b.rng.range(-2, 9), b.rng.range(-5, D + 5), b.rng.range(0.4, 1.3));
    b.heart(CX, CZ);
    const [sx, sz] = isles[0]!;
    b.rift(Math.floor(sx), Math.floor(sz) - 1);
    b.rift(1, 1, true, 7);
    b.rift(34, 28, true, 7);
    b.killY = -9;
  },
};
