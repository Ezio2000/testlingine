// 指针与键盘共用一个镜头。工具手势可占用左键拖动，右键和多指始终操作镜头。
import { Vector3 } from 'three';
import type { SimView } from '@ningine/game';
import type { CameraRig } from './camera';

interface Ptr { x: number; y: number; sx: number; sy: number; button: number; touch: boolean }

export interface MapActions<T> {
  camera(): CameraRig | undefined;
  /** 返回 undefined 时只保留镜头操作。 */
  target(): Pick<SimView, 'raycast'> | undefined;
  draggable(tool: T): boolean;
  selectable(object: number): boolean;
  pick(object: number): void;
  place(tool: T, at: Vector3, from?: Vector3): void;
  changed(tool: T | null): void;
}

export class MapControls<T extends string> {
  tool: T | null = null;
  hover: Vector3 | null = null;
  from: Vector3 | null = null;
  private readonly listeners = new AbortController();
  enabled = true;
  private ptrs = new Map<number, Ptr>();
  private mode: 'none' | 'tap' | 'pan' | 'rotate' | 'drag' | 'pinch' = 'none';
  private pinch = { distance: 0, angle: 0, x: 0, y: 0 };
  private o = new Vector3();
  private d = new Vector3();
  private keys = new Set<string>();
  private hit = { body: -1, distance: 0 };
  /** 最近一次操作镜头的时刻，单位为毫秒。 */
  lastCamera = -1e9;

  constructor(private canvas: HTMLCanvasElement, private cb: MapActions<T>, private reach = 500) {
    const { signal } = this.listeners;
    canvas.addEventListener('pointerdown', e => this.down(e), { signal });
    addEventListener('pointermove', e => this.move(e), { signal });
    addEventListener('pointerup', e => this.up(e), { signal });
    addEventListener('pointercancel', e => { this.ptrs.delete(e.pointerId); this.mode = 'none'; this.from = null; }, { signal });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.lastCamera = performance.now();
      cb.camera()?.zoom(Math.exp(e.deltaY * 0.0011));
    }, { passive: false, signal });
    canvas.addEventListener('contextmenu', e => e.preventDefault(), { signal });
    addEventListener('keydown', e => this.keys.add(e.key.toLowerCase()), { signal });
    addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()), { signal });
    addEventListener('blur', () => this.keys.clear(), { signal });
  }

  dispose(): void {
    this.listeners.abort();
    this.ptrs.clear();
    this.keys.clear();
  }

  select(tool: T | null): void {
    this.tool = this.tool === tool ? null : tool;
    this.from = null;
    this.cb.changed(this.tool);
  }

  /** 屏幕坐标 → 模拟里的落点（以及命中的物体） */
  pick(cx: number, cy: number): { at: Vector3; body: number } | null {
    const rig = this.cb.camera();
    const target = this.cb.target();
    if (!rig || !target) return null;
    const r = this.canvas.getBoundingClientRect();
    rig.ray((cx - r.left) / r.width, (cy - r.top) / r.height, this.o, this.d);
    if (!target.raycast(this.o.x, this.o.y, this.o.z, this.d.x, this.d.y, this.d.z, this.reach, this.hit)) return null;
    return { at: this.o.clone().addScaledVector(this.d, this.hit.distance), body: this.hit.body };
  }

  private measurePinch() {
    const [a, b] = [...this.ptrs.values()] as [Ptr, Ptr];
    const dx = b.x - a.x, dy = b.y - a.y;
    return { distance: Math.hypot(dx, dy), angle: Math.atan2(dy, dx), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  private down(e: PointerEvent): void {
    if (!this.enabled) return;
    this.canvas.setPointerCapture?.(e.pointerId);
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, button: e.button, touch: e.pointerType === 'touch' });
    if (this.ptrs.size === 2) {
      this.mode = 'pinch';
      this.from = null;
      this.pinch = this.measurePinch();
      return;
    }
    if (e.button === 2) { this.mode = 'rotate'; return; }
    if (e.button === 1) { this.mode = 'pan'; return; }
    if (this.tool !== null && this.cb.draggable(this.tool)) {
      const h = this.pick(e.clientX, e.clientY);
      if (h && !this.cb.selectable(h.body)) {
        this.from = h.at;
        this.hover = h.at.clone();
        this.mode = 'drag';
        return;
      }
    }
    this.mode = 'tap';
  }

  private move(e: PointerEvent): void {
    const p = this.ptrs.get(e.pointerId);
    const rig = this.cb.camera();
    if (!p) {
      if (e.pointerType === 'mouse' && this.tool !== null && this.cb.target() && e.target === this.canvas) this.hover = this.pick(e.clientX, e.clientY)?.at ?? null;
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (!rig) return;
    const h = this.canvas.clientHeight || 1;
    if (this.mode === 'pinch' || this.mode === 'rotate' || this.mode === 'pan') this.lastCamera = performance.now();
    if (this.mode === 'pinch' && this.ptrs.size >= 2) {
      const prev = this.pinch, next = this.measurePinch();
      if (prev.distance > 0) rig.zoom(prev.distance / Math.max(1, next.distance));
      const da = next.angle - prev.angle;
      rig.rotate(-Math.atan2(Math.sin(da), Math.cos(da)));
      rig.pan(next.x - prev.x, next.y - prev.y, h);
      this.pinch = next;
      return;
    }
    if (this.mode === 'rotate') { rig.rotate(-dx * 0.008); return; }
    if (this.mode === 'tap' && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > (p.touch ? 12 : 6)) this.mode = 'pan';
    if (this.mode === 'pan') { rig.pan(dx, dy, h); return; }
    if (this.mode === 'drag') this.hover = this.pick(e.clientX, e.clientY)?.at ?? this.hover;
    else if (this.tool !== null && this.cb.target() && !p.touch) this.hover = this.pick(e.clientX, e.clientY)?.at ?? null;
  }

  private up(e: PointerEvent): void {
    const p = this.ptrs.get(e.pointerId);
    if (!p) return;
    this.ptrs.delete(e.pointerId);
    if (this.mode === 'pinch') { if (this.ptrs.size === 0) this.mode = 'none'; return; }
    const mode = this.mode;
    this.mode = 'none';
    if (mode === 'drag' && this.from && this.tool !== null) {
      const to = this.pick(e.clientX, e.clientY)?.at ?? this.hover ?? this.from;
      const from = this.from;
      this.from = null;
      this.cb.place(this.tool, to, from);
      this.hover = to;
      return;
    }
    if (mode !== 'tap' || p.button !== 0) return;
    const h = this.pick(e.clientX, e.clientY);
    if (!h) return;
    if (this.cb.selectable(h.body)) { this.cb.pick(h.body); return; }
    if (this.tool === null) return;
    this.hover = h.at;
    this.cb.place(this.tool, h.at);
  }

  /** 键盘平移、旋转、缩放（每帧） */
  update(dt: number): void {
    const rig = this.cb.camera();
    if (!rig || !this.enabled || !this.keys.size) return;
    const k = this.keys, sp = 520 * dt;
    const left = k.has('a') || k.has('arrowleft'), right = k.has('d') || k.has('arrowright');
    const up = k.has('w') || k.has('arrowup'), down = k.has('s') || k.has('arrowdown');
    const zoomIn = k.has('=') || k.has('+');
    if (left || right || up || down || zoomIn || k.has('-') || k.has('q') || k.has('e')) this.lastCamera = performance.now();
    if (left) rig.pan(sp, 0, 800);
    if (right) rig.pan(-sp, 0, 800);
    if (up) rig.pan(0, sp, 800);
    if (down) rig.pan(0, -sp, 800);
    if (k.has('q')) rig.rotate(1.6 * dt);
    if (k.has('e')) rig.rotate(-1.6 * dt);
    if (zoomIn) rig.zoom(1 - dt);
    if (k.has('-')) rig.zoom(1 + dt);
  }

  get dragging(): boolean { return this.mode === 'drag'; }
}
