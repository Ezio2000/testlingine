import { GRAVITY_Y, type Quat } from '@ningine/core';
import type { Registry } from '@ningine/game';
import {
  action, actionClock, actuator, attract, bounce, centroid, commit, origin, pushCone, selected, sensors, type Actuator,
} from '@ningine/presets/behaviors';
import type { ToolId, ToolInfo } from '../catalog';
import { gustWidth } from '../contracts';
import type { Session } from './session';
import type { Foe } from './enemies';

const G = -GRAVITY_Y;
export interface Device extends Actuator { tool: ToolId; spring?: number }
export type DeviceRegistry = Registry<Session, ToolInfo, Device>;
const effect = action<Session, ToolInfo, Device>;

function projectile(sensor: string, fn: Parameters<typeof effect>[0]) {
  return effect(fn, { requires: [sensor], validate({ data, project }) {
    if (!data.projectile) throw new Error('缺少 projectile');
    project.points(data.projectile);
  } });
}

export const devices: DeviceRegistry = {
  validate({ data, project, initialValue }) {
    if (data.spring) project.part(data.prefab, data.spring);
    if (data.head) project.part(data.prefab, data.head);
    if (data.effect) project.radius(data.effect);
    else if (data.radius == null && initialValue('TriggerRadius') == null) throw new Error('缺少范围');
  },
  components: {
    ...sensors<Foe, ToolInfo, Device>(),
    push: effect((s, e, d) => s.emit({ type: 'gust', ...pushCone(e, d, gustWidth) }), { validate({ data }) {
      if (data.halfWidth == null || data.spread == null) throw new Error('缺少 halfWidth 或 spread');
    } }),
    attract: effect((s, e, d) => {
      const center = attract(e, d, s.targets);
      if (center) s.emit({ type: 'pull', ...center });
    }),
    bounce: effect((s, e, d, tick) => {
      const from = bounce(e, d, s, tick);
      if (!from) return;
      commit(e);
      s.emit({ type: 'launch', ...from });
    }),
    ignite: effect((s, e, d) => {
      if (!centroid(e)) return;
      s.driver.setAttribute(d.point, 'Temperature', 700);
      e.get(actionClock).spent = true;
      s.emit({ type: 'fuse', ...origin(e, d) });
    }, { requires: ['crowd'] }),
    summon: projectile('crowd', (s, e, d) => {
      const center = centroid(e);
      if (!center) return;
      const { x, y, z } = origin(e, d), { x: tx, z: tz } = center;
      const ty = s.groundAt(tx, tz, y + 6) ?? y;
      const T = 1.35, sx = tx - 9, sy = ty + 24, sz = tz - 5;
      const desc = s.prefab(e.plan.data.projectile!, [sx, sy, sz], { attrs: { Fuel: T + 0.05 } });
      s.launch(desc, (tx - sx) / T, (ty + 0.85 - sy + 0.5 * G * T * T) / T, (tz - sz) / T);
      s.driver.remove(s.view.pointObject[d.point]!);
      e.get(actionClock).spent = true;
      s.emit({ type: 'beacon', x, y, z, tx, ty, tz });
    }),
    roll: effect((s, e, d) => {
      const best = selected(e, s.targets)?.pose;
      if (!best) return;
      const o = s.view.pointObject[d.point]!, vel: number[] = [];
      s.view.objectVelocity(o, vel);
      if (Math.hypot(...vel) > 0.8) return;
      const { x, y, z } = origin(e, d);
      const tx = best.x + best.vx * 0.5 - x, tz = best.z + best.vz * 0.5 - z;
      const len = Math.hypot(tx, tz) || 1, mass = s.view.objectMass(o);
      s.driver.impulse(o, mass * tx / len * 7.5, mass * 1.4, mass * tz / len * 7.5);
      commit(e);
      s.emit({ type: 'roll', x, y, z });
    }, { requires: ['nearest'] }),
    direct: projectile('nearest', (s, e, d) => {
      const f = selected(e, s.targets)?.pose;
      if (!f) return;
      const { x: sx, y: sy, z: sz } = origin(e, d, true);
      const speed = 24;
      let t = Math.hypot(f.x - sx, f.y - sy, f.z - sz) / speed;
      const tx = f.x + f.vx * t, ty = f.y + f.vy * t * 0.5, tz = f.z + f.vz * t;
      t = Math.max(0.05, Math.hypot(tx - sx, ty - sy, tz - sz) / speed);
      const dx = tx - sx, dz = tz - sz, h = Math.hypot(dx, dz) || 1;
      const vx = dx / t, vz = dz / t, vy = (ty - sy) / t + 0.5 * G * t;
      const yaw = Math.atan2(dx, dz), pitch = Math.atan2(vy, Math.hypot(vx, vz));
      // 箭从弩臂前方出膛，不和塔身重叠
      const ox = sx + (dx / h) * 1.0, oz = sz + (dz / h) * 1.0;
      const desc = { ...s.prefab(e.plan.data.projectile!, [ox, sy, oz]), rotation: yawPitch(yaw, pitch) };
      s.launch(desc, vx, vy, vz);
      d.aim = yaw;
      commit(e);
      s.emit({ type: 'shot', tool: d.tool, x: ox, y: sy, z: oz, tx, ty, tz });
    }),
    lob: projectile('cluster', (s, e, d) => {
      const best = selected(e, s.targets)?.pose;
      if (!best) return;
      const { x: sx, y: sy, z: sz } = origin(e, d, true);
      const T = 0.95 + Math.hypot(best.x - sx, best.z - sz) * 0.07;
      const tx = best.x + best.vx * T * 0.85, tz = best.z + best.vz * T * 0.85;
      const ty = s.groundAt(tx, tz, best.y + 2) ?? best.y;
      const vx = (tx - sx) / T, vz = (tz - sz) / T, vy = (ty + 0.2 - sy + 0.5 * G * T * T) / T;
      const desc = s.prefab(e.plan.data.projectile!, [sx, sy, sz], { attrs: { Fuel: T + 0.04 } });
      s.launch(desc, vx, vy, vz);
      d.aim = Math.atan2(tx - sx, tz - sz);
      commit(e);
      s.emit({ type: 'shot', tool: d.tool, x: sx, y: sy, z: sz, tx, ty, tz });
    }),
    spray: projectile('nearest', (s, e, d) => {
      const f = selected(e, s.targets)?.pose;
      if (!f) return;
      const { x: sx, y: sy, z: sz } = origin(e, d, true);
      const dx = f.x - sx, dz = f.z - sz, h = Math.hypot(dx, dz) || 1;
      d.aim = Math.atan2(dx, dz);
      for (let k = 0; k < 2; k++) {
        const angle = (s.rng.next() - 0.5) * 0.4, c = Math.cos(angle), sin = Math.sin(angle);
        const ux = (dx / h) * c - (dz / h) * sin, uz = (dx / h) * sin + (dz / h) * c;
        const speed = 6.5 + s.rng.next() * 2.5;
        const desc = s.prefab(e.plan.data.projectile!, [sx + ux * 0.78, sy + 0.05, sz + uz * 0.78]);
        s.launch(desc, ux * speed, (f.y - sy) * 0.6 + 1.4, uz * speed);
      }
      commit(e);
      s.emit({ type: 'shot', tool: d.tool, x: sx, y: sy, z: sz, tx: f.x, ty: f.y, tz: f.z });
    }),
  },
};

export function mountDevices(s: Session) {
  return s.defs.tools.attach(s.driver, s, {
    active: world => world.active,
    identify: e => e.requestId === undefined ? undefined : s.placements[e.requestId]?.tool,
    create(_, e, spawn) {
      const i = spawn.requestId!, p = s.placements[i]!;
      const spring = e.plan.data.spring;
      if (s.planning) s.bindPlacement(i, spawn.object);
      return { tool: p.tool, spring: spring ? e.instance.part(spring) : undefined, ...actuator(e, p.yaw, i * 47) };
    },
  });
}

/** 先绕竖轴转 yaw、再抬头 pitch 的四元数（局部 +z 指向前方） */
function yawPitch(yaw: number, pitch: number): Quat {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(-pitch / 2), sp = Math.sin(-pitch / 2);
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}
