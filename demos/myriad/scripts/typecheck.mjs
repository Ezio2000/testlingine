// tsc 导入 JSON 时会把字面量和元组拓宽。把同一份内容按原字面量交给源接口检查，
// 使拼错敌人、章节、配方或配色分量时能定位到具体文件与行，无需再维护一套 schema。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const src = join(root, 'src');
const dir = mkdtempSync(join(tmpdir(), 'myriad-'));
try {
  // 类型能检查字段形状，直接检查跨表引用还能报告出错实体及完整资源路径。
  const load = name => JSON.parse(readFileSync(join(src, 'content', name + '.json'), 'utf8'));
  const badges = load('badges'), actors = load('actors').actors, cues = load('cues'), bursts = load('bursts');
  function requireRef(id, owner, resource, key) {
    if (!Object.hasOwn(resource, key)) throw new Error(`实体 ${id} / ${owner} 缺少引用 ${String(key)}`);
  }
  const tools = load('tools');
  for (const [id, tool] of Object.entries(tools)) {
    requireRef(id, 'badge', badges, tool.badge);
    const badge = badges[tool.badge];
    if (tool.mode === 'aim') {
      const guide = badge.guide ?? id;
      requireRef(id, 'guide', tools, guide);
      const shape = tools[guide];
      if (shape.mode !== 'aim' || shape.halfWidth == null || shape.spread == null) throw new Error(`实体 ${id} / guide ${guide} 缺少扇形参数`);
    }
    if (badge.place) requireRef(id, `badges.${tool.badge}.place`, bursts, badge.place);
    if (badge.shot) requireRef(id, `badges.${tool.badge}.shot`, cues, badge.shot);
  }
  for (const [id, unit] of Object.entries(load('enemies'))) requireRef(id, 'actor', actors, unit.actor);
  const check = (name, type) => {
    const json = readFileSync(join(src, 'content', name + '.json'), 'utf8');
    const contract = type.replaceAll('~/', src + '/');
    writeFileSync(join(dir, name + '.ts'), `export const data: ${contract} = ${json};`);
  };
  const chapters = `import('~/catalog').ChapterId`;
  check('layouts', `Record<${chapters}, import('~/levels/builder').Layout>`);
  check('chapters', `Record<${chapters}, Omit<import('~/levels/types').LevelSpec, 'id'>>`);
  check('cards', `Record<${chapters}, { top: string; bottom: string; art: string }>`);
  check('discoveries', 'Record<string, { title: string; hint: string }>');
  check('weather', `Record<string, { kind: keyof typeof import('~/render/fx').P; velocity: [number, number, number] } & Record<string, unknown>>`);
  check('themes', `Record<${chapters}, import('~/render/themes').Style>`);
  check('palette', `{ recipes: Record<string, import('~/render/texgen').Recipe>; common: import('~/render/themes').Palette }`);
  check('badges', `Record<string, import('~/ui/hud').Badge>`);
  check('cues', `Record<string, import('~/render/view').Cue>`);
  check('bursts', `Record<string, import('~/render/fx').Emission[]>`);
  check('debris', `Record<string, import('~/render/fx').Burst>`);
  check('scales', 'Record<string, [number, ...number[]]>');
  check('sounds', `import('~/ui/audio').Cues`);
  check('scenery', `import('~/render/shapes').SceneryKits`);
  check('actors', `import('~/render/creatures').Cast`);
  check('forms', `Record<string, import('~/render/shapes').Parts>`);
  check('models', `Record<string, import('~/render/things').Model>`);
  check('tools', `Record<string, import('~/catalog').ToolInfo>`);
  check('enemies', `Record<string, import('~/game/kinds').KindInfo>`);
  function typecheck(include, compilerOptions = {}) {
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
      extends: join(root, 'tsconfig.json'), compilerOptions,
      include: [...include, join(root, '../../packages/core/rapier-bg.d.ts')],
    }));
    execFileSync('tsc', ['-p', dir], { stdio: 'inherit' });
  }
  // 单独检查玩法的类型图，直接使用 window、DOM 或 Web Audio 也会失败。
  typecheck(['core', 'game', 'levels'].map(name => join(src, name)), { lib: ['ES2022', 'ESNext.Disposable'] });
  typecheck(['*.ts', src]);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
