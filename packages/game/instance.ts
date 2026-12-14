import type { SimEvent, SimView } from '@ningine/core';
import type { Project } from './project';

/** 名称绑定生成时的点快照。拆分后，仍从视图读取每个部位的当前物体。 */
export class PrefabInstance {
  private readonly points: readonly number[];

  constructor(private readonly defs: Project, private readonly view: SimView,
    readonly name: string, source: SimEvent | readonly number[]) {
    const points = 'kind' in source ? source.points : source;
    if (!points || points.length !== defs.points(name).length) throw new Error('部位数量不匹配 ' + name);
    this.points = points.slice();
  }

  part(name: string): number { return this.points[this.defs.part(this.name, name)]!; }
  alive(name: string): boolean { return !!this.view.pointAlive[this.part(name)]; }
  objectOf(name: string): number | null {
    const p = this.part(name);
    return this.view.pointAlive[p] ? this.view.pointObject[p]! : null;
  }
}
