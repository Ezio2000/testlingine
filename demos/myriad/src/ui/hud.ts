// 极简 HUD。布置阶段：装置栏（剩余数量）、撤销、清空、开战；观战阶段：心核、波次、速度、暂停。
import type { Session } from '../game/session';
import { TOOL_ORDER, TOOLS } from '../game/kinds';
import type { LevelSpec, ToolId } from '../levels/types';
import { TOOL_ICONS } from './icons';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

export const DISCOVERIES: Record<string, [string, string]> = {
  wildfire: ['燎原', '火沿着草地一路蔓延'],
  chain: ['连环爆破', '火药引爆了火药'],
  bridge: ['断桥', '木桥烧断了'],
  shatter: ['冰碎', '冻住的敌人被一击粉碎'],
  icebridge: ['冰封', '水面冻成了路'],
  shockwater: ['导电之水', '电流顺着水面蔓延'],
  thinice: ['薄冰', '冰面融化，一切坠入湖底'],
  levitator: ['坠空', '浮空石碎裂，浮岛坠落'],
  crust: ['熔岩凝固', '霜冻把熔岩变成了路'],
  meteor: ['星坠', '信标召来了陨星'],
};

export type HudMode = 'plan' | 'watch' | 'replay';

/** 这一章装置栏的顺序 */
export function kitTools(spec: LevelSpec): ToolId[] {
  return TOOL_ORDER.filter(t => (spec.kit[t] ?? 0) > 0);
}

export class Hud {
  readonly root = $('hud');
  private toolsEl = $('tools');
  private buttons = new Map<ToolId, HTMLButtonElement>();
  private wavesEl = $('waves');
  private hpBar = $('hp');
  private hint = $('toolHint');
  private chapter = $('chapter');
  private lastWave = -2;
  private hintTimer = 0;
  private spec?: LevelSpec;
  mode: HudMode = 'plan';

  constructor(private onTool: (t: ToolId) => void) {}

  setup(spec: LevelSpec, index: number, mode: HudMode): void {
    this.spec = spec;
    this.root.classList.remove('hidden');
    this.toolsEl.innerHTML = '';
    this.buttons.clear();
    kitTools(spec).forEach((t, i) => {
      const b = document.createElement('button');
      b.className = 'tool';
      b.setAttribute('aria-label', TOOLS[t].name);
      b.title = TOOLS[t].name;
      b.innerHTML = `${TOOL_ICONS[t]}<span class="key">${(i + 1) % 10}</span><span class="cost"></span>`;
      b.addEventListener('click', () => this.onTool(t));
      this.toolsEl.append(b);
      this.buttons.set(t, b);
    });
    this.wavesEl.innerHTML = spec.waves.map(() => '<b></b>').join('');
    this.lastWave = -2;
    $('chapterNo').textContent = `第${NUMERALS[index] ?? index + 1}章`;
    $('chapterName').textContent = spec.name;
    $('chapterHint').textContent = mode === 'replay' ? '回放 · 同一份命令日志，逐位重现' : spec.hint;
    this.chapter.style.opacity = '1';
    setTimeout(() => { this.chapter.style.opacity = '0'; }, mode === 'replay' ? 2600 : 4600);
    this.setMode(mode);
  }

  setMode(mode: HudMode): void {
    this.mode = mode;
    const plan = mode === 'plan';
    $('bottom').classList.toggle('hidden', !plan);
    $('go').classList.toggle('hidden', !plan);
    $('planTools').classList.toggle('hidden', !plan);
    $('speed').classList.toggle('hidden', plan);
    $('replayTag').classList.toggle('hidden', mode !== 'replay');
    if (!plan) this.select(null);
    this.lastWave = -2;
  }

  hide(): void { this.root.classList.add('hidden'); }

  select(tool: ToolId | null): void {
    for (const [t, b] of this.buttons) b.classList.toggle('sel', t === tool);
    if (tool) {
      const info = TOOLS[tool];
      this.hint.innerHTML = `<b>${info.name}</b>${info.hint}`;
      this.hint.style.opacity = '1';
      this.hintTimer = 5;
    } else this.hint.style.opacity = '0';
  }

  /** 布置阶段：每种装置还剩几件 */
  counts(s: Session): void {
    const kit = this.spec?.kit ?? {};
    for (const [t, b] of this.buttons) {
      const left = (kit[t] ?? 0) - s.used(t);
      (b.querySelector('.cost') as HTMLElement).textContent = String(left);
      b.classList.toggle('poor', left <= 0);
    }
  }

  toast(key: string): void {
    const d = DISCOVERIES[key];
    if (!d) return;
    const el = document.createElement('div');
    el.className = 'toast glass';
    el.innerHTML = `${d[0]}<small>${d[1]}</small>`;
    $('toasts').append(el);
    setTimeout(() => el.remove(), 3800);
  }

  update(s: Session, dt: number): void {
    const hp = s.heartHp / s.heartMax;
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
