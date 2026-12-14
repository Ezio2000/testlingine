import type { Placement, Preview } from '../contracts';
export type { Placement } from '../contracts';
import type { Session } from './session';
import { quatY } from '@ningine/game';
import type { ToolId } from '../levels/types';
import { TOOLS } from '../catalog';

/** 存档、撤销、回放与无头搜索共用同一份布置精度。 */
export function snapshotPlan(placements: readonly Placement[]): Placement[] {
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return placements.map(({ tool, x, y, z, yaw }) => ({
    tool, x: round(x), y: round(y), z: round(z), yaw: round(yaw),
  }));
}

type Location = Pick<Placement, 'x' | 'y' | 'z'>;
export interface Gesture { tool: ToolId; at: Location; from?: Location | null; yaw?: number; rayY?: number }
export class Planner {
  readonly items: Placement[] = [];
  private last?: { key: string; result: Preview };
  constructor(private readonly session: Session) {}

  // 编号绑定到布置项，删除一项不会改变其他装置的归属。
  private readonly objects = new WeakMap<Placement, number>();
  bind(index: number, object: number): void {
    const item = this.items[index];
    if (item) this.objects.set(item, object);
  }
  placementOf(object: number): number { return this.items.findIndex(p => this.objects.get(p) === object); }

  /** 沙盘和实战共用生成顺序与姿态。回放直接消费已有命令。 */
  queue(additions: readonly Placement[]): void {
    const s = this.session;
    for (const p of additions) {
      if (!s.replay) {
        const desc = s.defs.tools.get(p.tool).instantiate({
          position: [p.x, p.y + 0.02, p.z], rotation: quatY(p.yaw),
          perPoint: point => s.defs.overrides(point.material, { climate: s.level.spec.climate }, point.initial),
        });
        s.driver.spawn(desc, { requestId: this.items.length });
      }
      this.items.push({ ...p });
    }
  }

  /** 放置、拿取、撤销和读档都只结算一次沙盘，并同步障碍和路线。 */
  edit(index: number, remove: number, additions: readonly Placement[] = []): Placement | undefined {
    const s = this.session;
    if (!s.planning || index < 0 || index + remove > this.items.length) return;
    const removed = this.items.splice(index, remove);
    for (const p of removed) s.driver.remove(this.objects.get(p)!);
    this.queue(additions);
    s.driver.settle();
    s.refreshNavigation();
    return removed[0];
  }

  remaining(tool: ToolId): number {
    let left = this.session.level.spec.kit[tool] ?? 0;
    for (const p of this.items) if (p.tool === tool) left--;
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
    const key = [this.session.nav.version, tool, start.x, start.y, start.z, dx, dz, top, yaw].join('|');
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
    for (const group of [this.items, batch]) for (const p of group) {
      const gap = info.size + TOOLS[p.tool].size - (tool === p.tool ? info.overlap ?? 0 : 0);
      if (Math.hypot(p.x - x, p.z - z) < gap && Math.abs(p.y - y) < 1.2) return false;
    }
    return true;
  }
}
