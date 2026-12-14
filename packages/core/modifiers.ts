import type { Modification, Modifier } from './definitions';
import { MODIFIER_APPLIED } from './events';
import { RULE_DT } from './constants';
import { activate, normalize } from './active';
import { checkBounds, finite, type StepContext } from './errors';
import { evaluate, matches, type Reader } from './expressions';
import { rememberValue } from './points';
import { select, type Invocation } from './triggers';
import type { Sim } from './world';

interface Contribution {
  source: number;
  name: string;
  value: number;
}

// 同一效果的不同来源先聚合，再把不同效果按运算类型合并。
type Groups = Map<Modification, Contribution[]>;
function combine(sim: Sim, point: number, id: number, groups: Groups, removed?: Set<number>) {
  const def = sim.definitions.attributes[id]!;
  let add = 0, multiply = 1, lower = def.min ?? -Infinity, upper = def.max ?? Infinity;
  function apply(effect: Modification, value: number) {
    switch (effect.operation) {
      case 'Add': add = finite(add + value, 'Add'); break;
      case 'Multiply': multiply = finite(multiply * value, 'Multiply'); break;
      case 'AtLeast': lower = Math.max(lower, value); break;
      case 'AtMost': upper = Math.min(upper, value); break;
    }
  }
  for (const [effect, contributions] of groups) {
    let selected: number | undefined;
    for (const { source, value } of contributions) {
      if (removed?.has(source)) continue;
      if (effect.stacking === 'PerSource') apply(effect, value);
      else if (selected === undefined) selected = value;
      else if (effect.stacking === 'Min') selected = Math.min(selected, value);
      else if (effect.stacking === 'Max') selected = Math.max(selected, value);
    }
    if (selected !== undefined) apply(effect, selected);
  }
  checkBounds(lower, upper, '修正');
  const base = sim.points.attributes[id]![point]!;
  const value = finite(finite(base + add, 'Add') * multiply, 'Multiply');
  return finite(Math.fround(Math.min(upper, Math.max(lower, value))), def.name);
}

function refresh(sim: Sim, context: StepContext, cells: Map<number, Groups>, removed?: Set<number>): void {
  const { points } = sim;
  const width = points.attributes.length;
  const modified = new Set<number>();
  // key 使用不变的属性列数，运行时新增点不会改变旧 key。
  for (const key of new Set([...sim.modified, ...cells.keys()])) {
    const point = Math.floor(key / width), id = key % width;
    if (!points.alive[point] || removed?.has(point) || !sim.ruleContext.hasAttribute(point, id)) continue;
    const groups = cells.get(key);
    const base = points.attributes[id]![point]!;
    let result = base;
    if (groups) {
      context.at = { attribute: sim.definitions.attributes[id]!.name, target: point, groups };
      result = combine(sim, point, id, groups, removed);
    }
    if (result !== base) modified.add(key);
    if (points.effective[id]![point] === result) continue;
    rememberValue(sim, point, id);
    points.effective[id]![point] = result;
    activate(sim.active, point);
  }
  sim.modified = modified;
}

export function stepModifiers(sim: Sim, context: StepContext): void {
  const { ruleContext: ctx, points, definitions } = sim;
  const width = points.attributes.length;
  type Origin = { rule: string; source: number };
  const values = new Map<number, Origin & { value: number; index: number; writers?: Origin[] }>();
  const observed = sim.triggers?.observed ?? sim.observedModifiers;
  const tagWriters = observed && new Map<number, Origin>();
  const removals = observed && new Map<number, Origin[]>();
  const tags = new Map<number, boolean>();
  const cells = new Map<number, Groups>();
  const continuous = new Set<number>();
  let targets = new Int32Array(1);

  const site = { rule: '', source: 0, target: 0, section: '', index: -1 };
  function meets(rule: Modifier, section: 'requirements' | 'targetRequirements', reader: Reader) {
    site.section = section;
    const conditions = rule[section];
    for (let i = 0; i < conditions.length; i++) {
      site.index = i;
      if (!matches(reader, conditions[i]!, site.target, site.source)) return false;
    }
    return true;
  }

  function run(rule: Modifier, reader: Reader, source: number, temporary: boolean, event?: Invocation) {
    context.at = site;
    site.rule = rule.name;
    site.source = site.target = source;
    if (!meets(rule, 'requirements', reader)) return;
    site.section = 'target';
    site.index = -1;
    if (rule.target !== 'Self') {
      if (!event) continuous.add(source);
      if (targets.length < points.count) targets = new Int32Array(points.count);
    }
    const watch = observed?.has(rule.name);
    const selected = event?.snapshot ?? targets;
    const size = event?.snapshot?.length ?? select(sim, source, rule.target, targets, event?.other);
    for (let k = 0; k < size; k++) {
      const target = selected[k]!;
      if (event && !points.alive[target]) continue;
      site.target = target;
      if (!meets(rule, 'targetRequirements', reader)) continue;
      site.section = 'effects';
      for (let i = 0; i < rule.effects.length; i++) {
        const effect = rule.effects[i]!;
        if ((effect.type === 'ModifyAttribute') !== temporary) continue;
        site.index = i;
        if (effect.type === 'RemovePoint') {
          ctx.requestRemoval(target);
          if (watch) {
            let list = removals!.get(target);
            if (!list) removals!.set(target, list = []);
            list.push({ rule: rule.name, source });
          }
        } else if ('tag' in effect) {
          const key = effect.tag * points.count + target;
          tags.set(key, effect.type === 'AddTag');
          if (watch) tagWriters!.set(key, { rule: rule.name, source });
          else tagWriters?.delete(key);
        } else {
          const id = effect.attribute;
          if (!ctx.hasAttribute(target, id)) continue;
          const value = evaluate(reader, effect.value, source, target);
          if (value === null) continue;
          const key = target * width + id;
          if (effect.type === 'ModifyAttribute') {
            if (!event) continuous.add(source);
            let groups = cells.get(key);
            if (!groups) cells.set(key, groups = new Map());
            let list = groups.get(effect);
            if (!list) groups.set(effect, list = []);
            list.push({ source, value, name: rule.name });
          } else {
            const delta = effect.perSecond ? value * RULE_DT : value;
            const previous = values.get(key);
            const prev = previous?.value ?? ctx.baseAttribute(target, id)!;
            const next = finite(effect.type === 'SetAttribute' ? delta :
              effect.type === 'AddAttribute' ? prev + delta : prev - delta, effect.type);
            // Set 覆盖先前来源。加减保留同批贡献，最终无净变化时整批不通知。
            let writers = effect.type === 'SetAttribute' ? undefined : previous?.writers;
            if (watch && (effect.type === 'SetAttribute' || next !== prev)) {
              (writers ??= []).push({ rule: rule.name, source });
            }
            values.set(key, { value: next, source, rule: rule.name, index: i, writers });
          }
        }
      }
    }
  }

  const base = { attribute: ctx.baseAttribute, hasTag: ctx.hasTag, hasAttribute: ctx.hasAttribute };
  const events = sim.triggers?.drain(sim);
  const ticks = sim.triggers?.ticks ?? definitions.modifiers;
  const temporary = ticks.filter(rule => rule.effects.some(e => e.type === 'ModifyAttribute'));
  const permanent = ticks.filter(rule => rule.effects.some(e => e.type !== 'ModifyAttribute'));
  for (let i = 0; i < ctx.activeCount; i++) {
    for (const rule of temporary) run(rule, base, ctx.activeAt(i), true);
  }
  if (events) for (const e of events) {
    if (e.rule.effects.some(f => f.type === 'ModifyAttribute')) run(e.rule, base, e.source, true, e);
  }
  refresh(sim, context, cells);
  // 修正生效或撤销时，休眠中的目标也要参加本步的永久规律。
  normalize(sim.active);
  for (let i = 0; i < ctx.activeCount; i++) {
    const source = ctx.activeAt(i);
    for (const rule of permanent) run(rule, ctx, source, false);
    if (!continuous.has(source)) ctx.sleep(source);
  }
  if (events) for (const e of events) {
    if (e.rule.effects.some(f => f.type !== 'ModifyAttribute')) run(e.rule, ctx, e.source, false, e);
  }
  const removed = sim.removalRequests.length && (observed || cells.size) ? new Set(sim.removalRequests) : undefined;
  const reported = observed && new Set<string>();
  function notify({ rule, source }: Origin, target: number) {
    const key = rule + ':' + source + ':' + target;
    if (reported!.has(key)) return;
    reported!.add(key);
    sim.triggers?.applied(rule, source, target);
    if (sim.observedModifiers?.has(rule)) sim.events.push({ kind: MODIFIER_APPLIED, modifier: rule, tick: sim.tick, object: -1, point: source, other: target, value: 0 });
  }
  for (const [key, { value, source, rule, index, writers }] of values) {
    const target = Math.floor(key / width);
    context.at = { rule, section: 'effects', index, source, target };
    const id = key % width;
    const before = writers && ctx.baseAttribute(target, id);
    ctx.setAttribute(target, id, value);
    if (writers && !removed?.has(target) && before !== ctx.baseAttribute(target, id)) {
      for (const origin of writers) notify(origin, target);
    }
  }
  context.at = 'setTag';
  for (const [key, value] of tags) {
    const target = key % points.count, tag = Math.floor(key / points.count);
    const writer = tagWriters?.get(key);
    if (writer && !removed?.has(target) && ctx.hasTag(target, tag) !== value) notify(writer, target);
    ctx.setTag(target, tag, value);
  }
  if (removals) for (const [target, origins] of removals) {
    for (const origin of origins) notify(origin, target);
  }
  if (cells.size && (values.size || sim.removalRequests.length)) {
    refresh(sim, context, cells, removed);
  }
}
