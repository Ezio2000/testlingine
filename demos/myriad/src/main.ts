// 万象守望：ningine 引擎的塔防演示。
// 模拟（物理、燃烧、冰冻、导电、爆炸、坍塌）全部在 ningine 里；这里是宿主：载入、画面、界面、输入、声音。
import { initPhysics, RAPIER_WASM_FILE, type CommandLog, type CompiledProject } from '@ningine/core';
import { Defs } from './core/defs';
import { Rng } from './core/rng';
import { TOOLS } from './game/kinds';
import { Session } from './game/session';
import { buildLevel, LEVELS } from './levels';
import type { BuiltLevel, ToolId } from './levels/types';
import { THEMES } from './levels/themes';
import { detectQuality, type Quality, Stage } from './render/stage';
import { GameView } from './render/view';
import { Sound } from './ui/audio';
import { Hud } from './ui/hud';
import { emblem } from './ui/icons';
import { Input } from './ui/input';

declare const DEV: boolean;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

interface Saved { done: string[]; volume: number; quality?: Quality; routes: boolean }
const hot = (globalThis as { claude?: { hot?: { snapshot?(f: () => unknown): void; ready?(f: (d: unknown) => void): void; data?: unknown } } }).claude?.hot;

function loadSaved(): Saved {
  const base: Saved = { done: [], volume: 0.7, routes: true };
  try { return { ...base, ...JSON.parse(localStorage.getItem('myriad-watch') ?? '{}') as Partial<Saved> }; } catch { return base; }
}

class App {
  private stage: Stage;
  private sound = new Sound();
  private hud: Hud;
  private input: Input;
  private session?: Session;
  private view?: GameView;
  private levelIndex = 0;
  private level?: BuiltLevel;
  private mode: 'title' | 'select' | 'play' | 'replay' = 'title';
  private speed = 1;
  private paused = false;
  private time = 0;
  private last = performance.now();
  private attractRng = new Rng(3);
  private attractTimer = 0;
  private saved: Saved;
  private endShown = false;
  private record?: { log: CommandLog; tick: number; hash: string };
  private routeAlpha = 0.55;

  constructor(private defs: Defs, quality: Quality, saved: Saved) {
    this.saved = saved;
    this.stage = new Stage($('view') as HTMLCanvasElement, saved.quality ?? quality);
    this.stage.adaptive = !new URLSearchParams(location.search).has('fixed');
    this.hud = new Hud(t => this.selectTool(t));
    this.input = new Input($('view') as HTMLCanvasElement, () => (this.session && this.view ? { session: this.session, view: this.view } : null), {
      use: (tool, p, to) => this.useTool(tool, p.x, p.y, p.z, to?.x, to?.z),
      changed: () => this.hud.select(this.input.tool),
    });
    this.sound.setVolume(saved.volume);
    this.routeAlpha = saved.routes ? 0.55 : 0;
    addEventListener('resize', () => this.stage.resize(innerWidth, innerHeight));
    this.stage.resize(innerWidth, innerHeight);
    this.bindUi();
    hot?.snapshot?.(() => this.saved);
  }

  private save(): void {
    try { localStorage.setItem('myriad-watch', JSON.stringify(this.saved)); } catch { /* 无痕模式等 */ }
  }

  private bindUi(): void {
    $('play').addEventListener('click', () => {
      this.sound.start();
      const next = LEVELS.findIndex(l => !this.saved.done.includes(l.id));
      this.startLevel(Math.max(0, next));
    });
    $('chapters').addEventListener('click', () => { this.sound.start(); this.showSelect(); });
    $('selectBack').addEventListener('click', () => this.showTitle());
    $('speed').addEventListener('click', () => this.cycleSpeed());
    $('pause').addEventListener('click', () => this.setPaused(true));
    $('next').addEventListener('click', () => { this.session?.callNextWave(); this.sound.play('ui'); });
    $('menuResume').addEventListener('click', () => this.setPaused(false));
    $('menuRetry').addEventListener('click', () => { this.setPaused(false); this.startLevel(this.levelIndex); });
    $('menuExit').addEventListener('click', () => { this.setPaused(false); this.showSelect(); });
    $('endRetry').addEventListener('click', () => this.startLevel(this.levelIndex));
    $('endNext').addEventListener('click', () => this.startLevel((this.levelIndex + 1) % LEVELS.length));
    $('endMenu').addEventListener('click', () => this.showSelect());
    $('endReplay').addEventListener('click', () => this.startReplay());
    const vol = $('volume') as HTMLInputElement;
    vol.value = String(this.saved.volume);
    vol.addEventListener('input', () => { this.saved.volume = Number(vol.value); this.sound.setVolume(this.saved.volume); this.save(); });
    const q = $('quality') as HTMLSelectElement;
    q.value = this.stage.quality;
    q.addEventListener('change', () => { this.saved.quality = q.value as Quality; this.save(); location.reload(); });
    const routes = $('routes') as HTMLSelectElement;
    routes.value = this.saved.routes ? 'on' : 'off';
    routes.addEventListener('change', () => { this.saved.routes = routes.value === 'on'; this.routeAlpha = this.saved.routes ? 0.55 : 0; this.save(); });
    addEventListener('keydown', e => {
      if (this.mode !== 'play' && this.mode !== 'replay') return;
      const k = e.key;
      if (k === 'Escape') { if (this.input.tool) this.input.select(null); else this.setPaused(!this.paused); }
      else if (k === ' ') { e.preventDefault(); this.setPaused(!this.paused); }
      else if (k === 'f' || k === 'F') this.cycleSpeed();
      else if (k === 'n' || k === 'N') this.session?.callNextWave();
      else if (k === 'r' || k === 'R') this.view?.rig.reset();
      else if (/^[0-9]$/.test(k) && this.session) {
        const t = this.session.level.spec.tools[(Number(k) + 9) % 10];
        if (t) this.selectTool(t);
      }
    });
  }

  private selectTool(t: ToolId): void {
    if (this.mode !== 'play') return;
    this.input.select(t);
    this.sound.play('ui');
  }

  private useTool(tool: ToolId, x: number, y: number, z: number, x2?: number, z2?: number): void {
    const s = this.session;
    if (!s || this.mode !== 'play') return;
    if (!s.use(tool, x, y, z, x2, z2)) { this.sound.play('ui'); return; }
    const info = TOOLS[tool];
    this.sound.play(tool === 'gust' ? 'gust' : tool === 'meteor' ? 'meteor' : info.mode === 'place' || info.mode === 'line' ? 'place' : 'tool');
  }

  private cycleSpeed(): void {
    this.speed = this.mode === 'replay' ? (this.speed === 1 ? 3 : this.speed === 3 ? 6 : 1) : (this.speed === 1 ? 2 : this.speed === 2 ? 3 : 1);
    $('speedLabel').textContent = `${this.speed}×`;
  }

  private setPaused(p: boolean): void {
    if (this.mode !== 'play' && this.mode !== 'replay') return;
    this.paused = p;
    $('menu').classList.toggle('hidden', !p);
  }

  // ---------------------------------------------------------------- 场景切换

  private teardown(): void {
    this.view?.dispose();
    this.session?.destroy();
    this.view = undefined;
    this.session = undefined;
    this.input.select(null);
    this.input.tool = null;
  }

  private load(index: number, replay?: CommandLog): void {
    this.teardown();
    this.levelIndex = index;
    const spec = LEVELS[index]!;
    this.level = buildLevel(this.defs, spec);
    this.session = new Session(this.defs, this.level, replay);
    this.view = new GameView(this.stage, this.session, this.defs);
    this.view.overlay.routeAlpha = this.routeAlpha;
    this.view.onEvent = e => this.onEvent(e);
    this.sound.music(THEMES[spec.theme]);
    this.endShown = false;
  }

  private onEvent(e: Parameters<NonNullable<GameView['onEvent']>>[0]): void {
    const s = this.sound;
    switch (e.type) {
      case 'explosion': s.play('explosion', e.big ? 1.4 : 1); break;
      case 'arc': s.play('zap'); break;
      case 'lightning': s.play('zap'); s.play('thunder'); break;
      case 'kill': s.play('kill'); break;
      case 'heartHit': s.play('heart'); break;
      case 'splash': s.play('splash'); break;
      case 'freeze': s.play('freeze'); break;
      case 'ignite': s.play('ignite'); break;
      case 'split': s.play('crack'); break;
      case 'spawn': s.play('spawn'); break;
      case 'wave': if (this.mode === 'play') s.play('wave'); break;
      case 'discovery':
        if (e.key === '__thunder') { s.play('thunder'); break; }
        if (this.mode === 'play') { this.hud.toast(e.key); s.play('discovery'); }
        break;
      case 'end':
        if (this.mode === 'play') this.finish(e.won);
        break;
      default: break;
    }
  }

  showTitle(): void {
    this.mode = 'title';
    this.hud.hide();
    for (const id of ['select', 'end', 'menu']) $(id).classList.add('hidden');
    $('title').classList.remove('hidden');
    this.load(0);
    this.input.enabled = false;
    this.session!.startWave();
    this.speed = 1;
  }

  private showSelect(): void {
    if (this.mode === 'title' || !this.session) this.showTitle();
    this.mode = 'select';
    $('title').classList.add('hidden');
    for (const id of ['end', 'menu']) $(id).classList.add('hidden');
    this.hud.hide();
    const cards = $('cards');
    cards.innerHTML = '';
    const numerals = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
    LEVELS.forEach((l, i) => {
      const b = document.createElement('button');
      b.className = 'card';
      const tags = l.tools.map(t => TOOLS[t].name).join(' · ');
      b.innerHTML = `${emblem(l.theme)}<span class="no">第${numerals[i]}章</span><span class="name">${l.name}</span><span class="tag">${tags}</span>${this.saved.done.includes(l.id) ? '<span class="done">已守住</span>' : ''}`;
      b.addEventListener('click', () => this.startLevel(i));
      cards.append(b);
    });
    $('select').classList.remove('hidden');
  }

  startLevel(index: number): void {
    this.sound.start();
    for (const id of ['title', 'select', 'end', 'menu']) $(id).classList.add('hidden');
    this.paused = false;
    this.speed = 1;
    $('speedLabel').textContent = '1×';
    this.load(index);
    this.mode = 'play';
    this.input.enabled = true;
    this.hud.setup(this.level!.spec, index, false);
    this.record = undefined;
  }

  private startReplay(): void {
    if (!this.record) return;
    const record = this.record;
    $('end').classList.add('hidden');
    this.load(this.levelIndex, record.log);
    this.mode = 'replay';
    this.input.enabled = true;
    this.input.tool = null;
    this.speed = 3;
    $('speedLabel').textContent = '3×';
    this.hud.setup(this.level!.spec, this.levelIndex, true);
  }

  private finish(won: boolean): void {
    const s = this.session!;
    if (this.endShown) return;
    this.endShown = true;
    // 记录下这一刻：命令日志 + 步数 + 状态哈希，回放时逐位核对
    this.record = { log: JSON.parse(JSON.stringify(s.driver.log)) as CommandLog, tick: s.tick, hash: s.driver.hash() };
    if (won && !this.saved.done.includes(s.level.spec.id)) { this.saved.done.push(s.level.spec.id); this.save(); }
    this.sound.play(won ? 'win' : 'lose');
    setTimeout(() => this.showEnd(won), 1800);
  }

  private showEnd(won: boolean, verify?: string): void {
    const s = this.session!;
    $('endTitle').textContent = won ? '守住了' : '心核破碎';
    $('endSub').textContent = won ? `第 ${this.levelIndex + 1} 章 · ${s.level.spec.name}` : '换一种思路：改变地形，比正面硬拼更有效';
    $('stKills').textContent = String(s.stats.kills);
    $('stBlasts').textContent = String(s.stats.explosions);
    $('stFire').textContent = String(s.stats.peakBurning);
    $('verify').textContent = verify ?? '';
    $('endNext').classList.toggle('hidden', !won);
    $('endReplay').classList.toggle('hidden', !this.record);
    $('end').classList.remove('hidden');
  }

  // ---------------------------------------------------------------- 每帧

  frame(): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    const s = this.session, v = this.view;
    if (s && v) {
      if (!this.paused) {
        if (this.mode === 'replay' && this.record && s.tick >= this.record.tick) {
          if (!this.endShown) {
            this.endShown = true;
            const hash = s.driver.hash();
            const ok = hash === this.record.hash;
            this.showEnd(this.record ? s.state !== 'lost' && this.saved.done.includes(s.level.spec.id) : false,
              ok ? `回放与原局逐位一致 · 第 ${s.tick} 步 · 状态哈希 ${hash}` : `哈希不一致：${hash} ≠ ${this.record.hash}`);
          }
        } else {
          s.update(dt, this.mode === 'title' ? 1 : this.speed);
        }
      }
      if (this.mode === 'title') this.attract(dt);
      if (this.mode === 'play' || this.mode === 'replay') this.hud.update(s, dt);
      this.input.update(dt);
      v.overlay.preview(this.mode === 'play' ? this.input.tool : null, this.input.hover,
        this.input.tool ? s.canAfford(this.input.tool) : false, this.input.wallFrom);
      v.frame(dt, this.time);
      this.sound.tick(dt);
      const theme = v.theme;
      this.sound.ambience(Math.min(1, v.state.burning.length / 40), theme.weather === 'rain' ? 1 : 0, theme.weather === 'snow' || theme.cloudSea ? 0.8 : 0.25);
    }
    requestAnimationFrame(() => this.frame());
  }

  /** 标题画面：沙盘自己玩，镜头缓慢环绕 */
  private attract(dt: number): void {
    const s = this.session!, v = this.view!;
    v.rig.rotate(dt * 0.05);
    this.attractTimer -= dt;
    if (s.state !== 'playing' || s.tick > 60 * 150) { this.showTitle(); return; }
    if (s.betweenWaves) s.callNextWave();
    if (this.attractTimer > 0) return;
    this.attractTimer = 1.6;
    const foes = [...s.foes.values()];
    if (!foes.length) return;
    const f = this.attractRng.pick(foes);
    const tool = this.attractRng.pick(['ember', 'boulder', 'keg', 'ember'] as ToolId[]);
    s.energy = 30;
    const gy = s.groundAt(f.x + 1, f.z + 1);
    if (gy !== null) s.use(tool, f.x + this.attractRng.range(-1, 2), gy, f.z + this.attractRng.range(-1, 2));
  }
}

async function fetchWithProgress(url: string, onProgress: (n: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`载入 ${url} 失败：HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 3_200_000;
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out.buffer;
}

async function boot(): Promise<void> {
  const bar = $('loadBar'), text = $('loadText');

  const [project, wasm] = await Promise.all([
    fetch('./project.json').then(r => r.json() as Promise<CompiledProject>),
    fetchWithProgress(new URL(RAPIER_WASM_FILE, document.baseURI).href, n => { bar.style.width = `${n * 70}%`; text.textContent = `正在唤醒物理引擎 ${Math.round(n * 100)}%`; }),
  ]);
  text.textContent = '正在编排规律';
  bar.style.width = '80%';
  await initPhysics(async imports => (await WebAssembly.instantiate(wasm, imports as WebAssembly.Imports)).instance.exports);
  const defs = new Defs(project);
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) {
    text.textContent = '物理引擎已就绪，但这个浏览器没有启用 WebGL2，无法显示三维画面。请换用最新版的 Chrome、Edge、Safari 或 Firefox。';
    bar.parentElement?.remove();
    return;
  }
  const params = new URLSearchParams(location.search);
  const saved = loadSaved();
  const quality = (params.get('q') as Quality | null) ?? detectQuality();
  text.textContent = '正在生成贴图';
  bar.style.width = '92%';
  await new Promise(r => setTimeout(r, 30));
  const app = new App(defs, quality, saved);
  const level = params.get('level');
  if (level !== null) app.startLevel(Number(level)); else app.showTitle();
  // 调试与自动化测试入口
  const a = app as unknown as { session?: Session; view?: GameView; stage: Stage; paused: boolean };
  (globalThis as Record<string, unknown>).__game = {
    app,
    get session() { return a.session; },
    get view() { return a.view; },
    get stage() { return a.stage; },
    get paused() { return a.paused; },
    set paused(v: boolean) { a.paused = v; },
  };
  bar.style.width = '100%';
  $('loading').style.opacity = '0';
  setTimeout(() => $('loading').remove(), 900);
  app.frame();
  if (DEV) console.log('ready');
}

const start = () => boot().catch(error => {
  console.error(error);
  const t = document.getElementById('loadText');
  if (t) t.textContent = '出错了：' + String(error);
});
if (hot?.ready) hot.ready(() => start()); else start();
