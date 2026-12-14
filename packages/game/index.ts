// 宿主只需在进程启动时初始化一次物理。每局独立持有命令日志、事件和只读视图。
import {
  clearEvents, createSim, destroySim, enqueueCommand, hashState, hashToHex, isRuleStepDue, loadScene,
  OBJECT_REMOVED, OBJECT_SPAWNED, OBJECT_SPLIT, replay, stepPhysics, stepSim, viewOf,
  type Command, type CommandLog, type CompiledProject, type ObjectDesc, type SceneData,
  type Sim, type SimOptions, type SimView, type Vec3,
} from '@ningine/core';
import { Project, type PrefabOptions } from './project';

export { Project, type PrefabOptions };
export { Rng, hash2, noise2, fbm2 } from './random';
export {
  initPhysics, RAPIER_WASM_FILE, PHYSICS_HZ, PHYSICS_DT, MODIFIER_APPLIED,
  OBJECT_SPAWNED, OBJECT_SPLIT, OBJECT_REMOVED, POINT_REMOVED,
  type SimEvent, type SimView, type Vec3, type CommandLog,
} from '@ningine/core';

export interface GameOptions extends Omit<SimOptions, 'onTagChange' | 'onAttributeChange'> {
  scene?: string | SceneData;
  replay?: CommandLog;
  onTagChange?: (point: number, name: string, present: boolean) => void;
  onAttributeChange?: (point: number, name: string, value: number | null) => void;
}

interface SpawnOptions { requestId?: number; label?: string; velocity?: Vec3 }

export class Game {
  readonly defs: Project;
  readonly view: SimView;
  private readonly sim: Sim;
  private readonly recording?: CommandLog;
  private readonly live = new Set<number>();
  private readonly dynamic = new Set<number>();

  constructor(project: CompiledProject | Project, options: GameOptions = {}) {
    const defs = this.defs = project instanceof Project ? project : new Project(project);
    const { scene, replay: recording, onTagChange, onAttributeChange, ...simOptions } = options;
    const initial = typeof scene === 'object' ? scene : defs.scene(scene);
    this.recording = recording;
    const d = defs.definitions;
    this.sim = createSim(d, {
      ...simOptions,
      onTagChange: onTagChange && ((p, id, present) => onTagChange(p, d.tags[id]!, present)),
      onAttributeChange: onAttributeChange && ((p, id, value) => onAttributeChange(p, d.attributes[id]!.name, value)),
    });
    this.view = viewOf(this.sim);
    try {
      loadScene(this.sim, initial);
      if (recording) replay(this.sim, recording, 0);
      for (let o = 0; o < this.view.objectCount; o++) this.track(o);
    } catch (error) {
      destroySim(this.sim);
      throw error;
    }
  }

  get log(): CommandLog { return this.sim.commandLog; }
  get liveObjects(): ReadonlySet<number> { return this.live; }
  get dynamicObjects(): ReadonlySet<number> { return this.dynamic; }
  hash(): string { return hashToHex(hashState(this.sim)); }
  destroy(): void { destroySim(this.sim); }

  attribute(point: number, name: string) { return this.view.attribute(point, this.defs.attributeId(name)); }
  hasTag(point: number, name: string) { return this.view.hasTag(point, this.defs.tagId(name)); }

  /** 所有外部写入都进入下一物理步。回放只接受录制的命令。 */
  command(command: Command): void {
    if (this.recording) return;
    if (command.type === 'impulse') {
      const { ix, iy, iz, px, py, pz } = command;
      if (![ix, iy, iz, px, py, pz].every(n => Number.isFinite(Math.fround(n)))) {
        throw new Error('impulse 冲量与作用点需要有限的 Float32 数值');
      }
    }
    enqueueCommand(this.sim, command);
  }

  spawn(name: string, options?: SpawnOptions & PrefabOptions): void;
  spawn(desc: ObjectDesc, options?: SpawnOptions): void;
  spawn(source: string | ObjectDesc, options: SpawnOptions & PrefabOptions = {}): void {
    const desc = typeof source === 'string' ? this.defs.instantiate(source, options) : source;
    const { requestId, label, velocity } = options;
    this.command({ type: 'spawn', desc, requestId, label, velocity });
  }

  setAttribute(point: number, name: string, value: number): void {
    this.command({ type: 'setAttribute', point, attribute: this.defs.attributeId(name), value });
  }

  remove(object: number): void { this.command({ type: 'remove', object }); }

  /** 默认在当前重心施加冲量。 */
  impulse(object: number, ix: number, iy: number, iz: number, at?: Vec3): void {
    const p: [number, number, number] = [0, 0, 0];
    if (!at) this.view.objectCenterOfMass(object, p);
    const [px, py, pz] = at ?? p;
    this.command({ type: 'impulse', object, ix, iy, iz, px, py, pz });
  }

  private track(object: number): void {
    if (!this.view.objectAlive(object)) return;
    this.live.add(object);
    if (!this.view.objectFixed(object)) this.dynamic.add(object);
  }

  /** 前进一个物理步，返回是否执行了规律。view.events 保留到下一步开始。 */
  step(): boolean {
    clearEvents(this.sim);
    if (this.recording) {
      const list = this.recording.commands;
      let i = this.log.commands.length;
      while (list[i]?.tick === this.view.tick) enqueueCommand(this.sim, list[i++]!.command);
      if (i < list.length && list[i]!.tick < this.view.tick) throw new Error('回放命令顺序错误');
    }
    stepSim(this.sim);
    this.collect();
    return isRuleStepDue(this.sim);
  }

  /** 仅用于独立规划沙盘，跳过规律的步序不适用于战斗回放。 */
  settle(): void {
    if (this.recording) throw new Error('回放不支持 settle');
    clearEvents(this.sim);
    stepPhysics(this.sim);
    this.collect();
  }

  private collect(): void {
    for (const e of this.view.events) {
      if (e.kind === OBJECT_SPAWNED || e.kind === OBJECT_SPLIT) this.track(e.object);
      if (e.kind === OBJECT_REMOVED) {
        this.live.delete(e.object);
        this.dynamic.delete(e.object);
      }
    }
  }
}
export { SceneBuilder, gridConnections, quatY } from './scene';
