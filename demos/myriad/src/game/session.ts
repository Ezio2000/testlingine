// 一局游戏：模拟 + 导航 + 敌人控制 + 装置 + 波次。
// 先布置、后观战：规划阶段在一个只走物理、不跑规律的沙盘里摆放装置；开战时用同一份布置
// 从头新建一局，装置在第 0 步生成，之后全部自行运作，玩家只需观看。
// 宿主只做两件事：读只读视图、下命令（生成、冲量、移除）。伤害、燃烧、冻结、导电、爆炸
// 全由 data/ 里的规律决定。回放模式下不下任何命令，只按日志重放，画面由同样的状态推导。
import {
  matches, OBJECT_SPLIT, PHYSICS_DT, PHYSICS_HZ, PHYSICS_STEPS_PER_RULE_STEP, POINT_REMOVED,
  RULE_DT, TRANSFORM_STRIDE, type CommandLog, type ObjectDesc, type Quat, type Vec3,
} from '@ningine/core';
import { quatY } from '../levels/builder';
import { Defs, descMass, shapeMass } from '../core/defs';
import type { Overrides } from '../core/defs';
import { Driver, type RemovedPoint } from '../core/driver';
import { Rng } from '../core/rng';
import type { BuiltLevel, EnemyKind, ToolId } from '../levels/types';
import { BIG_KINDS, KINDS, TOOLS, type KindInfo } from './kinds';
import { Nav } from './nav';

const G = 9.81;

export type GameEvent =
  | { type: 'explosion'; x: number; y: number; z: number; radius: number; big: boolean }
  | { type: 'kill'; x: number; y: number; z: number; kind: EnemyKind; reward: number }
  | { type: 'devoured'; x: number; y: number; z: number; kind: EnemyKind }
  | { type: 'heartHit'; damage: number; hp: number }
  | { type: 'removed'; point: number; material: string; x: number; y: number; z: number; burned: boolean }
  | { type: 'split'; x: number; y: number; z: number }
  | { type: 'splash'; x: number; y: number; z: number; lava: boolean }
  | { type: 'spawn'; kind: EnemyKind; x: number; y: number; z: number }
  | { type: 'fuse'; x: number; y: number; z: number }
  | { type: 'roll'; x: number; y: number; z: number }
  | { type: 'beacon'; x: number; y: number; z: number; tx: number; ty: number; tz: number }
  | { type: 'arc'; x: number; y: number; z: number; targets: [number, number, number][] }
  | { type: 'ignite'; x: number; y: number; z: number }
  | { type: 'freeze'; x: number; y: number; z: number }
  | { type: 'gust'; x: number; y: number; z: number; radius: number; dx: number; dz: number }
  | { type: 'shot'; tool: ToolId; x: number; y: number; z: number; tx: number; ty: number; tz: number }
  | { type: 'launch'; x: number; y: number; z: number; dx: number; dz: number }
  | { type: 'pull'; x: number; y: number; z: number; radius: number }
  | { type: 'lightning'; x: number; y: number; z: number }
  | { type: 'wave'; index: number; total: number }
  | { type: 'discovery'; key: string }
  | { type: 'end'; won: boolean };

export interface Foe {
  kind: EnemyKind;
  info: KindInfo;
  object: number;
  core: number;
  wings: number[];
  mass: number;
  born: number;
  lastHop: number;
  phase: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number;
  hp: number;
  hpMax: number;
  hit: number;
  grounded: boolean;
  speed: number;
  node: number;
  best: number;
  bestTick: number;
  frozenFor?: number;
  kickTick?: number;
  alive: boolean;
}

interface Pending { at: number; kind: EnemyKind; rift: number }

/** 一件布置好的装置：放在哪、朝哪（鼓风机） */
export interface Placement { tool: ToolId; x: number; y: number; z: number; yaw: number }

/** 开战后的装置状态（火药桶、滚石、鼓风机、信标由宿主驱动，其余全靠规律） */
export interface Device {
  tool: ToolId;
  /** 主部位点：火药桶、滚石、塔与风机的底座、信标石 */
  point: number;
  /** 会转向目标的部位（弩、炮管、喷火罐、风口）；没有就是主部位 */
  head: number;
  yaw: number;
  /** 当前瞄准的方向（画面用） */
  aim: number;
  phase: number;
  ready: number;
  spent: boolean;
}

export interface SessionOptions {
  /** 回放：只按日志喂命令 */
  replay?: CommandLog;
  /** 这一局的布置：开战时在第 0 步生成 */
  plan?: readonly Placement[];
  /** 规划沙盘：只走物理不跑规律，用来摆放和预览路线 */
  planning?: boolean;
}

/** 鼓风机：每 3 秒吹一次 */
const FAN_PERIOD = 3 * PHYSICS_HZ;
/** 引力石：每 2.5 秒吸一次 */
const WELL_PERIOD = 2.5 * PHYSICS_HZ;
/** 有可转动部位的装置（预制体里排在底座后面的那个点） */
const HEADED = new Set<ToolId>(['ballista', 'mortar', 'flamer', 'gust']);

export class Session {
  readonly driver: Driver;
  readonly nav: Nav;
  readonly rng: Rng;
  readonly foes = new Map<number, Foe>();
  readonly replay: boolean;
  readonly planning: boolean;
  heartHp: number;
  readonly heartMax: number;
  waveIndex = -1;
  nextWaveAt: number;
  state: 'playing' | 'won' | 'lost' = 'playing';
  private readonly coreKinds = new Map<number, EnemyKind>();
  private pending: Pending[] = [];
  /** 按生成顺序保存布置，沙盘中可修改。 */
  readonly placements: Placement[] = [];
  private placedObjects: number[] = [];
  /** 布置每变一次加一（叠加层据此重画范围圈） */
  planVersion = 0;
  /** 开战后的装置（画面读它们的瞄准方向） */
  readonly devices: Device[] = [];
  private listeners: ((e: GameEvent) => void)[] = [];
  private acc = 0;
  private sink = new Map<number, number>();
  private arcs = new Map<number, Int32Array>();
  private burning = new Uint8Array(256);
  private frozen = new Uint8Array(256);
  private found = new Set<string>();
  private hazardAt: number[] = [];
  private cruise: number;
  private tmp = [0, 0, 0];
  readonly heartPoint: number;
  readonly kills: Record<string, number> = {};
  readonly stats = { kills: 0, explosions: 0, devices: 0, peakBurning: 0 };

  constructor(readonly defs: Defs, readonly level: BuiltLevel, opts: SessionOptions = {}) {
    this.replay = !!opts.replay;
    this.planning = !!opts.planning;
    this.driver = new Driver(defs.project, level.scene, opts.replay);
    this.rng = new Rng(level.spec.seed * 31 + 7);
    this.nav = new Nav(level, defs, this.driver.view);
    this.heartPoint = level.heart.point;
    this.heartHp = this.heartMax = this.driver.view.attribute(this.heartPoint, defs.attr.Health) ?? 100;
    this.nextWaveAt = level.spec.lead ?? 3;
    let maxY = 0;
    for (const s of level.surfaces) maxY = Math.max(maxY, s.y);
    this.cruise = maxY + 2.2;
    for (const h of level.spec.hazards ?? []) this.hazardAt.push(h.start);
    for (const kind of Object.keys(KINDS) as EnemyKind[]) {
      const core = defs.project.prefabs[KINDS[kind].prefab]!.points[0]!;
      this.coreKinds.set(core.material, kind);
    }
    this.observeArcs();
    const plan = opts.plan ?? [];
    if (this.planning) {
      for (const p of plan) this.spawnPlacement(p);
      this.settle();
    } else {
      // 回放里的布置来自日志，物体生成后再从视图绑定装置的部位点。
      if (!this.replay) for (const p of plan) this.driver.spawn(this.placementDesc(p));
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
  get betweenWaves() { return this.pending.length === 0 && this.waveIndex < this.waves - 1; }

  on(fn: (e: GameEvent) => void): () => void {
    this.listeners.push(fn);
    return () => { this.listeners = this.listeners.filter(f => f !== fn); };
  }
  private emit(e: GameEvent): void { for (const fn of this.listeners) fn(e); }

  discover(key: string): void {
    if (this.found.has(key)) return;
    this.found.add(key);
    this.emit({ type: 'discovery', key });
  }

  isFoeCore(point: number): boolean {
    return this.coreKinds.has(this.view.pointMaterial[point]!);
  }

  foeRadius(kind: EnemyKind): number {
    const info = KINDS[kind];
    if (info.radius !== undefined) return info.radius;
    const shape = this.defs.project.prefabs[info.prefab]!.points[0]!.shape;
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
    const firstObject = this.view.objectCount, firstPoint = this.view.pointCount;
    const rule = this.driver.step();
    this.after(firstObject, firstPoint, rule);
  }

  private before(tick: number): void {
    if (this.state !== 'playing') return;
    const t = this.time;
    // 波次
    if (this.waveIndex < this.waves - 1 && this.pending.length === 0 && t >= this.nextWaveAt) this.startWave();
    while (this.pending.length && this.pending[0]!.at <= tick) this.spawnFoe(this.pending.shift()!);
    // 装置
    this.devicesTick(tick);
    // 灾害
    this.hazards(t);
    // 敌人
    for (const foe of this.foes.values()) this.control(foe, tick);
  }

  private after(firstObject: number, firstPoint: number, rule: boolean): void {
    const v = this.view, tick = v.tick;
    if (tick === 1) {
      this.placements.forEach((p, i) => {
        const points = v.objectPoints(firstObject + i);
        const point = points[0]!, head = HEADED.has(p.tool) ? points[1]! : point;
        this.devices.push({ tool: p.tool, point, head, yaw: p.yaw, aim: p.yaw, phase: (i * 47) % FAN_PERIOD, ready: 0, spent: false });
      });
    }
    for (const e of v.events) {
      if (e.kind === OBJECT_SPLIT) {
        const p = this.tmp;
        v.pointPosition(e.point, p);
        this.emit({ type: 'split', x: p[0]!, y: p[1]!, z: p[2]! });
      }
    }
    // 拆分沿用旧部位点。只把这一物理步生成的新核心登记为敌人。
    for (let o = firstObject; o < v.objectCount; o++) {
      const points = v.objectPoints(o), core = points[0];
      if (core === undefined || core < firstPoint) continue;
      const kind = this.coreKinds.get(v.pointMaterial[core]!);
      if (kind) this.addFoe(kind, o, points);
    }
    for (const e of v.events) {
      if (e.kind === POINT_REMOVED) this.onRemoved(this.driver.removedPoint(e));
    }
    // 估计敌人速度、朝向
    const t = v.transforms, prev = this.driver.prev;
    for (const foe of this.foes.values()) {
      const o = foe.object * TRANSFORM_STRIDE;
      foe.x = t[o]!; foe.y = t[o + 1]!; foe.z = t[o + 2]!;
      if (prev[o + 3] !== 0 || prev[o + 6] !== 0) {
        foe.vx = (t[o]! - prev[o]!) / PHYSICS_DT;
        foe.vy = (t[o + 1]! - prev[o + 1]!) / PHYSICS_DT;
        foe.vz = (t[o + 2]! - prev[o + 2]!) / PHYSICS_DT;
      }
      const sp = Math.hypot(foe.vx, foe.vz);
      if (sp > 0.25) {
        const target = Math.atan2(foe.vx, foe.vz);
        let d = target - foe.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        foe.yaw += d * Math.min(1, sp * 0.08);
      }
    }
    if (rule) this.ruleTick(tick);
    // 回放只更新装置特效，Driver 忽略宿主命令。
    if (this.replay && this.state === 'playing') this.devicesTick(tick);
  }

  /** Arc 的来源条件与空间查询复用引擎。只缓存候选点，规律提交后再按最终电量绘制。 */
  private observeArcs(): void {
    const arc = this.defs.project.definitions.modifiers.find(m => m.name === 'Arc');
    if (!arc || typeof arc.target !== 'object') throw new Error('缺少范围规律 Arc');
    const radius = arc.target.radius + 0.1; // 电弧特效略宽于作用范围
    const source = { all: arc.requirements };
    let nearby = new Int32Array(0);
    this.driver.observe({ name: 'ArcFlash', step: ctx => {
      this.arcs.clear();
      for (let i = 0; i < ctx.activeCount; i++) {
        const c = ctx.activeAt(i);
        if (!matches(ctx, source, c)) continue;
        if (nearby.length < this.view.pointCount) nearby = new Int32Array(this.view.pointCount);
        const n = ctx.nearby(c, radius, nearby);
        this.arcs.set(c, nearby.slice(0, n));
      }
    } });
  }

  private mass(object: number): number {
    let mass = 0;
    for (const p of this.view.objectPoints(object)) mass += shapeMass(this.view.pointShape(p));
    return mass;
  }

  private addFoe(kind: EnemyKind, object: number, points: readonly number[]): void {
    const v = this.view, d = this.defs;
    const info = KINDS[kind];
    const mass = this.mass(object);
    const core = points[0]!;
    const hp = v.attribute(core, d.attr.Health) ?? 1;
    const o = object * TRANSFORM_STRIDE;
    this.foes.set(core, {
      kind, info, object, core,
      wings: points.filter(p => this.materialAt(p) === 'WyvernWing'),
      mass, born: this.tick, lastHop: this.tick, phase: Math.floor(this.rng.next() * 12),
      x: v.transforms[o]!, y: v.transforms[o + 1]!, z: v.transforms[o + 2]!, vx: 0, vy: 0, vz: 0,
      yaw: this.rng.range(-Math.PI, Math.PI), hp, hpMax: hp, hit: -10, grounded: false, speed: 1,
      node: -1, best: Infinity, bestTick: this.tick, alive: true,
    });
    this.emit({ type: 'spawn', kind, x: v.transforms[o]!, y: v.transforms[o + 1]!, z: v.transforms[o + 2]! });
  }

  private onRemoved(r: RemovedPoint): void {
    const mat = this.materialAt(r.point);
    const v = this.view, T = this.defs.tag, A = this.defs.attr;
    // 烧尽的那一步，BurnOut 已把 Burning 换成 Charred，BurnAway 随后移除了这个点
    const burned = (v.hasTag(r.point, T.Burning) || v.hasTag(r.point, T.Charred)) && (v.attribute(r.point, A.Fuel) ?? 1) <= 0;
    const foe = this.foes.get(r.point);
    if (foe) {
      foe.alive = false;
      this.foes.delete(r.point);
      // 被心核吞没的不算击杀
      const h = this.level.heart;
      if (Math.hypot(r.x - h.x, r.y - (h.y + 1.3), r.z - h.z) < 1.6) {
        this.emit({ type: 'devoured', x: r.x, y: r.y, z: r.z, kind: foe.kind });
        this.emit({ type: 'removed', point: r.point, material: mat, x: r.x, y: r.y, z: r.z, burned });
        return;
      }
      const reward = foe.info.reward;
      this.stats.kills++;
      this.kills[foe.kind] = (this.kills[foe.kind] ?? 0) + 1;
      this.emit({ type: 'kill', x: r.x, y: r.y, z: r.z, kind: foe.kind, reward });
      if (v.hasTag(r.point, T.Frozen)) this.discover('shatter');
    }
    // 爆炸：引信烧完时被移除的火药与陨星（被震碎的不算）
    const explosive = v.hasTag(r.point, T.Explosive), cataclysm = v.hasTag(r.point, T.Cataclysm), shell = v.hasTag(r.point, T.Shell);
    if ((explosive || cataclysm || shell) && burned) {
      const big = cataclysm;
      const radius = big ? 5 : shell ? 2.2 : 3.3;
      this.stats.explosions++;
      this.emit({ type: 'explosion', x: r.x, y: r.y, z: r.z, radius, big });
      if (!this.replay) this.blast(r.x, r.y, r.z, radius, big ? 16 : shell ? 7 : 10, r.object);
      this.recentBlasts.push(this.tick);
      this.recentBlasts = this.recentBlasts.filter(t => this.tick - t < PHYSICS_HZ);
      if (this.recentBlasts.length >= 3) this.discover('chain');
    }
    if (mat === 'Levistone') this.discover('levitator');
    if (mat === 'ThinIce') this.discover('thinice');
    if ((mat === 'Plank' || mat === 'Beam') && burned) this.discover('bridge');
    this.emit({ type: 'removed', point: r.point, material: mat, x: r.x, y: r.y, z: r.z, burned });
  }
  private recentBlasts: number[] = [];

  // ------------------------------------------------------------------ 规律步之后的检查（10 Hz）

  private ruleTick(tick: number): void {
    const v = this.view, A = this.defs.attr, T = this.defs.tag;
    this.foeObjects.clear();
    for (const f of this.foes.values()) this.foeObjects.add(f.object);
    // 心核
    const hp = v.pointAlive[this.heartPoint] ? (v.attribute(this.heartPoint, A.Health) ?? 0) : 0;
    if (hp < this.heartHp - 1e-3) this.emit({ type: 'heartHit', damage: this.heartHp - hp, hp });
    this.heartHp = hp;
    // 敌人生命与速度
    for (const foe of this.foes.values()) {
      const h = v.attribute(foe.core, A.Health) ?? 0;
      if (h < foe.hp - 0.5) foe.hit = tick;
      foe.hp = h;
      foe.speed = v.attribute(foe.core, A.Speed) ?? 1;
    }
    if (this.burning.length < v.pointCount) {
      const grow = (a: Uint8Array) => { const n = new Uint8Array(v.pointCount * 2); n.set(a); return n; };
      this.burning = grow(this.burning);
      this.frozen = grow(this.frozen);
    }
    // 状态变化：着火、结冰（用于声音与提示）
    let burningNow = 0, liveWater = 0;
    for (let p = 0; p < v.pointCount; p++) {
      if (!v.pointAlive[p]) continue;
      const b = v.hasTag(p, T.Burning) ? 1 : 0;
      if (b) burningNow++;
      if (b && !this.burning[p]) {
        v.pointPosition(p, this.tmp);
        if (this.rng.next() < 0.25) this.emit({ type: 'ignite', x: this.tmp[0]!, y: this.tmp[1]!, z: this.tmp[2]! });
      }
      this.burning[p] = b;
      const f = v.hasTag(p, T.Frozen) ? 1 : 0;
      if (f && !this.frozen[p]) {
        v.pointPosition(p, this.tmp);
        this.emit({ type: 'freeze', x: this.tmp[0]!, y: this.tmp[1]!, z: this.tmp[2]! });
        if (v.hasTag(p, T.Water)) this.discover('icebridge');
      }
      this.frozen[p] = f;
      if (v.hasTag(p, T.Water) && (v.attribute(p, A.Charge) ?? 0) > 30) liveWater++;
      if (v.hasTag(p, T.Crust) && this.materialAt(p) === 'Lava') this.discover('crust');
    }
    this.stats.peakBurning = Math.max(this.stats.peakBurning, burningNow);
    if (burningNow > 24) this.discover('wildfire');
    if (liveWater > 3) this.discover('shockwater');
    for (const [c, candidates] of this.arcs) {
      if (!v.pointAlive[c]) continue;
      const targets: [number, number, number][] = [];
      for (const p of candidates) {
        if (!v.pointAlive[p] || (v.attribute(p, A.Charge) ?? 0) < 60) continue;
        const pos: [number, number, number] = [0, 0, 0];
        v.pointPosition(p, pos);
        targets.push(pos);
        if (targets.length === 24) break;
      }
      v.pointPosition(c, this.tmp);
      this.emit({ type: 'arc', x: this.tmp[0]!, y: this.tmp[1]!, z: this.tmp[2]!, targets });
    }
    if (this.replay) return;
    this.sinkAndFall();
    // 每半秒：重建障碍与流场
    if (tick % (PHYSICS_HZ / 2) === 0) {
      this.refreshObstacles();
      this.nav.update(v);
    }
    // 胜负
    if (this.state === 'playing') {
      if (this.heartHp <= 0) this.finish(false);
      else if (this.waveIndex >= this.waves - 1 && this.pending.length === 0 && this.foes.size === 0) this.finish(true);
    }
  }

  private finish(won: boolean): void {
    this.state = won ? 'won' : 'lost';
    this.emit({ type: 'end', won });
  }

  /** 掉出世界的东西移除；沉进深水、熔岩的杂物移除（敌人由溺水与灼烧规律处理） */
  private sinkAndFall(): void {
    const v = this.view, t = v.transforms;
    for (let o = 0; o < v.objectCount; o++) {
      if (!v.objectAlive(o) || this.driver.isFixed(o)) continue;
      const y = t[o * TRANSFORM_STRIDE + 1]!, x = t[o * TRANSFORM_STRIDE]!, z = t[o * TRANSFORM_STRIDE + 2]!;
      if (y < this.level.killY) {
        this.driver.command({ type: 'remove', object: o });
        continue;
      }
      const liquid = this.liquidAt(x, z);
      // 冰面上的窟窿：掉进冰湖的一切（包括敌人）都沉下去
      if (liquid && liquid.kind === 'ice' && !v.pointAlive[liquid.point] && y < liquid.level - 0.55) {
        this.driver.command({ type: 'remove', object: o });
        this.emit({ type: 'splash', x, y: liquid.level - 0.2, z, lava: false });
        continue;
      }
      if (this.foeObjects.has(o)) continue;
      if (liquid && (liquid.kind === 'deep' || liquid.kind === 'lava') && y < liquid.level + 0.9) {
        const frozen = this.view.hasTag(liquid.point, this.defs.tag.Frozen) || this.view.hasTag(liquid.point, this.defs.tag.Crust);
        if (frozen || !v.pointAlive[liquid.point]) { this.sink.delete(o); continue; }
        const s = (this.sink.get(o) ?? 0) + RULE_DT;
        this.sink.set(o, s);
        if (s > 0.7) {
          this.driver.command({ type: 'remove', object: o });
          this.sink.delete(o);
          this.emit({ type: 'splash', x, y: liquid.level, z, lava: liquid.kind === 'lava' });
        }
      } else this.sink.delete(o);
    }
  }

  private liquidGrid?: Map<number, BuiltLevel['liquids'][number]>;
  liquidAt(x: number, z: number) {
    if (!this.liquidGrid) {
      this.liquidGrid = new Map();
      for (const l of this.level.liquids) this.liquidGrid.set(l.z * this.level.width + l.x, l);
    }
    const fx = Math.floor(x), fz = Math.floor(z);
    if (fx < 0 || fz < 0 || fx >= this.level.width || fz >= this.level.depth) return undefined;
    return this.liquidGrid.get(fz * this.level.width + fx);
  }

  private foeObjects = new Set<number>();

  /** 动态物体（敌人除外）登记为导航障碍 */
  private refreshObstacles(): void {
    const v = this.view, nav = this.nav, T = this.defs.tag;
    nav.resetObstacles();
    const p = this.tmp;
    for (let o = 0; o < v.objectCount; o++) {
      if (!v.objectAlive(o) || this.foeObjects.has(o)) continue;
      const pts = v.objectPoints(o);
      const fixed = this.driver.isFixed(o);
      // 关卡里的固定物体已经在静态导航里处理过；动态的和玩家造的固定物体（荆棘）在这里登记
      if (fixed && o < this.level.objectCount) continue;
      for (const pt of pts) {
        if (v.hasTag(pt, T.Debris) || v.hasTag(pt, T.Enemy)) continue;
        const mat = this.materialAt(pt);
        if (mat === 'Plank' || mat === 'Beam' || mat === 'Ember' || mat === 'WaterOrb' || mat === 'Bolt' || mat === 'Shell') continue;
        const s = v.pointShape(pt);
        const r = s.kind === 'sphere' ? s.radius : Math.max(s.hx, s.hz);
        const h = s.kind === 'sphere' ? s.radius : s.hy;
        if (r < 0.2) continue;
        v.pointPosition(pt, p);
        const structure = v.hasTag(pt, T.Structure);
        const thorny = v.hasTag(pt, T.Thorny);
        const weight = thorny ? 9 : structure ? 7 : mat === 'Granite' ? 5 : 3;
        nav.addObstacle(p[0]! - r, p[0]! + r, p[2]! - r, p[2]! + r, p[1]! - h, p[1]! + h, weight);
      }
    }
  }

  // ------------------------------------------------------------------ 波次与生成

  startWave(): void {
    if (this.waveIndex >= this.waves - 1) return;
    this.waveIndex++;
    const wave = this.level.spec.waves[this.waveIndex]!;
    const now = this.tick;
    let cursor = 0;
    const swarm = this.level.spec.swarm ?? 1;
    for (const g of wave.groups) {
      const air = KINDS[g.kind].gait === 'fly';
      const rifts = this.level.rifts.map((r, i) => ({ r, i })).filter(({ r }) => r.air === air);
      const pool = rifts.length ? rifts : this.level.rifts.map((r, i) => ({ r, i }));
      const count = Math.max(1, Math.round(g.count * swarm)), every = g.every / Math.sqrt(swarm);
      for (let k = 0; k < count; k++) {
        const rift = g.rift ?? pool[(cursor++) % pool.length]!.i;
        this.pending.push({ at: now + Math.round(((g.delay ?? 0) + k * every) * PHYSICS_HZ), kind: g.kind, rift });
      }
    }
    this.pending.sort((a, b) => a.at - b.at);
    const last = this.pending.length ? this.pending[this.pending.length - 1]!.at : now;
    this.nextWaveAt = last * PHYSICS_DT + this.level.spec.pause;
    this.emit({ type: 'wave', index: this.waveIndex, total: this.waves });
  }

  private prefab(name: string, position: Vec3, over?: Overrides): ObjectDesc {
    return this.defs.prefab(name, position, { climate: this.level.spec.climate, ...over });
  }

  private impulse(object: number, ix: number, iy: number, iz: number): void {
    const t = this.view.transforms, o = object * TRANSFORM_STRIDE;
    if (!Number.isFinite(ix + iy + iz)) return;
    this.driver.command({ type: 'impulse', object, ix, iy, iz, px: t[o]!, py: t[o + 1]!, pz: t[o + 2]! });
  }

  private spawnFoe(p: Pending): void {
    const rift = this.level.rifts[p.rift] ?? this.level.rifts[0]!;
    const info = KINDS[p.kind];
    const scale = this.level.spec.hpScale;
    const jx = this.rng.range(-0.5, 0.5), jz = this.rng.range(-0.5, 0.5);
    const y = rift.air ? rift.y : rift.y + this.foeRadius(p.kind) + 0.2;
    const desc = this.prefab(info.prefab, [rift.x + jx, y, rift.z + jz], { hpScale: scale });
    this.driver.spawn(desc);
  }

  // ------------------------------------------------------------------ 敌人控制

  private control(foe: Foe, tick: number): void {
    if (!foe.alive || !this.view.pointAlive[foe.core]) return;
    const info = foe.info;
    const speed = foe.speed;
    // 被冻住、电晕时不算“卡住”；能动却 30 秒毫无进展的敌人就地消散（命令会记进日志，回放一致）
    if (speed <= 0.02) {
      // 长时间动弹不得（冻住、电晕）也算卡住，只是宽限更久
      foe.frozenFor = (foe.frozenFor ?? 0) + 1;
      if (foe.frozenFor < PHYSICS_HZ * 45) foe.bestTick = tick;
    } else foe.frozenFor = 0;
    if (tick - foe.bestTick > PHYSICS_HZ * 30 && tick % (PHYSICS_HZ / 2) === 0) {
      this.driver.command({ type: 'remove', object: foe.object });
      this.emit({ type: 'devoured', x: foe.x, y: foe.y, z: foe.z, kind: foe.kind });
      foe.bestTick = tick;
      return;
    }
    if (info.gait === 'fly') {
      if ((tick + foe.phase) % PHYSICS_STEPS_PER_RULE_STEP !== 0) return;
      const wingsOk = foe.wings.every(w => this.view.pointAlive[w] === 1);
      if (speed <= 0.02 || !wingsOk) return; // 冻住、被电晕、翅膀烧掉：掉下去
      this.fly(foe, speed);
      return;
    }
    if (speed <= 0.02) return;
    const interval = Math.round(info.interval * PHYSICS_HZ);
    if (tick - foe.lastHop < interval) return;
    // 是否着地：身体正下方的射线
    const r = this.foeRadius(foe.kind);
    const hit = { body: -1, distance: 0 };
    const down = this.view.raycast(foe.x, foe.y - r * 0.98 - 0.02, foe.z, 0, -1, 0, 1.5, hit);
    const gap = down ? hit.distance : 99;
    foe.grounded = gap < 0.16 && Math.abs(foe.vy) < 1.2;
    if (!foe.grounded) return;
    foe.lastHop = tick + Math.floor(this.rng.next() * 4);
    const node = this.nav.locate(foe.x, foe.y, foe.z, r);
    foe.node = node;
    let tx: number, ty: number, tz: number;
    const h = this.level.heart;
    if (node >= 0 && this.nav.next[node]! >= 0) {
      const target = this.nav.nodes[this.nav.ahead(node, info.gait === 'roll' ? 2 : 1)]!;
      tx = target.x + 0.5; ty = target.y; tz = target.z + 0.5;
      const dist = this.nav.dist[node]!;
      if (dist < foe.best - 0.5) { foe.best = dist; foe.bestTick = tick; }
    } else if (node >= 0 && this.nav.goals.includes(node)) {
      tx = h.x; ty = h.y; tz = h.z;
      foe.bestTick = tick;
    } else {
      // 没有路：径直扑向心核
      tx = h.x; ty = h.y; tz = h.z;
    }
    let dx = tx - foe.x, dz = tz - foe.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    // 卡住 4 秒以上就使劲跳一下（每 2 秒最多一次）；这个计时与“消散”用的进展计时分开
    const stuck = tick - foe.bestTick > 4 * PHYSICS_HZ && tick - (foe.kickTick ?? -999) > 2 * PHYSICS_HZ;
    if (stuck) foe.kickTick = tick;
    const vH = info.speed * Math.min(2, speed) * (stuck ? 1.3 : 1);
    const ground = foe.y - r - gap;
    const climb = Math.max(0, ty - ground);
    const lift = info.gait === 'roll' && climb < 0.2 && !stuck ? 0 : info.hop + climb + (stuck ? 0.6 : 0);
    const vy = lift > 0 ? Math.sqrt(2 * G * lift) : 0;
    const m = foe.mass;
    if (info.gait === 'roll') {
      const k = 0.45;
      this.impulse(foe.object, m * (dx * vH - foe.vx) * k, m * Math.max(0, vy - foe.vy), m * (dz * vH - foe.vz) * k);
    } else {
      this.impulse(foe.object, m * (dx * vH - foe.vx), m * (vy - foe.vy), m * (dz * vH - foe.vz));
    }
  }

  private fly(foe: Foe, speed: number): void {
    const h = this.level.heart;
    let dx = h.x - foe.x, dz = h.z - foe.z;
    const flat = Math.hypot(dx, dz) || 1;
    if (flat < foe.best - 0.5) { foe.best = flat; foe.bestTick = this.tick; }
    dx /= flat; dz /= flat;
    const alt = flat > 3.5 ? Math.max(this.cruise, h.y + (foe.info.altitude ?? 3)) : h.y + 1.2;
    const vH = foe.info.speed * Math.min(2, speed);
    const bob = Math.sin((this.tick + foe.phase * 13) * 0.09) * 0.6;
    const vyDes = Math.max(-2.5, Math.min(2.5, (alt - foe.y) * 1.4 + bob));
    const m = foe.mass;
    const k = 0.5;
    this.impulse(foe.object,
      m * (dx * vH - foe.vx) * k,
      m * ((vyDes - foe.vy) * k + G * RULE_DT),
      m * (dz * vH - foe.vz) * k);
  }

  // ------------------------------------------------------------------ 规划：摆放装置

  /** 装置的生成描述：物体原点在地面上，绕竖轴转 yaw */
  placementDesc(p: Placement): ObjectDesc {
    const desc = this.prefab(TOOLS[p.tool].prefab, [p.x, p.y + 0.02, p.z]);
    return { ...desc, rotation: quatY(p.yaw) };
  }

  private spawnPlacement(p: Placement): void {
    const object = this.driver.spawn(this.placementDesc(p));
    this.placements.push({ ...p });
    this.placedObjects.push(object);
  }

  /** 规划：放下一件装置，立即出现在沙盘里，路线随之重算 */
  place(p: Placement): void {
    if (!this.planning) return;
    this.spawnPlacement(p);
    this.settle();
  }

  /** 规划：一次放下好几件（比如一道墙），只结算一次 */
  placeMany(list: readonly Placement[]): void {
    if (!this.planning || !list.length) return;
    for (const p of list) this.spawnPlacement(p);
    this.settle();
  }

  /** 规划：整体换成另一份布置（撤销、清空、读档） */
  setPlan(list: readonly Placement[]): void {
    if (!this.planning) return;
    for (const o of this.placedObjects) this.driver.command({ type: 'remove', object: o });
    this.placements.length = 0;
    this.placedObjects.length = 0;
    for (const p of list) this.spawnPlacement(p);
    this.settle();
  }

  /** 规划：拿走第 i 件装置 */
  unplace(i: number): Placement | undefined {
    if (!this.planning || i < 0 || i >= this.placements.length) return undefined;
    this.driver.command({ type: 'remove', object: this.placedObjects[i]! });
    const [p] = this.placements.splice(i, 1);
    this.placedObjects.splice(i, 1);
    this.settle();
    return p;
  }

  /** 物体编号 → 第几件装置（不是装置时返回 -1） */
  placementOf(object: number): number {
    return this.placedObjects.indexOf(object);
  }

  /** 规划沙盘：执行命令、只走一步物理（不跑规律，什么都不会烧起来），再重算障碍和路线 */
  settle(): void {
    this.driver.settle();
    this.planVersion++;
    this.refreshObstacles();
    this.nav.update(this.view);
  }

  /** 每种装置已经用了几件 */
  used(tool: ToolId): number {
    let n = 0;
    for (const p of this.placements) if (p.tool === tool) n++;
    return n;
  }

  /**
   * 这里能不能放：必须落在可站立的表面上（地面、桥面、平台），不能压着深水或熔岩，
   * 不能贴着心核和裂隙，也不能和别的装置挤在一起。
   */
  canPlace(tool: ToolId, x: number, y: number, z: number, ignore = -1): boolean {
    const L = this.level, info = TOOLS[tool];
    if (x < 0.3 || z < 0.3 || x > L.width - 0.3 || z > L.depth - 0.3) return false;
    const node = this.nav.locate(x, y + 0.05, z, 0.05);
    if (node < 0) return false;
    const n = this.nav.nodes[node]!;
    if (Math.abs(n.y - y) > 0.35 || Math.hypot(n.x + 0.5 - x, n.z + 0.5 - z) > 1.05) return false;
    const liquid = this.liquidAt(x, z);
    if (liquid && (liquid.kind === 'deep' || liquid.kind === 'lava') && Math.abs(liquid.level - y) < 0.4) return false;
    const h = L.heart;
    if (Math.hypot(x - h.x, z - h.z) < 2.2 && Math.abs(y - h.y) < 2.5) return false;
    for (const r of L.rifts) if (!r.air && Math.hypot(x - r.x, z - r.z) < 2.0) return false;
    for (let i = 0; i < this.placements.length; i++) {
      if (i === ignore) continue;
      const p = this.placements[i]!;
      const gap = info.size + TOOLS[p.tool].size - (tool === 'wall' && p.tool === 'wall' ? 0.06 : 0);
      if (Math.hypot(p.x - x, p.z - z) < gap && Math.abs(p.y - y) < 1.2) return false;
    }
    return true;
  }

  /** 拖出来的一道墙：沿拖动方向每隔 1 米一块，最多 8 块 */
  wallCells(x: number, z: number, x2: number, z2: number): [number, number][] {
    const len = Math.hypot(x2 - x, z2 - z);
    const n = Math.max(1, Math.min(8, Math.round(len) + 1));
    const cells: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1);
      cells.push([x + (x2 - x) * t, z + (z2 - z) * t]);
    }
    return cells;
  }

  /** 竖直向下找表面高度（忽略高于 from 的东西） */
  groundAt(x: number, z: number, from = 40): number | null {
    const hit = { body: -1, distance: 0 };
    if (!this.view.raycast(x, from, z, 0, -1, 0, 120, hit)) return null;
    return from - hit.distance;
  }

  // ------------------------------------------------------------------ 装置（开战后自行运作）

  private devicesTick(tick: number): void {
    if (this.state !== 'playing') return;
    const scan = tick % PHYSICS_STEPS_PER_RULE_STEP === 0;
    for (const d of this.devices) {
      if (d.spent || tick < d.ready || !this.view.pointAlive[d.point]) continue;
      if (d.tool === 'gust') { if ((tick + d.phase) % FAN_PERIOD === 0) this.fanGust(d); continue; }
      if (d.tool === 'ballista') { this.ballista(d, tick); continue; }
      if (d.tool === 'flamer') { if ((tick + d.phase) % 18 === 0) this.flamer(d, tick); continue; }
      if (d.tool === 'well') { if ((tick + d.phase) % WELL_PERIOD === 0) this.wellPull(d); continue; }
      if (!scan) continue;
      if (d.tool === 'mortar') { this.mortar(d, tick); continue; }
      if (d.tool === 'pad') { this.padCheck(d, tick); continue; }
      if (d.tool === 'keg') this.kegCheck(d);
      else if (d.tool === 'boulder') this.rollerCheck(d, tick);
      else if (d.tool === 'meteor') this.beaconCheck(d);
    }
  }

  /** 火药桶：三个以上的敌人挤在 2 米内，或者大块头贴近，就点燃引信 */
  private kegCheck(d: Device): void {
    const v = this.view, p = this.tmp;
    v.pointPosition(d.point, p);
    let n = 0, big = false;
    for (const f of this.foes.values()) {
      if (!f.alive || f.info.gait === 'fly' || Math.abs(f.y - p[1]!) > 1.6) continue;
      const dist = Math.hypot(f.x - p[0]!, f.z - p[2]!);
      if (dist < 2.0) n++;
      if (dist < 1.7 && BIG_KINDS.has(f.kind)) big = true;
    }
    if (n < 3 && !big) return;
    // 换成一只已经点着、引信极短的同样的桶
    const o = v.pointObject[d.point]!, t = v.transforms, i = o * TRANSFORM_STRIDE;
    const desc = this.prefab(TOOLS.keg.prefab, [t[i]!, t[i + 1]!, t[i + 2]!], { attrs: { Fuel: 0.45, Temperature: 700 }, addTags: ['Burning'] });
    this.driver.command({ type: 'remove', object: o });
    this.driver.spawn({ ...desc, rotation: [t[i + 3]!, t[i + 4]!, t[i + 5]!, t[i + 6]!] });
    d.spent = true;
    this.emit({ type: 'fuse', x: p[0]!, y: p[1]!, z: p[2]! });
  }

  /** 滚石：停稳时，4.5 米内同一高度附近有敌人，就朝最近的那个滚过去 */
  private rollerCheck(d: Device, tick: number): void {
    const v = this.view, p = this.tmp, t = v.transforms, prev = this.driver.prev;
    const o = v.pointObject[d.point]!, i = o * TRANSFORM_STRIDE;
    if (i + 2 < prev.length) {
      const sp = Math.hypot(t[i]! - prev[i]!, t[i + 1]! - prev[i + 1]!, t[i + 2]! - prev[i + 2]!) / PHYSICS_DT;
      if (sp > 0.8) return;
    }
    v.pointPosition(d.point, p);
    const best = this.nearest(p[0]!, p[1]!, p[2]!, TOOLS.boulder.radius, 1.8, true);
    if (!best) return;
    // 瞄准敌人半秒后的位置
    const tx = best.x + best.vx * 0.5 - p[0]!, tz = best.z + best.vz * 0.5 - p[2]!;
    const len = Math.hypot(tx, tz) || 1;
    const m = shapeMass(v.pointShape(d.point));
    this.impulse(o, m * tx / len * 7.5, m * 1.4, m * tz / len * 7.5);
    d.ready = tick + 75;
    this.emit({ type: 'roll', x: p[0]!, y: p[1]!, z: p[2]! });
  }

  /** 鼓风机：朝风口方向的一个扇形里，所有动态物体被推开、掀起 */
  private fanGust(d: Device): void {
    const v = this.view, t = v.transforms, p = this.tmp;
    const horn = d.head;
    v.pointPosition(v.pointAlive[horn] ? horn : d.point, p);
    const ox = p[0]!, oy = p[1]!, oz = p[2]!;
    const dx = Math.sin(d.yaw), dz = Math.cos(d.yaw);
    const L = TOOLS.gust.radius;
    const self = v.pointObject[d.point];
    for (let o = 0; o < v.objectCount; o++) {
      if (o === self || !v.objectAlive(o) || this.driver.isFixed(o)) continue;
      const rx = t[o * TRANSFORM_STRIDE]! - ox, ry = t[o * TRANSFORM_STRIDE + 1]! - oy, rz = t[o * TRANSFORM_STRIDE + 2]! - oz;
      const along = rx * dx + rz * dz;
      if (along < 0.1 || along > L || ry < -2.5 || ry > 3.5) continue;
      const side = Math.abs(rx * dz - rz * dx);
      if (side > 0.7 + along * 0.32) continue;
      const m = this.mass(o);
      const k = 8 * (1 - (along / L) * 0.45) / Math.max(1, Math.sqrt(m * 1.2));
      this.impulse(o, m * dx * k, m * k * 0.32, m * dz * k);
    }
    this.emit({ type: 'gust', x: ox, y: oy, z: oz, radius: L, dx, dz });
  }

  /** 星坠信标：3 个以上的敌人（含飞行的）聚在 3.2 米内，或巨物靠近，就召来陨星，信标随之碎裂 */
  private beaconCheck(d: Device): void {
    const v = this.view, p = this.tmp;
    v.pointPosition(d.point, p);
    let n = 0, cx = 0, cz = 0, vx = 0, vz = 0;
    let big: Foe | null = null;
    for (const f of this.foes.values()) {
      if (!f.alive || Math.abs(f.y - p[1]!) > 5) continue;
      const dist = Math.hypot(f.x - p[0]!, f.z - p[2]!);
      if (dist > 3.2) continue;
      n++; cx += f.x; cz += f.z; vx += f.vx; vz += f.vz;
      if (BIG_KINDS.has(f.kind) && dist < 3) big = f;
    }
    if (n < 3 && !big) return;
    const tx = big ? big.x + big.vx : cx / n + vx / n, tz = big ? big.z + big.vz : cz / n + vz / n;
    const gy = this.groundAt(tx, tz, p[1]! + 6) ?? p[1]!;
    this.meteor(tx, gy, tz);
    this.driver.command({ type: 'remove', object: v.pointObject[d.point]! });
    d.spent = true;
    this.emit({ type: 'beacon', x: p[0]!, y: p[1]!, z: p[2]!, tx, ty: gy, tz });
  }

  /** 离 (x, y, z) 最近、在 range 以内的敌人 */
  private nearest(x: number, y: number, z: number, range: number, dy: number, ground: boolean): Foe | null {
    let best: Foe | null = null, bestD = range;
    for (const f of this.foes.values()) {
      if (!f.alive || (ground && f.info.gait === 'fly') || Math.abs(f.y - y) > dy) continue;
      const d = Math.hypot(f.x - x, f.z - z);
      if (d < bestD) { bestD = d; best = f; }
    }
    return best;
  }

  /** 弩塔：每 0.9 秒朝最近的敌人（含飞行的）射出一支真实飞行的弩箭 */
  private ballista(d: Device, tick: number): void {
    const v = this.view, p = this.tmp;
    v.pointPosition(d.head, p);
    const sx = p[0]!, sy = p[1]! + 0.1, sz = p[2]!;
    const f = this.nearest(sx, sy, sz, TOOLS.ballista.radius, 7, false);
    if (!f) return;
    const speed = 24;
    let t = Math.hypot(f.x - sx, f.y - sy, f.z - sz) / speed;
    const tx = f.x + f.vx * t, ty = f.y + f.vy * t * 0.5, tz = f.z + f.vz * t;
    t = Math.max(0.05, Math.hypot(tx - sx, ty - sy, tz - sz) / speed);
    const dx = tx - sx, dz = tz - sz, h = Math.hypot(dx, dz) || 1;
    const vx = dx / t, vz = dz / t, vy = (ty - sy) / t + 0.5 * G * t;
    const yaw = Math.atan2(dx, dz), pitch = Math.atan2(vy, Math.hypot(vx, vz));
    // 箭从弩臂前方出膛，不和塔身重叠
    const ox = sx + (dx / h) * 1.0, oz = sz + (dz / h) * 1.0;
    const desc = { ...this.prefab('Bolt', [ox, sy, oz]), rotation: yawPitch(yaw, pitch) };
    this.launch(desc, vx, vy, vz);
    d.aim = yaw;
    d.ready = tick + 54;
    this.emit({ type: 'shot', tool: 'ballista', x: ox, y: sy, z: oz, tx, ty, tz });
  }

  /** 臼炮：每 2.7 秒朝 3~11 米内最密的地面敌群抛一发炮弹，引信按飞行时间截好 */
  private mortar(d: Device, tick: number): void {
    const v = this.view, p = this.tmp;
    v.pointPosition(d.head, p);
    const sx = p[0]!, sy = p[1]! + 0.6, sz = p[2]!;
    const foes = [...this.foes.values()].filter(f => f.alive && f.info.gait !== 'fly');
    let best: Foe | null = null, bestN = 0;
    for (const f of foes) {
      const dist = Math.hypot(f.x - sx, f.z - sz);
      if (dist < 3 || dist > TOOLS.mortar.radius || f.y < sy - 9) continue;
      let n = 0;
      for (const g of foes) if (Math.hypot(g.x - f.x, g.z - f.z) < 2) n++;
      if (n > bestN) { bestN = n; best = f; }
    }
    if (!best) return;
    const T = 0.95 + Math.hypot(best.x - sx, best.z - sz) * 0.07;
    const tx = best.x + best.vx * T * 0.85, tz = best.z + best.vz * T * 0.85;
    const ty = this.groundAt(tx, tz, best.y + 2) ?? best.y;
    const vx = (tx - sx) / T, vz = (tz - sz) / T, vy = (ty + 0.2 - sy + 0.5 * G * T * T) / T;
    const desc = this.prefab('Shell', [sx, sy, sz], { attrs: { Fuel: T + 0.04 } });
    this.launch(desc, vx, vy, vz);
    d.aim = Math.atan2(tx - sx, tz - sz);
    d.ready = tick + 162;
    this.emit({ type: 'shot', tool: 'mortar', x: sx, y: sy, z: sz, tx, ty, tz });
  }

  /** 喷火塔：敌人进入 3.8 米就每 0.3 秒喷出两团火焰（真实的燃烧点，落到哪儿烧到哪儿） */
  private flamer(d: Device, tick: number): void {
    const v = this.view, p = this.tmp;
    v.pointPosition(d.head, p);
    const sx = p[0]!, sy = p[1]!, sz = p[2]!;
    const f = this.nearest(sx, sy, sz, TOOLS.flamer.radius, 2.5, true);
    if (!f) return;
    const dx = f.x - sx, dz = f.z - sz, h = Math.hypot(dx, dz) || 1;
    d.aim = Math.atan2(dx, dz);
    for (let k = 0; k < 2; k++) {
      const a = (this.rng.next() - 0.5) * 0.4, c = Math.cos(a), s = Math.sin(a);
      const ux = (dx / h) * c - (dz / h) * s, uz = (dx / h) * s + (dz / h) * c;
      const speed = 6.5 + this.rng.next() * 2.5;
      const desc = this.prefab('FlameJet', [sx + ux * 0.78, sy + 0.05, sz + uz * 0.78]);
      this.launch(desc, ux * speed, (f.y - sy) * 0.6 + 1.4, uz * speed);
    }
    d.ready = tick + 1;
    this.emit({ type: 'shot', tool: 'flamer', x: sx, y: sy, z: sz, tx: f.x, ty: f.y, tz: f.z });
  }

  /** 弹射板：踩上来的地面敌人朝板子的方向弹飞（越重的飞得越近） */
  private padCheck(d: Device, tick: number): void {
    const v = this.view, p = this.tmp;
    v.pointPosition(d.point, p);
    const dx = Math.sin(d.yaw), dz = Math.cos(d.yaw);
    let fired = false;
    for (const f of this.foes.values()) {
      if (!f.alive || f.info.gait === 'fly' || f.y < p[1]! - 0.3 || f.y > p[1]! + 1.8) continue;
      if (Math.hypot(f.x - p[0]!, f.z - p[2]!) > 0.95) continue;
      const k = Math.min(1, 2 / Math.sqrt(Math.max(0.25, f.mass)));
      this.impulse(f.object, f.mass * (dx * 5.5 * k - f.vx), f.mass * (9 * k - f.vy), f.mass * (dz * 5.5 * k - f.vz));
      f.lastHop = tick + 30;
      fired = true;
    }
    if (!fired) return;
    d.ready = tick + 48;
    this.emit({ type: 'launch', x: p[0]!, y: p[1]!, z: p[2]!, dx, dz });
  }

  /** 引力石：把 5 米内的敌人（含飞行的）一起拽向自己 */
  private wellPull(d: Device): void {
    const v = this.view, p = this.tmp;
    v.pointPosition(d.point, p);
    const R = TOOLS.well.radius;
    let n = 0;
    for (const f of this.foes.values()) {
      if (!f.alive || Math.abs(f.y - p[1]!) > 3.5) continue;
      const rx = p[0]! - f.x, rz = p[2]! - f.z, dist = Math.hypot(rx, rz);
      if (dist > R || dist < 0.9) continue;
      const s = (0.75 * (2.2 + dist * 0.9)) / dist;
      this.impulse(f.object, f.mass * (rx * s - f.vx * 0.5), f.mass * (2.6 - f.vy * 0.5), f.mass * (rz * s - f.vz * 0.5));
      n++;
    }
    if (n) this.emit({ type: 'pull', x: p[0]!, y: p[1]!, z: p[2]!, radius: R });
  }

  /** 一颗陨星沿抛物线落在 (x, y, z)，1.35 秒后落地引爆 */
  private meteor(x: number, y: number, z: number): void {
    const T = 1.35;
    const sx = x - 9, sy = y + 24, sz = z - 5;
    const vx = (x - sx) / T, vz = (z - sz) / T;
    const vy = (y + 0.85 - sy + 0.5 * G * T * T) / T;
    const desc = this.prefab('Meteor', [sx, sy, sz], { attrs: { Fuel: T + 0.05 } });
    this.launch(desc, vx, vy, vz);
  }

  /** 给刚生成的物体一个初速度（冲量 = 质量 × 速度） */
  private launch(desc: ObjectDesc, vx: number, vy: number, vz: number): void {
    const object = this.driver.spawn(desc);
    const m = descMass(desc);
    this.driver.command({ type: 'impulse', object, ix: m * vx, iy: m * vy, iz: m * vz, px: desc.position[0], py: desc.position[1], pz: desc.position[2] });
  }

  /** 爆炸：给范围内的动态物体径向冲量 */
  private blast(x: number, y: number, z: number, radius: number, power: number, skip: number): void {
    const v = this.view, t = v.transforms;
    for (let o = 0; o < v.objectCount; o++) {
      if (o === skip || !v.objectAlive(o) || this.driver.isFixed(o)) continue;
      const ox = t[o * TRANSFORM_STRIDE]!, oy = t[o * TRANSFORM_STRIDE + 1]!, oz = t[o * TRANSFORM_STRIDE + 2]!;
      let dx = ox - x, dy = oy - y, dz = oz - z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > radius) continue;
      const len = dist || 1;
      dx /= len; dy /= len; dz /= len;
      dy = Math.max(dy, 0) + 0.75;
      const n = Math.hypot(dx, dy, dz);
      const k = Math.pow(1 - dist / radius, 0.6) * power;
      const m = this.mass(o);
      // 重物不会飞得像轻物一样远
      const vel = k / Math.max(1, Math.sqrt(m * 1.2));
      this.impulse(o, m * vel * dx / n, m * vel * dy / n, m * vel * dz / n);
    }
  }

  // ------------------------------------------------------------------ 灾害

  private hazards(t: number): void {
    const list = this.level.spec.hazards ?? [];
    list.forEach((h, i) => {
      if (t < this.hazardAt[i]!) return;
      this.hazardAt[i] = t + h.every * this.rng.range(0.7, 1.3);
      const L = this.level;
      if (h.kind === 'lavabomb') {
        const vents = L.decor.filter(dc => dc.kind === 'vent');
        const vent = vents.length ? this.rng.pick(vents) : { x: L.width / 2, y: 2, z: L.depth / 2 };
        for (let k = 0; k < 2; k++) {
          const desc = this.prefab('LavaBomb', [vent.x, vent.y + 1, vent.z]);
          const ang = this.rng.range(0, Math.PI * 2), sp = this.rng.range(2.5, 6);
          this.launch(desc, Math.cos(ang) * sp, this.rng.range(7, 10), Math.sin(ang) * sp);
        }
      } else if (h.kind === 'starfall') {
        const x = this.rng.range(2, L.width - 2), z = this.rng.range(2, L.depth - 2);
        const desc = this.prefab('Starfall', [x - 4, 22, z - 3]);
        this.launch(desc, 3, -10, 2.2);
      } else if (h.kind === 'lightning') {
        // 落雷：瞬间出现又消失的线圈点，放一次电
        const foes = [...this.foes.values()];
        const target = foes.length && this.rng.chance(0.3) ? this.rng.pick(foes) : null;
        const x = target ? target.x + this.rng.range(-1, 1) : this.rng.range(1, L.width - 1);
        const z = target ? target.z + this.rng.range(-1, 1) : this.rng.range(1, L.depth - 1);
        const gy = this.groundAt(x, z) ?? 0;
        this.driver.spawn(this.prefab('Lightning', [x, gy + 0.4, z]));
        this.emit({ type: 'lightning', x, y: gy, z });
      }
    });
  }

  destroy(): void {
    this.listeners.length = 0;
    this.driver.destroy();
  }
}

/** 先绕竖轴转 yaw、再抬头 pitch 的四元数（局部 +z 指向前方） */
function yawPitch(yaw: number, pitch: number): Quat {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(-pitch / 2), sp = Math.sin(-pitch / 2);
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}
