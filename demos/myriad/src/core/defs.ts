// 编译产物的名字 → 编号查询，以及构造部位点初始绑定的工具。
// 宿主只认名字；编号由编译器按名称排序分配。
import type { Binding, CompiledProject, ObjectDesc, PointDesc, ShapeDesc } from '@ningine/core';

export type AttrName =
  | 'Temperature' | 'Ambient' | 'Ignition' | 'Fuel' | 'BurnRate' | 'Wet' | 'Humidity' | 'Charge'
  | 'Health' | 'Speed' | 'Power' | 'Stun' | 'Bond' | 'Hardness' | 'Life';

export type TagName =
  | 'Burning' | 'Charred' | 'Frozen' | 'Crust' | 'Terrain' | 'Grass' | 'Water' | 'Deep' | 'Ice' | 'Lava'
  | 'Consumable' | 'HeatSource' | 'ColdSource' | 'FireProof' | 'ColdProof' | 'Conductive' | 'Coil' | 'Resonant'
  | 'Levitator' | 'Explosive' | 'Cataclysm' | 'Primed' | 'Heavy' | 'Thorny' | 'Splash' | 'Enemy' | 'Flying'
  | 'Core' | 'Debris' | 'Wisp' | 'Drummer' | 'Quenchable' | 'Heart' | 'Structure' | 'Insulated' | 'Incendiary' | 'Bolt' | 'Shell';

export interface Overrides {
  attrs?: Partial<Record<AttrName, number>>;
  /** 环境：写入所有点。温度只在材料没有特别指定时跟随气候。 */
  climate?: { ambient: number; humidity: number };
  addTags?: TagName[];
}

export class Defs {
  readonly attr: Record<AttrName, number>;
  readonly tag: Record<TagName, number>;
  readonly mat: Record<string, number>;
  readonly matName: string[];
  readonly matTags: Set<number>[];
  readonly defaults: (number | null)[];

  constructor(readonly project: CompiledProject) {
    const d = project.definitions;
    this.attr = Object.fromEntries(d.attributes.map((a, i) => [a.name, i])) as Record<AttrName, number>;
    this.tag = Object.fromEntries(d.tags.map((t, i) => [t, i])) as Record<TagName, number>;
    this.mat = Object.fromEntries(d.materials.map((m, i) => [m.name, i]));
    this.matName = d.materials.map(m => m.name);
    this.matTags = d.materials.map(m => new Set(m.tags));
    this.defaults = d.attributes.map(a => a.default);
    for (const name of ['Health', 'Speed', 'Charge', 'Temperature', 'Burning', 'Enemy'] as const) {
      if ((this.attr as Record<string, number>)[name] === undefined && (this.tag as Record<string, number>)[name] === undefined) {
        throw new Error('数据缺少 ' + name);
      }
    }
  }

  material(name: string): number {
    const id = this.mat[name];
    if (id === undefined) throw new Error('未知材料 ' + name);
    return id;
  }

  materialHasTag(material: number, tag: TagName): boolean {
    return this.matTags[material]!.has(this.tag[tag]);
  }

  materialValue(material: number, attr: AttrName): number | null {
    return this.project.definitions.materials[material]!.values[this.attr[attr]] ?? null;
  }

  /** 以材料（或已有绑定）为基础，叠加覆盖，得到一个合法的初始绑定。 */
  bind(material: number, over: Overrides = {}, base?: Binding): Binding {
    const defs = this.project.definitions;
    const src = base ?? defs.materials[material]!;
    const values = src.values.slice() as (number | null)[];
    const tags = new Set(src.tags);
    if (over.climate) {
      const { ambient, humidity } = over.climate;
      values[this.attr.Ambient] = ambient;
      const temp = values[this.attr.Temperature];
      if (temp === this.defaults[this.attr.Temperature]) values[this.attr.Temperature] = ambient;
      // 火焰、熔岩、霜晶这类自带状态的东西不受潮
      const dry = ['Burning', 'HeatSource', 'Lava', 'Cataclysm', 'ColdSource', 'Splash']
        .some(t => tags.has(this.tag[t as TagName]));
      if (!dry) {
        values[this.attr.Humidity] = Math.max(values[this.attr.Humidity] ?? 0, humidity);
        values[this.attr.Wet] = Math.max(values[this.attr.Wet] ?? 0, humidity * 0.9);
      }
    }
    for (const [name, value] of Object.entries(over.attrs ?? {})) {
      const id = this.attr[name as AttrName];
      const def = defs.attributes[id]!;
      values[id] = Math.min(def.max ?? Infinity, Math.max(def.min ?? -Infinity, value!));
    }
    for (const t of over.addTags ?? []) tags.add(this.tag[t]);
    return { values, tags: [...tags] };
  }

  point(material: string, shape: ShapeDesc, position: readonly [number, number, number], over?: Overrides,
    rotation?: readonly [number, number, number, number]): PointDesc {
    const m = this.material(material);
    const p: PointDesc = { shape, position, material: m, initial: this.bind(m, over) };
    return rotation ? { ...p, rotation } : p;
  }

  /** 复制预制体并应用覆盖。预制体的部位点已经带有编译期的初始绑定。 */
  prefab(name: string, position: readonly [number, number, number], over: Overrides = {},
    perPoint?: (index: number, material: string) => Overrides | undefined): ObjectDesc {
    const src = this.project.prefabs[name];
    if (!src) throw new Error('未知预制体 ' + name);
    return {
      position,
      fixed: src.fixed,
      connections: src.connections,
      points: src.points.map((p, i) => {
        const extra = perPoint?.(i, this.matName[p.material]!);
        const merged: Overrides = extra ? {
          climate: over.climate, attrs: { ...over.attrs, ...extra.attrs }, addTags: [...(over.addTags ?? []), ...(extra.addTags ?? [])],
        } : over;
        return { ...p, initial: this.bind(p.material, merged, p.initial) };
      }),
    };
  }
}

/** 密度为 1 时的体积即质量（Rapier 碰撞体默认密度 1）。 */
export function shapeMass(shape: ShapeDesc): number {
  return shape.kind === 'sphere' ? (4 / 3) * Math.PI * shape.radius ** 3 : 8 * shape.hx * shape.hy * shape.hz;
}

export function descMass(desc: ObjectDesc): number {
  let m = 0;
  for (const p of desc.points) m += shapeMass(p.shape);
  return m;
}
