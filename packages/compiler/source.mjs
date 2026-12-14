// .ning 只描述数据。展开到 Schema 的字段，同时保留原文位置供校验和 inspect 使用。
const sections = new Map(Object.entries({
  attr: 'attributes', trait: 'traits', material: 'materials', rule: 'modifiers', prefab: 'prefabs', scene: 'scenes',
}));
const triggers = new Map(Object.entries({
  OnTagAdded: ['tag'], OnTagRemoved: ['tag'], OnAttributeChanged: ['attribute'],
  OnAttributeCrossed: ['attribute', 'threshold', 'direction'], OnModifierApplied: ['modifier'],
  OnEnterRadius: ['radius'], OnExitRadius: ['radius'], OnTimer: ['delaySteps', 'repeatSteps'],
}));
const assignments = new Map([['=', 'SetAttribute'], ['+=', 'AddAttribute'], ['-=', 'SubtractAttribute']]);
const identifier = /^[A-Za-z_][\w-]*$/;
const child = (path, key) => path + '/' + String(key).replaceAll('~', '~0').replaceAll('/', '~1');

function tokenize(source) {
  const token = /\s+|\/\/[^\n\r]*|\/\*[\s\S]*?\*\/|"(?:[^"\\\r\n]|\\.)*"|[A-Za-z_]\w*(?:-(?![=>])\w*)*|(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?|->|[!<>=+-]=|./g;
  const tokens = [];
  let end = 0;
  for (const { 0: word, index: start } of source.matchAll(token)) {
    if (/^\s/.test(word) || word.startsWith('//') || word.startsWith('/*')) continue;
    tokens.push({ word, start, newline: /[\r\n]/.test(source.slice(end, start)) });
    end = start + word.length;
  }
  tokens.push({ word: '', start: source.length, newline: true });
  return tokens;
}

export function parseSource(file, source) {
  const offsets = new Map(), tokens = tokenize(source);
  let index = 0, { word, start, newline } = tokens[0];
  function position(offset) {
    const lines = source.slice(0, offset).split(/\r\n?|\n/);
    return file + ':' + lines.length + ':' + (lines.at(-1).length + 1);
  }
  function location(path) {
    while (path && !offsets.has(path)) path = path.slice(0, path.lastIndexOf('/'));
    return position(offsets.get(path) ?? 0);
  }
  function error(message) {
    throw new Error(position(start) + ' ' + message + '，得到 ' + (word || '文件末尾'));
  }
  function next() {
    const previous = word;
    ({ word, start, newline } = tokens[++index]);
    return previous;
  }
  const peek = () => tokens[index + 1]?.word;
  function take(s) {
    if (word !== s) return false;
    next();
    return true;
  }
  function expect(s) {
    if (!take(s)) error('需要 ' + s);
  }
  function name() {
    if (!identifier.test(word)) error('需要名称');
    return next();
  }
  function number() {
    const sign = take('-') ? -1 : 1;
    if (!/^[.0-9]/.test(word) || !Number.isFinite(Number(word))) error('需要有限数值');
    // 与 JSON 序列化保持一致，将 -0 归一为 0。
    return sign * Number(next()) || 0;
  }
  function string() {
    let result;
    try { result = JSON.parse(word); } catch { error('无效字符串'); }
    next();
    return result;
  }
  function unique(obj, key, offset = start) {
    if (Object.hasOwn(obj, key)) throw new Error(position(offset) + ' 重复字段 ' + key);
  }
  function value(path) {
    offsets.set(path, start);
    if (take('{')) {
      const obj = Object.create(null);
      while (!take('}')) {
        const offset = start, key = word.startsWith('"') ? string() : name();
        unique(obj, key, offset);
        expect(':');
        obj[key] = value(child(path, key));
        if (word !== '}') expect(',');
      }
      return obj;
    }
    if (take('[')) {
      const items = [];
      while (!take(']')) {
        items.push(value(child(path, items.length)));
        if (word !== ']') expect(',');
      }
      return items;
    }
    if (word.startsWith('"')) return string();
    if (take('true')) return true;
    if (take('false')) return false;
    if (take('null')) return null;
    if (/^[.0-9-]/.test(word)) return number();
    return name();
  }

  // 只找出操作数边界。函数、优先级和引用仍由公式编译器处理。
  function operand(path) {
    offsets.set(path, start);
    let depth = 0, text = '', end = start;
    while (word && word !== '}') {
      if (!depth && ([',', ')', ';', '->'].includes(word) || (text && newline))) break;
      if (!depth && word === 'perSecond' && tokens[index - 1]?.word !== '.') break;
      if (word === '(') depth++;
      if (word === ')') depth--;
      // 用等长空格替代注释，保留公式中的字符位置和紧邻的运算符。
      text += ' '.repeat(start - end) + word;
      end = start + word.length;
      next();
    }
    if (!text) error('需要公式');
    if (/^-?\s*(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(text)) {
      const n = Number(text.replaceAll(' ', ''));
      if (Number.isFinite(n)) return n || 0;
    }
    return text;
  }
  function condition(path) {
    offsets.set(path, start);
    if ((word === 'any' || word === 'all') && peek() === '(') {
      const group = next();
      expect('(');
      const tests = conditions(child(path, group));
      expect(')');
      return { [group]: tests };
    }
    const exists = !take('!');
    if (take('#')) return { tag: name(), exists };
    if (word === 'has' && identifier.test(peek())) {
      next();
      return { attribute: name(), exists };
    }
    if (!exists) error('! 后需要 # 或 has');
    const attribute = name();
    if (!['<', '<=', '>', '>=', '==', '!='].includes(word)) error('需要比较符');
    return { attribute, op: next(), value: operand(child(path, 'value')) };
  }
  function conditions(path) {
    const list = [];
    do {
      list.push(condition(child(path, list.length)));
    } while (take(','));
    return list;
  }
  function trigger(path) {
    offsets.set(path, start);
    const type = name(), keys = triggers.get(type);
    if (!keys) return type;
    expect('(');
    const result = { type };
    for (const key of keys) {
      if (key === 'repeatSteps' && word === ')') break;
      if (key !== keys[0]) expect(',');
      offsets.set(child(path, key), start);
      result[key] = ['radius', 'threshold', 'delaySteps', 'repeatSteps'].includes(key) ? number() : name();
    }
    expect(')');
    return result;
  }
  function effect(path) {
    offsets.set(path, start);
    if (assignments.has(peek())) {
      const attribute = name(), type = assignments.get(next());
      return { type, attribute, value: operand(path + '/value'), perSecond: !newline && take('perSecond') };
    }
    if (take('remove')) return { type: 'RemovePoint' };
    if (word === 'add' || word === 'drop') {
      const type = next() === 'add' ? 'AddTag' : 'RemoveTag';
      expect('#');
      return { type, tag: name() };
    }
    if (take('modify')) {
      return { type: 'ModifyAttribute', stacking: name(), attribute: name(), operation: name(), value: operand(path + '/value') };
    }
    error('需要属性赋值、add、drop、remove 或 modify');
  }
  function rule(path) {
    const result = { trigger: take('on') ? trigger(path + '/trigger') : 'OnTick', target: 'Self', effects: [] };
    if (take('->')) {
      offsets.set(path + '/target', start);
      result.target = name();
      if (result.target === 'Nearby') {
        expect('(');
        result.target = { type: 'Nearby', radius: number() };
        expect(')');
      }
    }
    expect('{');
    while (!take('}')) {
      if ((word === 'when' || word === 'where') && !assignments.has(peek())) {
        const key = word === 'when' ? 'requirements' : 'targetRequirements';
        unique(result, key);
        next();
        result[key] = conditions(child(path, key));
      } else {
        result.effects.push(effect(path + '/effects/' + result.effects.length));
      }
      if (!take(';') && word !== '}' && !newline) error('规律语句之间需要换行或分号');
    }
    return result;
  }

  function shape(path) {
    offsets.set(path, start);
    if (!['box', 'sphere'].includes(word)) error('需要 box 或 sphere');
    const kind = next();
    expect('(');
    const result = { kind };
    if (kind === 'sphere') result.radius = number();
    else {
      result.hx = number();
      expect(',');
      result.hy = number();
      expect(',');
      result.hz = number();
    }
    expect(')');
    return result;
  }
  function placement(path, item) {
    expect('at');
    item.position = value(path + '/position');
    if (word === '{') {
      const options = value(path);
      for (const key of Object.keys(options)) unique(item, key, offsets.get(child(path, key)));
      return Object.assign(options, item);
    }
    return item;
  }
  function prefab(path) {
    const points = Object.create(null), result = { points };
    if (take('extends')) result.extends = name();
    if (take('fixed')) result.fixed = true;
    else if (take('dynamic')) result.fixed = false;
    expect('{');
    while (!take('}')) {
      if (take('connect')) {
        const edges = result.connections ??= [];
        let from = name();
        do {
          offsets.set(path + '/connections/' + edges.length, start);
          expect('->');
          const to = name();
          edges.push([from, to]);
          from = to;
        } while (word === '->');
      } else {
        expect('point');
        unique(points, word);
        const key = name(), at = path + '/points/' + key;
        offsets.set(at, start);
        points[key] = placement(at, { material: name(), shape: shape(at + '/shape') });
      }
    }
    return result;
  }
  function scene(path) {
    expect('{');
    expect('bounds');
    const bounds = { min: value(path + '/bounds/min'), max: value(path + '/bounds/max') };
    const objects = [];
    while (!take('}')) {
      expect('place');
      const at = path + '/objects/' + objects.length;
      offsets.set(at, start);
      objects.push(placement(at, { prefab: name() }));
    }
    return { bounds, objects };
  }

  function presentation(path) {
    expect('{');
    const result = { styles: [] };
    if (take('materials')) result.materials = value(path + '/materials');
    while (!take('}')) {
      expect('when');
      const item = path + '/styles/' + result.styles.length;
      const test = condition(item + '/condition');
      expect('->');
      result.styles.push({ condition: test, color: value(item + '/color') });
    }
    return result;
  }

  const data = Object.create(null);
  const parsers = new Map(Object.entries({ rule, prefab, scene, presentation }));
  while (word) {
    const kind = word, section = sections.get(kind);
    const parse = parsers.get(kind) ?? value;
    if (!section) {
      if (!['tags', 'defaultScene', 'entity', 'resources', 'presentation'].includes(kind)) error('未知声明');
      unique(data, kind);
      next();
      offsets.set('/' + kind, start);
      data[kind] = parse('/' + kind);
      continue;
    }
    next();
    const table = data[section] ??= Object.create(null);
    unique(table, word);
    const path = '/' + section + '/' + word;
    offsets.set(path, start);
    const key = name();
    table[key] = parse(path);
  }
  function at(...path) {
    const pointer = path.reduce(child, '');
    const report = message => { throw new Error(location(pointer) + ' ' + path.join('.') + ' ' + message); };
    report.location = () => location(pointer);
    report.at = (...parts) => at(...path, ...parts);
    return report;
  }
  return { data, at, location };
}
