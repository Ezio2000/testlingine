// 移除点，以及随之而来的后果：物体消失或者拆开。
//
// 物体 = 一组用连接串起来的点。点只会少不会多，所以物体只会越拆越小：
//   - 点被移除：它的碰撞形状和它上面的连接一起消失
//   - 物体的点一个都不剩了：物体消失
//   - 剩下的点不再连成一片：含最小点编号的那一块留在原物体，
//     其余每块成为一个新物体（按各块最小点编号的顺序依次拿到新编号）
//
// 新物体的位置和朝向与原物体相同，所以点的局部位置不用改。每一块（包括留下的那块）
// 都延续原物体的运动：角速度相同，线速度按各自的新重心换算。
//
// 整个过程的顺序是固定的：点按编号升序移除，物体按编号升序处理。
// 结果只取决于“移除了哪些点”，和申请的先后无关。

import { deactivate } from './active';
import { connectedGroups, removeConnectionsOf } from './connections';
import { OBJECT_REMOVED, OBJECT_SPLIT, POINT_REMOVED, pushEvent } from './events';
import { MOTION_STRIDE, TRANSFORM_STRIDE } from './physics';
import type { Sim } from './world';

/**
 * 给一个新物体登记编号（生成和拆分共用）。刚体必须刚刚创建好：物体编号就是刚体编号。
 */
export function registerObject(sim: Sim, body: number): number {
  if (body !== sim.objectCount) throw new Error(`物体编号 ${sim.objectCount} 和刚体编号 ${body} 对不上`);
  sim.objectCount = body + 1;
  sim.liveObjectCount++;
  if (sim.objectCount > sim.objectAlive.length) {
    const alive = new Uint8Array(sim.objectAlive.length * 2);
    alive.set(sim.objectAlive);
    sim.objectAlive = alive;
    const transforms = new Float32Array(sim.transforms.length * 2);
    transforms.set(sim.transforms);
    sim.transforms = transforms;
  }
  sim.objectAlive[body] = 1;
  sim.objectPoints.push([]);
  return body;
}

/**
 * 移除一批点，并处理后果。requests 里可以有重复的、已经不在的点，顺序随意。
 */
export function removePoints(sim: Sim, requests: readonly number[]): void {
  const points = sim.points;
  const physics = sim.physics;

  // 升序、去重、去掉已经不在的
  const sorted = requests.slice().sort((a, b) => a - b);
  const doomed: number[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const point = sorted[i]!;
    if (point === doomed[doomed.length - 1]) continue;
    if (Number.isInteger(point) && point >= 0 && point < points.count && points.alive[point] === 1) doomed.push(point);
  }
  if (doomed.length === 0) return;

  // 受影响的物体，以及它们在任何改动之前的运动
  const affected: number[] = [];
  const motions = new Map<number, number[]>();
  for (let i = 0; i < doomed.length; i++) {
    const object = points.object[doomed[i]!]!;
    if (motions.has(object)) continue;
    const motion = new Array<number>(MOTION_STRIDE).fill(0);
    physics.readMotion(object, motion);
    motions.set(object, motion);
    affected.push(object);
  }
  affected.sort((a, b) => a - b);

  // 1. 移除点
  for (let i = 0; i < doomed.length; i++) {
    const point = doomed[i]!;
    const object = points.object[point]!;
    const position: [number, number, number] = [0, 0, 0];
    sim.ruleContext.position(point, position);
    physics.removeShape(point);
    removeConnectionsOf(sim.connections, point);
    points.alive[point] = 0;
    deactivate(sim.active, point);
    const list = sim.objectPoints[object]!;
    list.splice(list.indexOf(point), 1);
    pushEvent(sim.events, { tick: sim.tick, kind: POINT_REMOVED, position, object, point, other: -1, value: 0 });
  }

  // 2. 点删光了的物体消失
  for (let i = 0; i < affected.length; i++) {
    const object = affected[i]!;
    if (sim.objectPoints[object]!.length > 0) continue;
    const i0 = object * TRANSFORM_STRIDE, t = sim.transforms;
    const position: [number, number, number] = [t[i0]!, t[i0 + 1]!, t[i0 + 2]!];
    physics.removeBody(object);
    sim.objectAlive[object] = 0;
    sim.liveObjectCount--;
    sim.transforms.fill(0, object * TRANSFORM_STRIDE, (object + 1) * TRANSFORM_STRIDE);
    pushEvent(sim.events, { tick: sim.tick, kind: OBJECT_REMOVED, position, object, point: -1, other: -1, value: 0 });
  }

  // 3. 还有点的物体：检查连通性，断开了就拆
  for (let i = 0; i < affected.length; i++) {
    const object = affected[i]!;
    const remaining = sim.objectPoints[object]!;
    if (remaining.length === 0) continue;
    const motion = motions.get(object)!;

    const groups = connectedGroups(sim.connections, remaining);
    // 第一块含最小的点编号，留在原物体
    sim.objectPoints[object] = groups[0]!;

    for (let g = 1; g < groups.length; g++) {
      const group = groups[g]!;
      const created = registerObject(sim, physics.addBodyLike(object));
      for (let k = 0; k < group.length; k++) {
        const point = group[k]!;
        physics.moveShape(point, created);
        points.object[point] = created;
        if (sim.onShapeReady) {
          sim.onShapeReady(point, id => sim.ruleContext.attribute(point, id));
          // 新碰撞体已按本步最终值初始化，无需再应用旧碰撞体上的变化。
          if (sim.changes) {
            const width = points.attributes.length;
            for (let id = 0; id < width; id++) sim.changes.before.delete(point * width + id);
          }
        }
      }
      sim.objectPoints[created] = group;
      physics.inheritMotion(created, motion);
      pushEvent(sim.events, { tick: sim.tick, kind: OBJECT_SPLIT, object: created, point: group[0]!, other: object, value: 0 });
    }
    // 原物体要等别的块都搬走之后再算：这时它身上才只剩自己那一块的形状
    physics.inheritMotion(object, motion);
  }

  // 新物体的变换要马上能读到；点少了、归属变了，空间索引过期
  physics.readTransforms(sim.transforms);
  sim.spatialTick = -1;
}
