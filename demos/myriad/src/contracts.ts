// 关卡与表现共用的纯数据，不携带会话、物理世界、AI 或导航图。
import type { BadgeId, ChapterId, Discovery, EnemyKind, ToolId } from './catalog';

/** 一件布置好的装置：放在哪、朝哪（鼓风机） */
export interface Placement { tool: ToolId; x: number; y: number; z: number; yaw: number }

export interface Preview { placements: readonly Placement[]; blocked: readonly Placement[] }

export interface Landscape {
  minY: number; maxY: number;
  width: number; depth: number;
  columns: (Column | null)[];
  liquids: LiquidTile[];
  hints: Map<number, string>;
  heart: { x: number; y: number; z: number; point: number; pedestal: number };
  rifts: { x: number; y: number; z: number; air: boolean }[];
  /** 地形柱和液面占用点区间 [0, terrainEnd)。 */
  terrainEnd: number;
  decor: Decor[];
}

export type CapMaterial = 'Grass' | 'DryGrass' | 'Moss' | 'Sand' | 'Snow' | 'Cobble' | 'Ash' | null;
export type BaseMaterial = 'Bedrock' | 'Sandstone';

export interface Column {
  x: number; z: number;
  bottom: number;
  top: number;
  cap: CapMaterial;
  base: BaseMaterial;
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

/** 纯装饰（不进模拟）：远景岩柱、云、灯光等，由主题渲染。 */
export interface Decor {
  kind: string;
  x: number; y: number; z: number;
  scale?: number;
  rot?: number;
  color?: number;
}

export interface Chapter {
  id: ChapterId;
  name: string;
  hint: string;
  tools: readonly ToolId[];
  badge(tool: ToolId): BadgeId;
  waves: number;
}

export interface Panel {
  readonly chapter: Chapter;
  readonly planning: boolean;
  readonly replay: boolean;
  readonly health: number;
  readonly waveIndex: number;
  remaining(tool: ToolId): number;
}

// 闪光比较相邻规律步，血条比较相邻显示帧。二者共用同一个可见伤害阈值。
export const visibleDamage = (before: number, after: number) => after < before - 0.5;

export type GameEvent =
  | { type: 'explosion'; x: number; y: number; z: number; radius: number; big: boolean }
  | { type: 'kill'; x: number; y: number; z: number; kind: EnemyKind; reward: number }
  | { type: 'devoured'; x: number; y: number; z: number; kind: EnemyKind }
  | { type: 'heartHit'; damage: number; hp: number }
  | { type: 'removed'; point: number; material: string; x: number; y: number; z: number; burned: boolean }
  | { type: 'split'; x: number; y: number; z: number }
  | { type: 'splash'; x: number; y: number; z: number; lava: boolean }
  | { type: 'spawn'; kind: EnemyKind; x: number; y: number; z: number }
  | { type: 'fuse'; x: number; y: number; z: number }
  | { type: 'roll'; x: number; y: number; z: number }
  | { type: 'beacon'; x: number; y: number; z: number; tx: number; ty: number; tz: number }
  | { type: 'arc'; x: number; y: number; z: number; targets: [number, number, number][] }
  | { type: 'ignite'; x: number; y: number; z: number }
  | { type: 'freeze'; x: number; y: number; z: number }
  | { type: 'gust'; x: number; y: number; z: number; radius: number; dx: number; dz: number }
  | { type: 'shot'; tool: ToolId; x: number; y: number; z: number; tx: number; ty: number; tz: number }
  | { type: 'launch'; x: number; y: number; z: number; dx: number; dz: number }
  | { type: 'pull'; x: number; y: number; z: number; radius: number }
  | { type: 'lightning'; x: number; y: number; z: number }
  | { type: 'wave'; index: number; total: number }
  | { type: 'discovery'; key: Discovery }
  | { type: 'end'; won: boolean };
