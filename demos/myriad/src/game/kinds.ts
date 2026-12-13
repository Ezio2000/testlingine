// 敌人与工具的参数。模拟里的属性（生命、速度、可燃性……）在 data/ 的材料里；
// 这里只有宿主控制所需的东西：用哪个预制体、怎么移动、击杀奖励。
import type { EnemyKind, ToolId } from '../levels/types';

export type Gait = 'hop' | 'roll' | 'fly';

export interface KindInfo {
  prefab: string;
  core: string;
  gait: Gait;
  /** 基础水平速度（米/秒），乘以模拟里 Speed 的生效值 */
  speed: number;
  /** 跳跃高度与间隔 */
  hop: number;
  interval: number;
  reward: number;
  /** 巡航高度（飞行） */
  altitude?: number;
  radius: number;
}

export const KINDS: Record<EnemyKind, KindInfo> = {
  slime: { prefab: 'Slime', core: 'SlimeGel', gait: 'hop', speed: 1.7, hop: 0.45, interval: 0.42, reward: 1.5, radius: 0.32 },
  goblin: { prefab: 'Goblin', core: 'GoblinHide', gait: 'hop', speed: 2.1, hop: 0.32, interval: 0.3, reward: 2.25, radius: 0.3 },
  ogre: { prefab: 'Ogre', core: 'OgreHide', gait: 'hop', speed: 1.5, hop: 0.22, interval: 0.55, reward: 6, radius: 0.5 },
  beetle: { prefab: 'Beetle', core: 'BeetleShell', gait: 'roll', speed: 1.9, hop: 0.35, interval: 0.2, reward: 4.5, radius: 0.38 },
  bat: { prefab: 'Bat', core: 'BatWing', gait: 'fly', speed: 2.6, hop: 0, interval: 0.1, reward: 2.25, altitude: 3.2, radius: 0.22 },
  imp: { prefab: 'Imp', core: 'ImpFlame', gait: 'hop', speed: 2.2, hop: 0.38, interval: 0.32, reward: 3, radius: 0.26 },
  wisp: { prefab: 'Wisp', core: 'WispFrost', gait: 'hop', speed: 1.9, hop: 0.25, interval: 0.36, reward: 3, radius: 0.26 },
  drummer: { prefab: 'Drummer', core: 'DrummerHide', gait: 'hop', speed: 1.6, hop: 0.3, interval: 0.5, reward: 4.5, radius: 0.34 },
  golem: { prefab: 'Golem', core: 'GolemCore', gait: 'roll', speed: 1.5, hop: 0.4, interval: 0.25, reward: 9, radius: 0.75 },
  wyvern: { prefab: 'Wyvern', core: 'WyvernBody', gait: 'fly', speed: 2.2, hop: 0, interval: 0.1, reward: 9, altitude: 3.8, radius: 0.5 },
  titan: { prefab: 'Titan', core: 'TitanCore', gait: 'roll', speed: 1.2, hop: 0.5, interval: 0.3, reward: 60, radius: 1.6 },
};

export const CORE_KIND = new Map<string, EnemyKind>(Object.entries(KINDS).map(([k, v]) => [v.core, k as EnemyKind]));

export interface ToolInfo {
  id: ToolId;
  name: string;
  cost: number;
  /** 投放方式：落下 / 放置 / 拉线 / 瞬发 */
  mode: 'drop' | 'place' | 'line' | 'instant';
  /** 预览圈半径（作用范围） */
  radius: number;
  hint: string;
}

export const TOOLS: Record<ToolId, ToolInfo> = {
  boulder: { id: 'boulder', name: '巨石', cost: 3, mode: 'drop', radius: 0.6, hint: '从天而降，碾压、滚落、砸碎冰冻的敌人' },
  ember: { id: 'ember', name: '火种', cost: 2, mode: 'drop', radius: 1.3, hint: '点燃草地、木头与敌人，火会蔓延' },
  frost: { id: 'frost', name: '霜晶', cost: 5, mode: 'place', radius: 2.4, hint: '冻结水面与敌人；怕火' },
  tesla: { id: 'tesla', name: '雷塔', cost: 6, mode: 'place', radius: 3.2, hint: '周期放电，经水与金属传导' },
  keg: { id: 'keg', name: '火药', cost: 3, mode: 'place', radius: 3, hint: '敌人靠近即爆，能炸碎木石与冰' },
  wall: { id: 'wall', name: '石垒', cost: 1, mode: 'line', radius: 0.5, hint: '拖动筑墙，改变敌人的路线' },
  water: { id: 'water', name: '水球', cost: 2, mode: 'drop', radius: 2.3, hint: '浇湿一片：灭火、导电、结冰' },
  bramble: { id: 'bramble', name: '荆棘', cost: 3, mode: 'place', radius: 1, hint: '刺伤并缠住敌人，极易燃' },
  gust: { id: 'gust', name: '狂风', cost: 2, mode: 'instant', radius: 3.6, hint: '把一切吹飞：吹下悬崖、吹进水里' },
  meteor: { id: 'meteor', name: '陨星', cost: 14, mode: 'drop', radius: 4.6, hint: '天火坠落，摧毁一切' },
};
