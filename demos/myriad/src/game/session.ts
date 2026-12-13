// 一局游戏：模拟 + 导航 + 敌人控制 + 装置 + 波次。
// 先布置、后观战：规划阶段在一个只走物理、不跑规律的沙盘里摆放装置；开战时用同一份布置
// 从头新建一局，装置在第 0 步生成，之后全部自行运作，玩家只需观看。
// 宿主只做两件事：读只读视图、下命令（生成、冲量、属性修改、移除）。伤害、燃烧、冻结、导电、爆炸
// 全由 data/ 里的规律决定。回放模式下不下任何命令，只按日志重放，画面由同样的状态推导。
import {
  OBJECT_SPAWNED, OBJECT_SPLIT, PHYSICS_DT, PHYSICS_HZ, POINT_REMOVED,
  type CommandLog, type ObjectDesc, type Vec3,
} from '@ningine/core';
import { Defs } from '../core/defs';
import type { Overrides } from '../core/defs';
import { Driver } from '../core/driver';
import { Rng } from '../core/rng';
import type { BuiltLevel, EnemyKind, ToolId } from '../levels/types';
import { KINDS, TOOLS } from './kinds';
import { Nav } from './navigation';
import { Devices, type Device } from './devices';
import { Enemies, type Foe } from './enemies';
import { GameEvents, type GameEvent } from './events';
import { Hazards } from './hazards';
import { Planner, type Placement } from './placement';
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
  readonly driver: Driver;
  readonly nav: Nav;
  readonly rng: Rng;
  readonly foes = new Map<number, Foe>();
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
  private readonly coreKinds = new Map<number, EnemyKind>();
  private readonly waveManager = new Waves(this);
  private readonly planner = new Planner(this);
  private readonly enemyAI = new Enemies(this);
  private readonly deviceAI = new Devices(this);
  private readonly effects = new GameEvents(this);
  private readonly environment = new Hazards(this);
  /** 按生成顺序保存布置，沙盘中可修改。 */
  readonly placements: Placement[] = [];
  /** 布置每变一次加一（叠加层据此重画范围圈） */
  planVersion = 0;
  /** 开战后的装置（画面读它们的瞄准方向） */
  readonly devices: Device[] = [];
  private listeners: ((e: GameEvent) => void)[] = [];
  private acc = 0;
  readonly visualRng: Rng;
  private found = new Set<string>();
  readonly cruise: number;
  private tmp = [0, 0, 0];
  readonly heartPoint: number;
  readonly kills: Record<string, number> = {};
  readonly stats = { kills: 0, explosions: 0, devices: 0, peakBurning: 0 };

  constructor(readonly defs: Defs, readonly level: BuiltLevel, opts: SessionOptions = {}) {
    this.replay = !!opts.replay;
    this.planning = !!opts.planning;
    this.driver = new Driver(defs, level.scene, opts.replay);
    this.visualRng = new Rng(level.spec.seed * 17 + 13);
    this.rng = new Rng(level.spec.seed * 31 + 7);
    this.nav = new Nav(level, defs, this.driver.view);
    this.heartPoint = level.heart.point;
    this.heartHp = this.heartMax = this.driver.view.attribute(this.heartPoint, defs.attr.Health) ?? 100;
    this.nextWaveAt = level.spec.lead ?? 3;
    let maxY = 0;
    for (const s of level.surfaces) maxY = Math.max(maxY, s.y);
    this.cruise = maxY + 2.2;
    this.environment.init();
    for (const kind of Object.keys(KINDS) as EnemyKind[]) {
      const { points, parts } = defs.project.prefabs[KINDS[kind].prefab]!;
      const core = points[parts.core ?? parts.body!]!;
      this.coreKinds.set(core.material, kind);
    }
    this.effects.observeRules();
    const plan = opts.plan ?? [];
    if (this.planning) {
      for (const p of plan) this.planner.spawnPlacement(p);
      this.planner.settle();
    } else {
      // 回放里的布置来自日志，物体生成后再从视图绑定装置的部位点。
      if (!this.replay) plan.forEach((p, i) => this.driver.spawn(this.planner.placementDesc(p), i));
      this.placements.push(...plan);
      this.stats.devices = plan.length;
      this.refreshObstacles();
      this.nav.update(this.driver.view);
    }
  }

  get view() { return this.driver.view; }
  get tick() { return this.view.tick; }
  get time() { return this.view.tick * PHYSICS_DT; }
  get alpha() { return this.acc / PHYSICS_DT; }
  get waves() { return this.level.spec.waves.length; }
  get betweenWaves() { return this.waveManager.empty && this.waveIndex < this.waves - 1; }

  on(fn: (e: GameEvent) => void): () => void {
    this.listeners.push(fn);
    return () => { this.listeners = this.listeners.filter(f => f !== fn); };
  }
  emit(e: GameEvent): void { for (const fn of this.listeners) fn(e); }

  discover(key: string): void {
    if (this.found.has(key)) return;
    this.found.add(key);
    this.emit({ type: 'discovery', key });
  }

  isFoeCore(point: number): boolean {
    return this.foes.has(point);
  }

  foeRadius(kind: EnemyKind): number {
    const info = KINDS[kind];
    if (info.radius !== undefined) return info.radius;
    const { parts, points } = this.defs.project.prefabs[info.prefab]!;
    const shape = points[parts.core ?? parts.body!]!.shape;
    if (shape.kind !== 'sphere') throw new Error('缺少导航半径 ' + kind);
    return shape.radius;
  }

  materialAt(point: number): string {
    return this.defs.matName[this.view.pointMaterial[point]!]!;
  }

  // ------------------------------------------------------------------ 推进

  /** 按真实时间推进，倍速回放的最后一帧精确停在记录步。 */
  update(dt: number, speed: number, stopTick = Infinity): number {
    this.acc += Math.min(dt, 0.1) * speed;
    let steps = 0;
    const max = Math.ceil(5 * speed);
    while (this.acc >= PHYSICS_DT && steps < max && this.tick < stopTick) {
      this.step();
      this.acc -= PHYSICS_DT;
      steps++;
    }
    if (this.tick === stopTick) this.acc = PHYSICS_DT;
    else if (this.acc > PHYSICS_DT) this.acc = PHYSICS_DT * 0.99;
    return steps;
  }

  step(): void {
    if (!this.replay) this.before(this.tick);
    const rule = this.driver.step();
    this.after(rule);
  }

  private before(tick: number): void {
    if (this.state !== 'playing') return;
    const t = this.time;
    this.waveManager.update(tick, t);
    // 装置
    this.deviceAI.devicesTick(tick);
    // 灾害
    this.environment.hazards(t);
    // 敌人
    for (const foe of this.foes.values()) this.enemyAI.control(foe, tick);
  }

  /** 战斗和规划沙盘共用同一批生成、拆分和移除回执。 */
  processEvents(): void {
    const v = this.view;
    for (const e of v.events) {
      if (e.kind === OBJECT_SPAWNED && e.points) {
        if (e.requestId !== undefined) {
          const i = e.requestId;
          if (this.planning) this.planner.bind(i, e.object);
          else this.deviceAI.bindDevice(i, e.points);
          const placement = this.placements[i];
          if (placement) {
            const { parts } = this.defs.project.prefabs[TOOLS[placement.tool].prefab]!;
            if (parts.water !== undefined) this.springs.add(e.points[parts.water]!);
          }
        }
        if (this.planning) continue;
        for (const core of e.points) {
          const kind = this.coreKinds.get(v.pointMaterial[core]!);
          if (kind) this.enemyAI.addFoe(kind, e.object, e.points, core);
        }
      } else if (e.kind === OBJECT_SPLIT) {
        v.pointPosition(e.point, this.tmp);
        this.emit({ type: 'split', x: this.tmp[0]!, y: this.tmp[1]!, z: this.tmp[2]! });
      } else if (e.kind === POINT_REMOVED && e.position) {
        const [x, y, z] = e.position;
        this.springs.delete(e.point);
        if (this.planning) continue;
        this.effects.onRemoved({ point: e.point, object: e.object, x, y, z });
      }
    }
    if (this.planning) this.effects.syncPoints();
  }

  private after(rule: boolean): void {
    const tick = this.tick;
    this.processEvents();
    this.enemyAI.sync();
    if (rule) this.ruleTick(tick);
    // 回放只更新装置特效，Driver 忽略宿主命令。
    if (this.replay && this.state === 'playing') this.deviceAI.devicesTick(tick);
  }

  // ------------------------------------------------------------------ 规律步之后的检查（10 Hz）

  private ruleTick(tick: number): void {
    const v = this.view, A = this.defs.attr;
    if (this.driver.dirty.has(this.heartPoint)) {
      const hp = v.pointAlive[this.heartPoint] ? (v.attribute(this.heartPoint, A.Health) ?? 0) : 0;
      if (hp < this.heartHp - 1e-3) this.emit({ type: 'heartHit', damage: this.heartHp - hp, hp });
      this.heartHp = hp;
    }
    this.effects.update();
    if (this.replay) return;
    this.environment.sinkAndFall();
    // 每半秒：重建障碍与流场
    if (tick % (PHYSICS_HZ / 2) === 0) {
      this.refreshObstacles();
      this.nav.update(v);
    }
    // 胜负
    if (this.state === 'playing') {
      if (this.heartHp <= 0) this.finish(false);
      else if (this.waveIndex >= this.waves - 1 && this.waveManager.empty && this.foes.size === 0) this.finish(true);
    }
  }

  private finish(won: boolean): void {
    this.state = won ? 'won' : 'lost';
    this.emit({ type: 'end', won });
  }

  readonly foeObjects = new Set<number>();

  refreshObstacles(): void { this.nav.refreshObstacles(this.view, this.driver.liveObjects, this.foeObjects); }
  liquidAt(x: number, z: number) { return this.environment.liquidAt(x, z); }
  startWave(): void { this.waveManager.startWave(); }
  place(p: Placement): void { this.planner.place(p); }
  placeMany(list: readonly Placement[]): void { this.planner.placeMany(list); }
  setPlan(list: readonly Placement[]): void { this.planner.setPlan(list); }
  unplace(i: number) { return this.planner.unplace(i); }
  placementOf(object: number) { return this.planner.placementOf(object); }
  used(tool: ToolId) { return this.planner.used(tool); }
  canPlace(tool: ToolId, x: number, y: number, z: number, ignore = -1) {
    return this.planner.canPlace(tool, x, y, z, ignore);
  }
  wallCells(x: number, z: number, x2: number, z2: number) { return this.planner.wallCells(x, z, x2, z2); }

  prefab(name: string, position: Vec3, over?: Overrides): ObjectDesc {
    return this.defs.prefab(name, position, { climate: this.level.spec.climate, ...over });
  }

  impulse(object: number, ix: number, iy: number, iz: number): void {
    if (!Number.isFinite(ix + iy + iz)) return;
    const center = [0, 0, 0];
    this.view.objectCenterOfMass(object, center);
    this.driver.command({ type: 'impulse', object, ix, iy, iz, px: center[0]!, py: center[1]!, pz: center[2]! });
  }

  /** 竖直向下找表面高度（忽略高于 from 的东西） */
  groundAt(x: number, z: number, from = 40): number | null {
    const hit = { body: -1, distance: 0 };
    if (!this.view.raycast(x, from, z, 0, -1, 0, 120, hit)) return null;
    return from - hit.distance;
  }

  launch(desc: ObjectDesc, vx: number, vy: number, vz: number): void {
    this.driver.spawn(desc, undefined, [vx, vy, vz]);
  }

  destroy(): void {
    this.listeners.length = 0;
    this.driver.destroy();
  }
}
