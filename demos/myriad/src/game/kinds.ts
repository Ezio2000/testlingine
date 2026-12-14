// 敌人与装置的参数。模拟里的属性（生命、速度、可燃性……）在 data/ 的材料里；
// 这里只有宿主需要的东西：用哪个预制体、怎么移动、装置怎么摆放。
import type { EnemyKind } from '../catalog';
import enemies from '../content/enemies.json';

export type Gait = 'hop' | 'roll' | 'fly';

export interface KindInfo {
  prefab: string;
  gait: Gait;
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
