// 宿主只需在进程启动时初始化一次物理。每局独立持有命令日志、事件和只读视图。
import {
  clearEvents, createSim, destroySim, enqueueCommand, enqueueReplayStep, hashState, hashToHex, isRuleStepDue, loadScene,
  OBJECT_REMOVED, OBJECT_SPAWNED, OBJECT_SPLIT, PHYSICS_DT, POINT_REMOVED, replay, stepPhysics, stepSim, viewOf,
  type Command, type CommandLog, type CompiledProject, type ObjectDesc, type SceneData,
  type Sim, type SimEvent, type SimOptions, type SimView, type Vec3,
} from '@ningine/core';
import { Project, type PrefabOptions } from './project';
import { GameQuery } from './query';
import { EntityWorld } from './entities';
import { GameClock } from './clock';
import { PrefabInstance } from './instance';
import { PointChanges, type PointFilter } from './changes';
export { PointSet, type PointFilter } from './changes';
export type PointSubscription = Pick<PointChanges, 'pending' | 'dispose'>;
export * from './entities';
export { SceneBuilder, panel, eachPartBounds, gridConnections, quatY } from './scene';
export { GameClock, TickQueue, ticks, intervalTicks, isDue } from './clock';
export { runSteps } from './headless';
export { Project, GameQuery, PrefabInstance, type PrefabOptions };
export { Rng, hash2, noise2, fbm2 } from './random';
export {
  initPhysics, RAPIER_WASM_FILE, TRANSFORM_STRIDE, GRAVITY_Y, PHYSICS_STEPS_PER_RULE_STEP, PHYSICS_HZ, PHYSICS_DT, MODIFIER_APPLIED,
  OBJECT_SPAWNED, OBJECT_SPLIT, OBJECT_REMOVED, POINT_REMOVED,
  type SimEvent, type SimView, type Vec3, type CommandLog,
} from '@ningine/core';

export interface GameOptions extends Omit<SimOptions, 'onTagChange' | 'onAttributeChange'> {
  scene?: string | SceneData;
  /** 启用独立的增量点订阅。无订阅需求时不维护变化记录。 */
  trackPoints?: boolean;
  replay?: CommandLog;
  onTagChange?: (point: number, name: string, present: boolean) => void;
  onAttributeChange?: (point: number, name: string, value: number | null) => void;
}

export interface Recording {
  readonly log: CommandLog;
  readonly tick: number;
  readonly hash: string;
}

interface SpawnOptions { requestId?: number; label?: string; velocity?: Vec3 }

/** 每局系统按注册顺序调度，回放跳过 before，沙盘只分发事件。 */
export interface GameSystem {
  before?(tick: number): void;
  event?(event: SimEvent): void;
  after?(tick: number, rule: boolean): void;
  replay?(tick: number): void;
  dispose?(): void;
}

export class Game {
  private readonly systems = new Set<GameSystem>();
  private readonly phases: Record<keyof GameSystem, GameSystem[]> = {
    before: [], event: [], after: [], replay: [], dispose: [],
  };
  private closed = false;
  readonly defs: Project;
  readonly view: SimView;
  readonly query = new GameQuery(this);
  readonly entities = new EntityWorld(this);
  private readonly sim: Sim;
  private readonly recording?: CommandLog;
  private readonly live = new Set<number>();
  private readonly dynamic = new Set<number>();

  private readonly watches = new Set<PointChanges>();
  private readonly tracking: boolean;
  private previous?: Float32Array;
  private ruleStart = 0;
  private settled = false;

  constructor(project: CompiledProject | Project, options: GameOptions = {}) {
    const defs = this.defs = project instanceof Project ? project : new Project(project);
    const { scene, trackPoints, replay: recording, onTagChange, onAttributeChange, ...simOptions } = options;
    const initial = typeof scene === 'object' ? scene : defs.scene(scene);
    this.recording = recording;
    this.tracking = !!trackPoints;
    const d = defs.definitions;
    this.sim = createSim(d, {
      ...simOptions,
      onPointsBound: trackPoints ? (o, points) => {
        for (const w of this.watches) for (const p of points) w.pending.add(p);
        simOptions.onPointsBound?.(o, points);
      } : simOptions.onPointsBound,
      onTagChange: (trackPoints || onTagChange) && ((p, id, present) => {
        for (const w of this.watches) w.tag(p, id);
        onTagChange?.(p, d.tags[id]!, present);
      }),
      onAttributeChange: (trackPoints || onAttributeChange) && ((p, id, value) => {
        for (const w of this.watches) w.attribute(p, id);
        onAttributeChange?.(p, d.attributes[id]!.name, value);
      }),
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

  /** 导出独立的 JSON 快照，后续步进不会改写记录。 */
  captureReplay(): Recording {
    if (this.settled) throw new Error('使用过 settle 的沙盘不能导出战斗回放');
    return { log: JSON.parse(JSON.stringify(this.log)), tick: this.view.tick, hash: this.hash() };
  }

  verifyReplay(record: Recording): boolean {
    const { log } = record;
    return this.view.tick === record.tick && this.log.scene === log.scene && this.log.sceneHash === log.sceneHash
      && this.log.rapier === log.rapier && this.log.contentHash === log.contentHash && this.hash() === record.hash;
  }

  get replaying() { return !!this.recording; }

  use(system: GameSystem): void {
    if (this.closed || this.systems.has(system)) throw new Error('系统已注册或游戏已销毁');
    this.systems.add(system);
    for (const phase of Object.keys(this.phases) as (keyof GameSystem)[]) {
      if (system[phase]) this.phases[phase].push(system);
    }
  }

  destroy(): void {
    if (this.closed) return;
    this.closed = true;
    const errors: unknown[] = [];
    for (const system of this.phases.dispose.reverse()) {
      try { system.dispose!(); } catch (error) { errors.push(error); }
    }
    this.systems.clear();
    for (const list of Object.values(this.phases)) list.length = 0;
    for (const watch of this.watches) watch.dispose();
    this.previous = undefined;
    this.live.clear();
    this.dynamic.clear();
    destroySim(this.sim);
    if (errors.length) throw new AggregateError(errors, '释放游戏系统失败');
  }

  watchPoints(filter: PointFilter = {}): PointSubscription {
    if (!this.tracking) throw new Error('订阅点变化需要 GameOptions.trackPoints');
    const watch = new PointChanges(this.defs, filter, () => this.watches.delete(watch));
    for (const o of this.live) for (const p of this.view.objectPoints(o)) watch.pending.add(p);
    // 中途挂载的渲染器也可能读到本轮尚未结算的属性。
    watch.recordWrites(this.log.commands, this.ruleStart, this.view);
    this.watches.add(watch);
    return watch;
  }

  /** 渲染器挂载时开启。未订阅历史变换的模拟不会复制变换数组。 */
  setInterpolation(enabled: boolean): void {
    this.previous = enabled ? this.sim.transforms.slice() : undefined;
  }

  get previousTransforms(): ArrayLike<number> | undefined { return this.previous; }

  private snapshot(): void {
    if (!this.previous) return;
    if (this.previous.length !== this.sim.transforms.length) this.previous = this.sim.transforms.slice();
    else this.previous.set(this.sim.transforms);
  }

  attribute(point: number, name: string) { return this.view.attribute(point, this.defs.attributeId(name)); }
  hasTag(point: number, name: string) { return this.view.hasTag(point, this.defs.tagId(name)); }

  instance(source: SimEvent | readonly number[], name: string): PrefabInstance {
    return new PrefabInstance(this.defs, this.view, name, source);
  }

  /** 用当前质量把速度增量换成重心冲量，仍然记录为普通 impulse 命令。 */
  changeVelocity(object: number, dx: number, dy: number, dz: number): void {
    const mass = this.view.objectMass(object);
    this.impulse(object, mass * dx, mass * dy, mass * dz);
  }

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
    if (this.recording) enqueueReplayStep(this.sim, this.recording, this.log.commands.length);
    else for (const system of this.phases.before) system.before!(this.view.tick);
    this.snapshot();
    const start = this.log.commands.length;
    stepSim(this.sim);
    const rule = isRuleStepDue(this.sim);
    this.collect(start, rule);
    for (const system of this.phases.after) system.after!(this.view.tick, rule);
    if (this.recording) for (const system of this.phases.replay) system.replay!(this.view.tick);
    return rule;
  }

  /** 仅用于独立规划沙盘，跳过规律的步序不适用于战斗回放。 */
  settle(): void {
    if (this.recording) throw new Error('回放不支持 settle');
    clearEvents(this.sim);
    const start = this.log.commands.length;
    stepPhysics(this.sim);
    this.settled = true;
    this.collect(start, false);
    this.snapshot();
  }

  private collect(start: number, rule: boolean): void {
    for (const watch of this.watches) {
      watch.recordWrites(this.log.commands, start, this.view);
      if (rule) watch.endRule();
    }
    if (rule) this.ruleStart = this.log.commands.length;
    for (const e of this.view.events) {
      if (e.kind === OBJECT_SPAWNED || e.kind === OBJECT_SPLIT) this.track(e.object);
      if (e.kind === POINT_REMOVED) for (const watch of this.watches) watch.removed(e.point);
      if (e.kind === OBJECT_REMOVED) {
        this.live.delete(e.object);
        this.dynamic.delete(e.object);
      }
    }
    for (const e of this.view.events) for (const system of this.phases.event) system.event!(e);
  }
}

/** 组合多个系统的宿主。一局独占 driver 与事件订阅；无头运行和按帧运行共用 step。 */
export class GameSession<E> {
  private readonly clock: GameClock;
  private readonly listeners = new Set<(event: E) => void>();

  constructor(readonly driver: Game, private readonly frame: { maxDelta: number; maxSteps: number; carry: number }) {
    this.clock = new GameClock(PHYSICS_DT, frame.carry);
  }

  get view() { return this.driver.view; }
  get tick() { return this.view.tick; }
  get time() { return this.tick * PHYSICS_DT; }
  get alpha() { return this.clock.alpha; }
  get replay() { return this.driver.replaying; }

  on(fn: (event: E) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  emit(event: E): void { for (const fn of this.listeners) fn(event); }
  step(): void { this.driver.step(); }

  /** 最大补帧数随倍速变化，回放精确停在指定步。 */
  update(dt: number, speed = 1, stopTick = Infinity): number {
    return this.clock.advance(Math.min(dt, this.frame.maxDelta) * speed, () => this.step(),
      Math.ceil(this.frame.maxSteps * speed), stopTick - this.tick);
  }

  destroy(): void {
    this.listeners.clear();
    this.driver.destroy();
  }
}
