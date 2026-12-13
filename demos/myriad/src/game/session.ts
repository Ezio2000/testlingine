// 一局游戏：模拟 + 导航 + 敌人控制 + 工具 + 波次。
// 宿主只做两件事：读只读视图、下命令（生成、冲量、移除）。伤害、燃烧、冻结、导电、爆炸
// 全由 data/ 里的规律决定。回放模式下不下任何命令，只按日志重放，画面由同样的状态推导。
import type { CommandLog, ObjectDesc, SimEvent } from '@ningine/core';
import { OBJECT_SPLIT } from '@ningine/core';
import { Defs, descMass, shapeMass } from '../core/defs';
import type { Overrides } from '../core/defs';
import { Driver, STEP, type RemovedPoint } from '../core/driver';
import { Rng } from '../core/rng';
import type { BuiltLevel, EnemyKind, ToolId } from '../levels/types';
import { CORE_KIND, KINDS, TOOLS, type KindInfo } from './kinds';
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
  | { type: 'tool'; tool: ToolId; x: number; y: number; z: number }
  | { type: 'arc'; x: number; y: number; z: number; targets: [number, number, number][] }
  | { type: 'ignite'; x: number; y: number; z: number }
  | { type: 'freeze'; x: number; y: number; z: number }
  | { type: 'gust'; x: number; y: number; z: number; radius: number }
  | { type: 'lightning'; x: number; y: number; z: number }
  | { type: 'wave'; index: number; total: number }
  | { type: 'discovery'; key: string }
  | { type: 'end'; won: boolean };

export interface Foe {
  kind: EnemyKind;
  info: KindInfo;
  object: number;
  core: number;
  points: number[];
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
interface Action { tool: ToolId; x: number; y: number; z: number; x2?: number; z2?: number }

export class Session {
  readonly driver: Driver;
  readonly nav: Nav;
  readonly rng: Rng;
  readonly foes = new Map<number, Foe>();
  readonly replay: boolean;
  energy: number;
  heartHp: number;
  readonly heartMax: number;
  waveIndex = -1;
  nextWaveAt: number;
  state: 'playing' | 'won' | 'lost' = 'playing';
  /** 点编号 → 材料名（含运行中生成的点） */
  readonly pointMat: string[] = [];
  objFixed = new Uint8Array(256);
  private knownObjects = 0;
  private fromSplit = new Set<number>();
  private knownPoints = 0;
  private pending: Pending[] = [];
  private actions: Action[] = [];
  private listeners: ((e: GameEvent) => void)[] = [];
  private spawnedObjects = 0;
  private spawnedPoints = 0;
  private acc = 0;
  private sink = new Map<number, number>();
  private coils = new Set<number>();
  private coilCharge = new Map<number, number>();
  private burning = new Uint8Array(256);
  private frozen = new Uint8Array(256);
  private found = new Set<string>();
  private endAt = -1;
  private hazardAt: number[] = [];
  private cruise: number;
  private tmp = [0, 0, 0];
  readonly heartPoint: number;
  readonly kills: Record<string, number> = {};
  readonly stats = { kills: 0, explosions: 0, toolsUsed: 0, peakBurning: 0 };

  constructor(readonly defs: Defs, readonly level: BuiltLevel, replay?: CommandLog) {
    this.replay = !!replay;
    this.driver = new Driver(defs.project, level.scene, replay);
    this.rng = new Rng(level.spec.seed * 31 + 7);
    this.nav = new Nav(level, defs, this.driver.view);
    this.energy = level.spec.energy.start;
    this.heartPoint = level.heart.point;
    this.heartHp = this.heartMax = this.driver.view.attribute(this.heartPoint, defs.attr.Health) ?? 100;
    this.nextWaveAt = 20;
    let maxY = 0;
    for (const s of level.surfaces) maxY = Math.max(maxY, s.y);
    this.cruise = maxY + 2.2;
    for (const h of level.spec.hazards ?? []) this.hazardAt.push(h.start);
    // 关卡物体：固定与否来自场景数据
    level.scene.objects.forEach((o, i) => this.setFixed(i, o.fixed ?? false));
    this.classify();
    this.refreshObstacles();
    this.nav.update(this.driver.view);
  }

  get view() { return this.driver.view; }
  get tick() { return this.driver.tick; }
  get time() { return this.driver.tick * STEP; }
  get alpha() { return this.acc / STEP; }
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

  private setFixed(o: number, fixed: boolean): void {
    if (o >= this.objFixed.length) {
      const n = new Uint8Array(Math.max(o + 1, this.objFixed.length * 2));
      n.set(this.objFixed);
      this.objFixed = n;
    }
    this.objFixed[o] = fixed ? 1 : 0;
  }

  // ------------------------------------------------------------------ 推进

  /** 按真实时间推进，返回本帧走了几步。 */
  update(dt: number, speed: number): number {
    this.acc += Math.min(dt, 0.1) * speed;
    let steps = 0;
    const max = Math.ceil(5 * speed);
    while (this.acc >= STEP && steps < max) {
      this.step();
      this.acc -= STEP;
      steps++;
    }
    if (this.acc > STEP) this.acc = STEP * 0.99;
    return steps;
  }

  step(): void {
    this.spawnedObjects = 0;
    this.spawnedPoints = 0;
    this.driver.step({
      before: tick => this.before(tick),
      after: (tick, events, removed, rule) => this.after(tick, events, removed, rule),
    });
  }

  private before(tick: number): void {
    if (this.state !== 'playing') return;
    const t = tick * STEP;
    // 波次
    if (this.waveIndex < this.waves - 1 && this.pending.length === 0 && t >= this.nextWaveAt) this.startWave();
    while (this.pending.length && this.pending[0]!.at <= tick) this.spawnFoe(this.pending.shift()!);
    // 玩家动作
    for (const a of this.actions.splice(0)) this.perform(a);
    // 灾害
    this.hazards(t);
    // 敌人
    for (const foe of this.foes.values()) this.control(foe, tick);
  }

  private after(tick: number, events: readonly SimEvent[], removed: readonly RemovedPoint[], rule: boolean): void {
    const v = this.view;
    // 拆分出的新物体继承固定属性
    for (const e of events) {
      if (e.kind === OBJECT_SPLIT) {
        this.setFixed(e.object, this.objFixed[e.other] === 1);
        this.fromSplit.add(e.object);
        const p = this.tmp;
        v.pointPosition(e.point, p);
        this.emit({ type: 'split', x: p[0]!, y: p[1]!, z: p[2]! });
      }
    }
    this.classify();
    for (const r of removed) this.onRemoved(r);
    // 估计敌人速度、朝向
    const t = v.transforms, prev = this.driver.prev;
    for (const foe of this.foes.values()) {
      const o = foe.object * 7;
      foe.x = t[o]!; foe.y = t[o + 1]!; foe.z = t[o + 2]!;
      if (prev[o + 3] !== 0 || prev[o + 6] !== 0) {
        foe.vx = (t[o]! - prev[o]!) / STEP;
        foe.vy = (t[o + 1]! - prev[o + 1]!) / STEP;
        foe.vz = (t[o + 2]! - prev[o + 2]!) / STEP;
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
  }

  /** 新出现的物体：登记材料，识别敌人、雷塔 */
  private classify(): void {
    const v = this.view;
    for (let p = this.knownPoints; p < v.pointCount; p++) this.pointMat[p] = this.defs.matName[v.pointMaterial[p]!]!;
    this.knownPoints = v.pointCount;
    if (this.burning.length < v.pointCount) {
      const grow = (a: Uint8Array) => { const n = new Uint8Array(v.pointCount * 2); n.set(a); return n; };
      this.burning = grow(this.burning);
      this.frozen = grow(this.frozen);
    }
    for (let o = this.knownObjects; o < v.objectCount; o++) {
      const pts = v.objectPoints(o);
      if (!pts.length) continue;
      const mat = this.pointMat[pts[0]!]!;
      const spawned = o >= this.level.objectCount && !this.fromSplit.has(o);
      // 运行中生成的物体：荆棘和落雷是固定的，其余都是动态的（回放时也能这样推断）
      if (spawned) this.setFixed(o, mat === 'Bramble' || (mat === 'TeslaCoil' && pts.length === 1));
      const kind = CORE_KIND.get(mat);
      if (kind && spawned) this.addFoe(kind, o, [...pts]);
      for (const p of pts) {
        if (this.pointMat[p] !== 'TeslaCoil') continue;
        this.coils.add(p);
        // 落雷带着寿命出生：视为刚放过电
        this.coilCharge.set(p, v.hasAttribute(p, this.defs.attr.Life) ? 100 : 0);
      }
    }
    this.knownObjects = v.objectCount;
    this.fromSplit.clear();
  }

  private addFoe(kind: EnemyKind, object: number, points: number[]): void {
    const v = this.view, d = this.defs;
    const info = KINDS[kind];
    let mass = 0;
    for (const p of points) mass += shapeMass(v.pointShape(p));
    const core = points[0]!;
    const hp = v.attribute(core, d.attr.Health) ?? 1;
    const o = object * 7;
    this.foes.set(core, {
      kind, info, object, core, points,
      wings: points.filter(p => this.pointMat[p] === 'WyvernWing'),
      mass, born: this.tick, lastHop: this.tick, phase: Math.floor(this.rng.next() * 12),
      x: v.transforms[o]!, y: v.transforms[o + 1]!, z: v.transforms[o + 2]!, vx: 0, vy: 0, vz: 0,
      yaw: this.rng.range(-Math.PI, Math.PI), hp, hpMax: hp, hit: -10, grounded: false, speed: 1,
      node: -1, best: Infinity, bestTick: this.tick, alive: true,
    });
  }

  private onRemoved(r: RemovedPoint): void {
    const mat = this.pointMat[r.point] ?? '';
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
      if (!this.replay && this.state === 'playing') this.energy = Math.min(this.level.spec.energy.max, this.energy + reward);
      this.stats.kills++;
      this.kills[foe.kind] = (this.kills[foe.kind] ?? 0) + 1;
      this.emit({ type: 'kill', x: r.x, y: r.y, z: r.z, kind: foe.kind, reward });
      if (v.hasTag(r.point, T.Frozen)) this.discover('shatter');
    }
    // 爆炸：引信烧完时被移除的火药与陨星（被震碎的不算）
    const explosive = v.hasTag(r.point, T.Explosive), cataclysm = v.hasTag(r.point, T.Cataclysm);
    if ((explosive || cataclysm) && burned) {
      const big = cataclysm;
      const radius = big ? 5 : 3.3;
      this.stats.explosions++;
      this.emit({ type: 'explosion', x: r.x, y: r.y, z: r.z, radius, big });
      if (!this.replay) this.blast(r.x, r.y, r.z, radius, big ? 16 : 10, r.object);
      this.recentBlasts.push(this.tick);
      this.recentBlasts = this.recentBlasts.filter(t => this.tick - t < 60);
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
    const v = this.view, d = this.defs, A = d.attr, T = d.tag;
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
      if (v.hasTag(p, T.Crust) && this.pointMat[p] === 'Lava') this.discover('crust');
    }
    this.stats.peakBurning = Math.max(this.stats.peakBurning, burningNow);
    if (burningNow > 24) this.discover('wildfire');
    if (liveWater > 3) this.discover('shockwater');
    // 雷塔放电：线圈电量从满跌到零 → 找出刚被电到 90 的点
    for (const c of this.coils) {
      if (!v.pointAlive[c]) { this.coils.delete(c); continue; }
      const now = v.attribute(c, A.Charge) ?? 0;
      const before = this.coilCharge.get(c) ?? 0;
      this.coilCharge.set(c, now);
      if (before > 80 && now < 20) {
        v.pointPosition(c, this.tmp);
        const [cx, cy, cz] = this.tmp as [number, number, number];
        const targets: [number, number, number][] = [];
        const q = [0, 0, 0];
        for (let p = 0; p < v.pointCount && targets.length < 24; p++) {
          if (!v.pointAlive[p] || p === c) continue;
          const ch = v.attribute(p, A.Charge) ?? 0;
          if (ch < 60) continue;
          v.pointPosition(p, q);
          if (Math.hypot(q[0]! - cx, q[1]! - cy, q[2]! - cz) <= 3.3) targets.push([q[0]!, q[1]!, q[2]!]);
        }
        this.emit({ type: 'arc', x: cx, y: cy, z: cz, targets });
      }
    }
    if (this.replay) {
      if (this.driver.replayDone && this.foes.size === 0 && this.endAt < 0) this.endAt = this.time;
      return;
    }
    this.sinkAndFall();
    // 每半秒：重建障碍与流场
    if (tick % 30 === 0) {
      this.refreshObstacles();
      this.nav.update(v);
    }
    // 能量
    if (this.state === 'playing') {
      const s = this.level.spec.energy;
      this.energy = Math.min(s.max, this.energy + s.regen * 0.1);
    }
    // 胜负
    if (this.state === 'playing') {
      if (this.heartHp <= 0) this.finish(false);
      else if (this.waveIndex >= this.waves - 1 && this.pending.length === 0 && this.foes.size === 0) this.finish(true);
    }
  }

  private finish(won: boolean): void {
    this.state = won ? 'won' : 'lost';
    this.endAt = this.time;
    this.emit({ type: 'end', won });
  }

  /** 掉出世界的东西移除；沉进深水、熔岩的杂物移除（敌人由溺水与灼烧规律处理） */
  private sinkAndFall(): void {
    const v = this.view, t = v.transforms;
    for (let o = 0; o < v.objectCount; o++) {
      if (!v.objectAlive(o) || this.objFixed[o]) continue;
      const y = t[o * 7 + 1]!, x = t[o * 7]!, z = t[o * 7 + 2]!;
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
      if (this.isFoeObject(o)) continue;
      if (liquid && (liquid.kind === 'deep' || liquid.kind === 'lava') && y < liquid.level + 0.9) {
        const frozen = this.view.hasTag(liquid.point, this.defs.tag.Frozen) || this.view.hasTag(liquid.point, this.defs.tag.Crust);
        if (frozen || !v.pointAlive[liquid.point]) { this.sink.delete(o); continue; }
        const s = (this.sink.get(o) ?? 0) + 0.1;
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
  private isFoeObject(o: number): boolean { return this.foeObjects.has(o); }

  /** 动态物体（敌人除外）登记为导航障碍 */
  private refreshObstacles(): void {
    const v = this.view, nav = this.nav, T = this.defs.tag;
    nav.resetObstacles();
    const p = this.tmp;
    for (let o = 0; o < v.objectCount; o++) {
      if (!v.objectAlive(o) || this.foeObjects.has(o)) continue;
      const pts = v.objectPoints(o);
      const fixed = this.objFixed[o] === 1;
      // 关卡里的固定物体已经在静态导航里处理过；动态的和玩家造的固定物体（荆棘）在这里登记
      if (fixed && o < this.level.objectCount) continue;
      for (const pt of pts) {
        if (v.hasTag(pt, T.Debris) || v.hasTag(pt, T.Enemy)) continue;
        const mat = this.pointMat[pt]!;
        if (mat === 'Plank' || mat === 'Beam' || mat === 'Ember' || mat === 'WaterOrb') continue;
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
    for (const g of wave.groups) {
      const air = KINDS[g.kind].gait === 'fly';
      const rifts = this.level.rifts.map((r, i) => ({ r, i })).filter(({ r }) => r.air === air);
      const pool = rifts.length ? rifts : this.level.rifts.map((r, i) => ({ r, i }));
      for (let k = 0; k < g.count; k++) {
        const rift = g.rift ?? pool[(cursor++) % pool.length]!.i;
        this.pending.push({ at: now + Math.round(((g.delay ?? 0) + k * g.every) * 60), kind: g.kind, rift });
      }
    }
    this.pending.sort((a, b) => a.at - b.at);
    const last = this.pending.length ? this.pending[this.pending.length - 1]!.at : now;
    this.nextWaveAt = last * STEP + this.level.spec.pause;
    this.emit({ type: 'wave', index: this.waveIndex, total: this.waves });
  }

  /** 提前召唤下一波：剩余等待时间折算成能量 */
  callNextWave(): void {
    if (this.replay || this.state !== 'playing' || this.pending.length) return;
    const bonus = Math.max(0, Math.min(8, (this.nextWaveAt - this.time) * 0.25));
    this.energy = Math.min(this.level.spec.energy.max, this.energy + bonus);
    this.nextWaveAt = this.time;
  }

  private climateOver(): Overrides { return { climate: this.level.spec.climate }; }

  private spawn(desc: ObjectDesc): { object: number; first: number } {
    const v = this.view;
    const object = v.objectCount + this.spawnedObjects;
    const first = v.pointCount + this.spawnedPoints;
    this.spawnedObjects++;
    this.spawnedPoints += desc.points.length;
    this.driver.command({ type: 'spawn', desc });
    return { object, first };
  }

  private impulse(object: number, ix: number, iy: number, iz: number): void {
    const t = this.view.transforms, o = object * 7;
    if (!Number.isFinite(ix + iy + iz)) return;
    this.driver.command({ type: 'impulse', object, ix, iy, iz, px: t[o]!, py: t[o + 1]!, pz: t[o + 2]! });
  }

  private spawnFoe(p: Pending): void {
    const rift = this.level.rifts[p.rift] ?? this.level.rifts[0]!;
    const info = KINDS[p.kind];
    const scale = this.level.spec.hpScale;
    const jx = this.rng.range(-0.5, 0.5), jz = this.rng.range(-0.5, 0.5);
    const y = rift.air ? rift.y : rift.y + info.radius + 0.2;
    const desc = this.defs.prefab(info.prefab, [rift.x + jx, y, rift.z + jz], this.climateOver(), (_, mat) => {
      const hp = this.defs.materialValue(this.defs.material(mat), 'Health');
      return hp !== null ? { attrs: { Health: hp * scale } } : undefined;
    });
    this.spawn(desc);
    this.emit({ type: 'spawn', kind: p.kind, x: rift.x, y: rift.y, z: rift.z });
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
      if (foe.frozenFor < 60 * 45) foe.bestTick = tick;
    } else foe.frozenFor = 0;
    if (tick - foe.bestTick > 60 * 30 && tick % 30 === 0) {
      this.driver.command({ type: 'remove', object: foe.object });
      this.emit({ type: 'devoured', x: foe.x, y: foe.y, z: foe.z, kind: foe.kind });
      foe.bestTick = tick;
      return;
    }
    if (info.gait === 'fly') {
      if ((tick + foe.phase) % 6 !== 0) return;
      const wingsOk = foe.wings.every(w => this.view.pointAlive[w] === 1);
      if (speed <= 0.02 || !wingsOk) return; // 冻住、被电晕、翅膀烧掉：掉下去
      this.fly(foe, speed);
      return;
    }
    if (speed <= 0.02) return;
    const interval = Math.round(info.interval * 60);
    if (tick - foe.lastHop < interval) return;
    // 是否着地：身体正下方的射线
    const r = info.radius;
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
    const stuck = tick - foe.bestTick > 240 && tick - (foe.kickTick ?? -999) > 120;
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
      m * ((vyDes - foe.vy) * k + G * 0.1),
      m * (dz * vH - foe.vz) * k);
  }

  // ------------------------------------------------------------------ 玩家工具

  canAfford(tool: ToolId, count = 1): boolean {
    return this.energy >= TOOLS[tool].cost * count - 1e-6;
  }

  /** 使用工具。返回是否成功（能量是否足够）。 */
  use(tool: ToolId, x: number, y: number, z: number, x2?: number, z2?: number): boolean {
    if (this.replay || this.state !== 'playing') return false;
    let count = 1;
    if (tool === 'wall' && x2 !== undefined && z2 !== undefined) count = this.wallCells(x, z, x2, z2).length;
    if (!this.canAfford(tool, count)) return false;
    this.energy -= TOOLS[tool].cost * count;
    this.actions.push({ tool, x, y, z, x2, z2 });
    this.stats.toolsUsed++;
    return true;
  }

  wallCells(x: number, z: number, x2: number, z2: number): [number, number][] {
    const len = Math.hypot(x2 - x, z2 - z);
    const n = Math.max(1, Math.min(7, Math.round(len) + 1));
    const cells: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1);
      const px = x + (x2 - x) * t, pz = z + (z2 - z) * t;
      cells.push([px, pz]);
    }
    return cells;
  }

  /** 竖直向下找表面高度（忽略高于 from 的东西） */
  groundAt(x: number, z: number, from = 40): number | null {
    const hit = { body: -1, distance: 0 };
    if (!this.view.raycast(x, from, z, 0, -1, 0, 120, hit)) return null;
    return from - hit.distance;
  }

  private perform(a: Action): void {
    const { x, y, z } = a;
    const over = this.climateOver();
    const d = this.defs;
    this.emit({ type: 'tool', tool: a.tool, x, y, z });
    switch (a.tool) {
      case 'boulder': {
        const desc = d.prefab('Boulder', [x, y + 7, z], over);
        const { object } = this.spawn(desc);
        this.impulse2(object, desc, 0, -7, 0);
        break;
      }
      case 'ember': {
        const desc = d.prefab('Ember', [x, y + 2.2, z], over);
        const { object } = this.spawn(desc);
        this.impulse2(object, desc, 0, -3, 0);
        break;
      }
      case 'water': {
        const desc = d.prefab('WaterOrb', [x, y + 2, z], over);
        const { object } = this.spawn(desc);
        this.impulse2(object, desc, 0, -4, 0);
        break;
      }
      case 'frost': this.spawn(d.prefab('FrostCrystal', [x, y + 0.03, z], over)); break;
      case 'tesla': this.spawn(d.prefab('TeslaTower', [x, y + 0.03, z], over)); break;
      case 'keg': this.spawn(d.prefab('PowderKeg', [x, y + 0.03, z], over)); break;
      case 'bramble': this.spawn(d.prefab('Bramble', [x, y, z], over)); break;
      case 'wall': {
        const cells = a.x2 !== undefined && a.z2 !== undefined ? this.wallCells(x, z, a.x2, a.z2) : [[x, z] as [number, number]];
        const yaw = a.x2 !== undefined && a.z2 !== undefined ? Math.atan2(a.x2 - x, a.z2 - z) : 0;
        for (const [px, pz] of cells) {
          const gy = this.groundAt(px, pz, y + 6) ?? y;
          const desc = d.prefab('WallBlock', [px, gy + 0.02, pz], over);
          this.spawn({ ...desc, rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)] });
        }
        break;
      }
      case 'gust': {
        this.emit({ type: 'gust', x, y, z, radius: TOOLS.gust.radius });
        this.blast(x, y - 0.4, z, TOOLS.gust.radius, 7.5, -1, true);
        break;
      }
      case 'meteor': {
        const T = 1.35;
        const sx = x - 9, sy = y + 24, sz = z - 5;
        const ty = y + 0.85;
        const vx = (x - sx) / T, vz = (z - sz) / T;
        const vy = (ty - sy + 0.5 * G * T * T) / T;
        const desc = d.prefab('Meteor', [sx, sy, sz], { ...over, attrs: { Fuel: T + 0.05 } });
        const { object } = this.spawn(desc);
        this.impulse2(object, desc, vx, vy, vz);
        break;
      }
    }
  }

  /** 给刚生成的物体一个初速度（冲量 = 质量 × 速度） */
  private impulse2(object: number, desc: ObjectDesc, vx: number, vy: number, vz: number): void {
    const m = descMass(desc);
    this.driver.command({ type: 'impulse', object, ix: m * vx, iy: m * vy, iz: m * vz, px: desc.position[0], py: desc.position[1], pz: desc.position[2] });
  }

  /** 爆炸与狂风：给范围内的动态物体径向冲量 */
  private blast(x: number, y: number, z: number, radius: number, power: number, skip: number, wind = false): void {
    const v = this.view, t = v.transforms;
    for (let o = 0; o < v.objectCount; o++) {
      if (o === skip || !v.objectAlive(o) || this.objFixed[o]) continue;
      const ox = t[o * 7]!, oy = t[o * 7 + 1]!, oz = t[o * 7 + 2]!;
      let dx = ox - x, dy = oy - y, dz = oz - z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > radius) continue;
      const len = dist || 1;
      dx /= len; dy /= len; dz /= len;
      dy = Math.max(dy, 0) + (wind ? 0.55 : 0.75);
      const n = Math.hypot(dx, dy, dz);
      const k = Math.pow(1 - dist / radius, 0.6) * power;
      let m = 0;
      for (const p of v.objectPoints(o)) m += shapeMass(v.pointShape(p));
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
      const over = this.climateOver();
      if (h.kind === 'lavabomb') {
        const vents = L.decor.filter(dc => dc.kind === 'vent');
        const vent = vents.length ? this.rng.pick(vents) : { x: L.width / 2, y: 2, z: L.depth / 2 };
        for (let k = 0; k < 2; k++) {
          const desc: ObjectDesc = {
            position: [vent.x, vent.y + 1, vent.z],
            points: [d(this.defs, 'Ember', 0.3, over, { Fuel: 4 })],
          };
          const { object } = this.spawn(desc);
          const ang = this.rng.range(0, Math.PI * 2), sp = this.rng.range(2.5, 6);
          this.impulse2(object, desc, Math.cos(ang) * sp, this.rng.range(7, 10), Math.sin(ang) * sp);
        }
      } else if (h.kind === 'starfall') {
        const x = this.rng.range(2, L.width - 2), z = this.rng.range(2, L.depth - 2);
        const desc: ObjectDesc = {
          position: [x - 4, 22, z - 3],
          points: [this.defs.point('Granite', { kind: 'sphere', radius: 0.45 }, [0, 0, 0],
            { ...over, attrs: { Fuel: 5, BurnRate: 1, Ignition: 100, Temperature: 900, Life: 14 }, addTags: ['Burning', 'Consumable'] })],
        };
        const { object } = this.spawn(desc);
        this.impulse2(object, desc, 3, -10, 2.2);
      } else if (h.kind === 'lightning') {
        // 落雷：瞬间出现又消失的线圈点，放一次电
        const foes = [...this.foes.values()];
        const target = foes.length && this.rng.chance(0.3) ? this.rng.pick(foes) : null;
        const x = target ? target.x + this.rng.range(-1, 1) : this.rng.range(1, L.width - 1);
        const z = target ? target.z + this.rng.range(-1, 1) : this.rng.range(1, L.depth - 1);
        const gy = this.groundAt(x, z) ?? 0;
        this.spawn({
          position: [x, gy + 0.4, z], fixed: true,
          points: [this.defs.point('TeslaCoil', { kind: 'sphere', radius: 0.05 }, [0, 0, 0],
            { ...over, attrs: { Charge: 100, Life: 0.25 } })],
        });
        this.emit({ type: 'lightning', x, y: gy, z });
      }
    });
  }

  destroy(): void {
    this.listeners.length = 0;
    this.driver.destroy();
  }
}

function d(defs: Defs, mat: string, r: number, over: Overrides, attrs: Overrides['attrs']) {
  return defs.point(mat, { kind: 'sphere', radius: r }, [0, 0, 0], { ...over, attrs });
}
