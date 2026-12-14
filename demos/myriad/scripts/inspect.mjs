// node demos/myriad/scripts/inspect.mjs wyvern [prefab.points.body.values.Health]
import { join } from 'node:path';
import { compileContent, readProject } from '@ningine/compiler';
import { catalog, content } from './content.mjs';
import { here } from './engine.mjs';

const [id, path] = process.argv.slice(2);
const compiled = compileContent(readProject(join(here, 'data')));
const { logic, display } = catalog(compiled);

function inspect() {
  if (!id) return Object.fromEntries(Object.entries(logic).map(([key, table]) => [key, Object.keys(table)]));
  const info = compiled.inspect(id);
  const { kind, appearance, feedback } = info.definition;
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
  let source = appearance;
  while (typeof source === 'string') {
    const ref = compiled.inspect(source);
    (resources.appearances ??= {})[source] = ref.origins;
    source = ref.definition.appearance;
  }
  include('parts', source.base);
  for (const [part, point] of Object.entries(info.prefab.points)) {
    const material = source.models?.[part] ?? point.material;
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
const result = path ? path.split('.').reduce((value, field) => value?.[field], data) : data;
if (result === undefined) throw new Error('未知字段 ' + path);
console.log(JSON.stringify(result, null, 2));
