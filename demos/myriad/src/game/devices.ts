import { GRAVITY_Y, type Quat } from '@ningine/core';
import type { Component, Registry } from '@ningine/game';
import { action, actuator, attract, bounce, pushCone, sensors, type Actuator, type Action } from '@ningine/presets/behaviors';
import { gustWidth, type ToolId, type ToolInfo } from '../catalog';
import type { Session } from './session';
import type { Foe } from './enemies';

const G = -GRAVITY_Y;
export interface Device extends Actuator { tool: ToolId }
export type DeviceRegistry = Registry<Session, ToolInfo, Device>;
type Task = (s: Session, a: Action<ToolInfo, Device>, tick: number) => void;

function effect(fn: Task, requires: string[] = []): Component<Session, ToolInfo, Device> {
  return action(fn, requires);
}

function projectile(sensor: string, fn: Task): Component<Session, ToolInfo, Device> {
  const base = effect(fn, [sensor]);
  return { ...base, validate(plan) {
    base.validate!(plan);
    if (!plan.data.projectile) throw new Error('缺少 projectile');
    plan.project.points(plan.data.projectile);
  } };
}

export const devices: DeviceRegistry = {
  validate({ data, project, anchor }) {
    if (data.spring) project.part(data.prefab, data.spring);
    if (data.head) project.part(data.prefab, data.head);
    if (data.effect) project.radius(data.effect);
    else if (data.radius == null && project.initialValue(data.prefab, anchor, 'TriggerRadius') == null) throw new Error('缺少范围');
  },
  components: {
    ...sensors<Foe, ToolInfo, Device>(),
    push: { ...effect((s, a) => s.emit({ type: 'gust', ...pushCone(a, d => gustWidth(a.data, d)) })),
      validate(plan) {
        if (plan.data.halfWidth == null || plan.data.spread == null) throw new Error('缺少 halfWidth 或 spread');
      } },
    attract: effect((s, a) => {
      const origin = attract(a, s.targets);
      if (origin) s.emit({ type: 'pull', ...origin });
    }),
    bounce: effect((s, a, tick) => {
      const from = bounce(a, s, tick);
      if (!from) return;
      a.commit();
      s.emit({ type: 'launch', ...from });
    }),
    ignite: effect((s, a) => {
      if (!a.state.center) return;
      s.driver.setAttribute(a.state.point, 'Temperature', 700);
      a.state.spent = true;
      s.emit({ type: 'fuse', ...a.origin() });
    }, ['crowd']),
    summon: projectile('crowd', (s, a) => {
      if (!a.state.center) return;
      const { x, y, z } = a.origin(), { x: tx, z: tz } = a.state.center;
      const ty = s.groundAt(tx, tz, y + 6) ?? y;
      const T = 1.35, sx = tx - 9, sy = ty + 24, sz = tz - 5;
      const desc = s.prefab(a.data.projectile!, [sx, sy, sz], { attrs: { Fuel: T + 0.05 } });
      s.launch(desc, (tx - sx) / T, (ty + 0.85 - sy + 0.5 * G * T * T) / T, (tz - sz) / T);
      s.driver.remove(s.view.pointObject[a.state.point]!);
      a.state.spent = true;
      s.emit({ type: 'beacon', x, y, z, tx, ty, tz });
    }),
    roll: effect((s, a) => {
      const best = a.state.target;
      if (!best) return;
      const o = s.view.pointObject[a.state.point]!, vel: number[] = [];
      s.view.objectVelocity(o, vel);
      if (Math.hypot(...vel) > 0.8) return;
      const { x, y, z } = a.origin();
      const tx = best.x + best.vx * 0.5 - x, tz = best.z + best.vz * 0.5 - z;
      const len = Math.hypot(tx, tz) || 1, mass = s.view.objectMass(o);
      s.driver.impulse(o, mass * tx / len * 7.5, mass * 1.4, mass * tz / len * 7.5);
      a.commit();
      s.emit({ type: 'roll', x, y, z });
    }, ['nearest']),
    direct: projectile('nearest', (s, a) => {
      const f = a.state.target;
      if (!f) return;
      const { x: sx, y: sy, z: sz } = a.origin(true);
      const speed = 24;
      let t = Math.hypot(f.x - sx, f.y - sy, f.z - sz) / speed;
      const tx = f.x + f.vx * t, ty = f.y + f.vy * t * 0.5, tz = f.z + f.vz * t;
      t = Math.max(0.05, Math.hypot(tx - sx, ty - sy, tz - sz) / speed);
      const dx = tx - sx, dz = tz - sz, h = Math.hypot(dx, dz) || 1;
      const vx = dx / t, vz = dz / t, vy = (ty - sy) / t + 0.5 * G * t;
      const yaw = Math.atan2(dx, dz), pitch = Math.atan2(vy, Math.hypot(vx, vz));
      // 箭从弩臂前方出膛，不和塔身重叠
      const ox = sx + (dx / h) * 1.0, oz = sz + (dz / h) * 1.0;
      const desc = { ...s.prefab(a.data.projectile!, [ox, sy, oz]), rotation: yawPitch(yaw, pitch) };
      s.launch(desc, vx, vy, vz);
      a.state.aim = yaw;
      a.commit();
      s.emit({ type: 'shot', tool: a.state.tool, x: ox, y: sy, z: oz, tx, ty, tz });
    }),
    lob: projectile('cluster', (s, a) => {
      const best = a.state.target;
      if (!best) return;
      const { x: sx, y: sy, z: sz } = a.origin(true);
      const T = 0.95 + Math.hypot(best.x - sx, best.z - sz) * 0.07;
      const tx = best.x + best.vx * T * 0.85, tz = best.z + best.vz * T * 0.85;
      const ty = s.groundAt(tx, tz, best.y + 2) ?? best.y;
      const vx = (tx - sx) / T, vz = (tz - sz) / T, vy = (ty + 0.2 - sy + 0.5 * G * T * T) / T;
      const desc = s.prefab(a.data.projectile!, [sx, sy, sz], { attrs: { Fuel: T + 0.04 } });
      s.launch(desc, vx, vy, vz);
      a.state.aim = Math.atan2(tx - sx, tz - sz);
      a.commit();
      s.emit({ type: 'shot', tool: a.state.tool, x: sx, y: sy, z: sz, tx, ty, tz });
    }),
    spray: projectile('nearest', (s, a) => {
      const f = a.state.target;
      if (!f) return;
      const { x: sx, y: sy, z: sz } = a.origin(true);
      const dx = f.x - sx, dz = f.z - sz, h = Math.hypot(dx, dz) || 1;
      a.state.aim = Math.atan2(dx, dz);
      for (let k = 0; k < 2; k++) {
        const angle = (s.rng.next() - 0.5) * 0.4, c = Math.cos(angle), sin = Math.sin(angle);
        const ux = (dx / h) * c - (dz / h) * sin, uz = (dx / h) * sin + (dz / h) * c;
        const speed = 6.5 + s.rng.next() * 2.5;
        const desc = s.prefab(a.data.projectile!, [sx + ux * 0.78, sy + 0.05, sz + uz * 0.78]);
        s.launch(desc, ux * speed, (f.y - sy) * 0.6 + 1.4, uz * speed);
      }
      a.commit();
      s.emit({ type: 'shot', tool: a.state.tool, x: sx, y: sy, z: sz, tx: f.x, ty: f.y, tz: f.z });
    }),
  },
};

export function mountDevices(s: Session): Device[] {
  const result: Device[] = [];
  s.defs.tools.attach(s.driver, s, {
    active: world => !world.planning && world.state === 'playing',
    identify: e => e.requestId === undefined ? undefined : s.placements[e.requestId]?.tool,
    create(_, e) {
      const i = e.spawn.requestId!, p = s.placements[i]!;
      if (e.data.spring) s.springs.add(e.instance.part(e.data.spring));
      if (s.planning) s.bindPlacement(i, e.spawn.object);
      const state = { tool: p.tool, ...actuator(e, p.yaw, i * 47) };
      if (!s.planning) result.push(state);
      return state;
    },
  });
  return result;
}

/** 先绕竖轴转 yaw、再抬头 pitch 的四元数（局部 +z 指向前方） */
function yawPitch(yaw: number, pitch: number): Quat {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(-pitch / 2), sp = Math.sin(-pitch / 2);
  return [cy * sp, sy * cp, -sy * sp, cy * cp];
}
