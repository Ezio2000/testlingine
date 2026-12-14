// Myriad 只维护渲染插值与变化收集。推进、事件、物体集合和逐步回放由 Game 负责。
import { Game, POINT_REMOVED, type CommandLog } from '@ningine/game';
import { PHYSICS_STEPS_PER_RULE_STEP, type SceneData } from '@ningine/core';
import type { Defs } from './defs';

export class Driver extends Game {
  prev = new Float32Array(0);
  readonly dirty: Set<number>;
  private readonly observers: Set<(point: number) => void>;
  private readonly changed: (p: number, game?: boolean) => void;

  constructor(defs: Defs, scene: SceneData, replay?: CommandLog) {
    // 加载场景时就会收到形状通知。
    const dirty = new Set<number>(), observers = new Set<(point: number) => void>();
    const changed = (p: number, game = true) => {
      if (game) dirty.add(p);
      for (const fn of observers) fn(p);
    };
    super(defs, {
      scene, replay, observeModifiers: ['Devour', 'Arc', 'CoilVent'],
      onShapeReady: p => changed(p),
      onTagChange: p => changed(p),
      onAttributeChange: (p, name) => {
        if (name === 'Health' || name === 'Speed') dirty.add(p);
        else if (name === 'Charge' || name === 'Temperature' || name === 'Wet') changed(p, name === 'Charge');
      },
    });
    this.dirty = dirty;
    this.observers = observers;
    this.changed = changed;
    this.snapshot();
  }

  watchPoints(observer: (point: number) => void): () => void {
    this.observers.add(observer);
    return () => { this.observers.delete(observer); };
  }

  private snapshot(): void {
    const t = this.view.transforms;
    if (this.prev.length !== t.length) this.prev = new Float32Array(t.length);
    this.prev.set(t);
  }

  private notify(rule: boolean): void {
    // 物理步写入可立即显示。规律步还要覆盖期间被还原的值，净变化通知不包含它们。
    if (this.observers.size) {
      const commands = this.log.commands;
      const since = this.view.tick - (rule ? PHYSICS_STEPS_PER_RULE_STEP : 1);
      for (let i = commands.length - 1; i >= 0 && commands[i]!.tick >= since; i--) {
        const { command } = commands[i]!;
        if (command.type === 'setAttribute') this.changed(command.point, false);
      }
    }
    for (const e of this.view.events) if (e.kind === POINT_REMOVED) this.changed(e.point);
  }

  override step(): boolean {
    this.snapshot();
    const rule = super.step();
    this.notify(rule);
    return rule;
  }

  override settle(): void {
    super.settle();
    this.notify(false);
    this.snapshot();
  }

  override destroy(): void { this.observers.clear(); super.destroy(); }
}
