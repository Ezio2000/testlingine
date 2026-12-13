// 固定步长驱动：每个物理步前让游戏逻辑下命令，步后收集事件；渲染按 alpha 在前后两帧之间插值。
// 被移除的点的位置取自移除发生前的变换快照，供特效使用。
import type { Command, CommandLog, Sim, SimEvent, SimView } from '@ningine/core';
import {
  createSim, destroySim, enqueueCommand, hashState, hashToHex, isRuleStepDue, loadScene,
  PHYSICS_DT, POINT_REMOVED, stepPhysics, stepRules, TRANSFORM_STRIDE, viewOf,
} from '@ningine/core';
import type { CompiledProject, SceneData } from '@ningine/core';

export const STEP = PHYSICS_DT;

export interface RemovedPoint {
  point: number;
  object: number;
  x: number; y: number; z: number;
  phase: 'command' | 'rule';
}

export interface StepHooks {
  /** 物理步之前：读状态、下命令 */
  before?(tick: number): void;
  /** 一个完整的模拟步之后：事件已经整理好 */
  after?(tick: number, events: readonly SimEvent[], removed: readonly RemovedPoint[], ruleStep: boolean): void;
}

export class Driver {
  readonly sim: Sim;
  readonly view: SimView;
  /** 上一步的变换（插值起点） */
  prev = new Float32Array(0);
  private snap = new Float32Array(0);
  private local = new Float32Array(7);
  private removed: RemovedPoint[] = [];
  /** 回放模式：只从日志喂命令 */
  private replayLog?: CommandLog;
  private replayNext = 0;
  readonly replaying: boolean;

  constructor(project: CompiledProject, readonly scene: SceneData, replay?: CommandLog) {
    this.sim = createSim(project.definitions);
    loadScene(this.sim, scene);
    this.view = viewOf(this.sim);
    this.replaying = !!replay;
    if (replay) {
      if (replay.sceneHash !== this.sim.commandLog.sceneHash) throw new Error('回放：场景不一致');
      if (replay.contentHash !== this.sim.commandLog.contentHash) throw new Error('回放：模拟定义不一致');
      this.replayLog = replay;
    }
    this.copy('prev');
  }

  get tick(): number { return this.sim.tick; }
  get log(): CommandLog { return this.sim.commandLog; }
  hash(): string { return hashToHex(hashState(this.sim)); }

  command(command: Command): void {
    if (this.replaying) return;
    enqueueCommand(this.sim, command);
  }

  /** 回放是否已经喂完日志里的全部命令 */
  get replayDone(): boolean {
    return !this.replayLog || this.replayNext >= this.replayLog.commands.length;
  }

  private copy(which: 'prev' | 'snap'): void {
    const t = this.view.transforms;
    let buf = which === 'prev' ? this.prev : this.snap;
    if (buf.length !== t.length) buf = new Float32Array(t.length);
    buf.set(t as Float32Array);
    if (which === 'prev') this.prev = buf; else this.snap = buf;
  }

  step(hooks: StepHooks): void {
    const sim = this.sim;
    if (this.replayLog) {
      const list = this.replayLog.commands;
      while (this.replayNext < list.length && list[this.replayNext]!.tick === sim.tick) {
        enqueueCommand(sim, list[this.replayNext]!.command);
        this.replayNext++;
      }
    } else {
      hooks.before?.(sim.tick);
    }
    this.copy('prev');
    this.removed.length = 0;
    stepPhysics(sim);
    const physicsEvents = sim.events.length;
    this.collect(0, physicsEvents, this.prev, 'command');
    let ruleStep = false;
    if (isRuleStepDue(sim)) {
      ruleStep = true;
      this.copy('snap');
      stepRules(sim);
      this.collect(physicsEvents, sim.events.length, this.snap, 'rule');
    }
    hooks.after?.(sim.tick, sim.events, this.removed, ruleStep);
    sim.events.length = 0;
  }

  /**
   * 规划沙盘用：执行排队的命令，只走一步物理，不跑规律（火不会蔓延、冰不会冻结）。
   * 这样的模拟只用来摆放和预览，开战时会用同一份布置从头新建一局。
   */
  settle(): void {
    if (this.replayLog) return;
    this.copy('prev');
    stepPhysics(this.sim);
    this.sim.events.length = 0;
    this.copy('prev');
  }

  private collect(from: number, to: number, transforms: Float32Array, phase: RemovedPoint['phase']): void {
    const events = this.sim.events;
    const v = this.view;
    for (let i = from; i < to; i++) {
      const e = events[i]!;
      if (e.kind !== POINT_REMOVED) continue;
      const o = e.object * TRANSFORM_STRIDE;
      v.pointLocalTransform(e.point, this.local);
      const [x, y, z] = rotate(transforms, o, this.local[0]!, this.local[1]!, this.local[2]!);
      this.removed.push({ point: e.point, object: e.object, x, y, z, phase });
    }
  }

  destroy(): void {
    destroySim(this.sim);
  }
}

const out: [number, number, number] = [0, 0, 0];
/** 把局部坐标变换到物体的世界坐标（与 core 的 pointWorldPosition 同一公式）。 */
export function rotate(t: ArrayLike<number>, o: number, vx: number, vy: number, vz: number): [number, number, number] {
  const qx = t[o + 3]!, qy = t[o + 4]!, qz = t[o + 5]!, qw = t[o + 6]!;
  const cx = qy * vz - qz * vy, cy = qz * vx - qx * vz, cz = qx * vy - qy * vx;
  out[0] = t[o]! + vx + 2 * (qw * cx + qy * cz - qz * cy);
  out[1] = t[o + 1]! + vy + 2 * (qw * cy + qz * cx - qx * cz);
  out[2] = t[o + 2]! + vz + 2 * (qw * cz + qx * cy - qy * cx);
  return out;
}

export { isRuleStepDue };
