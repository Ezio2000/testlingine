import type { SceneData } from '@ningine/core';
import type { Blocker } from '@ningine/navigation';
import type { EnemyKind, ToolId } from '../catalog';
import type { Chapter, Landscape, LiquidTile, Placement, Position } from '../contracts';
import type { Overrides } from '../core/defs';

/** 时间用秒。省略 rift 时在适合当前步态的裂隙之间轮换。 */
export interface WaveGroup { kind: EnemyKind; count: number; every: number; rift?: number; delay?: number }
type Hazard = { kind: 'lavabomb' | 'starfall' | 'lightning'; every: number; start: number };

export interface LevelSpec extends Pick<Chapter, 'id' | 'name' | 'hint'> {
  size: [number, number];
  seed: number;
  climate: NonNullable<Overrides['climate']>;
  kit: Partial<Record<ToolId, number>>;
  plan: Placement[];
  hpScale: number;
  waves: WaveGroup[][];
  pause: number;
  lead?: number;
  /** 同时缩放敌人数量和出兵频率。 */
  swarm?: number;
  hazards?: Hazard[];
}

/** 支撑点移除后可退到基座。动态物体偏离原位时表面失效。 */
export interface Surface extends Position {
  support: number;
  base?: number;
  dynamic: boolean;
  liquid?: LiquidTile['kind'];
}

export interface BuiltLevel extends Landscape {
  spec: LevelSpec;
  scene: SceneData;
  liquidGrid: ReadonlyMap<number, LiquidTile>;
  surfaces: Surface[];
  blockers: Blocker[];
  killY: number;
}
