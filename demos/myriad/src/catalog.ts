import type { ActionSpec } from '@ningine/presets/behaviors';
import type badges from './content/badges.json';
import tools from './content/tools.json';
import type actors from './content/actors.json';
import type enemies from './content/enemies.json';
import type discoveries from './content/discoveries.json';
import type chapters from './content/chapters.json';

export type Discovery = keyof typeof discoveries;
export type ChapterId = keyof typeof chapters;
export type ActorId = keyof typeof actors.actors;
export type EnemyKind = keyof typeof enemies;
export type ToolId = keyof typeof tools;

export type BadgeId = keyof typeof badges;
export interface ToolInfo extends ActionSpec {
  badge: BadgeId;
  search?: { order: number; start: number; end: number; offset: number; max: number; grass?: boolean; guardAir?: boolean };
  spring?: string;
  turns?: boolean;
  overlap?: number;
  projectile?: string;
  /** 摆放方式：单点 / 拖动成墙 / 拖动定向 */
  mode: 'place' | 'line' | 'aim';
  /** 范围规律引用。纯视觉提示可单独指定半径，其他装置读取 TriggerRadius。 */
  effect?: string;
  radius?: number;
  /** 占地半径：装置之间的最小间距由它决定 */
  size: number;
  halfWidth?: number;
  spread?: number;
}

export const TOOLS = tools as Record<ToolId, ToolInfo>;
export const TOOL_ORDER = Object.keys(TOOLS) as ToolId[];

/** 扇形的水平截面。预览与实际受力范围共用。 */
export const gustWidth = (tool: ToolInfo, distance: number) => tool.halfWidth! + distance * tool.spread!;
