// 一局游戏：模拟 + 导航 + 敌人控制 + 装置 + 波次。
// 先布置、后观战：规划阶段在一个只走物理、不跑规律的沙盘里摆放装置；开战时用同一份布置
// 从头新建一局，装置在第 0 步生成，之后全部自行运作，玩家只需观看。
// 宿主只做两件事：读只读视图、下命令（生成、冲量、属性修改、移除）。伤害、燃烧、冻结、导电、爆炸
// 全由 data/ 里的规律决定。回放模式下不下任何命令，只按日志重放，画面由同样的状态推导。
import {
  OBJECT_SPAWNED, OBJECT_SPLIT, PHYSICS_DT, PHYSICS_HZ, POINT_REMOVED,
  type CommandLog, type ObjectDesc, type SimEvent, type Vec3,
} from '@ningine/core';
import type { Discovery } from '../catalog';
import { Defs } from '../core/defs';
import type { Overrides } from '../core/defs';
import { Game, GameClock, Rng, type PointSubscription } from '@ningine/game';
import type { BuiltLevel, EnemyKind, ToolId } from '../levels/types';
import { Nav } from './navigation';
import { Devices, type Device } from './devices';
import { bindEnemies, type Foe } from './enemies';
import { GameEvents, type GameEvent } from './events';
import { Hazards } from './hazards';
import { Planner, type Gesture, type Placement } from './placement';
import { Waves } from './waves';

export type { Device, Foe, GameEvent, Placement };

export interface SessionOptions {
  /** 回放：只按日志喂命令 */
  replay?: CommandLog;
  /** 这一局的布置：开战时在第 0 步生成 */
  plan?: readonly Placement[];
  /** 规划沙盘：只走物理不跑规律，用来摆放和预览路线 */
  planning?: boolean;
}

export class Session {
  readonly driver: Game;
  readonly changes: PointSubscription;
  readonly nav: Nav;
  readonly rng: Rng;
  readonly foes: ReadonlyMap<number, Foe>;
  readonly springs = new Set<number>();
  get burning(): ReadonlySet<number> { return this.effects.burning; }
  get charged(): ReadonlySet<number> { return this.effects.charged; }
  readonly replay: boolean;
  readonly planning: boolean;
  heartHp: number;
  readonly heartMax: number;
  waveIndex = -1;
  nextWaveAt: number;
  state: 'playing' | 'won' | 'lost' = 'playing';
  private readonly waveManager = new Waves(this);
  private readonly planner = new Planner(this);
  private readonly deviceAI = new Devices(this);
  private readonly effects: GameEvents;
  private readonly environment: Hazards;
  /** 按生成顺序保存布置，沙盘中可修改。 */
  get placements(): readonly Placement[] { return this.planner.items; }
  /** 开战后的装置（画面读它们的瞄准方向） */
  readonly devices: Device[] = [];
  private readonly listeners = new Set<(e: GameEvent) => void>();
  private readonly clock = new GameClock(PHYSICS_DT, 0.99);
  readonly visualRng: Rng;
  private found = new Set<string>();
  readonly cruise: number;
  private tmp = [0, 0, 0];
  get heartPoint() { return this.level.heart.point; }
  readonly kills: Record<string, number> = {};
  get stats() {
    const kills = Object.values(this.kills).reduce((sum, n) => sum + n, 0);
    const { explosions, peakBurning } = this.effects;
    return { kills, explosions, devices: this.planning ? 0 : this.placements.length, peakBurning };
  }

  constructor(readonly defs: Defs, readonly level: BuiltLevel, opts: SessionOptions = {}) {
    this.replay = !!opts.replay;
    this.planning = !!opts.planning;
    this.driver = new Game(defs, {
      scene: level.scene, replay: opts.replay, trackPoints: true, observeModifiers: ['Devour', 'Arc', 'CoilVent'],
    });
    this.changes = this.driver.watchPoints({ attributes: ['Health', 'Speed', 'Charge'] });
    this.effects = new GameEvents(this);
    this.visualRng = new Rng(level.spec.seed * 17 + 13);
    this.rng = new Rng(level.spec.seed * 31 + 7);
    this.nav = new Nav(level, defs, this.driver.view);
    this.heartHp = this.heartMax = this.driver.view.attribute(this.heartPoint, defs.attr.Health) ?? 100;
    this.nextWaveAt = level.spec.lead ?? 3;
    this.cruise = Math.max(0, level.maxY) + 2.2;
    this.environment = new Hazards(this);
    this.driver.use({
      before: tick => {
        if (this.state !== 'playing' || this.planning) return;
        this.waveManager.update(tick, this.time);
        this.deviceAI.devicesTick(tick);
        this.environment.hazards(this.time);
      },
      event: e => this.processEvent(e),
      replay: tick => this.deviceAI.devicesTick(tick),
    });
    this.foes = defs.enemies.attach(this.driver, this, bindEnemies(this));
    this.driver.use({ after: (tick, rule) => { if (rule) this.ruleTick(tick); } });
    const plan = opts.plan ?? [];
    if (this.planning) {
      this.setPlan(plan);
    } else {
      this.planner.queue(plan);
      this.refreshNavigation();
    }
  }

  get goal() { return this.level.heart; }
  get view() { return this.driver.view; }
  get tick() { return this.view.tick; }
  get time() { return this.view.tick * PHYSICS_DT; }
  get alpha() { return this.clock.alpha; }
  get waves() { return this.level.spec.waves.length; }
  get lastWave() { return this.waveIndex >= this.waves - 1; }
  get betweenWaves() { return this.waveManager.empty && !this.lastWave; }

  on(fn: (e: GameEvent) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  emit(e: GameEvent): void { for (const fn of this.listeners) fn(e); }

  discover(key: Discovery): void {
    if (this.found.has(key)) return;
    this.found.add(key);
    this.emit({ type: 'discovery', key });
  }

  readonly isFoeCore = (point: number) => this.foes.has(point);

  spawnEnemy(kind: EnemyKind, position: Vec3, over?: Overrides): void {
    const options = { climate: this.level.spec.climate, ...over };
    this.driver.spawn(this.defs.enemies.get(kind).instantiate({
      position, perPoint: p => this.defs.overrides(p.material, options, p.initial),
    }), { label: kind });
  }

  foeRadius(kind: EnemyKind): number {
    const { data, anchor } = this.defs.enemies.get(kind);
    const shape = this.defs.points(data.prefab)[anchor]!.shape;
    return data.radius ?? (shape.kind === 'sphere' ? shape.radius : 0);
  }

  materialAt(point: number): string {
    return this.defs.materialName(this.view.pointMaterial[point]!);
  }

  // ------------------------------------------------------------------ 推进

  /** 按真实时间推进，倍速回放的最后一帧精确停在记录步。 */
  update(dt: number, speed: number, stopTick = Infinity): number {
    return this.clock.advance(Math.min(dt, 0.1) * speed, () => this.step(), Math.ceil(5 * speed), stopTick - this.tick);
  }

  step(): void { this.driver.step(); }

  /** 战斗和规划沙盘共用同一批生成、拆分和移除回执。 */
  private processEvent(e: SimEvent): void {
    if (e.kind === OBJECT_SPAWNED && e.points) {
      if (e.requestId !== undefined && e.requestId >= 0) {
        if (this.planning) this.planner.bind(e.requestId, e.object);
        this.deviceAI.bindDevice(e.requestId, e.points);
      }
    } else if (e.kind === OBJECT_SPLIT) {
      this.view.pointPosition(e.point, this.tmp);
      this.emit({ type: 'split', x: this.tmp[0]!, y: this.tmp[1]!, z: this.tmp[2]! });
    } else if (e.kind === POINT_REMOVED && e.position) {
      const [x, y, z] = e.position;
      this.springs.delete(e.point);
      if (!this.planning) this.effects.onRemoved({ point: e.point, object: e.object, x, y, z });
    }
  }

  // ------------------------------------------------------------------ 规律步之后的检查（10 Hz）

  private ruleTick(tick: number): void {
    const v = this.view, A = this.defs.attr;
    if (this.changes.pending.has(this.heartPoint)) {
      const hp = v.pointAlive[this.heartPoint] ? (v.attribute(this.heartPoint, A.Health) ?? 0) : 0;
      if (hp < this.heartHp - 1e-3) this.emit({ type: 'heartHit', damage: this.heartHp - hp, hp });
      this.heartHp = hp;
    }
    this.effects.update();
    if (this.replay) return;
    this.environment.sinkAndFall();
    // 每半秒：重建障碍与流场
    if (tick % (PHYSICS_HZ / 2) === 0) this.refreshNavigation();
    // 胜负
    if (this.state === 'playing') {
      if (this.heartHp <= 0) this.finish(false);
      else if (this.lastWave && this.waveManager.empty && this.foes.size === 0) this.finish(true);
    }
  }

  private finish(won: boolean): void {
    this.state = won ? 'won' : 'lost';
    this.emit({ type: 'end', won });
  }

  refreshNavigation(): void {
    if (this.planning) this.effects.syncPoints();
    this.nav.refreshObstacles(this.view, this.driver.liveObjects, this.isFoeCore);
    this.nav.update(this.view);
  }

  liquidAt(x: number, z: number) { return this.environment.liquidAt(x, z); }
  preview(input: Gesture) { return this.planner.evaluate(input); }
  placeMany(list: readonly Placement[]): void { if (list.length) this.planner.edit(0, 0, list); }
  setPlan(list: readonly Placement[]): void { this.planner.edit(0, this.placements.length, list); }
  unplace(i: number) { return this.planner.edit(i, 1); }
  placementOf(object: number) { return this.planner.placementOf(object); }
  remaining(tool: ToolId) { return this.planner.remaining(tool); }

  prefab(name: string, position: Vec3, over?: Overrides): ObjectDesc {
    return this.defs.prefab(name, position, { climate: this.level.spec.climate, ...over });
  }

  /** 竖直向下找表面高度（忽略高于 from 的东西） */
  groundAt(x: number, z: number, from = 40): number | null {
    return this.driver.query.groundAt(x, z, from, 120);
  }

  launch(desc: ObjectDesc, vx: number, vy: number, vz: number): void {
    this.driver.spawn(desc, { velocity: [vx, vy, vz] });
  }

  destroy(): void {
    this.listeners.clear();
    this.driver.destroy();
  }
}
