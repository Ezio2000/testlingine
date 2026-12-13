import type { Session } from './session';
import { RULE_DT, TRANSFORM_STRIDE } from '@ningine/core';
import type { BuiltLevel } from '../levels/types';

export class Hazards {
  constructor(private readonly session: Session) {}

  private sink = new Map<number, number>();
  private hazardAt: number[] = [];
  init(): void {
    for (const h of this.session.level.spec.hazards ?? []) this.hazardAt.push(h.start);
  }

  /** 掉出世界的东西移除；沉进深水、熔岩的杂物移除（敌人由溺水与灼烧规律处理） */
  sinkAndFall(): void {
    const v = this.session.view, t = v.transforms;
    for (let o = 0; o < v.objectCount; o++) {
      if (!v.objectAlive(o) || v.objectFixed(o)) continue;
      const y = t[o * TRANSFORM_STRIDE + 1]!, x = t[o * TRANSFORM_STRIDE]!, z = t[o * TRANSFORM_STRIDE + 2]!;
      if (y < this.session.level.killY) {
        this.session.driver.command({ type: 'remove', object: o });
        continue;
      }
      const liquid = this.liquidAt(x, z);
      // 冰面上的窟窿：掉进冰湖的一切（包括敌人）都沉下去
      if (liquid && liquid.kind === 'ice' && !v.pointAlive[liquid.point] && y < liquid.level - 0.55) {
        this.session.driver.command({ type: 'remove', object: o });
        this.session.emit({ type: 'splash', x, y: liquid.level - 0.2, z, lava: false });
        continue;
      }
      if (this.session.foeObjects.has(o)) continue;
      if (liquid && (liquid.kind === 'deep' || liquid.kind === 'lava') && y < liquid.level + 0.9) {
        const frozen = this.session.view.hasTag(liquid.point, this.session.defs.tag.Frozen) || this.session.view.hasTag(liquid.point, this.session.defs.tag.Crust);
        if (frozen || !v.pointAlive[liquid.point]) { this.sink.delete(o); continue; }
        const s = (this.sink.get(o) ?? 0) + RULE_DT;
        this.sink.set(o, s);
        if (s > 0.7) {
          this.session.driver.command({ type: 'remove', object: o });
          this.sink.delete(o);
          this.session.emit({ type: 'splash', x, y: liquid.level, z, lava: liquid.kind === 'lava' });
        }
      } else this.sink.delete(o);
    }
  }

  private liquidGrid?: Map<number, BuiltLevel['liquids'][number]>;
  liquidAt(x: number, z: number) {
    if (!this.liquidGrid) {
      this.liquidGrid = new Map();
      for (const l of this.session.level.liquids) this.liquidGrid.set(l.z * this.session.level.width + l.x, l);
    }
    const fx = Math.floor(x), fz = Math.floor(z);
    if (fx < 0 || fz < 0 || fx >= this.session.level.width || fz >= this.session.level.depth) return undefined;
    return this.liquidGrid.get(fz * this.session.level.width + fx);
  }

  hazards(t: number): void {
    const list = this.session.level.spec.hazards ?? [];
    list.forEach((h, i) => {
      if (t < this.hazardAt[i]!) return;
      this.hazardAt[i] = t + h.every * this.session.rng.range(0.7, 1.3);
      const L = this.session.level;
      if (h.kind === 'lavabomb') {
        const vents = L.decor.filter(dc => dc.kind === 'vent');
        const vent = vents.length ? this.session.rng.pick(vents) : { x: L.width / 2, y: 2, z: L.depth / 2 };
        for (let k = 0; k < 2; k++) {
          const desc = this.session.prefab('LavaBomb', [vent.x, vent.y + 1, vent.z]);
          const ang = this.session.rng.range(0, Math.PI * 2), sp = this.session.rng.range(2.5, 6);
          this.session.launch(desc, Math.cos(ang) * sp, this.session.rng.range(7, 10), Math.sin(ang) * sp);
        }
      } else if (h.kind === 'starfall') {
        const x = this.session.rng.range(2, L.width - 2), z = this.session.rng.range(2, L.depth - 2);
        const desc = this.session.prefab('Starfall', [x - 4, 22, z - 3]);
        this.session.launch(desc, 3, -10, 2.2);
      } else if (h.kind === 'lightning') {
        // 落雷：瞬间出现又消失的线圈点，放一次电
        const foes = [...this.session.foes.values()];
        const target = foes.length && this.session.rng.chance(0.3) ? this.session.rng.pick(foes) : null;
        const x = target ? target.x + this.session.rng.range(-1, 1) : this.session.rng.range(1, L.width - 1);
        const z = target ? target.z + this.session.rng.range(-1, 1) : this.session.rng.range(1, L.depth - 1);
        const gy = this.session.groundAt(x, z) ?? 0;
        this.session.driver.spawn(this.session.prefab('Lightning', [x, gy + 0.4, z]));
        this.session.emit({ type: 'lightning', x, y: gy, z });
      }
    });
  }
}
