// 敌人与装置的参数。模拟里的属性（生命、速度、可燃性……）在 data/ 的材料里；
// 这里只有宿主需要的东西：用哪个预制体、怎么移动、装置怎么摆放。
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
  /** 摆放方式：单点 / 拖动成墙 / 拖动定向 */
  mode: 'place' | 'line' | 'aim';
  /** 作用范围（预览圈半径；鼓风机是风的长度） */
  radius: number;
  /** 占地半径：装置之间的最小间距由它决定 */
  size: number;
  prefab: string;
  hint: string;
}

/** 装置。摆好之后全部自行运作：触发条件写在规律或宿主的装置逻辑里，开战后玩家只需观看。 */
export const TOOLS: Record<ToolId, ToolInfo> = {
  wall: { id: 'wall', name: '石垒', mode: 'line', radius: 0.5, size: 0.48, prefab: 'WallBlock', hint: '拖动筑墙，逼敌人绕路；敌人会砸墙' },
  keg: { id: 'keg', name: '火药桶', mode: 'place', radius: 3, size: 0.4, prefab: 'PowderKeg', hint: '敌人成群或巨物靠近时引爆；火与电也会点燃它' },
  ember: { id: 'ember', name: '火油罐', mode: 'place', radius: 2.2, size: 0.4, prefab: 'FirePot', hint: '任何敌人靠近就破裂起火，草地上会燎原' },
  boulder: { id: 'boulder', name: '滚石', mode: 'place', radius: 4.5, size: 0.62, prefab: 'Roller', hint: '敌人走近就滚出去碾压，坡上会滚得更远' },
  frost: { id: 'frost', name: '霜晶', mode: 'place', radius: 2.4, size: 0.45, prefab: 'FrostCrystal', hint: '持续冻结周围的水与敌人；遇火即化' },
  tesla: { id: 'tesla', name: '雷塔', mode: 'place', radius: 3.2, size: 0.55, prefab: 'TeslaTower', hint: '周期放电，顺着水、金属和湿透的敌人传导' },
  water: { id: 'water', name: '泉眼', mode: 'place', radius: 2.3, size: 0.5, prefab: 'Fountain', hint: '打湿周围一切：防火、导电，火灵沾水即伤' },
  bramble: { id: 'bramble', name: '荆棘', mode: 'place', radius: 1, size: 0.62, prefab: 'Bramble', hint: '刺伤并缠住经过的敌人；极易燃' },
  gust: { id: 'gust', name: '鼓风机', mode: 'aim', radius: 6.5, size: 0.5, prefab: 'Fan', hint: '拖动定向，每隔几秒吹出狂风：吹下悬崖、吹进水里' },
  meteor: { id: 'meteor', name: '星坠信标', mode: 'place', radius: 3.2, size: 0.4, prefab: 'Beacon', hint: '敌群聚集时召来一颗陨星，只能用一次' },
  ballista: { id: 'ballista', name: '弩塔', mode: 'place', radius: 7.5, size: 0.6, prefab: 'Ballista', hint: '连射弩箭，地面空中都能打；箭飞过火堆会变成火箭' },
  mortar: { id: 'mortar', name: '臼炮', mode: 'place', radius: 11, size: 0.68, prefab: 'Mortar', hint: '朝最密的敌群抛射炮弹，炸断木桥、震开冰面' },
  flamer: { id: 'flamer', name: '喷火塔', mode: 'place', radius: 3.8, size: 0.6, prefab: 'Flamer', hint: '近距离喷火，点燃敌人和脚下的草' },
  pad: { id: 'pad', name: '弹射板', mode: 'aim', radius: 4.2, size: 0.6, prefab: 'LaunchPad', hint: '拖动定向：踩上来的敌人被弹飞出去——弹下悬崖、弹进熔岩' },
  well: { id: 'well', name: '引力石', mode: 'place', radius: 5, size: 0.5, prefab: 'Lodestone', hint: '每隔几秒把周围的敌人吸到一起，正好喂给炸药和炮弹' },
};

/** 装置栏的固定顺序 */
export const TOOL_ORDER: ToolId[] = ['wall', 'ballista', 'mortar', 'flamer', 'tesla', 'keg', 'ember', 'boulder', 'frost', 'water', 'bramble', 'gust', 'pad', 'well', 'meteor'];

/** 体型大的敌人：单独靠近也会触发火药桶和信标 */
export const BIG_KINDS = new Set<EnemyKind>(['ogre', 'beetle', 'golem', 'titan', 'drummer']);
