// 指针与键盘共用一个镜头。工具手势可占用左键拖动，右键和多指始终操作镜头。
import type { Vector3 } from 'three';
import type { SimView } from '@ningine/game';
import type { CameraRig } from './camera';

import { CanvasInput, type PointerMotion } from '@ningine/renderer-three';

export { CameraRig } from './camera';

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

export class MapControls<T extends string> extends CanvasInput {
  tool: T | null = null;
  hover: Vector3 | null = null;
  from: Vector3 | null = null;
  private mode: 'none' | 'tap' | 'pan' | 'rotate' | 'drag' = 'none';
  /** 最近一次操作镜头的时刻，单位为毫秒。 */
  lastCamera = -1e9;

  constructor(canvas: HTMLCanvasElement, private cb: MapActions<T>, private reach = 500) {
    super(canvas, true);
  }

  protected wheel(e: WheelEvent): void {
    e.preventDefault();
    this.lastCamera = performance.now();
    const rig = this.cb.camera();
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) rig?.rotate(-e.deltaX * 0.005);
    else rig?.zoom(Math.exp(e.deltaY * 0.0011));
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
    return rig && target ? this.cast(rig, target, cx, cy, this.reach) : null;
  }

  protected cancel(): void { this.mode = 'none'; this.from = null; }

  protected down(e: PointerEvent): void {
    if (e.button === 2 || (e.button === 0 && e.shiftKey)) { this.mode = 'rotate'; return; }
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

  protected hoverMove(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && this.tool !== null && this.cb.target()) this.hover = this.pick(e.clientX, e.clientY)?.at ?? null;
  }

  protected transform(dx: number, dy: number, angle: number, scale: number): void {
    const rig = this.cb.camera();
    if (!rig) return;
    this.lastCamera = performance.now();
    if (scale) rig.zoom(scale);
    rig.rotate(-angle);
    rig.pan(dx, dy, this.canvas.clientHeight || 1);
  }

  protected move(e: PointerEvent, { dx, dy, distance }: PointerMotion): void {
    const rig = this.cb.camera();
    if (!rig) return;
    const touch = e.pointerType === 'touch';
    if (this.mode === 'rotate' || this.mode === 'pan') this.lastCamera = performance.now();
    if (this.mode === 'rotate') {
      rig.rotate(-dx * 0.008);
      rig.tilt(dy * 0.004);
      return;
    }
    if (this.mode === 'tap' && distance > (touch ? 12 : 6)) this.mode = 'pan';
    if (this.mode === 'pan') { rig.pan(dx, dy, this.canvas.clientHeight || 1); return; }
    if (this.mode === 'drag') this.hover = this.pick(e.clientX, e.clientY)?.at ?? this.hover;
    else if (this.tool !== null && this.cb.target() && !touch) this.hover = this.pick(e.clientX, e.clientY)?.at ?? null;
  }

  protected up(e: PointerEvent, button: number): void {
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
    if (mode !== 'tap' || button !== 0) return;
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
