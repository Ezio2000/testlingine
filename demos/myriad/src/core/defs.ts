// 只保留本游戏的气候、难度和初始状态覆盖。
import type { Binding, CompiledProject, ObjectDesc, PointDesc, Quat, ShapeDesc, Vec3 } from '@ningine/core';
import { Project } from '@ningine/game';
import { TOOLS, TOOL_ORDER, type EnemyKind, type ToolId } from '../catalog';
import { KINDS } from '../game/kinds';
import type { AttrName, TagName } from './names.generated';
export type { AttrName, TagName } from './names.generated';

export interface Overrides {
  attrs?: Partial<Record<AttrName, number>>;
  /** 环境：写入所有点。温度只在材料没有特别指定时跟随气候。 */
  climate?: { ambient: number; humidity: number };
  addTags?: TagName[];
  hpScale?: number;
}

export class Defs extends Project<AttrName, TagName> {
  // 只在载入项目时解析名称与预制体，预览和实际生成使用相同的部位。
  readonly tools = Object.fromEntries(TOOL_ORDER.map(id => {
    const { prefab, anchor, head, effect, radius } = TOOLS[id];
    const base = this.part(prefab, anchor);
    const range = effect ? this.radius(effect) : radius ?? this.initialValue(prefab, base, 'TriggerRadius')!;
    return [id, { base, head: head ? this.part(prefab, head) : base, range, water: this.parts(prefab).water }];
  })) as Record<ToolId, { base: number; head: number; range: number; water?: number }>;

  readonly enemies = Object.fromEntries(Object.entries(KINDS).map(([kind, info]) => {
    const parts = this.parts(info.prefab), core = parts.core ?? this.part(info.prefab, 'body');
    const { material, shape } = this.points(info.prefab)[core]!;
    const radius = info.radius ?? (shape.kind === 'sphere' ? shape.radius : undefined);
    if (radius === undefined) throw new Error('缺少导航半径 ' + kind);
    return [kind, { core, material, radius }];
  })) as Record<EnemyKind, { core: number; material: number; radius: number }>;

  constructor(data: CompiledProject) {
    super(data);
    for (const name of ['Health', 'Speed', 'Charge', 'Temperature'] as const) this.attributeId(name);
    for (const name of ['Burning', 'Enemy'] as const) this.tagId(name);
  }

  /** 以材料（或已有绑定）为基础，叠加覆盖，得到一个合法的初始绑定。 */
  private overrides(material: number, over: Overrides, base?: Binding) {
    const src = base ?? this.binding(material);
    const values = src.values;
    const attrs: Overrides['attrs'] = {};
    const hp = values[this.attr.Health];
    if (over.hpScale !== undefined && hp != null) attrs.Health = hp * over.hpScale;
    if (over.climate) {
      const { ambient, humidity } = over.climate;
      attrs.Ambient = ambient;
      const temp = values[this.attr.Temperature];
      if (temp === this.defaultValue('Temperature')) attrs.Temperature = ambient;
      // 按材料判断防潮，保留花岗岩等材料在预制体中被点燃前的环境湿度。
      const tags = this.binding(material).tags;
      const dry = (['Burning', 'HeatSource', 'Lava', 'Cataclysm', 'ColdSource', 'Splash'] as const)
        .some(t => tags.includes(this.tag[t]));
      if (!dry) {
        attrs.Humidity = Math.max(values[this.attr.Humidity] ?? 0, humidity);
        attrs.Wet = Math.max(values[this.attr.Wet] ?? 0, humidity * 0.9);
      }
    }
    return { attributes: { ...attrs, ...over.attrs }, addTags: over.addTags };
  }

  point(material: string, shape: ShapeDesc, position: Vec3, over?: Overrides, rotation?: Quat): PointDesc {
    const patch = over && this.overrides(this.material(material), over);
    return this.createPoint(material, shape, position, { rotation, ...patch });
  }

  /** 保留编译好的连接、形状和部位绑定，只覆盖关卡相关的值。 */
  prefab(name: string, position: Vec3, over?: Overrides): ObjectDesc {
    return this.instantiate(name, {
      position, perPoint: over && (p => this.overrides(p.material, over, p.initial)),
    });
  }
}
