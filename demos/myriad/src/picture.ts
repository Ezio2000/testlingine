import type { PartSource, PointUpdates } from '@ningine/renderer-three';
import type { EnemyKind, ToolId } from './catalog';
import type { Landscape, Panel, Placement } from './contracts';

type ReadonlyData<T> = T extends Map<infer K, infer V> ? ReadonlyMap<K, V> : { readonly [P in keyof T]: ReadonlyData<T[P]> };
export type Scenery = ReadonlyData<Landscape>;
export interface StandIn { kind: EnemyKind; x: number; y: number; z: number; yaw: number; phase: number; radius: number; fly: boolean }
export interface Picture extends Panel, PartSource {
  readonly level: Scenery;
  readonly tick: number;
  readonly alpha: number;
  readonly version: number;
  readonly pointCount: number;
  readonly pointAlive: ArrayLike<number>;
  readonly burning: ReadonlySet<number>;
  readonly charged: ReadonlySet<number>;
  readonly springs: ReadonlySet<number>;
  readonly placements: readonly Readonly<Placement>[];
  readonly preview: readonly StandIn[];
  changes(): PointUpdates;
  surface(point: number, data: Uint8Array, offset: number): void;
  entityPart?(point: number): { id: string; index: number } | undefined;
  material(point: number): string | null;
  grass(point: number): boolean;
  deep(x: number, z: number): boolean;
  range(tool: ToolId): number;
  routes(): readonly (readonly { x: number; y: number; z: number }[])[];
  feet(draw: (tool: ToolId, x: number, y: number, z: number, size: number) => void): void;
  aims(draw: (head: number, yaw: number, target: number) => void): void;
  actors(draw: (kind: EnemyKind, point: number, object: number, gait: 'hop' | 'roll' | 'fly', yaw: number,
    vy: number, phase: number, radius: number, hit: number, hp: number, hpMax: number) => void): void;
}
