import { Vector3 } from 'three';
import type { SimView } from '@ningine/game';
import type { OrbitCamera } from './camera';

interface Pointer { x: number; y: number; sx: number; sy: number; button: number }

export interface PointerMotion { dx: number; dy: number; distance: number }

/** 只跟踪画布上开始的指针和键盘状态。派生类负责映射操作，释放时移除全部监听。 */
export abstract class CanvasInput {
  enabled = true;
  protected readonly keys = new Set<string>();
  private readonly pointers = new Map<number, Pointer>();
  private readonly listeners = new AbortController();
  private pinch?: ReturnType<CanvasInput['measurePinch']>;
  private o = new Vector3();
  private d = new Vector3();
  private hit = { body: -1, distance: 0 };

  constructor(protected readonly canvas: HTMLCanvasElement, suppressMenu = false) {
    const { signal } = this.listeners;
    canvas.addEventListener('pointerdown', e => {
      if (!this.enabled) return;
      canvas.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, button: e.button });
      if (this.pointers.size === 2) {
        this.pinch = this.measurePinch();
        this.cancel();
      } else { this.pinch = undefined; this.down(e); }
    }, { signal });
    addEventListener('pointermove', e => {
      const p = this.pointers.get(e.pointerId);
      if (!p) { if (e.target === canvas) this.hoverMove(e); return; }
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (this.pinch && this.pointers.size >= 2) {
        const prev = this.pinch, next = this.pinch = this.measurePinch();
        const da = next.angle - prev.angle;
        this.transform(next.x - prev.x, next.y - prev.y, Math.atan2(Math.sin(da), Math.cos(da)),
          prev.distance > 0 ? prev.distance / Math.max(1, next.distance) : 0);
      } else this.move(e, { dx, dy, distance: Math.hypot(p.x - p.sx, p.y - p.sy) });
    }, { signal });
    addEventListener('pointerup', e => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      this.pointers.delete(e.pointerId);
      if (!this.pinch) this.up(e, p.button);
      if (!this.pointers.size) this.pinch = undefined;
    }, { signal });
    addEventListener('pointercancel', e => {
      this.pointers.delete(e.pointerId);
      this.pinch = undefined;
      this.cancel();
    }, { signal });
    canvas.addEventListener('wheel', e => this.wheel(e), { passive: false, signal });
    if (suppressMenu) canvas.addEventListener('contextmenu', e => e.preventDefault(), { signal });
    addEventListener('keydown', e => this.keys.add(e.key.toLowerCase()), { signal });
    addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()), { signal });
    addEventListener('blur', () => this.keys.clear(), { signal });
  }

  dispose(): void {
    this.listeners.abort();
    this.pointers.clear();
    this.pinch = undefined;
    this.keys.clear();
  }

  protected abstract down(e: PointerEvent): void;
  protected abstract move(e: PointerEvent, motion: PointerMotion): void;
  protected abstract hoverMove(e: PointerEvent): void;
  protected abstract up(e: PointerEvent, button: number): void;
  protected abstract cancel(): void;
  protected abstract transform(dx: number, dy: number, angle: number, scale: number): void;
  protected abstract wheel(e: WheelEvent): void;

  protected cast(rig: Pick<OrbitCamera, 'ray'>, target: Pick<SimView, 'raycast'>, cx: number, cy: number, reach: number) {
    const r = this.canvas.getBoundingClientRect();
    rig.ray((cx - r.left) / r.width, (cy - r.top) / r.height, this.o, this.d);
    if (!target.raycast(this.o.x, this.o.y, this.o.z, this.d.x, this.d.y, this.d.z, reach, this.hit)) return null;
    return { at: this.o.clone().addScaledVector(this.d, this.hit.distance), body: this.hit.body };
  }

  private measurePinch() {
    const [a, b] = [...this.pointers.values()] as [Pointer, Pointer];
    const dx = b.x - a.x, dy = b.y - a.y;
    return { distance: Math.hypot(dx, dy), angle: Math.atan2(dy, dx), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
}
