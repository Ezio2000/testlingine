// 第六章 · 熔炉：两条熔岩河切开玄武岩台地，只有烧得发烫的铁桥能过。
// 霜晶能把熔岩冻成硬壳——一条新路，敌人也会走。火山口不时喷出熔岩弹。
import type { LevelBuilder } from '../builder';
import type { LevelSpec } from '../types';

const W = 34, D = 24;

export const forge: LevelSpec = {
  id: 'forge',
  name: '熔炉',
  hint: '把敌人吹进熔岩；霜晶会让熔岩凝固成路',
  theme: 'forge',
  size: [W, D],
  seed: 67,
  climate: { ambient: 42, humidity: 0 },
  tools: ['frost', 'gust', 'keg', 'boulder', 'tesla'],
  energy: { start: 22, regen: 1.38, max: 50 },
  hpScale: 1.25,
  pause: 15,
  hazards: [{ kind: 'lavabomb', every: 15, start: 40 }],
  waves: [
    { groups: [{ kind: 'beetle', count: 6, every: 1.6 }] },
    { groups: [{ kind: 'imp', count: 8, every: 1 }, { kind: 'goblin', count: 8, every: 0.7, delay: 3 }] },
    { groups: [{ kind: 'golem', count: 2, every: 5 }, { kind: 'beetle', count: 6, every: 1.4, delay: 2 }] },
    { groups: [{ kind: 'ogre', count: 4, every: 2 }, { kind: 'imp', count: 10, every: 0.7, delay: 3 }] },
    { groups: [{ kind: 'golem', count: 3, every: 4 }, { kind: 'beetle', count: 8, every: 1.1, delay: 1 }, { kind: 'goblin', count: 12, every: 0.5, delay: 6 }] },
    { groups: [{ kind: 'golem', count: 4, every: 3 }, { kind: 'ogre', count: 6, every: 1.5, delay: 2 }, { kind: 'imp', count: 12, every: 0.6, delay: 5 }, { kind: 'beetle', count: 8, every: 1, delay: 9 }] },
  ],
  build(b: LevelBuilder) {
    const river = (x: number, z: number, c: number) => Math.abs(x + 0.5 - (c + Math.sin(z * 0.45) * 1.6)) < 1.25;
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        if (river(x, z, 11) || river(x, z, 22)) { b.liquid(x, z, 'lava', 0.3, -0.6); continue; }
        const n = b.noise(x, z, 0.18, 3);
        let h = 0.75 + Math.round((n - 0.45) * 4) * 0.25;
        if (Math.hypot(x - 30, z - 12) < 3.2) h = 1.5;
        if (z <= 1 || z >= D - 2) h += 1.25;
        b.col(x, z, Math.max(0.5, h), 'Ash', 'Bedrock');
      }
    }
    // 熔岩池
    for (let z = 4; z <= 6; z++) for (let x = 16; x <= 17; x++) b.liquid(x, z, 'lava', 0.3, -0.6);
    // 铁桥：横跨两条熔岩河
    const bridgeAt = (z: number, c: number) => {
      let x0 = -1, x1 = -1;
      for (let x = 0; x < W; x++) if (river(x, z, c)) { if (x0 < 0) x0 = x; x1 = x; }
      if (x0 < 0) return;
      const left = b.column(x0 - 1, z), right = b.column(x1 + 1, z);
      const h = Math.max(left?.top ?? 0.75, right?.top ?? 0.75);
      for (const x of [x0 - 1, x1 + 1]) b.col(x, z, h, 'Cobble', 'Bedrock');
      b.bridge(x0 - 1, z, x1 + 1, z, h + 0.16, { material: 'Metal' });
    };
    bridgeAt(5, 11); bridgeAt(17, 11); bridgeAt(8, 22); bridgeAt(15, 22);
    // 火山口（熔岩弹从这里喷出）
    b.deco('vent', 16.5, 1.2, 5.5);
    b.deco('vent', 25.5, 2.5, 22.5);
    // 锻造区：金属机器与火药
    for (const [x, z] of [[5, 4], [6, 4], [5, 19], [26, 4], [27, 5]] as const) {
      const c = b.column(x, z)!;
      b.box('Metal', x + 0.5, c.top + 0.6, z + 0.5, 0.45, 0.6, 0.45, { hint: 'ruin', block: true });
    }
    for (const [x, z] of [[7.3, 9.4], [7.8, 10.1], [18.4, 12.2], [18.9, 12.8], [28.2, 7.3]] as const) {
      const c = b.column(Math.floor(x), Math.floor(z))!;
      b.prefab('Barrel', x, c.top, z, { hint: 'barrel' });
    }
    b.heart(30, 12);
    b.rift(0, 6);
    b.rift(0, 17);
  },
};
