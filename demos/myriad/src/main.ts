// 万象守望：ningine 引擎的塔防演示。先布置，再观战。
// 模拟（物理、燃烧、冰冻、导电、爆炸、坍塌）全部在 ningine 里；这里是宿主：载入、画面、界面、输入、声音。
import { fetchBuffer } from '@ningine/browser/assets';
import { initPhysics, PHYSICS_HZ, RAPIER_WASM_FILE, type CompiledProject } from '@ningine/core';
import type { Recording } from '@ningine/game';
import { Vector3 } from 'three';
import { Defs } from './core/defs';
import { TOOLS } from './catalog';
import { type Placement, snapshotPlan } from './game/placement';
import { Session, type GameEvent, type SessionOptions } from './game/session';
import { buildLevel, LEVELS } from './levels';
import { SOLUTIONS } from './levels/solutions';
import type { ToolId } from './levels/types';
import { MapControls } from '@ningine/presets/controls';
import { detectQuality, type Quality, Stage } from '@ningine/presets/lighting';
import { P } from './render/fx';
import { GameView } from './render/view';
import { Sound } from './ui/audio';
import { chapterLabel, Hud } from './ui/hud';
import { chapter, present } from './present';
import { emblem } from './ui/icons';
import badges from './content/badges.json';

declare const DEV: boolean;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

interface Saved { done: string[]; volume: number; quality?: Quality; routes: boolean; layouts: Record<string, Placement[]> }
const hot = (globalThis as { claude?: { hot?: { snapshot?(f: () => unknown): void; ready?(f: (d: unknown) => void): void; data?: unknown } } }).claude?.hot;

function loadSaved(): Saved {
  const base: Saved = { done: [], volume: 0.7, routes: true, layouts: {} };
  try {
    const s = { ...base, ...JSON.parse(localStorage.getItem('myriad-watch') ?? '{}') as Partial<Saved> };
    if (!s.layouts || typeof s.layouts !== 'object') s.layouts = {};
    return s;
  } catch { return base; }
}

class App {
  private stage: Stage;
  private sound = new Sound();
  private hud: Hud;
  private input: MapControls<ToolId>;
  private view!: GameView;
  private levelIndex = 0;
  private screen: 'title' | 'select' | 'game' = 'title';

  private speed = 1;
  private paused = false;
  private time = 0;
  private last = performance.now();
  private endShown = false;
  private record?: Recording & { plan: Placement[]; won: boolean };
  /** 撤销栈：每次改动前的整份布置 */
  private history: Placement[][] = [];
  /** 大爆炸后的慢镜头（真实秒数） */
  private slowmo = 0;
  private recentBooms: number[] = [];

  private session!: Session;
  private get planningSession() {
    return this.screen === 'game' && this.session.planning ? this.session : undefined;
  }

  constructor(private defs: Defs, quality: Quality, private saved: Saved) {
    const canvas = $<HTMLCanvasElement>('view');
    this.stage = new Stage(canvas, saved.quality ?? quality);
    this.stage.adaptive = !new URLSearchParams(location.search).has('fixed');
    this.hud = new Hud(t => this.selectTool(t));
    this.input = new MapControls<ToolId>(canvas, {
      camera: () => this.view?.rig,
      target: () => this.session?.planning ? this.session.view : undefined,
      draggable: tool => TOOLS[tool].mode !== 'place',
      selectable: object => this.session.placementOf(object) >= 0,
      place: (tool, at, from) => this.edit({ tool, at, from }),
      pick: object => this.edit({ object }),
      changed: tool => this.hud.select(tool),
    });
    this.sound.setVolume(saved.volume);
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
    $('go').addEventListener('click', () => this.go());
    $('undo').addEventListener('click', () => this.edit('undo'));
    $('clear').addEventListener('click', () => this.edit('clear'));
    $('menuResume').addEventListener('click', () => this.setPaused(false));
    $('menuAdjust').addEventListener('click', () => { this.setPaused(false); this.adjust(); });
    $('menuExit').addEventListener('click', () => { this.setPaused(false); this.showSelect(); });
    $('endAdjust').addEventListener('click', () => this.adjust());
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
    routes.addEventListener('change', () => { this.saved.routes = routes.value === 'on'; this.applyRouteAlpha(); this.save(); });
    addEventListener('keydown', e => {
      if (this.screen !== 'game') return;
      const k = e.key.toLowerCase();
      if (this.session.planning) {
        if (!$('menu').classList.contains('hidden')) { if (k === 'escape') this.setPaused(false); return; }
        if (k === 'escape') { if (this.input.tool) this.input.select(null); else this.setPaused(true); }
        else if (k === 'z' && !e.altKey) { e.preventDefault(); this.edit('undo'); }
        else if (k === 'enter') this.go();
        else if (k === 'r') this.view?.rig.reset();
        else if (/^[0-9]$/.test(k)) {
          const t = this.view.source.chapter.tools[(Number(k) + 9) % 10];
          if (t) this.selectTool(t);
        }
        return;
      }
      if (k === 'escape' || k === ' ') { e.preventDefault(); this.setPaused(!this.paused); }
      else if (k === 'f') this.cycleSpeed();
      else if (k === 'r') this.view?.rig.reset();
    });
  }

  // ---------------------------------------------------------------- 布置

  private selectTool(t: ToolId): void {
    if (!this.planningSession) return;
    this.input.select(t);
    this.sound.play('ui');
  }

  private preview(tool: ToolId, at: Vector3, from?: Vector3 | null) {
    const { rig, stage } = this.view;
    const yaw = TOOLS[tool].mode === 'aim'
      ? Math.atan2(rig.target.x - stage.camera.position.x, rig.target.z - stage.camera.position.z) : 0;
    return this.session.preview({ tool, at, from, yaw });
  }

  private savePlan(s: Session): Placement[] {
    const plan = snapshotPlan(s.placements);
    this.saved.layouts[s.level.spec.id] = plan;
    this.save();
    this.hud.counts(this.view.source);
    return plan;
  }

  private puff(tool: ToolId, x: number, y: number, z: number): void {
    const fx = this.view.fx;
    fx.burst(P.Smoke, x, y + 0.1, z, 6, 1, 0.8, 0.28, 0x9a9080, 0xc8c0b0, false, { alpha: 0.4 });
    if (tool === 'frost') fx.burst(P.Snow, x, y + 0.5, z, 16, 2, 0.8, 0.08, 0xffffff, 0x9ae8ff, true);
    if (tool === 'tesla') fx.burst(P.Spark, x, y + 1.4, z, 10, 3, 0.3, 0.04, 0xffffff, 0x7ad0ff, true, { stretch: 0.06 });
    if (tool === 'meteor') fx.burst(P.Star, x, y + 1, z, 12, 2, 0.8, 0.12, 0xffffff, 0xffd27a, true);
  }

  /** 工具栏、键盘和画布共用同一个布置提交点。只有成功的改动才写历史和存档。 */
  private edit(action: 'clear' | 'undo' | { object: number } | { tool: ToolId; at: Vector3; from?: Vector3 }): void {
    const s = this.planningSession;
    if (!s) return;
    if (action === 'undo') {
      const prev = this.history.pop();
      if (!prev) return this.sound.play('ui');
      s.setPlan(prev);
    } else {
      const before = snapshotPlan(s.placements);
      if (action === 'clear') {
        if (!before.length) return;
        s.setPlan([]);
      } else if ('object' in action) {
        const p = s.unplace(s.placementOf(action.object));
        if (!p) return;
        this.view.fx.burst(P.Smoke, p.x, p.y + 0.3, p.z, 5, 1, 0.6, 0.25, 0xc8c0b0, 0xffffff, false, { alpha: 0.35 });
        if (this.input.tool !== p.tool) this.input.select(p.tool);
      } else {
        const { placements } = this.preview(action.tool, action.at, action.from);
        if (!placements.length) return this.sound.play('ui');
        s.placeMany(placements);
        for (const p of placements) this.puff(p.tool, p.x, p.y, p.z);
      }
      this.history.push(before);
      if (this.history.length > 80) this.history.shift();
    }
    this.sound.play(typeof action === 'object' && 'tool' in action ? 'place' : 'tool');
    this.savePlan(s);
  }

  // ---------------------------------------------------------------- 阶段切换

  private setSpeed(speed: number): void {
    this.speed = speed;
    $('speedLabel').textContent = `${speed}×`;
  }

  private cycleSpeed(): void {
    const next = this.session?.replay ? 3 : 2;
    this.setSpeed(this.speed === 1 ? next : this.speed === next ? next * 2 : 1);
  }

  private setPaused(p: boolean): void {
    if (this.screen !== 'game') return;
    const { planning } = this.session;
    this.paused = p && !planning;
    $('menu').classList.toggle('hidden', !p);
    $('menuAdjust').classList.toggle('hidden', planning);
  }

  private applyRouteAlpha(): void {
    this.view.overlay.routeAlpha = this.view.source.planning ? 0.85 : this.saved.routes ? 0.55 : 0;
  }

  /** 跨关释放整套画面，同关只换数据源。会话及事件订阅始终由宿主持有。 */
  private open(options: SessionOptions, index?: number): void {
    const old = this.session;
    const level = index === undefined ? old.level : buildLevel(this.defs, LEVELS[index]!);
    const next = new Session(this.defs, level, options);
    try {
      next.driver.setInterpolation(true);
      const source = present(next);
      if (index === undefined) this.view.bind(source);
      else {
        this.view?.dispose();
        this.input.select(null);
        this.levelIndex = index;
        this.view = new GameView(this.stage, source);
        this.view.onThunder = () => this.sound.play('thunder');
        this.sound.music(this.view.theme);
      }
      this.session = next;
      next.on(e => { this.view.event(e); this.onEvent(e); });
    } catch (error) {
      next.destroy();
      throw error;
    }
    old?.destroy();
    this.endShown = this.paused = false;
    this.slowmo = this.recentBooms.length = 0;
  }

  private onEvent(e: GameEvent): void {
    const s = this.sound;
    const watching = this.screen === 'game' && !this.session.planning && !this.session.replay;
    switch (e.type) {
      case 'explosion': {
        s.play('explosion', e.big ? 1.4 : 1);
        // 陨星、或者一秒内三连爆：放慢半秒多，让人看清
        const now = this.time;
        this.recentBooms = this.recentBooms.filter(t => now - t < 1).concat(now);
        if (watching && this.speed <= 2 && (e.big || this.recentBooms.length >= 3) && this.slowmo <= 0) this.slowmo = 0.9;
        break;
      }
      case 'arc': s.play('zap'); break;
      case 'lightning': s.play('zap'); s.play('thunder'); break;
      case 'kill': case 'splash': case 'freeze': case 'ignite': case 'spawn': s.play(e.type); break;
      case 'heartHit': s.play('heart'); break;
      case 'fuse': s.play('ignite', 1.3); break;
      case 'roll': case 'split': s.play('crack'); break;
      case 'gust': s.play('gust', 0.7); break;
      case 'shot': s.play(e.tool === 'mortar' ? 'boom' : e.tool === 'flamer' ? 'whoosh' : 'twang'); break;
      case 'launch': s.play('spring'); break;
      case 'pull': s.play('hum'); break;
      case 'beacon': s.play('meteor'); if (watching) this.hud.toast('meteor'); break;
      case 'wave': if (watching) s.play('wave'); break;
      case 'discovery':
        if (watching) { this.hud.toast(e.key); s.play('discovery'); }
        break;
      case 'end':
        if (watching) this.finish(e.won);
        break;
      default: break;
    }
  }

  private screenFor(screen: App['screen']): void {
    this.screen = screen;
    this.input.enabled = screen === 'game';
    for (const id of ['select', 'title', 'end', 'menu']) $(id).classList.toggle('hidden', id !== screen);
    if (screen !== 'game') this.hud.hide();
  }

  showTitle(): void {
    this.screenFor('title');
    this.open({ plan: SOLUTIONS[LEVELS[0]!.id] ?? [] }, 0);
    this.view.overlay.routeAlpha = 0;
    this.stage.tilt = 0.7;
    this.speed = 1;
  }

  private showSelect(): void {
    if (this.screen === 'title') this.showTitle();
    this.screenFor('select');
    const cards = $('cards');
    cards.innerHTML = '';
    LEVELS.forEach((l, i) => {
      const b = document.createElement('button');
      b.className = 'card';
      const tags = chapter(l).tools.map(t => badges[t].name).join(' · ');
      b.innerHTML = `${emblem(l.id)}<span class="no">${chapterLabel(i)}</span><span class="name">${l.name}</span><span class="tag">${tags}</span>${this.saved.done.includes(l.id) ? '<span class="done">已守住</span>' : ''}`;
      b.addEventListener('click', () => this.startLevel(i));
      cards.append(b);
    });
  }

  /** 进入一章：布置阶段，读回上次的布置 */
  startLevel(index: number): void {
    this.sound.start();
    const spec = LEVELS[index]!;
    const plan = (this.saved.layouts[spec.id] ?? []).filter(p => (spec.kit[p.tool] ?? 0) > 0);
    this.history = [];
    this.showGame({ planning: true, plan }, index);
  }

  /** 对局决定交互和镜头。进入章节、开始回放时重建 HUD 并显示章节提示。 */
  private showGame(options: SessionOptions, index?: number): void {
    this.open(options, index);
    const source = this.view.source;
    this.screenFor('game');
    if (!source.replay) this.record = undefined;
    this.stage.tilt = source.planning ? 0 : 0.5;
    this.setSpeed(source.replay ? 3 : 1);
    this.applyRouteAlpha();
    if (index !== undefined || source.replay) this.hud.setup(source, this.levelIndex);
    else this.hud.setMode(source);
  }

  private go(): void {
    if (!this.planningSession) return;
    this.showGame({ plan: this.savePlan(this.session) });
    this.input.select(null);
    this.input.hover = null;
    this.sound.play('wave');
  }

  private adjust(): void {
    this.showGame({ planning: true, plan: this.session.placements });
  }

  private startReplay(): void {
    if (this.record) this.showGame({ replay: this.record.log, plan: this.record.plan });
  }

  private finish(won: boolean): void {
    const s = this.session;
    if (this.endShown) return;
    this.endShown = true;
    // 记录下这一刻：命令日志 + 步数 + 状态哈希，回放时逐位核对
    this.record = { ...s.driver.captureReplay(), plan: snapshotPlan(s.placements), won };
    if (won && !this.saved.done.includes(s.level.spec.id)) { this.saved.done.push(s.level.spec.id); this.save(); }
    this.sound.play(won ? 'win' : 'lose');
    setTimeout(() => {
      if (this.session === s && this.screen === 'game') this.showEnd(won);
    }, 1800);
  }

  private showEnd(won: boolean, verify?: string): void {
    const s = this.session;
    const stats = s.stats;
    $('endTitle').textContent = won ? '守住了' : '心核破碎';
    $('endSub').textContent = won ? `第 ${this.levelIndex + 1} 章 · ${s.level.spec.name} · 用了 ${stats.devices} 件装置` : '调整布置再试一次：同样的布置，总会得到同样的结局';
    $('stKills').textContent = String(stats.kills);
    $('stBlasts').textContent = String(stats.explosions);
    $('stFire').textContent = String(stats.peakBurning);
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
    const v = this.view;
    const s = this.session;
    const inGame = this.screen === 'game';
    if (!this.paused && !s.planning && this.screen !== 'select') {
      if (s.replay && this.record && s.tick >= this.record.tick) {
        if (!this.endShown) {
          this.endShown = true;
          const hash = s.driver.hash();
          const ok = hash === this.record.hash;
          this.showEnd(this.record.won, ok ? `回放与原局逐位一致 · 第 ${s.tick} 步 · 状态哈希 ${hash}` : `哈希不一致：${hash} ≠ ${this.record.hash}`);
        }
      } else {
        const slow = this.slowmo > 0 ? 0.35 : 1;
        this.slowmo -= dt;
        s.update(dt, this.screen === 'title' ? 1 : this.speed * slow, s.replay ? this.record?.tick : undefined);
      }
    }
    if (this.screen === 'title') this.attract(dt);
    if (inGame) {
      if (!s.planning && performance.now() - this.input.lastCamera >= 8000) v.follow(dt);
      this.hud.update(v.source, dt);
    }
    this.input.update(dt);
    const { tool, hover, from } = this.input;
    v.overlay.preview(inGame && s.planning && tool && hover ? this.preview(tool, hover, from) : null);
    v.frame(dt, this.time);
    this.sound.tick(dt);
    const theme = v.theme;
    this.sound.ambience(Math.min(1, v.source.burning.size / 40), theme.weather === 'rain' ? 1 : 0, theme.weather === 'snow' || theme.cloudSea ? 0.8 : 0.25);
    requestAnimationFrame(() => this.frame());
  }

  /** 标题画面：参考布置自己守一局，镜头缓慢环绕 */
  private attract(dt: number): void {
    this.view.rig.rotate(dt * 0.05);
    if (this.session.state !== 'playing' || this.session.tick > PHYSICS_HZ * 180) this.showTitle();
  }
}

async function boot(): Promise<void> {
  const bar = $('loadBar'), text = $('loadText');

  const [project, wasm] = await Promise.all([
    fetch('./project.json').then(r => r.json() as Promise<CompiledProject>),
    fetchBuffer(new URL(RAPIER_WASM_FILE, document.baseURI).href, n => { bar.style.width = `${n * 70}%`; text.textContent = `正在唤醒物理引擎 ${Math.round(n * 100)}%`; }, 3_200_000),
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
    solutions: SOLUTIONS,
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
