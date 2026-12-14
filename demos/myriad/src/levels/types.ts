import type { Landscape, LiquidTile } from '../contracts';
export type { BaseMaterial, CapMaterial, Column, Decor, LiquidTile } from '../contracts';
import type { Blocker } from '@ningine/navigation';
import type { ObjectDesc, SceneData } from '@ningine/core';
import type { ChapterId, EnemyKind, ToolId } from '../catalog';
export type { ToolId, EnemyKind } from '../catalog';

export interface WaveGroup {
  kind: EnemyKind;
  count: number;
  /** 两只之间的间隔（秒） */
  every: number;
  /** 出生裂隙下标，省略时轮流使用 */
  rift?: number;
  /** 相对本波开始的延迟（秒） */
  delay?: number;
}

export interface Climate { ambient: number; humidity: number }

/** 环境灾害：周期性地生成物体（火山弹、流星雨）。 */
export interface Hazard {
  kind: 'lavabomb' | 'starfall' | 'lightning';
  every: number;
  /** 首次出现（秒） */
  start: number;
}

export interface LevelSpec {
  id: ChapterId;
  /** 章节名，如“翠谷” */
  name: string;
  /** 一句话提示（可选，片刻后淡出） */
  hint: string;
  /** 地图宽（x）与深（z），单位是格 */
  size: [number, number];
  seed: number;
  climate: Climate;
  /** 这一章能用的装置和数量（石垒按块计） */
  kit: Partial<Record<ToolId, number>>;
  hpScale: number;
  waves: WaveGroup[][];
  /** 两波之间的间歇（秒） */
  pause: number;
  /** 开战后第一波出现前的时间（秒），默认 3 */
  lead?: number;
  /** 敌潮规模：每组的数量乘以它，出兵间隔相应缩短（默认 1） */
  swarm?: number;
  hazards?: Hazard[];
}

/** 可站立的表面：导航节点的来源。support 是托着它的点。 */
export interface Surface {
  x: number; z: number; y: number;
  support: number;
  /** 地形柱的基座：地表被炸掉后，基座仍然能站 */
  base?: number;
  /** 托着它的点是动态的（桥板、浮岛）：位置偏移过大时失效 */
  dynamic: boolean;
  liquid?: LiquidTile['kind'];
}

export type { Blocker };

export interface BuiltLevel extends Landscape {
  spec: LevelSpec;
  scene: SceneData;
  liquidGrid: ReadonlyMap<number, LiquidTile>;
  surfaces: Surface[];
  blockers: Blocker[];
  killY: number;
  /** 之后的物体都由命令生成。 */
  objectCount: number;
}

export type { ObjectDesc };
