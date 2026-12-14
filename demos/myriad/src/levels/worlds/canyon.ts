// 第二章 · 赤岩峡谷：三条峡谷穿过台地。薄砂岩墙能被火药炸开（新的捷径——对敌我都是），
// 横跨峡谷的石拱炸塌后，碎石会堵住峡谷；营地的火药桶和木哨塔一点就着。
import type { LevelBuilder } from '../builder';

export function canyon(b: LevelBuilder): void {
  const { width: W, depth: D } = b;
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
        b.col(x, z, h, null, 'Bedrock');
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
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x0 + 1; x++) b.col(x, z, 2.5, null, 'Sandstone');
  }
}
