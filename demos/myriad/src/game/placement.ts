import type { Session } from './session';
import type { ObjectDesc } from '@ningine/core';
import { quatY } from '../levels/builder';
import type { ToolId } from '../levels/types';
import { TOOLS } from './kinds';

/** 一件布置好的装置：放在哪、朝哪（鼓风机） */
export interface Placement { tool: ToolId; x: number; y: number; z: number; yaw: number }

/** 存档、撤销、回放与无头搜索共用同一份布置精度。 */
export function snapshotPlan(placements: readonly Placement[]): Placement[] {
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return placements.map(({ tool, x, y, z, yaw }) => ({
    tool, x: round(x), y: round(y), z: round(z), yaw: round(yaw),
  }));
}

type Location = Pick<Placement, 'x' | 'y' | 'z'>;
export interface Gesture { tool: ToolId; at: Location; from?: Location | null; yaw?: number; rayY?: number }
export interface Preview { placements: readonly Placement[]; blocked: readonly Placement[] }

export class Planner {
  private last?: { key: string; result: Preview };
  constructor(private readonly session: Session) {}

  private placedObjects: number[] = [];
  bind(index: number, object: number): void { this.placedObjects[index] = object; }

  /** 装置的生成描述：物体原点在地面上，绕竖轴转 yaw */
  placementDesc(p: Placement): ObjectDesc {
    const desc = this.session.prefab(TOOLS[p.tool].prefab, [p.x, p.y + 0.02, p.z]);
    return { ...desc, rotation: quatY(p.yaw) };
  }

  /** 规划：一次放下好几件（比如一道墙），只结算一次 */
  placeMany(list: readonly Placement[]): void {
    if (!this.session.planning || !list.length) return;
    this.settle(list);
  }

  /** 规划：整体换成另一份布置（撤销、清空、读档） */
  setPlan(list: readonly Placement[]): void {
    if (!this.session.planning) return;
    for (const o of this.placedObjects) this.session.driver.remove(o);
    this.session.placements.length = 0;
    this.placedObjects.length = 0;
    this.settle(list);
  }

  /** 规划：拿走第 i 件装置 */
  unplace(i: number): Placement | undefined {
    if (!this.session.planning || i < 0 || i >= this.session.placements.length) return undefined;
    this.session.driver.remove(this.placedObjects[i]!);
    const [p] = this.session.placements.splice(i, 1);
    this.placedObjects.splice(i, 1);
    this.settle();
    return p;
  }

  /** 物体编号 → 第几件装置（不是装置时返回 -1） */
  placementOf(object: number): number {
    return this.placedObjects.indexOf(object);
  }

  /** 规划沙盘：执行命令、只走一步物理（不跑规律，什么都不会烧起来），再重算障碍和路线 */
  private settle(additions: readonly Placement[] = []): void {
    for (const p of additions) {
      this.session.driver.spawn(this.placementDesc(p), { requestId: this.session.placements.length });
      this.session.placements.push({ ...p });
    }
    this.session.driver.settle();
    this.session.processEvents();
    this.session.planVersion++;
    this.session.refreshObstacles();
    this.session.nav.update(this.session.view);
  }

  remaining(tool: ToolId): number {
    let left = this.session.level.spec.kit[tool] ?? 0;
    for (const p of this.session.placements) if (p.tool === tool) left--;
    return left;
  }

  /** 预览与松手使用同一份结果。输入、相机朝向或沙盘变化时重新求落点。 */
  evaluate({ tool, at, from, yaw = 0, rayY }: Gesture): Preview {
    const start = from ?? at;
    const dx = at.x - start.x, dz = at.z - start.z, distance = Math.hypot(dx, dz);
    const mode = TOOLS[tool].mode;
    const line = mode === 'line' && !!from;
    if (line || (mode === 'aim' && distance > 0.5)) yaw = Math.atan2(dx, dz);
    const top = rayY ?? (mode === 'line' ? Math.max(start.y, at.y) + 1.2 : start.y + 0.4);
    const key = [this.session.planVersion, tool, start.x, start.y, start.z, dx, dz, top, yaw].join('|');
    if (this.last?.key === key) return this.last.result;
    const placements: Placement[] = [], blocked: Placement[] = [];
    const count = line ? Math.min(8, Math.round(distance) + 1) : 1;
    const left = this.remaining(tool);
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : i / (count - 1);
      const x = start.x + dx * t, z = start.z + dz * t;
      const y = this.session.groundAt(x, z, top);
      const ok = placements.length < left && y !== null && this.canPlace(tool, x, y, z, placements);
      (ok ? placements : blocked).push({ tool, x, y: y ?? start.y, z, yaw });
    }
    const result = { placements, blocked };
    this.last = { key, result };
    return result;
  }

  /**
   * 这里能不能放：必须落在可站立的表面上（地面、桥面、平台），不能压着深水或熔岩，
   * 不能贴着心核和裂隙，也不能和别的装置挤在一起。
   */
  private canPlace(tool: ToolId, x: number, y: number, z: number, batch: readonly Placement[]): boolean {
    const L = this.session.level, info = TOOLS[tool];
    if (x < 0.3 || z < 0.3 || x > L.width - 0.3 || z > L.depth - 0.3) return false;
    const node = this.session.nav.locate(x, y + 0.05, z, 0.05);
    if (node < 0) return false;
    const n = this.session.nav.nodes[node]!;
    if (Math.abs(n.y - y) > 0.35 || Math.hypot(n.x + 0.5 - x, n.z + 0.5 - z) > 1.05) return false;
    const liquid = this.session.liquidAt(x, z);
    if (liquid && (liquid.kind === 'deep' || liquid.kind === 'lava') && Math.abs(liquid.level - y) < 0.4) return false;
    const h = L.heart;
    if (Math.hypot(x - h.x, z - h.z) < 2.2 && Math.abs(y - h.y) < 2.5) return false;
    for (const r of L.rifts) if (!r.air && Math.hypot(x - r.x, z - r.z) < 2.0) return false;
    for (const group of [this.session.placements, batch]) for (const p of group) {
      const gap = info.size + TOOLS[p.tool].size - (tool === 'wall' && p.tool === 'wall' ? 0.06 : 0);
      if (Math.hypot(p.x - x, p.z - z) < gap && Math.abs(p.y - y) < 1.2) return false;
    }
    return true;
  }
}
