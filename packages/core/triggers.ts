import type { Modifier, Trigger } from './definitions';
import type { Sim } from './world';
import { hashFloat32, hashInt, hashInts } from './hash';

export function select(sim: Sim, source: number, selector: Modifier['target'], out: Int32Array, other = -1) {
  if (selector === 'Self' || selector === 'Other') {
    out[0] = selector === 'Self' ? source : other;
    return 1;
  }
  if (selector !== 'Connected') return sim.ruleContext.nearby(source, selector.radius, out);
  const edges = sim.connections;
  let size = 0;
  for (const edge of edges.byPoint[source] ?? []) {
    if (!edges.alive[edge]) continue;
    const a = edges.a[edge]!;
    out[size++] = a === source ? edges.b[edge]! : a;
  }
  out.subarray(0, size).sort();
  return size;
}

export interface Invocation {
  rule: EventRule;
  source: number;
  other: number;
  snapshot?: Int32Array;
}

function order(a: Invocation, b: Invocation) {
  return a.source - b.source ||
    (a.rule.name < b.rule.name ? -1 : a.rule.name > b.rule.name ? 1 : a.other - b.other);
}

type EventRule = Modifier & { trigger: Trigger };
type Pairs = Map<number, Set<number>>;

/** 只在存在事件规律时创建。队列与宿主读取、清空的 SimEvent 分离。 */
export class Triggers {
  readonly ticks: Modifier[];
  readonly observed?: Set<string>;
  readonly attributes: boolean;
  readonly tags: boolean;
  private readonly rules: EventRule[];
  private pending: Invocation[] = [];
  private readonly timers = new Map<number, number>();
  private readonly ranges = new Map<number, Pairs>();
  private contacts?: Pairs;
  private scratch = new Int32Array(0);

  constructor(modifiers: readonly Modifier[], observe?: ReadonlySet<string>) {
    this.ticks = modifiers.filter(r => !r.trigger);
    this.rules = modifiers.filter((r): r is EventRule => !!r.trigger);
    this.attributes = this.rules.some(r => 'attribute' in r.trigger);
    this.tags = this.rules.some(r => 'tag' in r.trigger);
    const watched = new Set(observe);
    for (const rule of this.rules) {
      const t = rule.trigger;
      if (t.type === 'OnModifierApplied') watched.add(t.modifier);
      if (t.type === 'OnCollisionEnter' || t.type === 'OnCollisionExit') this.contacts = new Map();
      if ('radius' in t) this.ranges.set(t.radius, new Map());
    }
    if (watched.size) this.observed = watched;
  }

  bound(points: readonly number[], type: 'OnSpawn' | 'OnSplit') {
    for (const rule of this.rules) {
      const t = rule.trigger;
      if (t.type === type) for (const source of points) this.pending.push({ rule, source, other: -1 });
      if (type === 'OnSpawn' && t.type === 'OnTimer') {
        for (const source of points) this.timers.set(source, 0);
      }
    }
  }

  private buffer(sim: Sim) {
    if (this.scratch.length < sim.points.count) this.scratch = new Int32Array(sim.points.count);
    return this.scratch;
  }

  removing(sim: Sim, points: number[]) {
    for (const p of points) this.timers.delete(p);
    for (const rule of this.rules) {
      if (rule.trigger.type !== 'OnRemove') continue;
      const out = this.buffer(sim);
      for (const source of points) {
        const n = select(sim, source, rule.target, out);
        if (n) this.pending.push({ rule, source, other: -1, snapshot: out.slice(0, n) });
      }
    }
  }

  applied(name: string, source: number, other: number) {
    for (const rule of this.rules) {
      const t = rule.trigger;
      if (t.type === 'OnModifierApplied' && t.modifier === name) this.pending.push({ rule, source, other });
    }
  }

  tag(source: number, id: number, value: boolean) {
    for (const rule of this.rules) {
      const t = rule.trigger;
      if (t.type === (value ? 'OnTagAdded' : 'OnTagRemoved') && t.tag === id) {
        this.pending.push({ rule, source, other: -1 });
      }
    }
  }

  attribute(source: number, id: number, old: number | null, value: number | null) {
    for (const rule of this.rules) {
      const t = rule.trigger;
      if (!('attribute' in t) || t.attribute !== id) continue;
      if (t.type === 'OnAttributeCrossed') {
        if (old === null || value === null) continue;
        const crossed = t.direction === 'Up' ? old < t.threshold && value >= t.threshold
          : old > t.threshold && value <= t.threshold;
        if (!crossed) continue;
      }
      this.pending.push({ rule, source, other: -1 });
    }
  }

  /** 每个无序点对仅记录一次。双方各得到一次触发机会，由来源条件过滤。 */
  private edges(before: Pairs, after: Pairs, radius?: number) {
    for (const rule of this.rules) {
      const t = rule.trigger;
      if (radius === undefined) {
        if (t.type !== 'OnCollisionEnter' && t.type !== 'OnCollisionExit') continue;
      } else if (!('radius' in t) || t.radius !== radius) continue;
      const enter = t.type === 'OnEnterRadius' || t.type === 'OnCollisionEnter';
      const from = enter ? after : before, exclude = enter ? before : after;
      for (const [a, others] of from) for (const b of others) {
        if (exclude.get(a)?.has(b)) continue;
        this.pending.push({ rule, source: a, other: b }, { rule, source: b, other: a });
      }
    }
  }

  physics(sim: Sim) {
    if (!this.contacts) return;
    const pairs: Pairs = new Map();
    sim.physics.contacts((a, b) => {
      let group = pairs.get(a);
      if (!group) pairs.set(a, group = new Set());
      group.add(b);
    });
    this.edges(this.contacts, pairs);
    this.contacts = pairs;
  }

  drain(sim: Sim) {
    for (const [radius, before] of this.ranges) {
      const pairs: Pairs = new Map(), out = this.buffer(sim);
      for (let p = 0; p < sim.points.count; p++) {
        if (!sim.points.alive[p]) continue;
        const n = sim.ruleContext.nearby(p, radius, out);
        let i = 0;
        while (i < n && out[i]! < p) i++;
        if (i < n) pairs.set(p, new Set(out.subarray(i, n)));
      }
      this.edges(before, pairs, radius);
      this.ranges.set(radius, pairs);
    }
    for (const [source, age] of this.timers) {
      let keep = false;
      for (const rule of this.rules) {
        const t = rule.trigger;
        if (t.type !== 'OnTimer') continue;
        const delta = age + 1 - t.delaySteps;
        if (delta < 0 || t.repeatSteps) keep = true;
        if (delta === 0 || (delta > 0 && t.repeatSteps && delta % t.repeatSteps === 0)) {
          this.pending.push({ rule, source, other: -1 });
        }
      }
      if (keep) this.timers.set(source, age + 1);
      else this.timers.delete(source);
    }
    const ready = this.pending.filter(e => e.snapshot || sim.points.alive[e.source]);
    this.pending = [];
    return ready.sort(order);
  }

  hash(h: number, sim: Sim) {
    // 物理步之间命令写入的旧值决定下次净变化。只计入规律需要的记录。
    if (this.attributes && sim.changes) {
      const cell = new Float32Array(1);
      h = hashInt(h, sim.changes.before.size);
      for (const [key, old] of sim.changes.before) {
        h = hashInt(h, key);
        if (old === null) h = hashInt(h, 0x7fc00000);
        else {
          cell[0] = old;
          h = hashFloat32(h, cell, 1);
        }
      }
    }
    if (this.tags && sim.tagChanges) {
      h = hashInt(h, sim.tagChanges.before.size);
      for (const [key, old] of sim.tagChanges.before) h = hashInt(hashInt(h, key), +old);
    }
    h = hashInt(h, this.timers.size);
    for (const [source, age] of this.timers) h = hashInt(hashInt(h, source), age);
    const pairs = (map: Pairs) => {
      h = hashInt(h, map.size);
      for (const a of [...map.keys()].sort((a, b) => a - b)) {
        const ids = [...map.get(a)!].sort((a, b) => a - b);
        h = hashInts(hashInt(hashInt(h, a), ids.length), ids, ids.length);
      }
    };
    if (this.contacts) pairs(this.contacts);
    for (const map of this.ranges.values()) pairs(map);
    h = hashInt(h, this.pending.length);
    for (const { rule, source, other, snapshot } of this.pending.slice().sort(order)) {
      h = hashInt(hashInt(hashInt(h, this.rules.indexOf(rule)), source), other);
      if (snapshot) h = hashInts(hashInt(h, snapshot.length), snapshot, snapshot.length);
    }
    return h;
  }
}
