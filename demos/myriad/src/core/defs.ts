// 编译产物的名字 → 编号查询，以及构造部位点初始绑定的工具。
// 宿主只认名字；编号由编译器按名称排序分配。
import type { Binding, CompiledProject, Condition, ObjectDesc, PointDesc, Quat, ShapeDesc, Vec3 } from '@ningine/core';

import { instantiatePrefab, overrideBinding } from '@ningine/compiler/runtime';
import type { AttrName, TagName } from './names.generated';
export type { AttrName, TagName } from './names.generated';

export interface Overrides {
  attrs?: Partial<Record<AttrName, number>>;
  /** 环境：写入所有点。温度只在材料没有特别指定时跟随气候。 */
  climate?: { ambient: number; humidity: number };
  addTags?: TagName[];
  hpScale?: number;
}

export class Defs {
  readonly attr: Record<AttrName, number>;
  readonly tag: Record<TagName, number>;
  readonly mat: Record<string, number>;
  readonly matName: string[];

  private readonly ranges = new Map<string, { radius: number; source: Condition; target: Condition }>();

  constructor(readonly project: CompiledProject) {
    const d = project.definitions;
    for (const rule of d.modifiers) {
      if (typeof rule.target === 'object') this.ranges.set(rule.name, {
        radius: rule.target.radius, source: { all: rule.requirements }, target: { all: rule.targetRequirements },
      });
    }
    this.attr = Object.fromEntries(d.attributes.map((a, i) => [a.name, i])) as Record<AttrName, number>;
    this.tag = Object.fromEntries(d.tags.map((t, i) => [t, i])) as Record<TagName, number>;
    this.mat = Object.fromEntries(d.materials.map((m, i) => [m.name, i]));
    this.matName = d.materials.map(m => m.name);
    for (const name of ['Health', 'Speed', 'Charge', 'Temperature', 'Burning', 'Enemy'] as const) {
      if ((this.attr as Record<string, number>)[name] === undefined && (this.tag as Record<string, number>)[name] === undefined) {
        throw new Error('数据缺少 ' + name);
      }
    }
  }

  nearbyRule(name: string) {
    const rule = this.ranges.get(name);
    if (!rule) throw new Error('缺少范围规律 ' + name);
    return rule;
  }

  material(name: string): number {
    const id = this.mat[name];
    if (id === undefined) throw new Error('未知材料 ' + name);
    return id;
  }

  materialValue(material: number, attr: AttrName): number | null {
    return this.project.definitions.materials[material]!.values[this.attr[attr]] ?? null;
  }

  /** 以材料（或已有绑定）为基础，叠加覆盖，得到一个合法的初始绑定。 */
  private overrides(material: number, over: Overrides, base?: Binding) {
    const defs = this.project.definitions;
    const src = base ?? defs.materials[material]!;
    const values = src.values;
    const attrs: Overrides['attrs'] = {};
    const hp = values[this.attr.Health];
    if (over.hpScale !== undefined && hp != null) attrs.Health = hp * over.hpScale;
    if (over.climate) {
      const { ambient, humidity } = over.climate;
      attrs.Ambient = ambient;
      const temp = values[this.attr.Temperature];
      if (temp === defs.attributes[this.attr.Temperature]!.default) attrs.Temperature = ambient;
      // 按材料判断防潮，保留花岗岩等材料在预制体中被点燃前的环境湿度。
      const dry = ['Burning', 'HeatSource', 'Lava', 'Cataclysm', 'ColdSource', 'Splash']
        .some(t => defs.materials[material]!.tags.includes(this.tag[t as TagName]));
      if (!dry) {
        attrs.Humidity = Math.max(values[this.attr.Humidity] ?? 0, humidity);
        attrs.Wet = Math.max(values[this.attr.Wet] ?? 0, humidity * 0.9);
      }
    }
    return { attributes: { ...attrs, ...over.attrs }, addTags: over.addTags };
  }

  point(material: string, shape: ShapeDesc, position: Vec3, over?: Overrides, rotation?: Quat): PointDesc {
    const id = this.material(material);
    const patch = over && this.overrides(id, over);
    const initial = patch && overrideBinding(this.project.definitions, this.project.definitions.materials[id]!, patch.attributes, patch.addTags);
    return { shape, position, rotation, material: id, initial };
  }

  /** 保留编译好的连接、形状和部位绑定，只覆盖关卡相关的值。 */
  prefab(name: string, position: Vec3, over?: Overrides): ObjectDesc {
    return instantiatePrefab(this.project, name, {
      position, perPoint: over && (p => this.overrides(p.material, over, p.initial)),
    });
  }
}
