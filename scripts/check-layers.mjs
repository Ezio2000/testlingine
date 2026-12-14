// 包只能通过公开入口互相引用。模拟的确定性检查仍覆盖全部核心源码。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = join(root, 'packages');
const presets = join(root, 'presets');
const allowed = {
  core: ['@dimforge/rapier3d-deterministic'],
  compiler: ['node:fs', 'node:path', 'node:url', 'ajv', 'jsonc-parser', '@ningine/core'],
  game: ['@ningine/core', '@ningine/compiler/runtime'],
  player: ['@ningine/core', '@ningine/game/clock'],
  navigation: [],
  'renderer-three': [
    '@ningine/game', 'three',
    'three/examples/jsm/utils/BufferGeometryUtils.js', 'three/examples/jsm/geometries/RoundedBoxGeometry.js',
    ...['EffectComposer', 'RenderPass']
      .map(name => `three/examples/jsm/postprocessing/${name}.js`),
  ],
  'renderer-webgl': ['@ningine/core', '@ningine/player', 'ogl'],
  browser: ['@ningine/player', '@ningine/renderer-webgl'],
  presets: [
    '@ningine/renderer-three', '@ningine/browser/audio', '@ningine/game', 'three',
    'three/examples/jsm/utils/BufferGeometryUtils.js',
    ...['UnrealBloomPass', 'OutputPass', 'ShaderPass'].map(name => `three/examples/jsm/postprocessing/${name}.js`),
  ],
};

const ALLOWED_MATH = ['sqrt', 'abs', 'min', 'max', 'floor', 'fround', 'imul'];
const BANNED_GLOBALS = ['Date', 'performance', 'setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask'];

/**
 * 去掉注释；blankStrings 为 true 时把字符串内容也替换成空格。
 * 保留所有换行，所以行号不变。
 */
function strip(source, blankStrings) {
  let out = '';
  let i = 0;
  const n = source.length;
  const blank = (text) => text.replace(/[^\n]/g, ' ');

  function readString(quote) {
    let j = i + 1;
    while (j < n && source[j] !== quote) {
      if (source[j] === '\\') j++;
      if (quote !== '`' && source[j] === '\n') break;
      j++;
    }
    const text = source.slice(i, j + 1);
    out += blankStrings ? quote + blank(text.slice(1, -1)) + quote : text;
    i = j + 1;
  }

  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      i = end === -1 ? n : end;
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      out += blank(source.slice(i, stop));
      i = stop;
    } else if (c === '"' || c === "'" || c === '`') {
      readString(c);
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function listFiles(dir) {
  const files = [];
  for (const name of readdirSync(dir).sort()) {
    if (name === 'node_modules') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...listFiles(path));
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name)) files.push(path);
  }
  return files;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;
const posix = (path) => path.split(sep).join('/');

/** 找出文件里所有的 import / export ... from / import() / require() */
function findImports(code) {
  const found = [];
  const patterns = [
    // import ... from 'x' / export ... from 'x'
    { regex: /\b(import|export)\s+(type\s+)?(?:[\w*${}\s,]+?)\s*from\s*(['"])([^'"\n]+)\3/g, spec: 4, typeOnly: 2 },
    // import 'x'
    { regex: /\bimport\s*(['"])([^'"\n]+)\1/g, spec: 2 },
    // import('x') / require('x')
    { regex: /\b(?:import|require)\s*\(\s*(['"`])([^'"`\n]+)\1/g, spec: 2 },
  ];
  for (const { regex, spec, typeOnly } of patterns) {
    for (const match of code.matchAll(regex)) {
      found.push({
        specifier: match[spec],
        typeOnly: typeOnly !== undefined && match[typeOnly] !== undefined,
        line: lineOf(code, match.index),
      });
    }
  }
  return found;
}

const violations = [];
const layerRoot = layer => layer === 'presets' ? presets : join(srcRoot, layer);
for (const [layer, imports] of Object.entries(allowed)) {
  const file = join(layerRoot(layer), 'package.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']) {
    for (const [name, version] of Object.entries(manifest[field] ?? {})) {
      if (name.startsWith('@ningine/') && !imports.some(spec => spec === name || spec.startsWith(name + '/'))) {
        violations.push(`${relative(root, file)}  不允许的包依赖 ${name}`);
      }
      if (/^(file:|link:|npm:@ningine\/|\.\.?\/)/.test(version)) {
        violations.push(`${relative(root, file)}  禁止通过路径或别名跨包引用 ${name}`);
      }
    }
  }
}
// Myriad 的组合入口可以装配两侧。数据契约与适配器单向连接玩法和表现。
const myriad = join(root, 'demos/myriad/src');
function side(path) {
  if (/^\.\.\/dist\/catalog\/logic\//.test(path)) return 'logic';
  if (/^\.\.\/dist\/catalog\/display\//.test(path)) return 'display';
  if (/^contracts(\.ts)?$/.test(path)) return 'shared';
  if (/^catalog(\.ts)?$/.test(path)) return 'catalog';
  if (/^(core|game|levels)(\/|$)|^headless(\.ts)?$|^content\/(chapters|layouts)\.json$/.test(path)) return 'logic';
  if (/^(render|ui|content)\//.test(path)) return 'display';
  if (/^picture(\.ts)?$/.test(path)) return 'picture';
  if (/^present(\.ts)?$/.test(path)) return 'adapter';
  if (/^main(\.ts)?$/.test(path)) return 'host';
}
const edges = {
  shared: ['shared', 'catalog'], catalog: [], logic: ['shared', 'catalog', 'logic'], picture: ['shared', 'catalog', 'picture'],
  display: ['shared', 'catalog', 'picture', 'display'], adapter: ['shared', 'catalog', 'logic', 'picture'],
  host: ['shared', 'catalog', 'logic', 'picture', 'adapter', 'display'],
};
const files = [...listFiles(srcRoot), ...listFiles(presets), ...listFiles(myriad)];

for (const file of files) {
  const path = posix(relative(root, file));
  const rel = path.replace(/^packages\//, '');
  const layer = rel.split('/')[0];
  const report = (line, message) => violations.push(`${path}:${line}  ${message}`);
  const source = readFileSync(file, 'utf8');
  if (layer === 'demos') {
    const from = side(posix(relative(myriad, file)));
    if (!from) report(1, '未指定模块所属层');
    for (const { specifier, typeOnly, line } of findImports(strip(source, false))) {
      const local = specifier.startsWith('.');
      const target = local ? posix(relative(myriad, resolve(dirname(file), specifier))) : specifier;
      const to = local ? side(target)
        : target === '@ningine/presets/behaviors' || /^@ningine\/(core|game|navigation)$/.test(target) ? 'logic'
        : /^(three(\/|$)|@ningine\/(presets\/|renderer-three$|browser\/))/.test(target) ? 'display' : undefined;
      if (from === 'catalog' && typeOnly && (target === '@ningine/presets/behaviors' || target === 'content/discoveries.json')) continue;
      if (from === 'catalog' && /^(content\/chapters|\.\.\/dist\/catalog\/logic\/(tools|enemies))\.json$/.test(target)) continue;
      if (from === 'picture' && typeOnly && target === '@ningine/renderer-three') continue;
      if (!edges[from]?.includes(to) || (['shared', 'picture', 'display'].includes(from) && to === 'catalog' && !typeOnly)) {
        report(line, 'Myriad 依赖越界 ' + specifier);
      }
    }
    continue;
  }
  for (const { specifier, typeOnly, line } of findImports(strip(source, false))) {
    const behavior = rel.startsWith('presets/behaviors/');
    if (behavior && !specifier.startsWith('.') && specifier !== '@ningine/game') {
      report(line, '行为预设只能引用游戏公共接口 ' + specifier);
    } else if (specifier.startsWith('.')) {
      const base = layerRoot(layer);
      const target = posix(relative(base, resolve(dirname(file), specifier)));
      if (target === '..' || target.startsWith('../')) report(line, '禁止跨包相对路径 ' + specifier);
      if (layer === 'presets' && behavior !== /^behaviors(\/|$)/.test(target)) report(line, '行为与表现预设不能互相引用 ' + specifier);
    } else if (specifier.startsWith('@dimforge/rapier3d-deterministic')) {
      if (rel !== 'core/physics.ts') report(line, '只允许物理适配器使用 Rapier');
    } else if (!allowed[layer]?.includes(specifier)) {
      report(line, '不允许的包依赖 ' + specifier);
    } else if (!typeOnly && (
      (layer === 'compiler' && specifier === '@ningine/core') ||
      (layer === 'renderer-webgl' && specifier !== 'ogl') ||
      ((layer === 'renderer-three' || (layer === 'presets' && !behavior)) && specifier === '@ningine/game') ||
      rel === 'browser/platform.ts'
    )) {
      report(line, '依赖越界 ' + specifier);
    }
  }
  if (layer === 'core') {
    const code = strip(source, true);
    const mathRegex = new RegExp(`\\bMath\\b(?!\\s*\\.\\s*(?:${ALLOWED_MATH.join('|')})\\b)(\\s*\\.\\s*\\w+)?`, 'g');
    for (const match of code.matchAll(mathRegex)) {
      const what = match[1] ? `Math${match[1].replace(/\s/g, '')}` : 'Math（只能直接写 Math.xxx 调用）';
      report(lineOf(code, match.index), `确定性：不允许 ${what}，只允许 Math.${ALLOWED_MATH.join(' / ')}`);
    }
    for (const match of code.matchAll(/\*\*=?/g)) {
      report(lineOf(code, match.index), '确定性：不允许 ** 运算符（等价于 Math.pow）');
    }
    const globalsRegex = new RegExp(`(?<![.\\w$])(?:${BANNED_GLOBALS.join('|')})\\b`, 'g');
    for (const match of code.matchAll(globalsRegex)) {
      report(lineOf(code, match.index), `确定性：不允许使用 ${match[0]}（真实时间）`);
    }
  }
}

if (violations.length > 0) {
  console.error(`分层检查失败，${violations.length} 处违规：\n`);
  for (const violation of violations) console.error('  ' + violation);
  process.exit(1);
}
console.log(`分层检查通过：检查了 ${files.length} 个文件，没有违规 import，core 里没有不确定的 API。`);
