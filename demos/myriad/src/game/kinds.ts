import type { EntityDefinition } from '@ningine/game';
import type { ActorId, EnemyKind } from '../catalog';
import enemies from '../content/enemies.json';

export interface KindInfo extends EntityDefinition {
  actor: ActorId;
  wings?: string[];
  /** 基础水平速度（米/秒），乘以模拟里 Speed 的生效值 */
  speed: number;
  reward: number;
  /** 单独靠近也会触发火药桶和信标。 */
  large?: boolean;
  /** 巡航高度（飞行） */
  altitude?: number;
  /** 多部位生物的导航半径可大于核心碰撞体。 */
  radius?: number;
}

export const KINDS = enemies as Record<EnemyKind, KindInfo>;
export const gait = (kind: KindInfo) => kind.components?.includes('fly') ? 'fly' : kind.components?.includes('roll') ? 'roll' : 'hop';
