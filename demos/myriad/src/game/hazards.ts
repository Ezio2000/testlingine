import type { Session } from './session';
import { RULE_DT } from '@ningine/core';

export class Hazards {
  private readonly sink = new Map<number, number>();
  private readonly schedule;

  constructor(private readonly session: Session) {
    this.schedule = (session.level.spec.hazards ?? []).map(h => ({ ...h, next: h.start }));
  }

  /** 掉出世界的东西移除；沉进深水、熔岩的杂物移除（敌人由溺水与灼烧规律处理） */
  sinkAndFall(): void {
    const { view: v, driver, level, defs: { tag } } = this.session;
    const t = v.transforms;
    for (const o of driver.dynamicObjects) {
      const i = o * v.transformStride, x = t[i]!, y = t[i + 1]!, z = t[i + 2]!;
      if (y < level.killY) { driver.remove(o); continue; }
      const liquid = this.liquidAt(x, z);
      // 冰面上的窟窿：掉进冰湖的一切（包括敌人）都沉下去
      if (liquid && liquid.kind === 'ice' && !v.pointAlive[liquid.point] && y < liquid.level - 0.55) {
        driver.remove(o);
        this.session.emit({ type: 'splash', x, y: liquid.level - 0.2, z, lava: false });
        continue;
      }
      if (v.objectPoints(o).some(this.session.isFoeCore)) continue;
      if (liquid && (liquid.kind === 'deep' || liquid.kind === 'lava') && y < liquid.level + 0.9) {
        const frozen = v.hasTag(liquid.point, tag.Frozen) || v.hasTag(liquid.point, tag.Crust);
        if (frozen || !v.pointAlive[liquid.point]) { this.sink.delete(o); continue; }
        const s = (this.sink.get(o) ?? 0) + RULE_DT;
        this.sink.set(o, s);
        if (s > 0.7) {
          driver.remove(o);
          this.sink.delete(o);
          this.session.emit({ type: 'splash', x, y: liquid.level, z, lava: liquid.kind === 'lava' });
        }
      } else this.sink.delete(o);
    }
  }

  liquidAt(x: number, z: number) {
    const { width, depth } = this.session.level;
    const fx = Math.floor(x), fz = Math.floor(z);
    if (fx < 0 || fz < 0 || fx >= width || fz >= depth) return undefined;
    return this.session.level.liquidGrid.get(fz * width + fx);
  }

  before(): void {
    if (!this.session.active) return;
    const { time: t, level: L, rng } = this.session;
    for (const h of this.schedule) {
      if (t < h.next) continue;
      h.next = t + h.every * rng.range(0.7, 1.3);
      if (h.kind === 'lavabomb') {
        const vents = L.decor.filter(dc => dc.kind === 'vent');
        const vent = vents.length ? rng.pick(vents) : { x: L.width / 2, y: 2, z: L.depth / 2 };
        for (let k = 0; k < 2; k++) {
          const desc = this.session.prefab('LavaBomb', [vent.x, vent.y + 1, vent.z]);
          const ang = rng.range(0, Math.PI * 2), sp = rng.range(2.5, 6);
          this.session.launch(desc, Math.cos(ang) * sp, rng.range(7, 10), Math.sin(ang) * sp);
        }
      } else if (h.kind === 'starfall') {
        const x = rng.range(2, L.width - 2), z = rng.range(2, L.depth - 2);
        const desc = this.session.prefab('Starfall', [x - 4, 22, z - 3]);
        this.session.launch(desc, 3, -10, 2.2);
      } else if (h.kind === 'lightning') {
        // 落雷：瞬间出现又消失的线圈点，放一次电
        const foes = [...this.session.foes.values()];
        const target = foes.length && rng.chance(0.3) ? rng.pick(foes) : null;
        const x = target ? target.pose.x + rng.range(-1, 1) : rng.range(1, L.width - 1);
        const z = target ? target.pose.z + rng.range(-1, 1) : rng.range(1, L.depth - 1);
        const gy = this.session.groundAt(x, z) ?? 0;
        this.session.driver.spawn(this.session.prefab('Lightning', [x, gy + 0.4, z]));
        this.session.emit({ type: 'lightning', x, y: gy, z });
      }
    }
  }
}
