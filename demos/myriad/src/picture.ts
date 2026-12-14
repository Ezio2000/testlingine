import type { PartSource, PointUpdates } from '@ningine/renderer-three';
import type { ActorId, EnemyKind, ToolId } from './catalog';
import type { Landscape, Panel, Placement } from './contracts';

type ReadonlyData<T> = T extends Map<infer K, infer V> ? ReadonlyMap<K, V> : { readonly [P in keyof T]: ReadonlyData<T[P]> };
export type Scenery = ReadonlyData<Landscape>;
export interface StandIn { kind: ActorId; x: number; y: number; z: number; yaw: number; phase: number; radius: number; fly: boolean }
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
  material(point: number): string | null;
  grass(point: number): boolean;
  deep(x: number, z: number): boolean;
  outline(tool: ToolId): readonly { material: string; position: readonly [number, number, number]; size: [number, number, number]; round: boolean }[];
  range(tool: ToolId): number;
  actor(kind: EnemyKind): ActorId;
  mode(tool: ToolId): 'place' | 'line' | 'aim';
  readonly guides: readonly ToolId[];
  gustWidth(tool: ToolId, distance: number): number;
  routes(): readonly (readonly { x: number; y: number; z: number }[])[];
  feet(draw: (tool: ToolId, x: number, y: number, z: number, size: number) => void): void;
  aims(draw: (head: number, yaw: number, target: number) => void): void;
  actors(draw: (kind: ActorId, point: number, object: number, gait: 'hop' | 'roll' | 'fly', yaw: number,
    vy: number, phase: number, radius: number, hit: number, hp: number, hpMax: number) => void): void;
}
