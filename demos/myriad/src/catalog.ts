import type { ActionSpec } from '@ningine/presets/behaviors';
import tools from '../dist/catalog/logic/tools.json';
import type enemies from '../dist/catalog/logic/enemies.json';
import type discoveries from './content/discoveries.json';
import type chapters from './content/chapters.json';

export type Discovery = keyof typeof discoveries;
export type ChapterId = keyof typeof chapters;
export type EnemyKind = keyof typeof enemies;
export type ToolId = keyof typeof tools;

export interface ToolInfo extends ActionSpec {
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
