// 只保留渲染用的插值起点。
import {
  clearEvents, createSim, destroySim, enqueueCommand, hashState, hashToHex, isRuleStepDue,
  loadScene, registerRule, replay, stepPhysics, stepSim, viewOf,
  type Command, type CommandLog, type CompiledProject, type ObjectDesc, type Rule,
  type SceneData, type Sim, type Vec3, type SimView,
} from '@ningine/core';

export class Driver {
  private readonly sim: Sim;
  readonly view: SimView;
  prev = new Float32Array(0);
  readonly dirty = new Set<number>();

  constructor(project: CompiledProject, scene: SceneData, private readonly recording?: CommandLog) {
    this.sim = createSim(project.definitions, {
      onShapeReady: p => { this.dirty.add(p); },
      onTagChange: p => { this.dirty.add(p); },
      onAttributeChange: (p, id) => {
        if (project.definitions.attributes[id]!.name === 'Charge') this.dirty.add(p);
      },
    });
    this.view = viewOf(this.sim);
    try {
      loadScene(this.sim, scene);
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
    return isRuleStepDue(this.sim);
  }

  /** 规划沙盘只走物理，开战时从布置重新生成场景。 */
  settle(): void {
    if (this.recording) return;
    clearEvents(this.sim);
    stepPhysics(this.sim);
    this.snapshot();
  }

  destroy(): void { destroySim(this.sim); }
}
