// 无头运行：不渲染，按给定的布置把关卡从头跑到尾，检查逻辑、平衡与性能。
//   空布置（--idle）必须输；参考布置（--solution）必须赢；--search N 随机生成 N 份启发式布置，
//   逐一模拟，打印最好的一份，供 src/levels/solutions.ts 使用。
import type { CompiledProject } from '@ningine/core';
import { initPhysics, PHYSICS_HZ } from '@ningine/core';
import { Defs } from './core/defs';
import { Rng } from './core/rng';
import { KINDS } from './game/kinds';
import type { NavNode } from './game/navigation';
import { type Placement, Session } from './game/session';
import { buildLevel, LEVELS } from './levels';
import { SOLUTIONS } from './levels/solutions';
import type { BuiltLevel, ToolId } from './levels/types';

export interface HeadlessOptions {
  levels: string[];
  mode: 'idle' | 'solution' | 'search';
  tries: number;
  minutes: number;
  seed: number;
  log: (s: string) => void;
}

interface RunResult {
  won: boolean; result: 'won' | 'lost' | 'timeout'; heart: number; wave: number; kills: number; explosions: number; peakFire: number;
  time: number; stepMs: number; maxStep: number; log: number; events: Record<string, number>; discoveries: string[];
}

export function runLevel(defs: Defs, level: BuiltLevel, plan: readonly Placement[], minutes: number, trace?: (s: string) => void): RunResult {
  const s = new Session(defs, level, { plan });
  const events: Record<string, number> = {};
  const discoveries: string[] = [];
  s.on(e => {
    events[e.type] = (events[e.type] ?? 0) + 1;
    if (trace && (e.type === 'devoured' || e.type === 'wave' || e.type === 'fuse' || e.type === 'beacon')) {
      trace(`  t=${s.time.toFixed(1)} ${e.type} ${'kind' in e ? e.kind : ''}${'index' in e ? e.index : ''} heart=${s.heartHp.toFixed(0)} foes=${s.foes.size}`);
    }
    if (e.type === 'discovery') discoveries.push(e.key);
  });
  let stepMs = 0, maxStep = 0, steps = 0;
  const limit = minutes * 60 * PHYSICS_HZ;
  while (s.state === 'playing' && s.tick < limit) {
    const a = performance.now();
    s.step();
    const d = performance.now() - a;
    stepMs += d; maxStep = Math.max(maxStep, d); steps++;
  }
  if (trace && s.state === 'playing') {
    for (const f of s.foes.values()) trace(`  仍在场 ${f.kind} (${f.x.toFixed(2)}, ${f.y.toFixed(2)}, ${f.z.toFixed(2)}) speed=${f.speed} node=${f.node} lastProgress=${(s.tick - f.bestTick) / PHYSICS_HZ}s`);
  }
  const r: RunResult = {
    won: s.state === 'won', result: s.state === 'playing' ? 'timeout' : s.state, heart: Math.round(s.heartHp), wave: s.waveIndex + 1, kills: s.stats.kills, explosions: s.stats.explosions,
    peakFire: s.stats.peakBurning, time: Math.round(s.time), stepMs: stepMs / Math.max(1, steps), maxStep,
    log: s.driver.log.commands.length, events, discoveries,
  };
  s.destroy();
  return r;
}

const score = (r: RunResult) => (r.won ? 100000 + r.heart * 100 : r.wave * 1000 + r.kills * 10 + r.time);

export async function runHeadless(project: CompiledProject, wasm: Uint8Array, o: HeadlessOptions) {
  await initPhysics(async imports => (await WebAssembly.instantiate(wasm as BufferSource, imports as WebAssembly.Imports)).instance.exports);
  const defs = new Defs(project);
  const trace = (globalThis as { TRACE?: boolean }).TRACE ? o.log : undefined;
  const out: Record<string, unknown>[] = [];
  for (const spec of LEVELS) {
    if (o.levels.length && !o.levels.includes(spec.id)) continue;
    const level = buildLevel(defs, spec);
    const waves = spec.waves.length;
    if (o.mode !== 'search') {
      const plan = o.mode === 'idle' ? [] : SOLUTIONS[spec.id] ?? [];
      const r = runLevel(defs, level, plan, o.minutes, trace);
      const line = { level: spec.id, mode: o.mode, devices: plan.length, result: r.result, wave: `${r.wave}/${waves}`, heart: r.heart,
        kills: r.kills, explosions: r.explosions, peakFire: r.peakFire, time: r.time + 's', step: r.stepMs.toFixed(2) + 'ms', maxStep: r.maxStep.toFixed(1),
        log: r.log, discoveries: r.discoveries.join(','), events: JSON.stringify(r.events) };
      o.log(JSON.stringify(line));
      out.push(line);
      continue;
    }
    // 搜索：多份启发式布置逐一模拟，留下最好的
    const rng = new Rng(o.seed * 7919 + spec.seed);
    let best: { plan: Placement[]; r: RunResult } | null = null;
    for (let i = 0; i < o.tries; i++) {
      const plan = planHeuristic(defs, level, rng);
      const r = runLevel(defs, level, plan, o.minutes);
      o.log(`  ${spec.id} #${i}: ${r.result} wave ${r.wave}/${waves} heart ${r.heart} kills ${r.kills} blasts ${r.explosions} devices ${plan.length} ${r.time}s`);
      if (!best || score(r) > score(best.r)) best = { plan, r };
    }
    if (!best) continue;
    const line = { level: spec.id, result: best.r.result, heart: best.r.heart, wave: `${best.r.wave}/${waves}`, devices: best.plan.length };
    o.log(JSON.stringify(line));
    o.log(`PLAN ${spec.id} ${JSON.stringify(best.plan)}`);
    out.push(line);
  }
  return out;
}

// ---------------------------------------------------------------- 启发式布置

/** 一份“还算会摆”的布置：沿着敌人的预测路线，按装置的脾性挑位置，带随机扰动。 */
export function planHeuristic(defs: Defs, level: BuiltLevel, rng: Rng): Placement[] {
  const s = new Session(defs, level, { planning: true });
  const h = level.heart;
  const left = (t: ToolId) => s.remaining(t);

  const routes = (): NavNode[][] => level.rifts.filter(r => !r.air)
    .map(r => s.nav.route(Math.floor(r.x), Math.floor(r.z), r.y - 0.6))
    .filter(r => r.length > 3);
  /** 路线上第 t（0 = 裂隙，1 = 心核）处的节点与切向 */
  const at = (route: NavNode[], t: number) => {
    const i = Math.max(1, Math.min(route.length - 2, Math.round(t * (route.length - 1))));
    const a = route[i - 1]!, b = route[i + 1]!, n = route[i]!;
    let dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    return { n, x: n.x + 0.5, z: n.z + 0.5, y: n.y, dx, dz, px: -dz, pz: dx };
  };
  const tryPlace = (tool: ToolId, x: number, z: number, yHint: number, yaw = 0): boolean => {
    const { placements } = s.preview({ tool, at: { x, y: yHint, z }, yaw, rayY: yHint + 1.5 });
    if (!placements.length) return false;
    s.placeMany(placements);
    return true;
  };
  type Range = [tool: ToolId, start: number, end: number, minOffset: number, maxOffset: number];
  /** 在指定路段内带侧向偏移地放一件 */
  const near = ([tool, t0, t1, off0, off1]: Range): boolean => {
    const preferGrass = tool === 'ember' && rng.chance(0.8);
    const rs = routes();
    if (!rs.length) return false;
    for (let k = 0; k < 24; k++) {
      const route = rng.pick(rs);
      const p = at(route, rng.range(t0, t1));
      if (preferGrass && !s.view.hasTag(p.n.support, defs.tag.Grass)) continue;
      const side = rng.chance(0.5) ? 1 : -1;
      const off = rng.range(off0, off1) * side;
      const x = p.x + p.px * off + rng.range(-0.25, 0.25), z = p.z + p.pz * off + rng.range(-0.25, 0.25);
      if (tryPlace(tool, x, z, p.y)) return true;
    }
    return false;
  };
  /** 路线一侧 2~3 米处是悬空、深水或熔岩 */
  const dropSide = (p: ReturnType<typeof at>): number => {
    for (const side of [1, -1]) {
      for (const d of [2, 3]) {
        const x = p.x + p.px * d * side, z = p.z + p.pz * d * side;
        const k = s.liquidAt(x, z)?.kind;
        if (k === 'deep' || k === 'lava') return side;
        const g = s.groundAt(x, z, p.y + 2);
        if (g === null || g < p.y - 2.5) return side;
      }
    }
    return 0;
  };

  // 墙：在路线中段横着拦一道或两道
  for (let lines = 0; lines < 4 && left('wall') > 0; lines++) {
    const rs = routes();
    if (!rs.length) break;
    const p = at(rng.pick(rs), rng.range(0.38, 0.7));
    const half = Math.min(left('wall'), rng.int(2, 5)) / 2;
    const yaw = Math.atan2(p.px, p.pz);
    for (let i = -half; i <= half + 1e-6; i += 1) {
      const x = p.x + p.px * i, z = p.z + p.pz * i;
      tryPlace('wall', x, z, p.y, yaw);
    }
  }
  // 先放鼓风机，再放弹射板。优先朝向险地，找不到时朝向来路。
  for (const tool of ['gust', 'pad'] as const) {
    const gust = tool === 'gust';
    for (let k = 0; k < 40 && left(tool) > 0; k++) {
      const rs = routes();
      if (!rs.length) break;
      const p = at(rng.pick(rs), rng.range(gust ? 0.25 : 0.3, 0.85));
      const side = dropSide(p);
      if (!side && k <= 25) continue;
      const yaw = side ? Math.atan2(p.px * side, p.pz * side) : Math.atan2(-p.dx, -p.dz);
      if (!gust) tryPlace(tool, p.x, p.z, p.y, yaw);
      else if (side) tryPlace(tool, p.x - p.px * side * 1.6, p.z - p.pz * side * 1.6, p.y, yaw);
      else tryPlace(tool, p.x + p.dx * 1.6 + p.px * 0.6, p.z + p.dz * 1.6 + p.pz * 0.6, p.y, yaw);
    }
  }
  // 其余装置沿路线轮流放置
  const ranges: Range[] = [
    ['ballista', 0.35, 0.9, 1.4, 3.0],
    ['mortar', 0.55, 0.95, 3.5, 6.0],
    ['flamer', 0.45, 0.9, 1.1, 1.9],
    ['well', 0.4, 0.8, 1.5, 2.5],
    ['ember', 0.12, 0.55, 0, 0.9],
    ['keg', 0.3, 0.8, 0.3, 1.2],
    ['boulder', 0.4, 0.85, 1.8, 3.0],
    ['frost', 0.5, 0.9, 1.0, 1.8],
    ['tesla', 0.5, 0.92, 1.2, 2.2],
    ['water', 0.45, 0.85, 0.6, 1.6],
    ['bramble', 0.55, 0.95, 0, 0.6],
    ['meteor', 0.4, 0.8, 1.0, 2.0],
  ];
  // 有飞行敌人时，留一座雷塔守在心核边上
  const air = level.spec.waves.some(w => w.groups.some(g => KINDS[g.kind].gait === 'fly'));
  if (air && left('tesla') > 1) {
    for (let k = 0; k < 20; k++) {
      const a = rng.range(0, Math.PI * 2), r = rng.range(2.4, 3.2);
      if (tryPlace('tesla', h.x + Math.cos(a) * r, h.z + Math.sin(a) * r, h.y)) break;
    }
  }
  let progress = true;
  while (progress) {
    progress = false;
    for (const range of ranges) {
      if (left(range[0]) > 0 && near(range)) progress = true;
    }
  }
  const out = s.placements.map(p => ({ tool: p.tool, x: r3(p.x), y: r3(p.y), z: r3(p.z), yaw: r3(p.yaw) }));
  s.destroy();
  return out;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
