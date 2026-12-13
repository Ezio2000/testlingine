// 推进模拟，按引擎通知合并部位变化，并维护存活物体的生成顺序。
import {
  clearEvents, createSim, destroySim, enqueueCommand, hashState, hashToHex, isRuleStepDue,
  loadScene, OBJECT_REMOVED, OBJECT_SPAWNED, OBJECT_SPLIT, PHYSICS_STEPS_PER_RULE_STEP, POINT_REMOVED,
  registerRule, replay, stepPhysics, stepSim, viewOf,
  type Command, type CommandLog, type ObjectDesc, type Rule,
  type SceneData, type Sim, type Vec3, type SimView,
} from '@ningine/core';
import type { Defs } from './defs';

export class Driver {
  private readonly sim: Sim;
  readonly view: SimView;
  prev = new Float32Array(0);
  readonly dirty = new Set<number>();
  readonly liveObjects = new Set<number>();
  readonly dynamicObjects = new Set<number>();
  private readonly observers = new Set<(point: number) => void>();

  /** 渲染可能跨多个模拟步才刷新，独立收集变化，避免与规律步互相清空。 */
  watchPoints(observer: (point: number) => void): () => void {
    this.observers.add(observer);
    return () => { this.observers.delete(observer); };
  }

  private changed(point: number, game = true): void {
    if (game) this.dirty.add(point);
    for (const observer of this.observers) observer(point);
  }

  private track(object: number): void {
    if (!this.view.objectAlive(object)) return;
    this.liveObjects.add(object);
    if (!this.view.objectFixed(object)) this.dynamicObjects.add(object);
  }

  private collect(): void {
    // setAttribute 在物理步就能读到，属性回调只报告规律步末的净变化。
    // 从已执行的日志取本步写入，规律结束时再覆盖可能已恢复原值的点。回放也走这里。
    if (this.observers.size) {
      const commands = this.log.commands;
      const since = this.view.tick - (isRuleStepDue(this.sim) ? PHYSICS_STEPS_PER_RULE_STEP : 1);
      for (let i = commands.length - 1; i >= 0 && commands[i]!.tick >= since; i--) {
        const { command } = commands[i]!;
        if (command.type === 'setAttribute') this.changed(command.point, false);
      }
    }
    for (const e of this.view.events) {
      if (e.kind === OBJECT_SPAWNED || e.kind === OBJECT_SPLIT) this.track(e.object);
      else if (e.kind === OBJECT_REMOVED) {
        this.liveObjects.delete(e.object);
        this.dynamicObjects.delete(e.object);
      } else if (e.kind === POINT_REMOVED) this.changed(e.point);
    }
  }

  constructor(defs: Defs, scene: SceneData, private readonly recording?: CommandLog) {
    const A = defs.attr;
    this.sim = createSim(defs.project.definitions, {
      onShapeReady: p => this.changed(p),
      onTagChange: p => this.changed(p),
      onAttributeChange: (p, id) => {
        if (id === A.Health || id === A.Speed) this.dirty.add(p);
        else if (id === A.Charge || id === A.Temperature || id === A.Wet) this.changed(p, id === A.Charge);
      },
    });
    this.view = viewOf(this.sim);
    try {
      loadScene(this.sim, scene);
      for (let o = 0; o < this.view.objectCount; o++) this.track(o);
      // 让 core 校验完整日志头。动画回放仍需逐步投递命令，以便在两步之间绘制。
      if (recording) replay(this.sim, recording, 0);
      this.snapshot();
    } catch (error) {
      destroySim(this.sim);
      throw error;
    }
  }

  get log(): CommandLog { return this.sim.commandLog; }
  hash(): string { return hashToHex(hashState(this.sim)); }
  observe(rule: Rule): void { registerRule(this.sim, rule); }

  spawn(desc: ObjectDesc, requestId?: number, velocity?: Vec3): void {
    this.command({ type: 'spawn', desc, requestId, velocity });
  }

  command(command: Command): void {
    if (!this.recording) enqueueCommand(this.sim, command);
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
      while (list[i]?.tick === v.tick) enqueueCommand(this.sim, list[i++]!.command);
      if (i < list.length && list[i]!.tick < v.tick) throw new Error('回放命令顺序错误');
    }
    this.snapshot();
    stepSim(this.sim);
    this.collect();
    return isRuleStepDue(this.sim);
  }

  /** 规划沙盘只走物理，开战时从布置重新生成场景。 */
  settle(): void {
    if (this.recording) return;
    clearEvents(this.sim);
    stepPhysics(this.sim);
    this.collect();
    this.snapshot();
  }

  destroy(): void { this.observers.clear(); destroySim(this.sim); }
}
