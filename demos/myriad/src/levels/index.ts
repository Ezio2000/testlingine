import type { Defs } from '../core/defs';
import { LevelBuilder } from './builder';
import type { BuiltLevel, LevelSpec } from './types';
import type { ChapterId } from '../catalog';
import chapters from '../content/chapters.json';
import { canyon } from './worlds/canyon';
import { caverns } from './worlds/caverns';
import { citadel } from './worlds/citadel';
import { forge } from './worlds/forge';
import { frost } from './worlds/frost';
import { sakura } from './worlds/sakura';
import { sky } from './worlds/sky';
import { summit } from './worlds/summit';
import { swamp } from './worlds/swamp';
import { vale } from './worlds/vale';

const worlds: Record<ChapterId, (b: LevelBuilder) => void> = { vale, canyon, frost, swamp, sky, forge, citadel, caverns, sakura, summit };
/** 章节、工具栏均按内容文件中的声明顺序排列。 */
export const LEVELS = Object.entries(chapters).map(([id, spec]) => ({ id, ...spec }) as LevelSpec);

export function buildLevel(defs: Defs, spec: LevelSpec): BuiltLevel {
  const b = new LevelBuilder(defs, spec, spec.size[0], spec.size[1]);
  worlds[spec.id](b);
  return b.finish();
}
