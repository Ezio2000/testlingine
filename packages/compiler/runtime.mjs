// 纯数据模块，编译场景和浏览器动态实例化共用。
export function checkedValue(def, value, fail = message => { throw new Error(message); }) {
  if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value)) ||
      value < (def.min ?? -Infinity) || value > (def.max ?? Infinity)) {
    fail(def.name + ' 超出范围 ' + value);
  }
  return Math.fround(value);
}

export function overrideBinding(definitions, base, attributes = {}, addTags = []) {
  const values = base.values.slice();
  for (const [name, value] of Object.entries(attributes)) {
    const id = definitions.attributes.findIndex(a => a.name === name);
    if (id < 0) throw new Error('未知引用 attributes.' + name);
    values[id] = checkedValue(definitions.attributes[id], value);
  }
  const tags = new Set(base.tags);
  for (const name of addTags) {
    const id = definitions.tags.indexOf(name);
    if (id < 0) throw new Error('未知引用 tags.' + name);
    tags.add(id);
  }
  return { values, tags: [...tags] };
}

export function instantiatePrefab(project, name, { position, rotation, overrides, perPoint } = {}) {
  if (!Object.hasOwn(project.prefabs, name)) throw new Error('未知引用 prefabs.' + name);
  const { parts, ...src } = project.prefabs[name];
  const points = src.points.map((point, i) => {
    const base = point.initial ?? project.definitions.materials[point.material];
    const over = perPoint?.(point, i);
    return { ...point, initial: overrideBinding(project.definitions, base, over?.attributes, over?.addTags) };
  });
  for (const [path, value] of Object.entries(overrides ?? {})) {
    const [part, field, extra] = path.split('.');
    if (!Object.hasOwn(parts, part) || !field || extra !== undefined) throw new Error('未知部位点 ' + path);
    const p = points[parts[part]];
    p.initial = overrideBinding(project.definitions, p.initial, { [field]: value });
  }
  return { ...src, points, position: position ?? src.position, ...(rotation && { rotation }) };
}
