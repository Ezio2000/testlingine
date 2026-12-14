import type { SurfaceUniforms } from '@ningine/presets/materials';
import type { Scene, Vector3 } from 'three';
import { FluidLayers, type FluidCell } from '@ningine/presets/terrain';
import type { Theme } from '../levels/themes';
import type { BuiltLevel } from '../levels/types';

export class Liquids extends FluidLayers {
  constructor(level: BuiltLevel, theme: Theme, scene: Scene, shared: SurfaceUniforms, sun: Vector3) {
    const { width, depth, columns } = level;
    super(scene, theme, shared, sun, (x, z) => x >= 0 && z >= 0 && x < width && z < depth && !!columns[z * width + x]);
    const water: FluidCell[] = [], lava: FluidCell[] = [], ice: FluidCell[] = [];
    for (const l of level.liquids) {
      const cell = { x: l.x, z: l.z, y: l.level, depth: l.level - l.bed, point: l.point };
      if (l.kind === 'ice') ice.push(cell);
      else (l.kind === 'lava' ? lava : water).push({ ...cell, y: cell.y - 0.02 });
    }
    this.add('water', water, 2);
    this.add('lava', lava);
    // 冰下保留一层冷水，融化时露出。
    this.add('water', ice.map(c => ({ ...c, y: c.y - 0.22, depth: (c.y - 0.22) - (c.y - 3) })), 1);
    this.add('ice', ice.map(c => ({ ...c, y: c.y + 0.002 })), 3);
  }
}
