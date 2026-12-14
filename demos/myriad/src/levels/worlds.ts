import type { ChapterId } from '../catalog';
import type { LevelBuilder } from './builder';

type Terrain = (b: LevelBuilder) => void;

// 山脊、湖岸和植被仍由关卡种子决定。固定的台阶、桥面和地标见 layouts.json。
export const worlds: Record<ChapterId, Terrain> = {
  vale(b) {
    b.grid((x, z) => {
      if (x >= 14 && x <= 16) {
        const ford = z === 18 || z === 19;
        return b.liquid(x, z, ford ? 'shallow' : 'deep', 0.25, ford ? -0.1 : -0.9);
      }
      const n = b.noise(x, z, 0.13);
      const west = Math.max(0.25, 0.5 + Math.round((n - 0.45) * 4) * 0.25);
      const h = x < 13 ? west : 0.5 + Math.min(1.75, Math.max(0, (x - 17) * 0.22 + (n - 0.5) * 1.4));
      const top = Math.hypot(x - 27.5, z - 10.5) < 3.2 ? 2 : Math.round(h * 4) * 0.25;
      b.col(x, z, top, x < 12 && b.noise(x, z, 0.2, 2, 5) > 0.52 ? 'DryGrass' : 'Grass');
    });
    b.landmarks();
    b.area(19, 0, b.width - 1, b.depth - 1, (x, z) => {
      if (Math.hypot(x - 27.5, z - 10.5) >= 3.6 && b.noise(x, z, 0.21, 3, 33) > 0.56 && b.rng.chance(0.62)) b.tree(x, z);
    });
  },

  canyon(b) {
    const { width: w, depth: d } = b;
    b.grid((x, z) => {
      const north = z >= 7 && z <= 9 && ![9, 10, 21, 22].includes(x);
      const south = z >= 14 && z <= 16 && ![14, 15, 26, 27].includes(x);
      const rim = (z <= 1 && x > 4) || (z >= d - 2 && x > 3);
      const ridge = x > 3 && x < w - 6 && z > 2 && z < d - 3 && b.noise(x, z, 0.25, 2, 4) > 0.7;
      if (x < w - 5 && (north || south || rim || ridge)) return b.col(x, z, 3 + Math.round(b.noise(x, z, 0.2, 2, 9) * 3) * 0.5, null);
      const plateau = Math.hypot(x - 30, z - 12) < 3.4 || x >= w - 4;
      b.col(x, z, plateau ? 1 : 0, !plateau && b.noise(x, z, 0.22, 3, 17) > 0.55 ? 'DryGrass' : 'Sand');
    });
    b.landmarks();
  },

  frost(b) {
    const near = (x: number, z: number) => Math.hypot(x - 16, z - 23);
    b.grid((x, z) => {
      const dx = (x + 0.5 - 16) / 10.5, dz = (z + 0.5 - 12.5) / 7.2;
      if (dx * dx + dz * dz + (b.noise(x, z, 0.35, 2, 3) - 0.5) * 0.35 < 1) return b.liquid(x, z, 'ice', 0.3);
      const rim = Math.min(x, z, b.width - 1 - x, b.depth - 1 - z) < 2;
      const h = 0.5 + Math.round((b.noise(x, z, 0.16, 3) - 0.4) * 4) * 0.25 + (rim ? 0.75 : 0);
      b.col(x, z, near(x, z) < 3 ? 1.5 : Math.max(0.5, h), 'Snow');
    });
    for (const [cx, cz, r] of [[11, 11, 1.5], [21, 14, 1.8]] as const) {
      b.grid((x, z) => {
        if (Math.hypot(x + 0.5 - cx, z + 0.5 - cz) <= r) b.col(x, z, 0.9, 'Snow', 'Bedrock', { bottom: -2.5 });
      });
      b.tree(cx, cz, 'Pine');
    }
    b.grid((x, z) => {
      const c = b.column(x, z);
      if (c && c.top <= 1.4 && near(x, z) >= 3.5 && b.noise(x, z, 0.3, 2, 21) > 0.6 && b.rng.chance(0.55)) b.tree(x, z, 'Pine');
    });
  },

  swamp(b) {
    b.grid((x, z) => {
      const n = b.noise(x, z, 0.17, 4);
      if (Math.hypot(x - 29, z - 12) < 3.6) b.col(x, z, 1, 'Moss');
      else if (x < 3 || n > 0.58) b.col(x, z, n > 0.68 ? 0.75 : 0.5, 'Moss');
      else if (n < 0.3 && x > 6 && x < b.width - 6) b.liquid(x, z, 'deep', 0.3, -1.4);
      else b.liquid(x, z, 'shallow', 0.3, -0.25);
    });
    for (const [x, z] of [[8, 6], [9, 16], [14, 10], [17, 4], [18, 18], [23, 9], [24, 15], [27, 6], [27, 18]] as const) {
      b.box('Metal', x + 0.5, Math.max(0, b.height(x, z)) + 0.9, z + 0.5, 0.26, 0.9 + (x % 3) * 0.15, 0.26, true);
    }
    for (const [x, z, end] of [[12, 13, 15], [19, 7, 22], [20, 20, 23]] as const) {
      b.box('Metal', (x + end + 1) / 2, 0.35, z + 0.5, (end - x + 1) / 2, 0.14, 0.18);
    }
    b.landmarks();
    b.area(3, 0, b.width - 5, b.depth - 1, (x, z) => { if (b.column(x, z) && b.rng.chance(0.08)) b.tree(x, z); });
  },

  sky(b) {
    for (const [x0, z0, x1, z1, top] of b.layout.islands!) b.area(x0, z0, x1, z1, (x, z) => {
      const dx = Math.min(x - x0, x1 - x), dz = Math.min(z - z0, z1 - z);
      if (dx + dz === 0 || (dx + dz === 1 && b.noise(x, z, 0.5, 2, 5) > 0.5)) return;
      const depth = 1.3 + Math.min(dx, dz) * 1.1 + b.noise(x, z, 0.45, 2, 9) * 1.4;
      b.col(x, z, top, 'Grass', 'Bedrock', { bottom: top - depth });
    });
    b.landmarks();
  },

  forge(b) {
    const halfWidth = 1.25, center = (z: number, c: number) => c + Math.sin(z * 0.45) * 1.6;
    const river = (x: number, z: number, c: number) => Math.abs(x + 0.5 - center(z, c)) < halfWidth;
    b.grid((x, z) => {
      if (river(x, z, 11) || river(x, z, 22)) return b.liquid(x, z, 'lava', 0.3, -0.6);
      const h = Math.hypot(x - 30, z - 12) < 3.2 ? 1.5 : 0.75 + Math.round((b.noise(x, z, 0.18, 3) - 0.45) * 4) * 0.25;
      b.col(x, z, Math.max(0.5, h + (z <= 1 || z >= b.depth - 2 ? 1.25 : 0)), 'Ash');
    });
    b.area(16, 4, 17, 6, (x, z) => b.liquid(x, z, 'lava', 0.3, -0.6));
    for (const [z, c] of [[5, 11], [17, 11], [8, 22], [15, 22]] as const) {
      const axis = center(z, c) - 0.5;
      const a = Math.floor(axis - halfWidth), end = Math.ceil(axis + halfWidth);
      const h = Math.max(b.column(a, z)?.top ?? 0.75, b.column(end, z)?.top ?? 0.75);
      for (const x of [a, end]) b.col(x, z, h, 'Cobble');
      b.bridge(a, z, end, z, h + 0.16, 'Metal');
    }
    b.deco('vent', 16.5, 1.2, 5.5);
    b.deco('vent', 25.5, 2.5, 22.5);
    for (const [x, z] of [[5, 4], [6, 4], [5, 19], [26, 4], [27, 5]] as const) {
      b.box('Metal', x + 0.5, b.height(x, z) + 0.6, z + 0.5, 0.45, 0.6, 0.45, true);
    }
  },

  citadel(b) {
    b.grid((x, z) => {
      const edge = Math.min(x, z), tier = edge >= 22 ? 3 : edge >= 15 ? 2 : edge >= 8 ? 1 : 0;
      const garden = b.noise(x, z, 0.3, 2, 13) > 0.6;
      b.col(x, z, 0.5 + tier * 1.5, garden === (tier === 0) ? 'Cobble' : 'Grass');
    });
    b.landmarks();
  },

  caverns(b) {
    const hall = (x: number, z: number) => Math.hypot(x - 28, z - 13);
    const spans = b.layout.paths!.flatMap(path => path.slice(1).map(([x, z], i) => {
      const [ax, az] = path[i]!;
      return { ax, az, vx: x - ax, vz: z - az };
    }));
    b.grid((x, z) => {
      const width = 1.3 + b.noise(x, z, 0.3, 2, 3) * 0.9;
      const tunnel = spans.some(({ ax, az, vx, vz }) => {
        const wx = x + 0.5 - ax, wz = z + 0.5 - az;
        const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / (vx * vx + vz * vz)));
        return Math.hypot(wx - vx * t, wz - vz * t) < width;
      });
      if (!tunnel && hall(x, z) >= 4) return b.col(x, z, 3.5 + Math.round(b.noise(x, z, 0.25, 2, 19) * 4) * 0.25, null);
      if (x === 15 || x === 16) return b.liquid(x, z, 'deep', 0.3, -1.6);
      const top = hall(x, z) < 4 ? 1 : 0.5;
      if (x === 24 && z >= 10 && z <= 16 && top < 1) return b.col(x, z, 0.75, 'Cobble');
      b.col(x, z, top, b.noise(x, z, 0.35, 2, 7) > 0.55 ? 'Moss' : 'Cobble');
    });
    b.landmarks();
    b.area(1, 1, b.width - 2, b.depth - 2, (x, z) => {
      const c = b.column(x, z);
      if (!c || c.top > 1.2 || hall(x, z) < 2.5) return;
      if (![b.column(x + 1, z), b.column(x - 1, z), b.column(x, z + 1), b.column(x, z - 1)].some(p => p && p.top > 2)) return;
      const r = b.rng.next();
      if (r < 0.15) b.prefab(r < 0.1 ? 'CrystalCluster' : 'SporeCap', x + 0.5, c.top, z + 0.5, r < 0.1 ? b.rng.range(0, 6) : 0);
    });
  },

  sakura(b) {
    b.grid((x, z) => {
      const path = Math.abs(x + 0.5 - (16 + Math.sin(z * 0.35) * 5)) < 1.2;
      b.col(x, z, z < 9 ? 3 : z < 17 ? 1.75 : 0.5, path ? 'Cobble' : b.noise(x, z, 0.3, 2, 3) > 0.62 ? 'Grass' : 'Moss');
    });
    b.landmarks();
    // 保持两片竹林取样顺序，坡面过低时也消耗一次随机数。
    for (const [x0, z0, z1, chance, min] of [[27, 10, 15, 0.45, 1], [25, 18, 24, 0.3, 0]] as const) {
      b.area(x0, z0, 30, z1, (x, z) => {
        const c = b.column(x, z);
        if (b.rng.chance(chance) && c && c.top > min) b.prefab('Bamboo', x + 0.5, c.top, z + 0.5, b.rng.range(0, 6));
      });
    }
  },

  summit(b) {
    const disk = (cx: number, cz: number, r: number, top: number, cap: 'Snow' | 'Cobble') => {
      b.grid((x, z) => {
        const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
        if (d > r + (b.noise(x, z, 0.5, 2, 3) - 0.5) * 0.6) return;
        b.col(x, z, top, cap, 'Bedrock', { bottom: top - 1.2 - (r - d) * 1.3 - b.noise(x, z, 0.5, 2, 9) });
      });
    };
    const isles = Array.from({ length: 6 }, (_, k) => {
      const a = -Math.PI / 2 + k * (Math.PI / 3);
      const site = [18 + Math.cos(a) * 11.5, 15 + Math.sin(a) * 10.5, 1 + k * 0.75] as const;
      disk(site[0], site[1], 3, site[2], 'Snow');
      return site;
    });
    disk(18, 15, 2.6, 5.5, 'Cobble');
    isles.push([18, 15, 5.5]);
    // 仅在空格铺设连接相邻浮岛的石阶，岛面本身保留原来的高度。
    isles.slice(1).forEach(([x1, z1, h1], index) => {
      const [x0, z0, h0] = isles[index]!;
      const n = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0)));
      for (let i = 0; i <= n; i++) {
        const x = Math.floor(x0 + (x1 - x0) * (i / n)), z = Math.floor(z0 + (z1 - z0) * (i / n));
        const h = Math.round((h0 + (h1 - h0) * (i / n)) * 4) / 4;
        for (const [u, v] of [[x, z], [x + 1, z], [x, z + 1]] as const) {
          if (!b.column(u, v)) b.col(u, v, h, 'Cobble', 'Bedrock', { bottom: h - 0.7 });
        }
      }
    });
    b.landmarks();
  },
};
