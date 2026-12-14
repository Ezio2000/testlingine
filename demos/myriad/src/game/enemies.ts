import { type EntityBinding, type Registry } from '@ningine/game';
import { motionData, pursuit, type Mobile } from '@ningine/presets/behaviors';
import type { EnemyKind } from '../catalog';
import type { Session } from './session';
import { KINDS, type KindInfo } from './kinds';

// hp 和 pose.speed 是上个规律步的观测值，命令只写模拟属性。
export interface Foe extends Mobile {
  kind: EnemyKind;
  info: KindInfo;
  hp: number;
  hpMax: number;
  hit: number;
}

export type EnemyRegistry = Registry<Session, KindInfo, Foe>;
export const enemies: EnemyRegistry = {
  columns: [motionData], components: pursuit,
  validate({ data, project, root }) {
    for (const wing of data.wings ?? []) project.part(data.prefab, wing);
    const motion = data.components?.filter(c => ['hop', 'roll', 'fly'].includes(c)) ?? [];
    if (motion.length > 1) throw new Error('移动组件冲突 ' + motion.join(', '));
    if (data.radius === undefined && root.shape.kind !== 'sphere') throw new Error('缺少导航半径');
  },
};

export function bindEnemies(s: Session): EntityBinding<Session, KindInfo, Foe> {
  return {
    active: session => session.active,
    identify({ requestId, label, points }) {
      if (s.planning || (requestId !== undefined && requestId >= 0)) return;
      if (label !== undefined || !s.replay || !points?.some(p => s.view.hasTag(p, s.defs.tag.Enemy))) return label;
      // 无标签的历史日志按核心材料识别。
      return Object.keys(KINDS).find(id => {
        const { anchor, root } = s.defs.enemies.get(id), p = points[anchor];
        return p !== undefined && s.view.pointMaterial[p] === root.material;
      });
    },
    create(_, entity) {
      const { point: core, plan: { id, data: info }, instance } = entity;
      const kind = id as EnemyKind, hp = s.driver.attribute(core, 'Health') ?? 1;
      const pose = entity.get(motionData);
      pose.phase = Math.floor(s.rng.next() * 12);
      pose.yaw = s.visualRng.range(-Math.PI, Math.PI);
      const wings = info.wings?.map(name => instance.part(name)) ?? [];
      s.emit({ type: 'spawn', kind, x: pose.x, y: pose.y, z: pose.z });
      return { kind, info, core, pose, radius: s.foeRadius(kind), wings, hp, hpMax: hp, hit: -10 };
    },
  };
}
