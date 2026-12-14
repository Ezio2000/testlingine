// 唯一读取玩法对象的表现适配器。可见对象与变换借用只读视图，变更订阅由消费者释放。
import type { Session } from './game/session';
import type { LevelSpec } from './levels/types';
import { gait, KINDS } from './game/kinds';
import { spawns } from './game/waves';
import { gustWidth, TOOL_ORDER, TOOLS, type EnemyKind } from './catalog';
import type { Chapter } from './contracts';
import type { Picture, StandIn } from './picture';

export function chapter(spec: LevelSpec): Chapter {
  const { id, hint, name, kit, waves } = spec;
  return { id, hint, name, badge: t => TOOLS[t].badge, tools: TOOL_ORDER.filter(t => (kit[t] ?? 0) > 0), waves: waves.length };
}

/** 布置阶段：每个裂隙旁边站着从那里出来的几种敌人（数量最多的排在前面） */
function preview(s: Session): StandIn[] {
  const L = s.level, h = L.heart;
  const byRift = L.rifts.map(() => new Map<EnemyKind, number>());
  for (const wave of L.spec.waves) for (const { rift, kind } of spawns(L.rifts, wave)) {
    const counts = byRift[rift]!;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const out: StandIn[] = [];
  L.rifts.forEach((r, i) => {
    const kinds = [...byRift[i]!.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const toward = Math.atan2(h.x - r.x, h.z - r.z);
    kinds.forEach(([kind], k) => {
      const a = toward + (k - (kinds.length - 1) / 2) * 0.62;
      const d = r.air ? 1.2 : 1.9;
      const x = r.x + Math.sin(a) * d, z = r.z + Math.cos(a) * d;
      const y = r.air ? r.y - 0.4 : (s.groundAt(x, z, r.y + 2) ?? r.y - 0.6);
      out.push({ kind: KINDS[kind].actor, x, y, z, yaw: toward, radius: s.foeRadius(kind), fly: gait(KINDS[kind]) === 'fly', phase: i * 1.7 + k * 2.3 });
    });
  });
  return out;
}

export function present(s: Session): Picture {
  const { view: v, level, driver, defs } = s, A = defs.attr, T = defs.tag;
  const { width, depth, minY, maxY, columns, liquids, hints, heart, rifts, terrainEnd, decor } = level;
  let standIns: StandIn[] | undefined;
  return {
    chapter: chapter(level.spec), planning: s.planning, replay: s.replay,
    level: { width, depth, minY, maxY, columns, liquids, hints, heart, rifts, terrainEnd, decor },
    get tick() { return s.tick; },
    get alpha() { return s.alpha; },
    get version() { return s.nav.version; },
    get waveIndex() { return s.waveIndex; },
    get health() { return s.heartHp / s.heartMax; },
    get pointCount() { return v.pointCount; },
    get pointAlive() { return v.pointAlive; },
    get previousTransforms() { return driver.previousTransforms; },
    get preview() { return standIns ??= preview(s); },
    liveObjects: driver.liveObjects, burning: s.burning, charged: s.charged, springs: s.springs,
    view: {
      get transforms() { return v.transforms; },
      transformStride: v.transformStride, objectPoints: v.objectPoints, pointShape: v.pointShape,
      pointPosition: v.pointPosition, pointLocalTransform: v.pointLocalTransform,
    },
    placements: s.placements,
    remaining: tool => s.remaining(tool),
    outline: tool => defs.points(TOOLS[tool].prefab).map(({ material, position, shape }) => ({
      material: defs.materialName(material), position, round: shape.kind === 'sphere',
      size: shape.kind === 'sphere' ? [shape.radius, shape.radius, shape.radius] : [2 * shape.hx, 2 * shape.hy, 2 * shape.hz],
    })),
    range(tool) {
      const { data, anchor } = defs.tools.get(tool);
      return data.effect ? defs.radius(data.effect) : data.radius ?? data.overrides?.[data.anchor + '.TriggerRadius']
        ?? defs.initialValue(data.prefab, anchor, 'TriggerRadius')!;
    },
    mode: tool => TOOLS[tool].mode,
    actor: kind => KINDS[kind].actor,
    guides: TOOL_ORDER.filter(t => TOOLS[t].mode === 'line' || (TOOLS[t].mode === 'aim' && TOOLS[t].halfWidth != null)),
    gustWidth: (tool, distance) => gustWidth(TOOLS[tool], distance),
    routes: () => s.nav.groundRoutes().map(path => path.map(({ x, y, z }) => ({ x: x + 0.5, y, z: z + 0.5 }))),
    grass: p => v.hasTag(p, T.Grass),
    deep: (x, z) => s.liquidAt(x, z)?.kind === 'deep',
    material: p => s.foes.has(p) ? null : s.materialAt(p),
    changes: () => driver.watchPoints({ attributes: ['Charge', 'Temperature', 'Wet'], writes: true }),
    surface(p, d, o) {
      if (!v.pointAlive[p]) { d.fill(0, o, o + 8); return; }
      const temp = v.attribute(p, A.Temperature) ?? 20;
      const burning = v.hasTag(p, T.Burning);
      const frozen = v.hasTag(p, T.Frozen);
      d[o] = Math.max(0, Math.min(255, (temp - 140) / 700 * 255));
      d[o + 1] = burning ? 255 : 0;
      d[o + 2] = v.hasTag(p, T.Charred) ? 255 : 0;
      d[o + 3] = Math.min(255, (v.attribute(p, A.Wet) ?? 0) * 255);
      d[o + 4] = frozen ? 255 : Math.max(0, Math.min(200, (4 - temp) / 26 * 200));
      const charge = v.attribute(p, A.Charge) ?? 0;
      d[o + 5] = Math.min(255, charge / 90 * 255);
      d[o + 7] = 255;
    },
    actors(draw) {
      for (const f of s.foes.values()) {
        if (!v.pointAlive[f.core]) continue;
        const shape = v.pointShape(f.core);
        draw(f.info.actor, f.core, f.object, gait(f.info), f.yaw, f.vy, f.phase,
          shape.kind === 'sphere' ? shape.radius : s.foeRadius(f.kind), f.hit, f.hp, f.hpMax);
      }
    },
    aims(draw) {
      for (const d of s.devices) if (TOOLS[d.tool].turns) draw(d.head, d.yaw, d.aim);
    },
    feet(draw) {
      if (s.planning) {
        for (const p of s.placements) if (TOOLS[p.tool].mode !== 'line') draw(p.tool, p.x, p.y, p.z, TOOLS[p.tool].size);
        return;
      }
      const t = v.transforms;
      for (const d of s.devices) {
        if (TOOLS[d.tool].mode === 'line' || d.spent || !v.pointAlive[d.point]) continue;
        const i = v.pointObject[d.point]! * v.transformStride;
        draw(d.tool, t[i]!, t[i + 1]!, t[i + 2]!, TOOLS[d.tool].size);
      }
    },
  };
}
