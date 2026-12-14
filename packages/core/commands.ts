// 输入命令：外部（玩家、game 层）影响 sim 的唯一入口。
// 命令先进队列，在下一个物理步开头按入队顺序执行。
//
// 每条执行过的命令都会连同步数记进命令日志。日志加上初始场景和同样的规律，
// 就足以把整局模拟原样重放出来（见 replay.ts）。

import type { ObjectDesc, Vec3 } from './sceneTypes';

export interface ImpulseCommand {
  readonly type: 'impulse';
  /** 物体编号 */
  readonly object: number;
  /** 冲量 */
  readonly ix: number;
  readonly iy: number;
  readonly iz: number;
  /** 作用点（世界坐标） */
  readonly px: number;
  readonly py: number;
  readonly pz: number;
}

/**
 * 生成一个物体（若干点 + 连接表，见 sceneTypes.ts）。
 * 它的编号是执行时的“下一个编号”，编号从不回收。
 */
export interface SpawnCommand {
  readonly type: 'spawn';
  readonly requestId?: number;
  /** 可选的宿主标记，原样随生成回执返回并保存在命令日志中。 */
  readonly label?: string;
  /** 刚体初始世界线速度，固定物体忽略。 */
  readonly velocity?: Vec3;
  readonly desc: ObjectDesc;
}

/** 移除一个物体，等同于移除它的所有点。物体不存在或已被移除时什么也不做。 */
export interface RemoveCommand {
  readonly type: 'remove';
  /** 物体编号 */
  readonly object: number;
}

export interface SetAttributeCommand {
  readonly type: 'setAttribute';
  readonly point: number;
  readonly attribute: number;
  readonly value: number;
}

export type Command = SetAttributeCommand | ImpulseCommand | SpawnCommand | RemoveCommand;

export type CommandQueue = Command[];

export function createCommandQueue(): CommandQueue {
  return [];
}

/** 日志里的一条：在第 tick 个物理步开头（已经走完 tick 步之后）执行了 command。 */
export interface LoggedCommand {
  readonly tick: number;
  readonly command: Command;
}

/**
 * 命令日志。全是普通数据，可以直接 JSON 序列化。
 * 头部记下这局是在什么条件下跑的；回放时条件不一致就不能回放（见 replay.ts）。
 */
export interface CommandLog {
  /** 初始场景的名字 */
  readonly scene: string;
  /** 场景加载完成时的模拟状态哈希（8 位十六进制）。未加载时为空串。 */
  readonly sceneHash: string;
  readonly contentHash: string;
  /** Rapier 的版本号。版本不同，物理结果就可能不同。 */
  readonly rapier: string;
  /** 执行过的命令，按执行顺序排列 */
  readonly commands: LoggedCommand[];
}
