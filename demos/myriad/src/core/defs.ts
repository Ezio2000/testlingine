// 只保留本游戏的气候、难度和初始状态覆盖。
import type { Binding, CompiledProject, ObjectDesc, PointDesc, Quat, ShapeDesc, Vec3 } from '@ningine/core';
import { EntityCatalog, Project, type EntityPlan, type EntityDefinition } from '@ningine/game';
import { TOOLS } from '../catalog';
import { KINDS } from '../game/kinds';
import { enemies, type EnemyRegistry } from '../game/enemies';
import { devices, type DeviceRegistry } from '../game/devices';
import type { AttrName, TagName } from './names.generated';

export interface Overrides {
  attrs?: Partial<Record<AttrName, number>>;
  /** 环境：写入所有点。温度只在材料没有特别指定时跟随气候。 */
  climate?: { ambient: number; humidity: number };
  addTags?: TagName[];
  hpScale?: number;
}

export class Defs extends Project<AttrName, TagName> {
  readonly tools;
  readonly enemies;

  constructor(data: CompiledProject, extra: { enemies?: Partial<EnemyRegistry>; tools?: Partial<DeviceRegistry> } = {}) {
    super(data);
    this.tools = new EntityCatalog(this, TOOLS, devices, extra.tools);
    this.enemies = new EntityCatalog(this, KINDS, enemies, extra.enemies);
    if (this.initialValue('Heart', 'heart', 'Health') === null) throw new Error('心核缺少 Health');
    for (const name of ['Temperature', 'Charge', 'Wet', 'Humidity', 'Avoidance'] as const) {
      if (this.defaultValue(name) === null) throw new Error(name + ' 缺少默认值');
    }
    for (const name of ['Burning', 'Enemy'] as const) this.tagId(name);
  }

  /** 以材料（或已有绑定）为基础，叠加覆盖，得到一个合法的初始绑定。 */
  private overrides(material: number, over: Overrides, base?: Binding) {
    const { values } = base ?? this.binding(material);
    const attrs: Overrides['attrs'] = {};
    const hp = values[this.attr.Health];
    if (over.hpScale !== undefined && hp != null) attrs.Health = hp * over.hpScale;
    if (over.climate) {
      const { ambient, humidity } = over.climate;
      attrs.Ambient = ambient;
      if (values[this.attr.Temperature] === this.defaultValue('Temperature')) attrs.Temperature = ambient;
      // 按材料判断防潮，保留花岗岩等材料在预制体中被点燃前的环境湿度。
      const tags = this.binding(material).tags;
      const dry = (['Burning', 'HeatSource', 'Lava', 'Cataclysm', 'ColdSource', 'Splash'] as const)
        .some(t => tags.includes(this.tag[t]));
      if (!dry) {
        attrs.Humidity = Math.max(values[this.attr.Humidity]!, humidity);
        attrs.Wet = Math.max(values[this.attr.Wet]!, humidity * 0.9);
      }
    }
    return { attributes: { ...attrs, ...over.attrs }, addTags: over.addTags };
  }

  point(material: string, shape: ShapeDesc, position: Vec3, over?: Overrides, rotation?: Quat): PointDesc {
    const patch = over && this.overrides(this.material(material), over);
    return this.createPoint(material, shape, position, { rotation, ...patch });
  }

  /** 保留编译好的连接、形状和部位绑定，只覆盖关卡相关的值。 */
  prefab(source: string | EntityPlan<EntityDefinition>, position: Vec3, over?: Overrides): ObjectDesc {
    const perPoint = over && ((p: PointDesc) => this.overrides(p.material, over, p.initial));
    return typeof source === 'string' ? this.instantiate(source, { position, perPoint }) : source.instantiate({ position, perPoint });
  }
}
