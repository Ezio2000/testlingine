import type { ObjectDesc, SceneData } from '@ningine/core';
import type { ThemeName } from './themes';

export type ToolId = 'boulder' | 'ember' | 'frost' | 'tesla' | 'keg' | 'wall' | 'water' | 'bramble' | 'gust' | 'meteor'
  | 'ballista' | 'mortar' | 'flamer' | 'pad' | 'well';
/** 下标写入敌人生成日志。增加种类时只在末尾追加，保留旧回放的编号。 */
export const ENEMY_KINDS = ['slime', 'goblin', 'ogre', 'beetle', 'bat', 'imp', 'wisp', 'drummer', 'golem', 'wyvern', 'titan'] as const;
export type EnemyKind = typeof ENEMY_KINDS[number];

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
export interface Wave { groups: WaveGroup[] }

export interface Climate { ambient: number; humidity: number }

/** 环境灾害：周期性地生成物体（火山弹、流星雨）。 */
export interface Hazard {
  kind: 'lavabomb' | 'starfall' | 'lightning';
  every: number;
  /** 首次出现（秒） */
  start: number;
}

export interface LevelSpec {
  id: string;
  /** 章节名，如“翠谷” */
  name: string;
  /** 一句话提示（可选，片刻后淡出） */
  hint: string;
  theme: ThemeName;
  /** 地图宽（x）与深（z），单位是格 */
  size: [number, number];
  seed: number;
  climate: Climate;
  /** 这一章能用的装置和数量（石垒按块计） */
  kit: Partial<Record<ToolId, number>>;
  hpScale: number;
  waves: Wave[];
  /** 两波之间的间歇（秒） */
  pause: number;
  /** 开战后第一波出现前的时间（秒），默认 3 */
  lead?: number;
  /** 敌潮规模：每组的数量乘以它，出兵间隔相应缩短（默认 1） */
  swarm?: number;
  hazards?: Hazard[];
  camera?: { yaw?: number; pitch?: number; zoom?: number };
  build(b: import('./builder').LevelBuilder): void;
}

export type CapMaterial = 'Grass' | 'DryGrass' | 'Moss' | 'Sand' | 'Snow' | 'Cobble' | 'Ash' | null;
export type BaseMaterial = 'Bedrock' | 'Sandstone';

export interface Column {
  x: number; z: number;
  bottom: number;
  top: number;
  cap: CapMaterial;
  base: BaseMaterial;
  /** 渲染风格提示（同一材料在不同主题下的变体），如 'cliff'、'path' */
  style?: string;
  capPoint: number;
  basePoint: number;
}

export interface LiquidTile {
  x: number; z: number;
  /** 液面高度 */
  level: number;
  /** 水底/河床高度（仅用于绘制） */
  bed: number;
  kind: 'shallow' | 'deep' | 'lava' | 'ice';
  point: number;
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

export interface Blocker { minX: number; maxX: number; minZ: number; maxZ: number; top: number; bottom: number }

export interface BuiltLevel {
  spec: LevelSpec;
  scene: SceneData;
  width: number;
  depth: number;
  columns: (Column | null)[];
  liquids: LiquidTile[];
  surfaces: Surface[];
  blockers: Blocker[];
  /** 点编号 → 渲染外观提示 */
  hints: Map<number, string>;
  heart: { x: number; y: number; z: number; point: number; pedestal: number };
  rifts: { x: number; y: number; z: number; air: boolean }[];
  killY: number;
  /** 关卡出生的物体总数（之后的物体都由命令生成） */
  objectCount: number;
  pointCount: number;
  decor: Decor[];
}

/** 纯装饰（不进模拟）：远景岩柱、云、灯光等，由主题渲染。 */
export interface Decor {
  kind: string;
  x: number; y: number; z: number;
  scale?: number;
  rot?: number;
  color?: number;
}

export type { ObjectDesc };
