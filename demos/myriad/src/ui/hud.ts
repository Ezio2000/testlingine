// 游戏内的极简 HUD：心核、波次、能量、工具栏、迎战按钮、章节标题与发现提示。
import type { Session } from '../game/session';
import { TOOLS } from '../game/kinds';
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
};

export class Hud {
  readonly root = $('hud');
  private toolsEl = $('tools');
  private buttons = new Map<ToolId, HTMLButtonElement>();
  private wavesEl = $('waves');
  private hpBar = $('hp');
  private energyBar = $('energyBar').firstElementChild as HTMLElement;
  private energyNum = $('energyNum');
  private next = $('next');
  private nextRing = document.getElementById('nextRing') as unknown as SVGCircleElement;
  private nextText = $('nextText');
  private hint = $('toolHint');
  private chapter = $('chapter');
  private lastWave = -2;
  private hintTimer = 0;

  constructor(private onTool: (t: ToolId) => void) {}

  setup(spec: LevelSpec, index: number, replay: boolean): void {
    this.root.classList.remove('hidden');
    this.toolsEl.innerHTML = '';
    this.buttons.clear();
    $('replayTag').classList.toggle('hidden', !replay);
    $('bottom').classList.toggle('hidden', replay);
    this.next.classList.toggle('hidden', replay);
    spec.tools.forEach((t, i) => {
      const b = document.createElement('button');
      b.className = 'tool';
      b.setAttribute('aria-label', TOOLS[t].name);
      b.title = `${TOOLS[t].name}（${TOOLS[t].cost}）`;
      b.innerHTML = `${TOOL_ICONS[t]}<span class="key">${i + 1}</span><span class="cost">${TOOLS[t].cost}</span>`;
      b.addEventListener('click', () => this.onTool(t));
      this.toolsEl.append(b);
      this.buttons.set(t, b);
    });
    this.wavesEl.innerHTML = spec.waves.map(() => '<b></b>').join('');
    this.lastWave = -2;
    $('chapterNo').textContent = `第${NUMERALS[index] ?? index + 1}章`;
    $('chapterName').textContent = spec.name;
    $('chapterHint').textContent = replay ? '回放 · 同一份命令日志，逐位重现' : spec.hint;
    this.chapter.style.opacity = '1';
    setTimeout(() => { this.chapter.style.opacity = '0'; }, replay ? 2600 : 4200);
  }

  hide(): void { this.root.classList.add('hidden'); }

  select(tool: ToolId | null): void {
    for (const [t, b] of this.buttons) b.classList.toggle('sel', t === tool);
    if (tool) {
      const info = TOOLS[tool];
      this.hint.innerHTML = `<b>${info.name}</b>${info.hint}`;
      this.hint.style.opacity = '1';
      this.hintTimer = 4;
    } else this.hint.style.opacity = '0';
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
    const spec = s.level.spec;
    this.energyBar.style.width = `${(s.energy / spec.energy.max) * 100}%`;
    this.energyNum.textContent = String(Math.floor(s.energy));
    for (const [t, b] of this.buttons) b.classList.toggle('poor', !s.canAfford(t));
    // 迎战按钮：倒计时环
    const waiting = s.betweenWaves && s.state === 'playing';
    this.next.classList.toggle('hidden', !waiting || s.replay);
    if (waiting) {
      const span = s.waveIndex < 0 ? 20 : spec.pause;
      const left = Math.max(0, s.nextWaveAt - s.time);
      this.nextRing.style.strokeDashoffset = String(106.8 * (1 - left / span));
      this.nextText.textContent = s.waveIndex < 0 ? '迎战' : '下一波';
    }
    if (this.hintTimer > 0) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0) this.hint.style.opacity = '0';
    }
  }
}
