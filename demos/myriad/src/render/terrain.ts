import type { Scene } from 'three';
import { ColumnTerrain, type TerrainCell, type TerrainUniforms } from '@ningine/presets/terrain';
import type { TextureSet } from '@ningine/renderer-three';
import type { BuiltLevel } from '../levels/types';
import type { Theme } from '../levels/themes';

// 材料层、地表与河床归关卡定义，网格、倒角、遮蔽及分块重建由渲染器处理。
export class Terrain extends ColumnTerrain {
  constructor(level: BuiltLevel, textures: TextureSet, _theme: Theme, scene: Scene, uniforms: TerrainUniforms) {
    const { width, depth } = level;
    const layer = (name: string) => textures.index.get(name) ?? textures.index.get('Bedrock') ?? 0;
    const cells = level.columns.map<TerrainCell | null>(c => c && ({
      top: c.top, bottom: c.bottom, side: layer(c.base), cap: c.cap ? layer(c.cap) : -1,
      basePoint: c.basePoint, capPoint: c.cap ? c.capPoint : -1,
    }));
    for (const l of level.liquids) {
      const ice = l.kind === 'ice';
      cells[l.z * width + l.x] = {
        top: ice ? l.level - 3.2 : l.bed, bottom: ice ? l.level - 4.5 : Math.min(l.bed - 0.5, -1.5),
        side: layer('Bedrock'), cap: layer('Sand'), basePoint: -1, capPoint: -1, bed: true,
      };
    }
    super(scene, width, depth, cells, uniforms);
  }
}
