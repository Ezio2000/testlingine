import type { Defs } from '../core/defs';
import { LevelBuilder } from './builder';
import type { BuiltLevel, LevelSpec } from './types';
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

/** 十个世界，按章节顺序 */
export const LEVELS: LevelSpec[] = [vale, canyon, frost, swamp, sky, forge, citadel, caverns, sakura, summit];

export function buildLevel(defs: Defs, spec: LevelSpec): BuiltLevel {
  const b = new LevelBuilder(defs, spec, spec.size[0], spec.size[1]);
  spec.build(b);
  return b.finish();
}
