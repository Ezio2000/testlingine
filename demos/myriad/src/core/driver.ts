// 宿主保留插值起点和移除前的位置。正常对局和动画回放都由 core 推进完整模拟步。
import {
  clearEvents, createSim, destroySim, enqueueCommand, hashState, hashToHex, isRuleStepDue,
  loadScene, OBJECT_SPLIT, registerRule, replay, stepPhysics, stepSim, viewOf,
  type Command, type CommandLog, type CompiledProject, type ObjectDesc, type Rule,
  type SceneData, type Sim, type SimEvent, type SimView,
} from '@ningine/core';

export interface RemovedPoint {
  point: number;
  object: number;
  x: number; y: number; z: number;
}

export class Driver {
  private readonly sim: Sim;
  readonly view: SimView;
  prev = new Float32Array(0);
  private readonly positions: [number, number, number][] = [];
  // 编号只增不回收。入队的生成先占位，规律拆分再按事件补齐。
  private readonly fixed: boolean[];

  constructor(project: CompiledProject, scene: SceneData, private readonly recording?: CommandLog) {
    this.sim = createSim(project.definitions);
    this.view = viewOf(this.sim);
    try {
      loadScene(this.sim, scene);
      // 让 core 校验完整日志头。动画回放仍需逐步投递命令，以便在两步之间绘制。
      if (recording) replay(this.sim, recording, 0);
      this.fixed = scene.objects.map(desc => !!desc.fixed);
      this.snapshot();
      // 原生规律先于数据规律执行。静态点只需记录一次，动态点使用物理步后的精确位置。
      registerRule(this.sim, { name: 'RemovalPositions', step: ctx => {
        const v = this.view;
        for (let p = 0; p < v.pointCount; p++) {
          if (!v.pointAlive[p] || (this.positions[p] && this.isFixed(v.pointObject[p]!))) continue;
          ctx.position(p, this.positions[p] ??= [0, 0, 0]);
        }
      } });
    } catch (error) {
      destroySim(this.sim);
      throw error;
    }
  }

  get log(): CommandLog { return this.sim.commandLog; }
  hash(): string { return hashToHex(hashState(this.sim)); }
  isFixed(object: number): boolean { return this.fixed[object] === true; }
  observe(rule: Rule): void { registerRule(this.sim, rule); }

  spawn(desc: ObjectDesc): number {
    const object = this.fixed.length;
    this.command({ type: 'spawn', desc });
    return object;
  }

  command(command: Command): void {
    if (!this.recording) this.queue(command);
  }

  private queue(command: Command): void {
    if (command.type === 'spawn') {
      this.fixed.push(!!command.desc.fixed);
    } else if (command.type === 'remove') {
      for (const p of this.view.objectPoints(command.object)) {
        this.view.pointPosition(p, this.positions[p] ??= [0, 0, 0]);
      }
    }
    enqueueCommand(this.sim, command);
  }

  private snapshot(): void {
    const t = this.view.transforms;
    if (this.prev.length !== t.length) this.prev = new Float32Array(t.length);
    this.prev.set(t);
  }

  step(): boolean {
    const v = this.view;
    clearEvents(this.sim);
    if (this.recording) {
      const list = this.recording.commands;
      let i = this.log.commands.length;
      while (list[i]?.tick === v.tick) this.queue(list[i++]!.command);
      if (i < list.length && list[i]!.tick < v.tick) throw new Error('回放命令顺序错误');
    }
    this.snapshot();
    stepSim(this.sim);
    for (const e of v.events) {
      if (e.kind === OBJECT_SPLIT) this.fixed[e.object] = this.isFixed(e.other);
    }
    return isRuleStepDue(this.sim);
  }

  removedPoint({ point, object }: SimEvent): RemovedPoint {
    const [x, y, z] = this.positions[point]!;
    return { point, object, x, y, z };
  }

  /** 规划沙盘只走物理，开战时从布置重新生成场景。 */
  settle(): void {
    if (this.recording) return;
    stepPhysics(this.sim);
    clearEvents(this.sim);
    this.snapshot();
  }

  destroy(): void { destroySim(this.sim); }
}
