import type { Session } from './session';
import { OBJECT_SPAWNED, type ObjectDesc } from '@ningine/core';
import { quatY } from '../levels/builder';
import type { ToolId } from '../levels/types';
import { TOOLS } from './kinds';

/** 一件布置好的装置：放在哪、朝哪（鼓风机） */
export interface Placement { tool: ToolId; x: number; y: number; z: number; yaw: number }

export class Planner {
  constructor(private readonly session: Session) {}

  private placedObjects: number[] = [];
  /** 装置的生成描述：物体原点在地面上，绕竖轴转 yaw */
  placementDesc(p: Placement): ObjectDesc {
    const desc = this.session.prefab(TOOLS[p.tool].prefab, [p.x, p.y + 0.02, p.z]);
    return { ...desc, rotation: quatY(p.yaw) };
  }

  spawnPlacement(p: Placement): void {
    this.session.driver.spawn(this.placementDesc(p), this.session.placements.length);
    this.session.placements.push({ ...p });
  }

  /** 规划：放下一件装置，立即出现在沙盘里，路线随之重算 */
  place(p: Placement): void {
    if (!this.session.planning) return;
    this.spawnPlacement(p);
    this.settle();
  }

  /** 规划：一次放下好几件（比如一道墙），只结算一次 */
  placeMany(list: readonly Placement[]): void {
    if (!this.session.planning || !list.length) return;
    for (const p of list) this.spawnPlacement(p);
    this.settle();
  }

  /** 规划：整体换成另一份布置（撤销、清空、读档） */
  setPlan(list: readonly Placement[]): void {
    if (!this.session.planning) return;
    for (const o of this.placedObjects) this.session.driver.command({ type: 'remove', object: o });
    this.session.placements.length = 0;
    this.placedObjects.length = 0;
    for (const p of list) this.spawnPlacement(p);
    this.settle();
  }

  /** 规划：拿走第 i 件装置 */
  unplace(i: number): Placement | undefined {
    if (!this.session.planning || i < 0 || i >= this.session.placements.length) return undefined;
    this.session.driver.command({ type: 'remove', object: this.placedObjects[i]! });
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
  settle(): void {
    this.session.driver.settle();
    for (const e of this.session.view.events) {
      if (e.kind === OBJECT_SPAWNED && e.requestId !== undefined) this.placedObjects[e.requestId] = e.object;
    }
    this.session.driver.dirty.clear();
    this.session.planVersion++;
    this.session.refreshObstacles();
    this.session.nav.update(this.session.view);
  }

  /** 每种装置已经用了几件 */
  used(tool: ToolId): number {
    let n = 0;
    for (const p of this.session.placements) if (p.tool === tool) n++;
    return n;
  }

  /**
   * 这里能不能放：必须落在可站立的表面上（地面、桥面、平台），不能压着深水或熔岩，
   * 不能贴着心核和裂隙，也不能和别的装置挤在一起。
   */
  canPlace(tool: ToolId, x: number, y: number, z: number, ignore = -1): boolean {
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
    for (let i = 0; i < this.session.placements.length; i++) {
      if (i === ignore) continue;
      const p = this.session.placements[i]!;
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
}
