import { type EntityBinding, type Registry } from '@ningine/game';
import { pursuit, type Mobile } from '@ningine/presets/behaviors';
import type { EnemyKind } from '../catalog';
import type { Session } from './session';
import { KINDS, type KindInfo } from './kinds';

export interface Foe extends Mobile {
  kind: EnemyKind;
  info: KindInfo;
  hp: number;
  hpMax: number;
  hit: number;
}

export type EnemyRegistry = Registry<Session, KindInfo, Foe>;
export const enemies: EnemyRegistry = {
  components: pursuit,
  validate({ data, project, anchor }) {
    for (const wing of data.wings ?? []) project.part(data.prefab, wing);
    const motion = data.components?.filter(c => ['hop', 'roll', 'fly'].includes(c)) ?? [];
    if (motion.length > 1 || (!motion.length && !data.controller)) throw new Error('移动组件冲突或缺失');
    if (data.radius === undefined && project.points(data.prefab)[anchor]!.shape.kind !== 'sphere') throw new Error('缺少导航半径');
  },
};

export function bindEnemies(s: Session): EntityBinding<Session, KindInfo, Foe> {
  return {
    active: session => session.state === 'playing' && !session.planning,
    identify({ requestId, label, points }) {
      if (s.planning || (requestId !== undefined && requestId >= 0)) return;
      if (label !== undefined || !s.replay || !points?.some(p => s.view.hasTag(p, s.defs.tag.Enemy))) return label;
      // 无标签的历史日志按核心材料识别。
      return Object.keys(KINDS).find(id => {
        const { anchor, data } = s.defs.enemies.get(id), p = points[anchor];
        return p !== undefined && s.view.pointMaterial[p] === s.defs.points(data.prefab)[anchor]!.material;
      });
    },
    create(_, { id, point: core, data: info, instance, spawn: { object } }) {
      const kind = id as EnemyKind, hp = s.driver.attribute(core, 'Health') ?? 1;
      const o = object * s.view.transformStride, t = s.view.transforms;
      const foe = {
        kind, info, object, core, radius: s.foeRadius(kind), wings: info.wings?.map(name => instance.part(name)) ?? [],
        lastHop: s.tick, phase: Math.floor(s.rng.next() * 12),
        x: t[o]!, y: t[o + 1]!, z: t[o + 2]!, vx: 0, vy: 0, vz: 0,
        yaw: s.visualRng.range(-Math.PI, Math.PI), hp, hpMax: hp, hit: -10, speed: 1,
        node: -1, best: Infinity, bestTick: s.tick,
      };
      s.emit({ type: 'spawn', kind, x: foe.x, y: foe.y, z: foe.z });
      return foe;
    },
  };
}
