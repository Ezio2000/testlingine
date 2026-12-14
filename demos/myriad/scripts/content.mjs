// 只在构建时接触实体源文件。无头入口与表现入口使用不同的产物。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileContent, readProject } from '@ningine/compiler';
import { here } from './engine.mjs';

const folder = join(here, 'dist/catalog');
export const content = key => JSON.parse(readFileSync(join(here, 'src/content', key + '.json'), 'utf8'));

function requireRef(id, owner, table, name) {
  if (!Object.hasOwn(table, name)) throw new Error(`实体 ${id} / ${owner} 缺少引用 ${name}`);
  return table[name];
}

// 局部几何仅由预制体决定。预览按部位名选择替代造型，false 表示显示碰撞轮廓。
function preview(id, project, tool, style, models) {
  const { parts, points } = project.prefabs[tool.prefab];
  for (const name of Object.keys(style.preview ?? {})) requireRef(id, 'preview', parts, name);
  return Object.keys(parts).slice(0, style.parts).map(name => {
    const { material, shape, position } = points[parts[name]];
    const fallback = project.definitions.materials[material].name;
    const model = style.preview?.[name] ?? style.models?.[name] ?? (Object.hasOwn(models, fallback) ? fallback : false);
    if (model !== false) requireRef(id, 'preview.' + name, models, model);
    const round = shape.kind === 'sphere';
    const axes = round ? Array(3).fill(shape.radius) : [2 * shape.hx, 2 * shape.hy, 2 * shape.hz];
    const size = style.scale ? axes.map((n, i) => Math.round(n * style.scale[i] * 1000) / 1000) : axes;
    return { position, size, round, model };
  }).sort((a, b) => a.position[1] - b.position[1]);
}

function resolveAppearance(entries, item) {
  const { id, kind } = item;
  let appearance = item.appearance;
  const seen = new Set([id]);
  while (typeof appearance === 'string') {
    if (seen.has(appearance)) throw new Error(`实体 ${id} / 外观循环引用 ${appearance}`);
    seen.add(appearance);
    const ref = entries.get(appearance);
    if (ref?.kind !== kind) throw new Error(`实体 ${id} / 未知同类外观 ${appearance}`);
    appearance = ref.appearance;
  }
  if (!appearance) throw new Error(`实体 ${id} / 缺少外观`);
  return { appearance, chain: [...seen].slice(1) };
}

export function catalog(compiled, display = true) {
  const { entities, resources } = compiled;
  const tools = Object.create(null), enemies = Object.create(null);
  const entries = new Map();
  for (const item of entities) {
    const { kind, id, logic } = item;
    if (kind !== 'tool' && kind !== 'enemy') throw new Error(`实体 ${id} / 未知类型 ${kind}`);
    entries.set(id, item);
    (kind === 'tool' ? tools : enemies)[id] = logic;
  }
  const logic = { tools, enemies };
  for (const [id, chapter] of Object.entries(content('chapters'))) {
    for (const key of Object.keys(chapter.kit)) requireRef(id, 'kit', tools, key);
    for (const { tool } of chapter.plan) requireRef(id, 'plan', chapter.kit, tool);
    for (const wave of chapter.waves) for (const { kind } of wave) requireRef(id, 'waves', enemies, kind);
  }
  if (!display) return { logic };
  const { models = {}, forms = {}, parts = {} } = resources;
  for (const group of Object.keys(resources)) {
    if (!['models', 'forms', 'parts'].includes(group)) throw new Error('未知资源组 ' + group);
  }
  const cues = content('cues'), bursts = content('bursts'), sounds = content('sounds');
  const visuals = new Map(), badges = Object.create(null), actors = Object.create(null), bindings = Object.create(null);
  for (const item of entities) {
    const { id, kind, feedback = {} } = item;
    const { appearance, chain } = resolveAppearance(entries, item);
    visuals.set(id, { appearance, chain });
    const { models: aliases, ...visual } = appearance;
    for (const [name, model] of Object.entries(aliases ?? {})) {
      const { parts } = compiled.project.prefabs[item.logic.prefab];
      const index = requireRef(id, 'appearance.models', parts, name);
      requireRef(id, 'appearance.models.' + name, models, model);
      bindings[id + ':' + index] = model;
    }
    for (const [slot, ref] of Object.entries(feedback)) {
      if (!(kind === 'tool' ? ['place', 'shot'] : ['spawn', 'kill', 'devoured']).includes(slot)) {
        throw new Error(`实体 ${id} / feedback.${slot} 事件不支持`);
      }
      requireRef(id, 'feedback.' + slot, slot === 'place' ? bursts : cues, ref);
    }
    if (kind === 'enemy') {
      const { base, parts: own = [], ...style } = visual;
      const body = base ? requireRef(id, 'appearance.base', parts, base) : [];
      if (!style.glow || !(own.length || body.length)) throw new Error(`实体 ${id} / 缺少角色颜色或部件`);
      actors[id] = { ...style, parts: [...body, ...own], feedback };
    } else {
      if (!appearance.name || !appearance.icon) throw new Error(`实体 ${id} / 缺少名称或图标`);
      const { preview: overrides, scale, parts, ...badge } = visual;
      const { mode, halfWidth, spread } = item.logic;
      badges[id] = { ...badge, ...feedback, mode, halfWidth, spread, outline: preview(id, compiled.project, item.logic, appearance, models) };
      if (tools[id].mode === 'aim') {
        const guide = appearance.guide ?? id;
        const shape = requireRef(id, 'guide', tools, guide);
        if (shape.mode !== 'aim' || shape.halfWidth == null || shape.spread == null) throw new Error(`实体 ${id} / guide ${guide} 缺少扇形参数`);
      }
    }
  }
  for (const [name, cue] of Object.entries(cues)) {
    if (cue.burst) requireRef(name, 'burst', bursts, cue.burst);
    if (cue.sound && !['explosion', 'zap'].includes(cue.sound)) requireRef(name, 'sound', sounds, cue.sound);
  }
  return { logic, display: { actors, badges, bindings, models, forms }, visuals };
}

export function compileCatalog(display = true) {
  const compiled = compileContent(readProject(join(here, 'data')));
  const { logic, display: artwork } = catalog(compiled, display);
  const tables = artwork ? { logic, display: artwork } : { logic };
  for (const [side, values] of Object.entries(tables)) {
    const path = join(folder, side);
    mkdirSync(path, { recursive: true });
    for (const [name, value] of Object.entries(values)) {
      const file = join(path, name + '.json'), bytes = JSON.stringify(value);
      if (!existsSync(file) || readFileSync(file, 'utf8') !== bytes) writeFileSync(file, bytes);
    }
  }
  return { project: compiled.project, ...tables };
}
