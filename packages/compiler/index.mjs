import { checkedValue, instantiatePrefab } from './runtime.mjs';
export { instantiatePrefab, overrideBinding } from './runtime.mjs';
// JSONC 文件共享一个命名空间，目录只组织源码，不决定 ID 和执行顺序。
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { resolveEntities } from './entities.mjs';
import { parseTree, findNodeAtLocation, printParseErrorCode } from 'jsonc-parser';
import { parseFormula, reserved } from './formula.mjs';
import Ajv from 'ajv';

const schema = JSON.parse(readFileSync(new URL('./schemas/project.json', import.meta.url), 'utf8'));
const validate = new Ajv({ ownProperties: true, allErrors: true }).compile(schema);
const keys = obj => Object.keys(obj ?? {}).sort();

export function readProject(directory) {
  const files = {};
  function visit(path) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const file = join(path, entry.name);
      if (entry.isDirectory() && !['node_modules', 'dist', '.git'].includes(entry.name)) visit(file);
      if (entry.isFile() && file.endsWith('.jsonc')) files[file] = readFileSync(file, 'utf8');
    }
  }
  visit(directory);
  return files;
}

function parseFile(file, source) {
  const errors = [];
  const tree = parseTree(source, errors, { allowTrailingComma: true });
  function location(node) {
    const lines = source.slice(0, node?.offset ?? 0).split('\n');
    return `${file}:${lines.length}:${lines.at(-1).length + 1}`;
  }
  function fail(node, message) {
    throw new Error(location(node) + ' ' + message);
  }
  if (errors.length) fail(errors[0], printParseErrorCode(errors[0].error));
  function decode(node) {
    if (node.type === 'array') return node.children.map(decode);
    // 保证编译结果经 JSON 序列化后位模式不变。
    if (node.type !== 'object') return Object.is(node.value, -0) ? 0 : node.value;
    const obj = Object.create(null);
    for (const pair of node.children) {
      const [key, value] = pair.children;
      if (Object.hasOwn(obj, key.value)) fail(key, '重复字段 ' + key.value);
      obj[key.value] = decode(value);
    }
    return obj;
  }
  const data = decode(tree);
  if (!validate(data)) {
    // anyOf 的汇总错误通常不如最深处的字段错误有用。
    const error = validate.errors.reduce((a, b) => a.instancePath.length >= b.instancePath.length ? a : b);
    const path = error.instancePath.split('/').slice(1).map(k => /^\d+$/.test(k) ? Number(k) : k);
    fail(findNodeAtLocation(tree, path), error.instancePath + ' ' + error.message + ' ' + JSON.stringify(error.params));
  }
  function at(...path) {
    const report = message => fail(findNodeAtLocation(tree, path), path.join('.') + ' ' + message);
    report.location = () => location(findNodeAtLocation(tree, path));
    report.at = (...parts) => at(...path, ...parts);
    return report;
  }
  return { data, at };
}

/**
 * @param {Record<string,string>} files 文件名到 JSONC 源文本
 * @returns {import('@ningine/core').CompiledProject}
 */
export function compileProject(files) {
  return compileContent(files).project;
}

/** 编译期保留来源和扩展数据，只有 project 进入模拟。 */
export function compileContent(files) {
  const entities = new Map(), resources = new Map();
  const sections = ['attributes', 'tags', 'modifiers', 'traits', 'materials', 'prefabs', 'scenes'];
  const tables = Object.fromEntries(sections.map(k => [k, new Map()]));
  const single = new Map();
  for (const file of keys(files)) {
    const { data, at } = parseFile(file, files[file]);
    for (const key of keys(data)) {
      if (key === '$schema') continue;
      if (key === 'entity') {
        const id = basename(file, '.jsonc');
        if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(id)) at(key)('无效实体名 ' + id);
        if (entities.has(id)) at(key)('重复实体 ' + id);
        entities.set(id, { data: data[key], fail: at(key) });
        continue;
      }
      if (key === 'resources') {
        for (const [group, values] of Object.entries(data[key])) {
          if (!resources.has(group)) resources.set(group, new Map());
          for (const [name, value] of Object.entries(values)) {
            const fail = at(key, group, name);
            if (resources.get(group).has(name)) fail('重复资源 ' + name);
            resources.get(group).set(name, { data: value, fail });
          }
        }
        continue;
      }
      if (!Object.hasOwn(tables, key)) {
        if (single.has(key)) at(key)('重复定义');
        single.set(key, { data: data[key], fail: at(key) });
        continue;
      }
      const entries = key === 'tags' ? data[key].map((name, i) => [name, null, i]) :
        Object.entries(data[key]).map(([name, value]) => [name, value, name]);
      for (const [name, value, location] of entries) {
        const fail = at(key, location);
        if ((key === 'attributes' || key === 'tags') && reserved.has(name)) fail('公式保留字 ' + name);
        if (tables[key].has(name)) fail('重复定义 ' + name);
        tables[key].set(name, { name, data: value, fail });
      }
    }
  }
  // 先完成编号，再解析引用。前向引用和跨文件引用共用一条路径。
  const ordered = {};
  for (const section of sections) {
    const table = tables[section];
    ordered[section] = [...table.keys()].sort().map((name, id) => Object.assign(table.get(name), { id }));
  }
  function ref(section, name, fail) {
    return tables[section].get(name) ?? fail('未知引用 ' + section + '.' + name);
  }
  const attrs = ordered.attributes;
  const tags = ordered.tags.map(t => t.name);
  const materials = ordered.materials;
  const mods = ordered.modifiers;
  function checkNumber(def, value, fail) {
    return checkedValue({ ...def.data, name: def.name }, value, fail);
  }
  for (const def of attrs) {
    if (def.data.min > def.data.max) def.fail('属性下限超过上限');
  }
  const attributes = attrs.map(def => ({
    name: def.name, default: def.data.default === undefined ? null : checkNumber(def, def.data.default, def.fail),
    ...(def.data.min !== undefined && { min: Math.fround(def.data.min) }),
    ...(def.data.max !== undefined && { max: Math.fround(def.data.max) }),
  }));

  function operand(x, fail, forbidSource = false) {
    return parseFormula(x, (name, error) => ref('attributes', name, error).id, fail, forbidSource);
  }
  function conditions(list, fail, key) {
    return (list ?? []).map((test, index) => condition(test, fail.at(key, index)));
  }
  function condition(c, fail) {
    if ('all' in c) return { all: conditions(c.all, fail, 'all') };
    if ('any' in c) return { any: conditions(c.any, fail, 'any') };
    if ('tag' in c) return { tag: ref('tags', c.tag, fail.at('tag')).id, exists: c.exists };
    const attribute = ref('attributes', c.attribute, fail.at('attribute')).id;
    if ('exists' in c) return { attribute, exists: c.exists };
    return { attribute, op: c.op, value: operand(c.value, fail.at('value')) };
  }
  function compileTrigger({ trigger, target, effects }, fail) {
    const t = typeof trigger === 'string' ? { type: trigger } : trigger;
    if (target === 'Other' && !['OnCollisionEnter', 'OnCollisionExit', 'OnEnterRadius', 'OnExitRadius', 'OnModifierApplied'].includes(t.type)) {
      fail.at('target')('Other 需要带对方点的触发器');
    }
    if (t.type === 'OnTick') return {};
    if (t.type === 'OnRemove' && target === 'Self') fail.at('target')('OnRemove 只能作用于 Connected 或 Nearby');
    if (t.type === 'OnRemove' && effects.some(e => e.type === 'ModifyAttribute')) {
      fail.at('effects')('已移除的来源不能提供临时修正');
    }
    const where = fail.at('trigger');
    const type = t.type;
    if ('tag' in t) return { trigger: { type, tag: ref('tags', t.tag, where.at('tag')).id } };
    if ('attribute' in t) {
      const attribute = ref('attributes', t.attribute, where.at('attribute')).id;
      return { trigger: { type, attribute, ...('threshold' in t && {
        threshold: Math.fround(t.threshold), direction: t.direction,
      }) } };
    }
    if ('modifier' in t) {
      const rule = ref('modifiers', t.modifier, where.at('modifier'));
      if (rule.data.effects.every(e => e.type === 'ModifyAttribute')) where.at('modifier')('规律没有可订阅的永久效果');
      return { trigger: { type, modifier: rule.name } };
    }
    if ('radius' in t) return { trigger: { type, radius: t.radius } };
    if (type === 'OnTimer') {
      return { trigger: { type, delaySteps: t.delaySteps, ...(t.repeatSteps && { repeatSteps: t.repeatSteps }) } };
    }
    return { trigger: { type } };
  }
  const modifiers = mods.map(({ name, data, fail }) => ({
    name,
    ...compileTrigger(data, fail),
    target: typeof data.target === 'string' ? data.target : { radius: data.target.radius },
    requirements: conditions(data.requirements, fail, 'requirements'),
    targetRequirements: conditions(data.targetRequirements, fail, 'targetRequirements'),
    effects: data.effects.map((e, index) => {
      const where = fail.at('effects', index);
      if ('tag' in e) return { type: e.type, tag: ref('tags', e.tag, where.at('tag')).id };
      if (!('attribute' in e)) return { type: e.type };
      const attribute = ref('attributes', e.attribute, where.at('attribute')).id;
      const value = operand(e.value, where.at('value'), e.stacking === 'Once' && data.target !== 'Self');
      if (e.type === 'ModifyAttribute') {
        return { type: e.type, attribute, operation: e.operation, stacking: e.stacking, value };
      }
      return { type: e.type, attribute, value, perSecond: e.perSecond ?? false };
    }),
  }));

  function bind(data, fail, base, sources) {
    const values = base ? [...base.values] : attributes.map(a => a.default);
    const tagIds = new Set(base?.tags);
    const defaults = new Map();
    function attach(item, where) {
      for (const tag of item.tags ?? []) tagIds.add(ref('tags', tag, where).id);
    }
    for (const name of keys(data.traits)) {
      const trait = ref('traits', name, fail);
      attach(trait.data, trait.fail);
      const params = data.traits[name];
      for (const k of keys(params)) {
        if (!Object.hasOwn(trait.data.attributes ?? {}, k)) fail(name + ' 没有参数 ' + k);
      }
      for (const [k, v] of Object.entries({ ...trait.data.attributes, ...params })) {
        if (defaults.has(k) && defaults.get(k) !== v && !Object.hasOwn(data.attributes ?? {}, k))
          fail('特性默认值冲突，请显式指定 ' + k);
        checkNumber(ref('attributes', k, fail), v, fail);
        defaults.set(k, v);
        if (sources) sources[k] = Object.hasOwn(params, k) ? fail.at('traits', name, k) : trait.fail.at('attributes', k);
      }
    }
    for (const [k, v] of Object.entries({ ...Object.fromEntries(defaults), ...data.attributes })) {
      const def = ref('attributes', k, fail);
      values[def.id] = checkNumber(def, v, fail);
      if (sources && Object.hasOwn(data.attributes ?? {}, k)) sources[k] = fail.at('attributes', k);
    }
    attach(data, fail);
    return { values, tags: [...tagIds] };
  }
  for (const { data, fail } of ordered.traits) bind(data, fail);
  const definitions = {
    attributes, tags, modifiers,
    materials: materials.map(({ name, data, fail }) => ({ name, ...bind(data, fail) })),
  };

  function rotation(q, fail) {
    if (!q) return {};
    if (Math.abs(Math.hypot(...q) - 1) > 1e-5) fail('旋转必须为单位四元数');
    return { rotation: q };
  }
  // 复用基础预制体的命名部位和连接。覆盖时整体替换同名部位，编号在展开后统一分配。
  const templates = new Map(), resolving = new Set();
  function template({ name, data, fail }) {
    if (templates.has(name)) return templates.get(name);
    const path = fail.at('extends');
    if (resolving.has(data.extends)) path('预制体循环引用 ' + [...resolving, data.extends].join(' → '));
    resolving.add(name);
    const base = data.extends && template(ref('prefabs', data.extends, path));
    const result = base ? {
      fixed: data.fixed ?? base.fixed,
      points: { ...base.points, ...data.points },
      connections: [...(base.connections ?? []), ...(data.connections ?? [])],
    } : data;
    resolving.delete(name);
    templates.set(name, result);
    return result;
  }
  const prefabs = Object.fromEntries(ordered.prefabs.map(entry => {
    const { name, fail } = entry, data = template(entry);
    const names = keys(data.points);
    const ids = new Map(names.map((n, i) => [n, i]));
    const points = names.map(key => {
      const p = data.points[key];
      const material = ref('materials', p.material, fail).id;
      const initial = bind(p, fail, definitions.materials[material]);
      return { shape: p.shape, position: p.position, ...rotation(p.rotation, fail), material, initial };
    });
    const seen = new Set();
    const groups = names.map((_, i) => i);
    function root(i) {
      while (groups[i] !== i) i = groups[i];
      return i;
    }
    const connections = (data.connections ?? []).map(([from, to]) => {
      const a = ids.get(from), b = ids.get(to);
      const key = a < b ? a * names.length + b : b * names.length + a;
      if (a === undefined || b === undefined || a === b || seen.has(key)) fail('无效连接 ' + from + ' — ' + to);
      seen.add(key);
      groups[root(a)] = root(b);
      return [a, b];
    });
    if (new Set(groups.map(root)).size > 1) fail('部位点必须连通');
    return [name, { parts: Object.fromEntries(ids), position: [0, 0, 0], fixed: data.fixed ?? false, points, connections }];
  }));
  const scenes = ordered.scenes.map(({ name, data, fail }) => {
    if (data.bounds.min.some((x, i) => x >= data.bounds.max[i])) fail('取景范围无效');
    const objects = data.objects.map(instance => {
      const transform = rotation(instance.rotation, fail);
      try {
        return instantiatePrefab({ definitions, prefabs }, instance.prefab, {
          position: instance.position, ...transform, overrides: instance.overrides,
        });
      } catch (error) {
        fail(error.message);
      }
    });
    return { name, bounds: data.bounds, objects };
  });
  if (!scenes.length) throw new Error('项目至少需要一个场景');
  const first = single.get('defaultScene');
  if (first) scenes.unshift(...scenes.splice(ref('scenes', first.data, first.fail).id, 1));

  const style = single.get('presentation');
  const colors = materials.map(() => '#aaaaaa');
  for (const [name, color] of Object.entries(style?.data.materials ?? {}))
    colors[ref('materials', name, style.fail).id] = color;
  const styles = (style?.data.styles ?? []).map((s, i) => ({
    condition: condition(s.condition, style.fail.at('styles', i, 'condition')), color: s.color,
  }));
  const project = { version: 2, definitions, prefabs, scenes, presentation: { colors, styles } };
  return resolveEntities(project, entities, resources, tables, templates, bind);
}

export function generateTypes({ definitions }) {
  const union = names => names.map(n => JSON.stringify(n)).join(' | ') || 'never';
  return '// 由 @ningine/compiler 生成，请修改 JSONC 后重新构建。\n' +
    'export type AttrName = ' + union(definitions.attributes.map(a => a.name)) + ';\n' +
    'export type TagName = ' + union(definitions.tags) + ';\n';
}
