// 无头运行：不渲染，用一个简单的机器人玩家跑完关卡，检查逻辑、平衡与性能。
// node demos/myriad/scripts/simulate.mjs [关卡id...] [--idle] [--minutes 8]
import type { CompiledProject } from '@ningine/core';
import { initPhysics, RAPIER_WASM_FILE } from '@ningine/core';
import { Defs } from './core/defs';
import { Rng } from './core/rng';
import { Session } from './game/session';
import { buildLevel, LEVELS } from './levels';

export interface HeadlessOptions {
  levels: string[];
  idle: boolean;
  minutes: number;
  log: (s: string) => void;
}

export async function runHeadless(project: CompiledProject, wasm: Uint8Array, o: HeadlessOptions) {
  await initPhysics(async imports => (await WebAssembly.instantiate(wasm as BufferSource, imports as WebAssembly.Imports)).instance.exports);
  void RAPIER_WASM_FILE;
  const defs = new Defs(project);
  const results = [];
  for (const spec of LEVELS) {
    if (o.levels.length && !o.levels.includes(spec.id)) continue;
    const t0 = performance.now();
    const level = buildLevel(defs, spec);
    const s = new Session(defs, level);
    const built = performance.now() - t0;
    const events: Record<string, number> = {};
    const discoveries: string[] = [];
    const trace = (globalThis as { TRACE?: boolean }).TRACE;
    s.on(e => {
      events[e.type] = (events[e.type] ?? 0) + 1;
      if (trace && (e.type === 'devoured' || e.type === 'wave')) o.log(`  t=${(s.tick / 60).toFixed(1)} ${e.type} ${'kind' in e ? e.kind : ''}${'index' in e ? e.index : ''} heart=${s.heartHp.toFixed(0)} foes=${s.foes.size} energy=${s.energy.toFixed(0)}`);
      if (e.type === 'tool') events['tool:' + e.tool] = (events['tool:' + e.tool] ?? 0) + 1;
      if (e.type === 'removed' && /Keg|Barrel/.test(e.material)) events['rm:' + e.material + (e.burned ? ':burned' : '')] = (events['rm:' + e.material + (e.burned ? ':burned' : '')] ?? 0) + 1;
      if (e.type === 'discovery') discoveries.push(e.key);
    });
    const rng = new Rng(5);
    let stepMs = 0, maxStep = 0, steps = 0, nextAct = 0;
    const limit = o.minutes * 60 * 60;
    s.nav.update(s.view);
    while (s.state === 'playing' && s.tick < limit) {
      if (s.tick === 600) s.startWave();
      if (!o.idle && s.tick >= nextAct) {
        nextAct = s.tick + 50;
        bot(s, rng);
      }
      const a = performance.now();
      s.step();
      const d = performance.now() - a;
      stepMs += d; maxStep = Math.max(maxStep, d); steps++;
    }
    if (trace) {
      for (const f of s.foes.values()) {
        const n = s.nav.locate(f.x, f.y, f.z, f.info.radius);
        o.log(`  left ${f.kind} at ${f.x.toFixed(1)},${f.y.toFixed(1)},${f.z.toFixed(1)} v=${Math.hypot(f.vx, f.vz).toFixed(2)} speed=${f.speed.toFixed(2)} hp=${f.hp.toFixed(0)} node=${n} dist=${n >= 0 ? s.nav.dist[n]!.toFixed(0) : '-'} stuck=${((s.tick - f.bestTick) / 60).toFixed(0)}s grounded=${f.grounded}`);
      }
    }
    // 连通性：每个地面裂隙都要有通往心核的路
    const routes = level.rifts.filter(r => !r.air).map(r => {
      const n = s.nav.locate(r.x, r.y + 0.4, r.z, 0.3);
      return n >= 0 && Number.isFinite(s.nav.dist[n]!) ? Math.round(s.nav.dist[n]!) : -1;
    });
    const r = {
      level: spec.id, result: s.state, routes: routes.join('/'), time: (s.tick / 60).toFixed(0) + 's', wave: `${s.waveIndex + 1}/${s.waves}`,
      heart: s.heartHp.toFixed(0), kills: s.stats.kills, explosions: s.stats.explosions, peakFire: s.stats.peakBurning,
      tools: s.stats.toolsUsed, points: s.view.pointCount, objects: s.view.liveObjectCount,
      nodes: s.nav.nodes.length, build: built.toFixed(0) + 'ms', step: (stepMs / steps).toFixed(2) + 'ms', maxStep: maxStep.toFixed(1),
      log: s.driver.log.commands.length, discoveries: discoveries.join(','), events: JSON.stringify(events),
    };
    o.log(JSON.stringify(r));
    results.push(r);
    s.destroy();
  }
  return results;
}

/**
 * 一个“还算会玩”的策略：找离心核最近的敌群；
 * 放置类工具放在它前方的路线上，投掷类工具砸进人堆，能量多时用陨星。
 */
function bot(s: Session, rng: Rng) {
  const foes = [...s.foes.values()].filter(f => f.alive);
  if (!foes.length) return;
  const nav = s.nav;
  const scored = foes.map(f => {
    const n = nav.locate(f.x, f.y, f.z, f.info.radius);
    return { f, n, d: n >= 0 ? nav.dist[n]! : (f.info.gait === 'fly' ? Math.hypot(f.x - s.level.heart.x, f.z - s.level.heart.z) * 1.5 : 999) };
  }).sort((a, b) => a.d - b.d);
  const lead = scored[0]!;
  const crowd = (x: number, z: number, r: number) => foes.filter(f => Math.hypot(f.x - x, f.z - z) < r).length;
  const tools = s.level.spec.tools;
  const has = (t: typeof tools[number]) => tools.includes(t) && s.canAfford(t);
  const at = (x: number, z: number, tool: typeof tools[number]) => {
    const y = s.groundAt(x, z);
    if (y !== null) s.use(tool, x, y, z);
  };
  const ahead = (k: number) => {
    if (lead.n < 0) return null;
    const node = nav.nodes[nav.ahead(lead.n, k)]!;
    return { x: node.x + 0.5, z: node.z + 0.5 };
  };
  const { x, z } = lead.f;
  if (s.energy < 6 && lead.d > 18) return;
  const n = crowd(x, z, 2);
  if (has('meteor') && n >= 5 && s.energy > 30) return at(x, z, 'meteor');
  const flyer = lead.f.info.gait === 'fly';
  if (flyer) {
    if (has('tesla') && rng.chance(0.5)) { const h = s.level.heart; return at(h.x + rng.range(-2, 2), h.z + rng.range(-2, 2), 'tesla'); }
    if (has('gust')) return at(x, z, 'gust');
  }
  let p = ahead(4 + rng.int(0, 3));
  // 别在心核旁边放东西
  if (p && Math.hypot(p.x - s.level.heart.x, p.z - s.level.heart.z) < 3.5) p = null;
  const options: (() => void)[] = [];
  if (p && has('frost')) options.push(() => at(p.x, p.z, 'frost'));
  if (p && has('tesla')) options.push(() => at(p.x, p.z, 'tesla'));
  if (p && has('keg')) options.push(() => at(p.x, p.z, 'keg'));
  if (p && has('bramble')) options.push(() => at(p.x, p.z, 'bramble'));
  if (p && has('ember')) {
    // 只往还没烧过的草上扔火种
    const node = lead.n >= 0 ? nav.nodes[nav.ahead(lead.n, 4)] : undefined;
    const cap = node ? s.level.columns[node.z * s.level.width + node.x] : null;
    const T = s.defs.tag;
    if (cap && cap.capPoint >= 0 && s.view.hasTag(cap.capPoint, T.Grass) && !s.view.hasTag(cap.capPoint, T.Charred) && !s.view.hasTag(cap.capPoint, T.Burning)) {
      options.push(() => at(p.x, p.z, 'ember'));
    }
  }
  if (has('boulder') && n >= 2) options.push(() => at(x, z, 'boulder'));
  if (has('gust') && n >= 3) options.push(() => at(x, z, 'gust'));
  if (has('water') && n >= 3 && tools.includes('tesla')) options.push(() => at(x, z, 'water'));
  if (has('wall') && p && lead.d < 25) {
    const q = ahead(2);
    if (q) options.push(() => { const y = s.groundAt(q.x, q.z); if (y !== null) s.use('wall', q.x - 1, y, q.z, q.x + 1, q.z); });
  }
  if (!options.length && has('boulder')) options.push(() => at(x, z, 'boulder'));
  if (options.length) rng.pick(options)();
}
