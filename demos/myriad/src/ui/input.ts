// 指针与键盘：点按使用工具、拖动筑墙或平移视角、右键或双指旋转、滚轮或捏合缩放。
// 落点用 ningine 模拟自己的射线查询（SimView.raycast）求得。
import { Vector3 } from 'three';
import type { Session } from '../game/session';
import type { GameView } from '../render/view';
import type { ToolId } from '../levels/types';
import { TOOLS } from '../game/kinds';

interface Ptr { x: number; y: number; sx: number; sy: number; button: number; touch: boolean }

export class Input {
  tool: ToolId | null = null;
  hover: Vector3 | null = null;
  wallFrom: Vector3 | null = null;
  enabled = true;
  private ptrs = new Map<number, Ptr>();
  private mode: 'none' | 'tap' | 'pan' | 'rotate' | 'wall' | 'pinch' = 'none';
  private pinch = { d: 0, a: 0, mx: 0, my: 0 };
  private o = new Vector3();
  private d = new Vector3();
  private keys = new Set<string>();

  constructor(private canvas: HTMLCanvasElement, private ctx: () => { session: Session; view: GameView } | null,
    private cb: { use(tool: ToolId, p: Vector3, to?: Vector3): void; changed(): void }) {
    canvas.addEventListener('pointerdown', e => this.down(e));
    addEventListener('pointermove', e => this.move(e));
    addEventListener('pointerup', e => this.up(e));
    addEventListener('pointercancel', e => { this.ptrs.delete(e.pointerId); this.mode = 'none'; this.wallFrom = null; });
    canvas.addEventListener('wheel', e => { e.preventDefault(); this.ctx()?.view.rig.zoom(Math.exp(e.deltaY * 0.0011)); }, { passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('keydown', e => this.keys.add(e.key.toLowerCase()));
    addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => this.keys.clear());
  }

  select(tool: ToolId | null): void {
    this.tool = this.tool === tool ? null : tool;
    this.wallFrom = null;
    this.cb.changed();
  }

  /** 屏幕坐标 → 模拟里的落点 */
  pick(cx: number, cy: number): Vector3 | null {
    const c = this.ctx();
    if (!c) return null;
    const r = this.canvas.getBoundingClientRect();
    c.view.rig.ray((cx - r.left) / r.width, (cy - r.top) / r.height, this.o, this.d);
    const hit = { body: -1, distance: 0 };
    if (!c.session.view.raycast(this.o.x, this.o.y, this.o.z, this.d.x, this.d.y, this.d.z, 500, hit)) return null;
    return this.o.clone().addScaledVector(this.d, hit.distance);
  }

  private down(e: PointerEvent): void {
    if (!this.enabled) return;
    this.canvas.setPointerCapture?.(e.pointerId);
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, button: e.button, touch: e.pointerType === 'touch' });
    if (this.ptrs.size === 2) {
      const [a, b] = [...this.ptrs.values()] as [Ptr, Ptr];
      this.mode = 'pinch';
      this.wallFrom = null;
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      return;
    }
    if (e.button === 2) { this.mode = 'rotate'; return; }
    if (e.button === 1) { this.mode = 'pan'; return; }
    if (this.tool === 'wall') {
      this.wallFrom = this.pick(e.clientX, e.clientY);
      this.hover = this.wallFrom?.clone() ?? null;
      this.mode = this.wallFrom ? 'wall' : 'tap';
      return;
    }
    this.mode = 'tap';
  }

  private move(e: PointerEvent): void {
    const p = this.ptrs.get(e.pointerId);
    const c = this.ctx();
    if (!p) {
      if (e.pointerType === 'mouse' && this.tool && c && e.target === this.canvas) this.hover = this.pick(e.clientX, e.clientY);
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (!c) return;
    const h = this.canvas.clientHeight || 1;
    if (this.mode === 'pinch' && this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()] as [Ptr, Ptr];
      const d = Math.hypot(a.x - b.x, a.y - b.y), ang = Math.atan2(b.y - a.y, b.x - a.x);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (this.pinch.d > 0) c.view.rig.zoom(this.pinch.d / Math.max(1, d));
      let da = ang - this.pinch.a;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      c.view.rig.rotate(-da);
      c.view.rig.pan(mx - this.pinch.mx, my - this.pinch.my, h);
      this.pinch = { d, a: ang, mx, my };
      return;
    }
    if (this.mode === 'rotate') { c.view.rig.rotate(-dx * 0.008); return; }
    if (this.mode === 'tap' && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > (p.touch ? 12 : 6)) this.mode = 'pan';
    if (this.mode === 'pan') { c.view.rig.pan(dx, dy, h); return; }
    if (this.mode === 'wall') this.hover = this.pick(e.clientX, e.clientY) ?? this.hover;
    else if (this.tool && !p.touch) this.hover = this.pick(e.clientX, e.clientY);
  }

  private up(e: PointerEvent): void {
    const p = this.ptrs.get(e.pointerId);
    if (!p) return;
    this.ptrs.delete(e.pointerId);
    if (this.mode === 'pinch') { if (this.ptrs.size === 0) this.mode = 'none'; return; }
    const mode = this.mode;
    this.mode = 'none';
    if (mode === 'wall' && this.wallFrom && this.tool === 'wall') {
      const to = this.pick(e.clientX, e.clientY) ?? this.hover ?? this.wallFrom;
      this.cb.use('wall', this.wallFrom, to);
      this.wallFrom = null;
      return;
    }
    if (mode !== 'tap' || p.button !== 0 || !this.tool) return;
    const at = this.pick(e.clientX, e.clientY);
    if (!at) return;
    this.hover = at;
    this.cb.use(this.tool, at);
  }

  /** 键盘平移、旋转、缩放（每帧） */
  update(dt: number): void {
    const c = this.ctx();
    if (!c || !this.enabled) return;
    const k = this.keys, rig = c.view.rig, sp = 520 * dt;
    if (k.has('a') || k.has('arrowleft')) rig.pan(sp, 0, 800);
    if (k.has('d') || k.has('arrowright')) rig.pan(-sp, 0, 800);
    if (k.has('w') || k.has('arrowup')) rig.pan(0, sp, 800);
    if (k.has('s') || k.has('arrowdown')) rig.pan(0, -sp, 800);
    if (k.has('q')) rig.rotate(1.6 * dt);
    if (k.has('e')) rig.rotate(-1.6 * dt);
    if (k.has('=') || k.has('+')) rig.zoom(1 - dt);
    if (k.has('-')) rig.zoom(1 + dt);
  }

  get mode_(): string { return this.mode; }
  get previewRadius(): number { return this.tool ? TOOLS[this.tool].radius : 0; }
}
