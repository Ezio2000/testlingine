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
  const check = (name, type) => {
    const json = readFileSync(join(src, 'content', name + '.json'), 'utf8');
    const contract = type.replaceAll('~/', src + '/');
    writeFileSync(join(dir, name + '.ts'), `export const data: ${contract} = ${json};`);
  };
  const chapters = `import('~/catalog').ChapterId`;
  check('chapters', `Record<${chapters}, Omit<import('~/levels/types').LevelSpec, 'id'>>`);
  check('themes', `Record<${chapters}, import('~/render/themes').Style>`);
  check('palette', `{ recipes: Record<string, import('~/render/texgen').Recipe>; common: import('~/render/themes').Palette }`);
  check('badges', `Record<import('~/catalog').ToolId, { name: string; hint: string; tint: string; badge: number; icon: string }>`);
  check('sounds', `import('~/ui/audio').Cues`);
  check('actors', `import('~/render/creatures').Cast`);
  check('forms', `Record<string, import('~/render/shapes').Parts>`);
  check('models', `Record<string, import('~/render/things').Model>`);
  check('tools', `Record<string, import('~/catalog').ToolInfo>`);
  check('enemies', `Record<string, import('~/game/kinds').KindInfo>`);
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
    extends: join(root, 'tsconfig.json'),
    include: ['*.ts', src, join(root, '../../packages/core/rapier-bg.d.ts')],
  }));
  execFileSync('tsc', ['-p', dir], { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
