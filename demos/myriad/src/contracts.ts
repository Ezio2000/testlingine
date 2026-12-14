// 关卡与表现共用的纯数据，不携带会话、物理世界、AI 或导航图。
import type { ChapterId, Direction, Discovery, EnemyKind, ToolId } from './catalog';

export const gustWidth = (shape: Direction, distance: number) => shape.halfWidth! + distance * shape.spread!;

export interface Position { x: number; y: number; z: number }

/** 一件布置好的装置：放在哪、朝哪（鼓风机） */
export interface Placement extends Position { tool: ToolId; yaw: number }

export interface Preview { placements: readonly Placement[]; blocked: readonly Placement[] }

export interface Landscape {
  minY: number; maxY: number;
  width: number; depth: number;
  columns: (Column | null)[];
  liquids: LiquidTile[];
  hints: Map<number, string>;
  heart: Position & { point: number; pedestal: number };
  rifts: (Position & { air: boolean })[];
  /** 地形柱和液面占用点区间 [0, terrainEnd)。 */
  terrainEnd: number;
  decor: Decor[];
}

export type CapMaterial = 'Grass' | 'DryGrass' | 'Moss' | 'Sand' | 'Snow' | 'Cobble' | 'Ash' | null;
export type BaseMaterial = 'Bedrock' | 'Sandstone';

interface Cell { x: number; z: number }
export interface Column extends Cell {
  top: number; bottom: number;
  cap: CapMaterial; capPoint: number;
  base: BaseMaterial; basePoint: number;
}

/** level 是液面高度，bed 是用于绘制的河床高度。 */
export interface LiquidTile extends Cell {
  level: number; bed: number;
  kind: 'shallow' | 'deep' | 'lava' | 'ice';
  point: number;
}

export interface Decor extends Position { kind: string; scale?: number; rot?: number; color?: number }

export interface Chapter {
  id: ChapterId;
  name: string;
  hint: string;
  tools: readonly ToolId[];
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

type SpatialEvent = Position & (
  | { type: 'split' | 'fuse' | 'roll' | 'ignite' | 'freeze' | 'lightning' }
  | { type: 'spawn' | 'devoured'; kind: EnemyKind }
  | { type: 'kill'; kind: EnemyKind; reward: number }
  | { type: 'removed'; point: number; material: string; burned: boolean }
  | { type: 'splash'; lava: boolean }
  | { type: 'explosion'; radius: number; big: boolean }
  | { type: 'arc'; targets: [number, number, number][] }
  | { type: 'gust'; radius: number; dx: number; dz: number }
  | { type: 'launch'; dx: number; dz: number }
  | { type: 'pull'; radius: number }
  | { type: 'beacon'; tx: number; ty: number; tz: number }
  | { type: 'shot'; tool: ToolId; tx: number; ty: number; tz: number }
);

export type GameEvent = SpatialEvent
  | { type: 'heartHit'; damage: number; hp: number }
  | { type: 'wave'; index: number; total: number }
  | { type: 'discovery'; key: Discovery }
  | { type: 'end'; won: boolean };
