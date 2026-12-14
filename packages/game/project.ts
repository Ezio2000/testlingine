// 在加载项目时解析名称。模拟和渲染的高频循环仍可直接使用 attr、tag 的数字编号。
import type { Binding, CompiledProject, ObjectDesc, PointDesc, Quat, SceneData, ShapeDesc, Vec3 } from '@ningine/core';
import { instantiatePrefab, overrideBinding } from '@ningine/compiler/runtime';

export type PrefabOptions = NonNullable<Parameters<typeof instantiatePrefab>[2]>;

function ids<K extends string>(names: string[]): Readonly<Record<K, number>> {
  const result = Object.create(null);
  names.forEach((name, i) => { result[name] = i; });
  return Object.freeze(result);
}

function lookup<T>(value: T | undefined, path: string): T {
  if (value === undefined) throw new Error('未知引用 ' + path);
  return value;
}

export class Project<A extends string = string, T extends string = string> {
  readonly attr: Readonly<Record<A, number>>;
  readonly tag: Readonly<Record<T, number>>;
  private readonly materials: Readonly<Record<string, number>>;
  private readonly ranges = new Map<string, number>();

  constructor(private readonly data: CompiledProject) {
    if (data.version !== 2) throw new Error('不支持的项目版本 ' + data.version);
    const { attributes, tags, materials, modifiers } = data.definitions;
    this.attr = ids(attributes.map(a => a.name));
    this.tag = ids([...tags]);
    this.materials = ids(materials.map(m => m.name));
    for (const rule of modifiers) {
      if (typeof rule.target === 'object') this.ranges.set(rule.name, rule.target.radius);
    }
  }

  get definitions() { return this.data.definitions; }

  scene(name?: string): SceneData {
    const scenes = this.data.scenes;
    return lookup(name === undefined ? scenes[0] : scenes.find(s => s.name === name), 'scenes.' + (name ?? 'default'));
  }

  attributeId(name: A): number { return lookup<number>(this.attr[name], 'attributes.' + name); }
  tagId(name: T): number { return lookup<number>(this.tag[name], 'tags.' + name); }
  defaultValue(name: A) { return this.definitions.attributes[this.attributeId(name)]!.default; }
  material(name: string) { return lookup(this.materials[name], 'materials.' + name); }
  materialName(id: number) { return this.binding(id).name; }
  binding(id: number) { return lookup(this.definitions.materials[id], 'materials.' + id); }

  materialValue(name: string, attribute: A): number | null {
    return this.binding(this.material(name)).values[this.attributeId(attribute)] ?? null;
  }

  override(base: Binding, attributes?: Record<string, number>, addTags?: readonly T[]) {
    return overrideBinding(this.definitions, base, attributes, addTags);
  }

  /** 材料与覆盖先按项目名称解析，生成可直接放入 ObjectDesc 的局部部位。 */
  createPoint(material: string, shape: ShapeDesc, position: Vec3, options: {
    rotation?: Quat; attributes?: Record<string, number>; addTags?: readonly T[];
  } = {}): PointDesc {
    const id = this.material(material);
    const { rotation, attributes, addTags } = options;
    const initial = attributes || addTags ? this.override(this.binding(id), attributes, addTags) : undefined;
    return { shape, position, rotation, material: id, initial };
  }

  radius(name: string): number {
    const radius = this.ranges.get(name);
    if (radius === undefined) throw new Error('未找到 Nearby 规律 modifiers.' + name);
    return radius;
  }

  private template(name: string) {
    if (!Object.hasOwn(this.data.prefabs, name)) throw new Error('未知引用 prefabs.' + name);
    return this.data.prefabs[name]!;
  }

  parts(name: string) { return this.template(name).parts; }
  points(name: string): readonly PointDesc[] { return this.template(name).points; }

  /** 用局部下标访问 points 或生成回执的同名部位。 */
  part(name: string, part: string): number {
    const parts = this.parts(name);
    return lookup(Object.hasOwn(parts, part) ? parts[part] : undefined, 'prefabs.' + name + '.points.' + part);
  }

  initialValue(name: string, part: string | number, attribute: A): number | null {
    const i = typeof part === 'number' ? part : this.part(name, part);
    const point = lookup(this.points(name)[i], 'prefabs.' + name + '.points.' + i);
    return (point.initial ?? this.binding(point.material)).values[this.attributeId(attribute)] ?? null;
  }

  instantiate(name: string, options?: PrefabOptions): ObjectDesc {
    return instantiatePrefab(this.data, name, options);
  }
}
