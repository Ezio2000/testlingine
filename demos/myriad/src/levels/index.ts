import type { Defs } from '../core/defs';
import { LevelBuilder } from './builder';
import type { BuiltLevel, LevelSpec } from './types';
import chapters from '../content/chapters.json';
import { worlds } from './worlds';

/** 章节、工具栏均按内容文件中的声明顺序排列。 */
export const LEVELS = Object.entries(chapters).map(([id, spec]) => ({ id, ...spec }) as LevelSpec);

export function buildLevel(defs: Defs, spec: LevelSpec): BuiltLevel {
  const b = new LevelBuilder(defs, spec, spec.size[0], spec.size[1]);
  worlds[spec.id](b);
  return b.finish();
}
