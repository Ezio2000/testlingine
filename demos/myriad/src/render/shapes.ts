// 特殊物件在这里组装，地貌和植被使用通用几何体。
// 盒形外观的几何体在 [-0.5, 0.5]³ 内（按盒子尺寸缩放），球形外观的半径为 1（按半径缩放）。
import {
  BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, LatheGeometry,
  SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three';
import { geometry } from '@ningine/renderer-three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const { shapeHash, plainGeometry, displace, joinShapes } = geometry;
export const { boulder, cylinder, roundedBox, trunk, sphere, crystals } = geometry;

export function barrel(): BufferGeometry {
  const pts: Vector2[] = [];
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const y = t - 0.5;
    const r = 0.43 + Math.sin(t * Math.PI) * 0.07;
    pts.push(new Vector2(r, y));
  }
  const body = new LatheGeometry(pts, 18);
  const top = new CylinderGeometry(0.43, 0.43, 0.02, 18);
  top.translate(0, 0.5, 0);
  const bottom = top.clone();
  bottom.translate(0, -1, 0);
  return joinShapes([body, top, bottom]);
}

export function coil(): BufferGeometry {
  const s = plainGeometry(new IcosahedronGeometry(0.78, 3));
  const r1 = new TorusGeometry(0.95, 0.08, 8, 28);
  r1.rotateX(Math.PI / 2);
  const r2 = new TorusGeometry(0.82, 0.07, 8, 28);
  r2.rotateX(Math.PI / 2);
  r2.translate(0, -0.42, 0);
  const r3 = r2.clone();
  r3.translate(0, 0.84, 0);
  return joinShapes([s, r1, r2, r3]);
}

export function bramble(seed: number): BufferGeometry {
  const parts: BufferGeometry[] = [displace(new IcosahedronGeometry(0.85, 2), 0.35, 2.5, seed)];
  for (let i = 0; i < 26; i++) {
    const v = new Vector3(shapeHash(seed + i) - 0.5, shapeHash(seed + i * 3) - 0.3, shapeHash(seed + i * 7) - 0.5).normalize();
    const g = new ConeGeometry(0.06, 0.45, 4, 1);
    g.translate(0, 0.22, 0);
    rotateTo(g, v);
    g.translate(v.x * 0.75, v.y * 0.75, v.z * 0.75);
    parts.push(g);
  }
  return joinShapes(parts);
}

function rotateTo(g: BufferGeometry, dir: Vector3): void {
  const up = new Vector3(0, 1, 0);
  const axis = new Vector3().crossVectors(up, dir);
  const len = axis.length();
  if (len < 1e-6) { if (dir.y < 0) g.rotateX(Math.PI); return; }
  axis.divideScalar(len);
  const angle = Math.acos(Math.min(1, Math.max(-1, up.dot(dir))));
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyAxisAngle(axis, angle);
    p.setXYZ(i, v.x, v.y, v.z);
    if (n) { v.fromBufferAttribute(n, i).applyAxisAngle(axis, angle); n.setXYZ(i, v.x, v.y, v.z); }
  }
}

function lathe(points: [number, number][], sides: number): BufferGeometry {
  return plainGeometry(new LatheGeometry(points.map(([radius, y]) => new Vector2(radius, y)), sides));
}

/** 石灯笼（在 [-0.5,0.5]³ 内，盒子是灯笼的底座） */
export function lantern(): BufferGeometry {
  return lathe([[0.0, -0.5], [0.46, -0.5], [0.46, -0.42], [0.3, -0.38], [0.22, -0.1], [0.22, 0.3], [0.4, 0.34], [0.42, 0.42], [0.0, 0.5]], 8);
}

/** 翅膀膜：在 x 方向展开的扇形，带指骨 */
export function wing(): BufferGeometry {
  const pos: number[] = [];
  const fingers = 4;
  for (let i = 0; i < fingers; i++) {
    const a0 = -0.5 + (i / fingers), a1 = -0.5 + ((i + 1) / fingers);
    const tip0 = 0.5 - Math.abs(a0) * 0.3, tip1 = 0.5 - Math.abs(a1) * 0.3;
    // 两个三角形组成一片膜：根部在 x=-0.5
    pos.push(-0.5, 0, 0, tip0, 0, a0 * 0.9, tip1 * 0.8, 0, (a0 + a1) * 0.45);
    pos.push(-0.5, 0, 0, tip1 * 0.8, 0, (a0 + a1) * 0.45, tip1, 0, a1 * 0.9);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** 火油罐：圆肚窄口的陶罐（在 [-0.5,0.5]³ 内） */
export function pot(): BufferGeometry {
  return lathe([[0.0, -0.5], [0.3, -0.5], [0.42, -0.36], [0.5, -0.12], [0.47, 0.12], [0.32, 0.3], [0.2, 0.36], [0.22, 0.44], [0.27, 0.5], [0.0, 0.5]], 16);
}

/** 泉眼的石盆：外沿厚、中间凹（在 [-0.5,0.5]³ 内） */
export function basin(): BufferGeometry {
  return lathe([[0.0, -0.5], [0.46, -0.5], [0.5, -0.3], [0.5, 0.42], [0.46, 0.5], [0.38, 0.5], [0.36, 0.2], [0.0, 0.16]], 14);
}

/** 鼓风机的风口：沿 +z 张开的喇叭（在 [-0.5,0.5]³ 内） */
export function horn(): BufferGeometry {
  const prof = [[0.0, -0.5], [0.3, -0.5], [0.3, -0.25], [0.24, -0.15], [0.3, 0.1], [0.42, 0.34], [0.5, 0.46], [0.48, 0.5], [0.4, 0.44], [0.0, 0.3]];
  const g = new LatheGeometry(prof.map(([r, y]) => new Vector2(r!, y!)), 14);
  g.rotateX(Math.PI / 2);
  const ring = new TorusGeometry(0.31, 0.05, 6, 16);
  ring.translate(0, 0, -0.2);
  return joinShapes([g, ring]);
}

/** 弩塔的弩：枪托沿 +z，两条弓臂和弦（在 [-0.5,0.5]³ 内） */
export function crossbow(): BufferGeometry {
  const parts: BufferGeometry[] = [new BoxGeometry(0.2, 0.5, 1.0)];
  for (const side of [-1, 1]) {
    const limb = new BoxGeometry(0.52, 0.34, 0.1);
    limb.rotateY(side * 0.38);
    limb.translate(side * 0.26, 0.08, 0.3);
    parts.push(limb);
  }
  const string = new BoxGeometry(0.98, 0.07, 0.03);
  string.translate(0, 0.08, 0.08);
  const tip = new ConeGeometry(0.12, 0.22, 6);
  tip.rotateX(Math.PI / 2);
  tip.translate(0, 0.12, 0.5);
  parts.push(string, tip);
  return joinShapes(parts);
}

/** 臼炮的炮管：粗短、朝 +z 微微仰起 */
export function mortarBarrel(): BufferGeometry {
  const prof = [[0, -0.5], [0.42, -0.5], [0.47, -0.32], [0.38, 0.18], [0.42, 0.36], [0.48, 0.5], [0.32, 0.5], [0.29, 0.2], [0, 0.1]];
  const g = new LatheGeometry(prof.map(([r, y]) => new Vector2(r!, y!)), 18);
  g.rotateX(0.42);
  return plainGeometry(g);
}

/** 喷火塔的油罐：横放的罐体，喷嘴朝 +z */
export function tank(): BufferGeometry {
  const body = new CylinderGeometry(0.36, 0.36, 0.68, 14);
  body.rotateX(Math.PI / 2);
  body.translate(0, 0, -0.08);
  const cap = new SphereGeometry(0.36, 14, 8);
  cap.translate(0, 0, -0.42);
  const nozzle = new CylinderGeometry(0.08, 0.15, 0.46, 10);
  nozzle.rotateX(Math.PI / 2);
  nozzle.translate(0, 0.06, 0.42);
  return joinShapes([body, cap, nozzle]);
}

/** 弩箭：细杆加箭头，沿 +z */
export function bolt(): BufferGeometry {
  const shaft = new CylinderGeometry(0.28, 0.28, 0.8, 6);
  shaft.rotateX(Math.PI / 2);
  shaft.translate(0, 0, -0.08);
  const tip = new ConeGeometry(0.5, 0.24, 6);
  tip.rotateX(Math.PI / 2);
  tip.translate(0, 0, 0.38);
  return joinShapes([shaft, tip]);
}

/** 弹射板：金属板，上面一道朝 +z 的箭头棱 */
export function pad(): BufferGeometry {
  const plate = plainGeometry(new RoundedBoxGeometry(1, 0.6, 1, 2, 0.12));
  plate.translate(0, -0.2, 0);
  const arrow = new ConeGeometry(0.34, 0.5, 3);
  arrow.rotateX(Math.PI / 2);
  arrow.rotateZ(Math.PI);
  arrow.scale(1, 0.5, 1);
  arrow.translate(0, 0.2, 0.1);
  return joinShapes([plate, arrow]);
}
