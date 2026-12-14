// 多层导航：每个可站立表面是一个节点（同一格子里可以有桥面和桥下的地面）。
// 每半秒根据模拟的当前状态重算一次代价和流场：桥板烧断、冰面融化、草地着火、
// 河面结冰、玩家砌的墙……敌人的路线都会随之改变。没有固定路线。
import type { SimView } from '@ningine/core';
import type { Defs } from '../core/defs';
import type { BuiltLevel, Surface } from '../levels/types';

import { Navigation, type NavNode as GridNode } from '@ningine/navigation';

const CLIMB = 1.1;
type Support = Surface & { ox: number; oy: number; oz: number };
export type NavNode = GridNode<Support>;

export class Nav extends Navigation<Support> {
  private pos = [0, 0, 0];

  constructor(readonly level: BuiltLevel, private defs: Defs, view: SimView) {
    const pos = [0, 0, 0];
    const surfaces = level.surfaces.map(s => {
      view.pointPosition(s.support, pos);
      return { ...s, ox: pos[0]!, oy: pos[1]!, oz: pos[2]! };
    });
    super({
      width: level.width, depth: level.depth, surfaces, blockers: level.blockers,
      climb: CLIMB, drop: 3.2, headroom: 1, mergeHeight: 0.3, surfaceThickness: 0.3, clearance: 0.15, stepHeight: 0.3,
      edgeCost: (flat, dy) => flat + Math.max(0, dy) * 1.2 + Math.max(0, -dy - 1) * 0.6,
      locateScore: (h, below, sameCell) => below < -0.6 || below > 3.5 ? Infinity
        : h * 2 + Math.abs(below) * 0.5 + (sameCell ? 0 : 0.5),
    });
    const h = level.heart;
    this.setGoals(n => Math.hypot(n.x + 0.5 - h.x, n.z + 0.5 - h.z) < 1.75 && Math.abs(n.y - h.y) < 1.2);
    if (!this.goals.length) throw new Error(level.spec.id + '：心核周围没有可站立的位置');
  }

  groundRoutes(): NavNode[][] {
    return this.level.rifts.filter(r => !r.air).map(r => this.riftRoute(r));
  }

  /** 路线提示与自动布防从同一个裂隙落脚点出发。 */
  riftRoute({ x, y, z }: BuiltLevel['rifts'][number]): NavNode[] {
    return this.route(Math.floor(x), Math.floor(z), y - 0.6 + 0.5 - 0.3);
  }

  /** 动态物体（敌人除外）登记为导航障碍 */
  refreshObstacles(v: SimView, live: ReadonlySet<number>, isFoeCore: (point: number) => boolean): void {
    const T = this.defs.tag;
    this.resetObstacles();
    const p = this.pos;
    for (const o of live) {
      const fixed = v.objectFixed(o);
      // 关卡里的固定物体已经在静态导航里处理过；动态的和玩家造的固定物体（荆棘）在这里登记
      if (fixed && o < this.level.objectCount) continue;
      const pts = v.objectPoints(o);
      if (pts.some(isFoeCore)) continue;
      for (const pt of pts) {
        if (v.hasTag(pt, T.Debris) || v.hasTag(pt, T.Enemy)) continue;
        const mat = this.defs.materialName(v.pointMaterial[pt]!);
        if (mat === 'Plank' || mat === 'Beam' || mat === 'Ember' || mat === 'WaterOrb' || mat === 'Bolt' || mat === 'Shell') continue;
        const s = v.pointShape(pt);
        const r = s.kind === 'sphere' ? s.radius : Math.max(s.hx, s.hz);
        const h = s.kind === 'sphere' ? s.radius : s.hy;
        if (r < 0.2) continue;
        v.pointPosition(pt, p);
        const weight = v.attribute(pt, this.defs.attr.Avoidance) ?? 0;
        this.addObstacle(p[0]! - r, p[0]! + r, p[2]! - r, p[2]! + r, p[1]! - h, p[1]! + h, weight);
      }
    }
  }

  /** 根据模拟当前状态更新节点有效性与代价，然后重算流场。 */
  update(view: SimView): void {
    const { defs } = this;
    const A = defs.attr, T = defs.tag;
    this.solve((node, bottom, top, w) => {
      let ok = view.pointAlive[node.support] === 1 || (node.base !== undefined && node.base >= 0 && view.pointAlive[node.base] === 1);
      if (ok && node.dynamic) {
        view.pointPosition(node.support, this.pos);
        const d = Math.abs(this.pos[0]! - node.ox) + Math.abs(this.pos[1]! - node.oy) * 2 + Math.abs(this.pos[2]! - node.oz);
        if (d > 0.4) ok = false;
      }
      if (!ok) return null;
      const p = view.pointAlive[node.support] === 1 ? node.support : node.base!;
      let c = 0;
      if (node.liquid === 'deep' && !view.hasTag(p, T.Frozen)) c += view.attribute(p, A.DeepCost)!;
      if (node.liquid === 'lava' && view.hasTag(p, T.Lava)) c += view.attribute(p, A.LavaCost)!;
      if (node.liquid === 'shallow') c += view.hasTag(p, T.Frozen) ? 0 : view.attribute(p, A.ShallowCost)!;
      if (view.hasTag(p, T.Burning)) c += view.attribute(p, A.BurnCost)!;
      if ((view.attribute(p, A.Charge) ?? 0) > 20) c += view.attribute(p, A.ChargeCost)!;
      const temp = view.attribute(p, A.Temperature) ?? 20;
      if (temp > 200 && node.liquid !== 'lava') c += view.attribute(p, A.HeatCost)!;
      if (w > 0) {
        // 障碍压在这个表面上：矮的绕着走，高过一人的几乎走不通
        if (bottom < node.y + 1.0 && top > node.y + 0.05) c += top - node.y > 1.3 ? view.attribute(p, A.WallCost)! : w;
      }
      return c;
    });
  }

  /** 在有限跳距内找有路通往心核的落脚点，优先靠近目标且危险较少的位置。 */
  landing(x: number, y: number, z: number, attempt: number): NavNode | undefined {
    let best: NavNode | undefined, score = Infinity;
    // 重试时换方向，避免反复撞上同一段墙。
    const angle = attempt * 2.4;
    const sx = Math.cos(angle), sz = Math.sin(angle);
    for (const node of this.nodes) {
      if (!this.valid[node.id] || Math.abs(node.y - y) > CLIMB) continue;
      const range = Math.hypot(node.x + 0.5 - x, node.z + 0.5 - z);
      if (range > 3.5 || range < 0.8) continue;
      const value = this.dist[node.id]! + this.cost[node.id]! + range * 0.25 + (node.x - x) * sx + (node.z - z) * sz;
      if (value < score) { best = node; score = value; }
    }
    return best;
  }
}
