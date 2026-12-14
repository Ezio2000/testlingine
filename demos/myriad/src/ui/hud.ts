// 极简 HUD。布置阶段：装置栏（剩余数量）、撤销、清空、开战；观战阶段：心核、波次、速度、暂停。
import type { Panel } from '../contracts';
import discoveries from '../content/discoveries.json';
import type { Direction, Discovery, ToolId } from '../catalog';
import artwork from '../../dist/catalog/display/badges.json';
import type { Burst } from '../render/fx';

export interface Badge extends Direction {
  name: string; hint: string; tint: string; badge: number; icon: string;
  mode: 'place' | 'line' | 'aim';
  outline: { position: [number, number, number]; size: [number, number, number]; model: string | false; round: boolean }[];
  guide?: ToolId; width?: number; lift?: number; place?: Burst; shot?: 'spark' | 'flame' | 'flash';
}
export const badges = artwork as unknown as Record<ToolId, Badge>;

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export function chapterLabel(index: number): string {
  return `第${'一二三四五六七八九十'[index] ?? index + 1}章`;
}

export class Hud {
  readonly root = $('hud');
  private toolsEl = $('tools');
  private buttons = new Map<ToolId, { button: HTMLButtonElement; badge: Badge }>();
  private wavesEl = $('waves');
  private hpBar = $('hp');
  private hint = $('toolHint');
  private chapter = $('chapter');
  private lastWave = -2;
  private chapterTimer?: number;
  private hintTimer = 0;

  constructor(private onTool: (t: ToolId) => void) {}

  setup(s: Panel, index: number): void {
    const spec = s.chapter;
    this.root.classList.remove('hidden');
    this.toolsEl.innerHTML = '';
    this.buttons.clear();
    spec.tools.forEach((t, i) => {
      const b = document.createElement('button'), badge = badges[t];
      b.className = 'tool';
      b.setAttribute('aria-label', badge.name);
      b.title = badge.name;
      b.innerHTML = `${badge.icon}<span class="key">${(i + 1) % 10}</span><span class="cost"></span>`;
      b.addEventListener('click', () => this.onTool(t));
      this.toolsEl.append(b);
      this.buttons.set(t, { button: b, badge });
    });
    this.wavesEl.innerHTML = '<b></b>'.repeat(spec.waves);
    $('chapterNo').textContent = chapterLabel(index);
    $('chapterName').textContent = spec.name;
    $('chapterHint').textContent = s.replay ? '回放 · 同一份命令日志，逐位重现' : spec.hint;
    this.chapter.style.opacity = '1';
    clearTimeout(this.chapterTimer);
    this.chapterTimer = window.setTimeout(() => { this.chapter.style.opacity = '0'; }, s.replay ? 2600 : 4600);
    this.setMode(s);
  }

  setMode(s: Panel): void {
    const plan = s.planning;
    for (const id of ['bottom', 'go', 'planTools']) $(id).classList.toggle('hidden', !plan);
    $('speed').classList.toggle('hidden', plan);
    $('replayTag').classList.toggle('hidden', !s.replay);
    if (plan) this.counts(s);
    else this.select(null);
    this.lastWave = -2;
  }

  hide(): void { this.root.classList.add('hidden'); }

  select(tool: ToolId | null): void {
    for (const [t, { button }] of this.buttons) button.classList.toggle('sel', t === tool);
    const info = tool && this.buttons.get(tool)?.badge;
    if (info) {
      this.hint.innerHTML = `<b>${info.name}</b>${info.hint}`;
      this.hint.style.opacity = '1';
      this.hintTimer = 5;
    } else this.hint.style.opacity = '0';
  }

  /** 布置阶段：每种装置还剩几件 */
  counts(s: Panel): void {
    for (const [t, { button: b }] of this.buttons) {
      const left = s.remaining(t);
      (b.querySelector('.cost') as HTMLElement).textContent = String(left);
      b.classList.toggle('poor', left <= 0);
    }
  }

  toast(key: Discovery): void {
    const { title, hint } = discoveries[key];
    const el = document.createElement('div');
    el.className = 'toast glass';
    el.innerHTML = `${title}<small>${hint}</small>`;
    $('toasts').append(el);
    setTimeout(() => el.remove(), 3800);
  }

  update(s: Panel, dt: number): void {
    const hp = s.health;
    (this.hpBar.firstElementChild as HTMLElement).style.width = `${Math.max(0, hp) * 100}%`;
    this.hpBar.classList.toggle('low', hp < 0.35);
    if (s.waveIndex !== this.lastWave) {
      this.lastWave = s.waveIndex;
      [...this.wavesEl.children].forEach((b, i) => {
        b.className = i < s.waveIndex ? 'done' : i === s.waveIndex ? 'now' : '';
      });
    }
    if (this.hintTimer > 0) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0) this.hint.style.opacity = '0';
    }
  }
}
