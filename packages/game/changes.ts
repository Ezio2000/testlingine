import type { LoggedCommand, SimView } from '@ningine/core';
import type { Project } from './project';
import type { Game, PointSubscription } from './index';

export interface PointFilter {
  /** 省略时监听全部，空数组表示忽略。生成、拆分和移除总会通知。 */
  attributes?: readonly string[];
  tags?: readonly string[];
  /** 物理步结束即可读取命令写入，规律步结算后再检查一次。 */
  writes?: boolean;
}

/** 每个订阅者独立消费。新订阅先收到全部存活点。 */
export class PointChanges {
  readonly pending = new Set<number>();
  private readonly attributes?: Set<number>;
  private readonly tags?: Set<number>;
  private readonly written = new Set<number>();
  readonly writes: boolean;

  constructor(defs: Project, filter: PointFilter, private readonly detach: () => void) {
    if (filter.attributes) this.attributes = new Set(filter.attributes.map(name => defs.attributeId(name)));
    if (filter.tags) this.tags = new Set(filter.tags.map(name => defs.tagId(name)));
    this.writes = !!filter.writes;
  }

  attribute(p: number, id: number): void {
    if (!this.attributes || this.attributes.has(id)) this.pending.add(p);
  }

  // 可能在下一规律步回到旧值，因此每次物理写入还要在规律步末补一次失效通知。
  recordWrites(log: readonly LoggedCommand[], start: number, view: SimView): void {
    if (!this.writes) return;
    for (let i = start; i < log.length; i++) {
      const { command } = log[i]!;
      if (command.type !== 'setAttribute' || !view.pointAlive[command.point]) continue;
      if (this.attributes && !this.attributes.has(command.attribute)) continue;
      this.written.add(command.point);
      this.pending.add(command.point);
    }
  }

  removed(point: number): void {
    this.written.delete(point);
    this.pending.add(point);
  }

  tag(p: number, id: number): void {
    if (!this.tags || this.tags.has(id)) this.pending.add(p);
  }

  endRule(): void {
    for (const p of this.written) this.pending.add(p);
    this.written.clear();
  }

  dispose(): void {
    this.detach();
    this.written.clear();
    this.pending.clear();
  }
}

/** 按需更新集合，点的加入顺序稳定。仅在声明的依赖变化时重新求值。 */
export class PointSet {
  private readonly members = new Set<number>();
  private readonly changes: PointSubscription;

  constructor(private readonly game: Game, private readonly test: (p: number) => boolean, filter: PointFilter = {}) {
    this.changes = game.watchPoints(filter);
  }

  get points(): ReadonlySet<number> {
    for (const p of this.changes.pending) {
      if (this.game.view.pointAlive[p] && this.test(p)) this.members.add(p);
      else this.members.delete(p);
    }
    this.changes.pending.clear();
    return this.members;
  }

  dispose(): void { this.changes.dispose(); this.members.clear(); }
}
