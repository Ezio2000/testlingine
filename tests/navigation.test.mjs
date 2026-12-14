import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Navigation } from '@ningine/navigation';

test('多层路线按目标、通行代价和动态障碍重算', () => {
  const surfaces = [];
  for (const y of [0, 3]) for (const z of [0, 1]) for (const x of [0, 1, 2]) surfaces.push({ x, y, z });
  const nav = new Navigation({ width: 3, depth: 2, surfaces, climb: 1, drop: 1, headroom: 1 });
  const solve = () => nav.solve((node, bottom, top, weight) => {
    if (weight && node.y >= bottom && node.y < top) return null;
    return node.z;
  });
  const path = y => nav.route(0, 0, y).map(n => n.id);
  nav.setGoals(n => n.x === 2 && n.z === 0);
  solve();
  assert.deepEqual(path(0), [0, 1, 2]);
  assert.deepEqual(path(3), [6, 7, 8]);
  nav.addObstacle(1, 1, 0, 0, 0, 2, 1);
  solve();
  assert.deepEqual(path(0), [0, 4, 2]);
  assert.deepEqual(path(3), [6, 7, 8]);
  nav.resetObstacles();
  nav.setGoals(n => n.id === 0);
  solve();
  assert.deepEqual(nav.route(2, 0, 0).map(n => n.id), [2, 1, 0]);
  assert.equal(nav.dist[8], Infinity);
});

test('格网默认按平面距离计费，游戏可以独立指定爬坡代价和落脚层', () => {
  const grid = {
    width: 2, depth: 1, climb: 1, drop: 1, headroom: 0.1,
    surfaces: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0.2, z: 0 }, { x: 1, y: 1, z: 0 }],
  };
  const solve = options => {
    const nav = new Navigation({ ...grid, ...options });
    nav.setGoals(n => n.x === 1);
    nav.solve(() => 0);
    return [nav.dist[0], nav.locate(0.5, 0.15, 0.5)];
  };
  assert.deepEqual(solve({}), [1, 1]);
  assert.deepEqual(solve({
    edgeCost: (distance, rise) => distance + Math.max(0, rise) * 4,
    locateScore: (_, above) => above < 0 ? Infinity : above,
  }), [5, 0]);
  assert.throws(() => solve({ edgeCost: () => -1 }), RangeError);
});
