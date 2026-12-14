// 回放：从初始状态开始，按命令日志把一局模拟原样重跑一遍。
//
// 调用方负责准备“初始状态”：新建 sim、加载同一个场景、按同样的顺序注册同样的规律。
// 之后的一切由日志决定。因为 sim 是确定的，回放每一步的状态都和原始运行逐位相同。
//
// 日志头部记着原始运行的场景名、初始状态哈希、模拟内容指纹和 Rapier 版本。任何一项和当前的 sim 不一致，
// 回放出来的就不是同一局，所以直接报错，一步都不走。

import type { CommandLog } from './commands';
import { physicsVersion } from './physics';
import type { Sim } from './world';
import { enqueueCommand, stepSim } from './world';

/**
 * 回放到第 steps 步。每走完一步调用一次 onStep（用来取哈希等）。
 * sim 必须还没开始（tick 为 0），日志里的命令必须按执行顺序排列。
 */
export function replay(sim: Sim, log: CommandLog, steps: number, onStep?: (sim: Sim) => void): void {
  if (sim.tick !== 0) throw new Error('replay：sim 必须处于初始状态（tick 为 0）');
  if (log.contentHash !== sim.commandLog.contentHash) throw new Error('replay：模拟定义或执行版本不一致');
  const scene = sim.commandLog.scene;
  if (log.scene !== scene) {
    throw new Error(`replay：场景不一致，日志是 "${log.scene}"，当前 sim 是 "${scene}"`);
  }
  const rapier = physicsVersion();
  if (log.rapier !== rapier) {
    throw new Error(`replay：Rapier 版本不一致，日志是 ${log.rapier}，当前是 ${rapier}`);
  }
  const sceneHash = sim.commandLog.sceneHash;
  if (log.sceneHash !== sceneHash) {
    throw new Error(`replay：场景内容不一致，日志是 ${log.sceneHash}，当前是 ${sceneHash}`);
  }

  let next = 0;
  while (sim.tick < steps) {
    next = enqueueReplayStep(sim, log, next);
    stepSim(sim);
    onStep?.(sim);
  }
}

/** 通过 replay(sim, log, 0) 校验初始状态后，按原顺序投递当前 tick 的命令。 */
export function enqueueReplayStep(sim: Sim, log: CommandLog, next: number): number {
  const commands = log.commands;
  while (next < commands.length && commands[next]!.tick === sim.tick) {
    enqueueCommand(sim, commands[next++]!.command);
  }
  if (next < commands.length && commands[next]!.tick < sim.tick) {
    throw new Error(`replay：日志没有按步数排好（第 ${next} 条）`);
  }
  return next;
}
