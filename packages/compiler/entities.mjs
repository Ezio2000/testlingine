// 仅在编译和检查内容时展开实体。引擎不解释游戏自定义参数和表现资源。
import { instantiatePrefab } from './runtime.mjs';

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function merge(base, patch) {
  if (!object(patch)) return patch;
  const result = Object.assign(Object.create(null), object(base) ? base : {});
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else result[key] = merge(result[key], value);
  }
  return result;
}

export function resolveEntities(project, entries, groups, tables, templates, bind) {
  const resolved = new Map(), stack = new Set();
  function resolve(id) {
    if (resolved.has(id)) return resolved.get(id);
    const { data, fail } = entries.get(id);
    const { extends: parent, abstract, order, ...local } = data;
    if (parent && !entries.has(parent)) fail.at('extends')('未知父实体 ' + parent);
    stack.add(id);
    if (stack.has(parent)) fail.at('extends')('实体循环引用 ' + [...stack, parent].join(' → '));
    const base = parent && resolve(parent);
    stack.delete(id);
    const value = merge(base?.value, local);
    if (base?.value.kind && value.kind !== base.value.kind) fail.at('kind')('不能改变父实体类型 ' + parent);
    const result = { value, parents: base ? [...base.parents, parent] : [] };
    resolved.set(id, result);
    return result;
  }

  function source(id, ...path) {
    const { parents } = resolve(id);
    for (const name of [id, ...parents.slice().reverse()]) {
      const { data, fail } = entries.get(name);
      if (path.reduce((obj, k) => obj?.[k], data) !== undefined) return fail.at(...path).location();
    }
    return entries.get(id).fail.location();
  }

  const entities = [];
  for (const [id, { data, fail }] of entries) {
    const { value } = resolve(id);
    if (data.abstract) continue;
    const { kind, body, behavior, gameplay, appearance, feedback } = value;
    if (!kind || !body?.prefab || !body.anchor) fail('实体 ' + id + ' 需要 kind、body.prefab 和 body.anchor');
    const logic = Object.create(null);
    for (const [name, fields] of Object.entries({ body, behavior, gameplay })) {
      for (const [key, field] of Object.entries(fields ?? {})) {
        if (Object.hasOwn(logic, key)) fail.at(name, key)('实体 ' + id + ' 重复字段 ' + key);
        logic[key] = field;
      }
    }
    const { prefab, anchor, overrides } = body;
    try {
      instantiatePrefab(project, prefab, { overrides });
      if (!Object.hasOwn(project.prefabs[prefab].parts, anchor)) throw new Error('未知锚点 ' + anchor);
    } catch (error) {
      fail.at('body')('实体 ' + id + ' / ' + prefab + ' ' + error.message);
    }
    entities.push({ id, kind, order: data.order, logic, appearance, feedback });
  }
  entities.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  function inspect(id) {
    if (!entries.has(id)) throw new Error('未知实体 ' + id);
    const { value, parents } = resolve(id);
    const origins = Object.create(null);
    function visit(obj, path) {
      for (const [key, item] of Object.entries(obj)) {
        const parts = [...path, key];
        if (object(item)) visit(item, parts);
        else origins[parts.join('.')] = source(id, ...parts);
      }
    }
    visit(value, []);
    const { prefab, overrides } = value.body ?? {};
    const info = { id, parents, order: entries.get(id).data.order, definition: value, origins };
    if (!prefab) return info;
    const raw = templates.get(prefab);
    const parts = project.prefabs[prefab].parts;
    const instance = instantiatePrefab(project, prefab, { overrides });
    const { attributes, tags } = project.definitions;
    const points = Object.fromEntries(Object.entries(parts).map(([part, index]) => {
      const { material } = raw.points[part];
      const { initial } = instance.points[index];
      const mat = tables.materials.get(material);
      let owner = tables.prefabs.get(prefab);
      while (!Object.hasOwn(owner.data.points ?? {}, part)) owner = tables.prefabs.get(owner.data.extends);
      const at = owner.fail.at('points', part);
      const values = Object.create(null), sources = Object.create(null);
      const base = bind(mat.data, mat.fail, undefined, sources);
      bind(raw.points[part], at, base, sources);
      for (const [i, attr] of attributes.entries()) {
        if (initial.values[i] == null) continue;
        const from = (sources[attr.name] ?? tables.attributes.get(attr.name).fail.at('default')).location();
        values[attr.name] = { value: initial.values[i], from: origins['body.overrides.' + part + '.' + attr.name] ?? from };
      }
      return [part, { ...raw.points[part], from: at.location(), materialFrom: mat.fail.location(), values, tags: initial.tags.map(t => tags[t]) }];
    }));
    return { ...info, prefab: { ...raw, points } };
  }
  const resources = Object.fromEntries(Array.from(groups, ([name, group]) =>
    [name, Object.fromEntries(Array.from(group, ([key, entry]) => [key, entry.data]))]));
  const resourceSource = (group, key) => groups.get(group)?.get(key)?.fail.location();
  return { project, entities, resources, inspect, resourceSource };
}
