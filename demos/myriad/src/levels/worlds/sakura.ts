// 第九章 · 樱寺：三层台地的寺院花园。锦鲤池、竹林、石灯笼、两座木塔。
// 狂风推倒石灯笼，火落进苔藓里；木塔的柱子烧断，整座塔一层层塌下来。
import type { LevelBuilder } from '../builder';

export function sakura(b: LevelBuilder): void {
  const { width: W, depth: D } = b;
  const level = (z: number) => (z < 9 ? 3 : z < 17 ? 1.75 : 0.5);
  for (let z = 0; z < D; z++) {
    for (let x = 0; x < W; x++) {
      const path = Math.abs(x + 0.5 - (16 + Math.sin(z * 0.35) * 5)) < 1.2;
      b.col(x, z, level(z), path ? 'Cobble' : b.noise(x, z, 0.3, 2, 3) > 0.62 ? 'Grass' : 'Moss');
    }
  }
  // 台阶：三处，每处两格，每级约 0.4
  for (const x of [5, 6, 15, 16, 26, 27]) {
    b.col(x, 16, 1.3, 'Cobble', 'Bedrock'); b.col(x, 15, 1.75, 'Cobble');
    b.col(x, 17, 0.9, 'Cobble', 'Bedrock');
    b.col(x, 8, 2.6, 'Cobble', 'Bedrock'); b.col(x, 9, 2.2, 'Cobble', 'Bedrock');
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
  b.landmarks();
  // 两片竹林使用相同的采样顺序。
  for (const [x0,z0,z1,chance,min] of [[27,10,15,0.45,1], [25,18,24,0.3,0]] as const) {
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= 30; x++) if (b.rng.chance(chance)) {
      const c = b.column(x, z);
      if (c && c.top > min) b.prefab('Bamboo', x + 0.5, c.top, z + 0.5, b.rng.range(0, 6));
    }
  }
}
