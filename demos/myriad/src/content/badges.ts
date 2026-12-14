import type { Direction, ToolId } from '../catalog';
import artwork from '../../dist/catalog/display/badges.json';
import type { Burst } from '../render/fx';

export interface Badge extends Direction {
  name: string; hint: string; tint: string; badge: number; icon: string;
  mode: 'place' | 'line' | 'aim';
  outline: { position: [number, number, number]; size: [number, number, number]; model: string | false; round: boolean }[];
  guide?: ToolId; width?: number; lift?: number; place?: Burst; shot?: 'spark' | 'flame' | 'flash';
}
export const badges = artwork as unknown as Record<ToolId, Badge>;
