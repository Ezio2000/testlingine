// node demos/myriad/scripts/inspect.mjs wyvern [prefab.points.body.values.Health]
import { join } from 'node:path';
import { compileContent, readProject } from '@ningine/compiler';
import { catalog, content } from './content.mjs';
import { here } from './engine.mjs';

const [id, path] = process.argv.slice(2);
const compiled = compileContent(readProject(join(here, 'data')));
const { logic, display, visuals } = catalog(compiled);

function inspect() {
  if (!id) return Object.fromEntries(Object.entries(logic).map(([key, table]) => [key, Object.keys(table)]));
  const info = compiled.inspect(id);
  const { kind, feedback } = info.definition;
  const tool = kind === 'tool', active = tool ? logic.tools[id] : logic.enemies[id];
  if (!active) return info;
  const resolved = tool ? display.badges[id] : display.actors[id];
  const resources = {};
  function include(group, name) {
    if (!name) return;
    const from = compiled.resourceSource(group, name);
    const data = from ? compiled.resources[group][name] : content(group)[name];
    if (data) (resources[group] ??= {})[name] = { from: from ?? 'src/content/' + group + '.json', data };
  }
  const { appearance: source, chain } = visuals.get(id);
  for (const name of chain) (resources.appearances ??= {})[name] = compiled.inspect(name).origins;
  const { definitions, prefabs } = compiled.project;
  if (active.effect) {
    const effect = definitions.modifiers.find(rule => rule.name === active.effect);
    resources.effect = { name: active.effect, target: effect.target };
  }
  const materials = new Set(Object.entries(info.prefab.points).map(([part, point]) => source.models?.[part] ?? point.material));
  if (active.projectile) {
    const { points, parts } = prefabs[active.projectile];
    resources.projectile = Object.fromEntries(Object.entries(parts).map(([name, index]) => {
      const { shape, position, material } = points[index], key = definitions.materials[material].name;
      materials.add(key);
      return [name, { shape, position, material: key }];
    }));
  }
  include('parts', source.base);
  for (const name of Object.values(source.preview ?? {})) if (name) materials.add(name);
  for (const material of materials) {
    const model = display.models[material];
    if (!model) continue;
    include('models', material);
    if (compiled.resourceSource('forms', model.form)) include('forms', model.form);
  }
  if (resolved.guide) resources.guide = logic.tools[resolved.guide];
  for (const [key, name] of Object.entries(feedback ?? {})) {
    if (key === 'place') include('bursts', name);
    else {
      include('cues', name);
      const { burst, sound } = resources.cues[name].data;
      include('bursts', burst);
      include('sounds', sound);
    }
  }
  const chapters = Object.entries(content('chapters')).filter(([, spec]) =>
    tool ? spec.kit[id] : spec.waves.some(w => w.some(g => g.kind === id))).map(([name]) => name);
  return { ...info, logic: active, display: resolved, resources, chapters };
}

const data = inspect();
function select(value, path) {
  if (!path || value === undefined) return value;
  if (Object.hasOwn(value, path)) return value[path];
  const [key, ...rest] = path.split('.');
  return Object.hasOwn(value, key) ? select(value[key], rest.join('.')) : undefined;
}
const result = select(data, path);
if (result === undefined) throw new Error('未知字段 ' + path);
console.log(JSON.stringify(result, null, 2));
