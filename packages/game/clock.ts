import { PHYSICS_DT, PHYSICS_HZ } from '@ningine/core';

export function ticks(seconds: number): number {
  return Math.round(seconds * PHYSICS_HZ);
}

export function intervalTicks(seconds: number): number {
  return Math.max(1, ticks(seconds));
}

export function isDue(tick: number, interval: number, phase = 0): boolean {
  return (tick + phase) % interval === 0;
}

/** 固定步长累积器。默认使用秒，宿主可选择毫秒步长以保留原有舍入顺序。 */
export class GameClock {
  private elapsed = 0;

  constructor(private readonly duration = PHYSICS_DT, private readonly carry = 0) {
    if (!Number.isFinite(duration) || duration <= 0 || !(carry >= 0 && carry < 1)) throw new RangeError('无效步长或余量');
  }

  get alpha() { return this.elapsed / this.duration; }
  reset(): void { this.elapsed = 0; }

  /** remaining 是距回放末尾的步数，抵达时插值正好取最后一帧。 */
  advance(delta: number, step: () => void, maxSteps = 5, remaining = Infinity): number {
    if (!Number.isFinite(delta) || delta < 0 || !Number.isSafeInteger(maxSteps) || maxSteps < 0) throw new RangeError('无效帧间隔或步数');
    if (remaining !== Infinity && (!Number.isSafeInteger(remaining) || remaining < 0)) throw new RangeError('无效剩余步数');
    this.elapsed += delta;
    let count = 0;
    while (this.elapsed >= this.duration && count < maxSteps && count < remaining) {
      step();
      this.elapsed -= this.duration;
      count++;
    }
    if (count === remaining) this.elapsed = this.duration;
    else if (this.elapsed > this.duration) this.elapsed = this.duration * this.carry;
    return count;
  }
}

/** 同一步的任务保持加入顺序。仅保存任务数据，由宿主在推进前取出并执行。 */
export class TickQueue<T> {
  private readonly entries: { at: number; value: T }[] = [];
  get empty() { return this.entries.length === 0; }
  get lastTick() { return this.entries.at(-1)?.at; }

  schedule(at: number, value: T): void {
    if (!Number.isSafeInteger(at) || at < 0) throw new RangeError('无效任务步数');
    let i = this.entries.length;
    while (i && this.entries[i - 1]!.at > at) i--;
    this.entries.splice(i, 0, { at, value });
  }

  take(tick: number): T | undefined {
    if (this.entries.length && this.entries[0]!.at <= tick) return this.entries.shift()!.value;
  }
}
