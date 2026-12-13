// 程序化几何体：岩石、树冠、木桶、晶簇、线圈、荆棘、石灯笼、翅膀……
// 盒形外观的几何体在 [-0.5, 0.5]³ 内（按盒子尺寸缩放），球形外观的半径为 1（按半径缩放）。
import {
  BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, LatheGeometry,
  SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

function hash(n: number): number { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const h = (a: number, b: number, c: number) => hash(a * 157 + b * 113 + c * 271 + seed * 19.19);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return lerp(
    lerp(lerp(h(xi, yi, zi), h(xi + 1, yi, zi), u), lerp(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
    lerp(lerp(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), lerp(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
}

/** 只保留 position / normal 两个属性，便于合并 */
function clean(g: BufferGeometry): BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  return out;
}

function displace(g: BufferGeometry, amount: number, freq: number, seed: number, flatten = 1): BufferGeometry {
  const m = mergeVertices(clean(g), 1e-4);
  const p = m.getAttribute('position');
  const v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise3(v.x * freq, v.y * freq, v.z * freq, seed) * 0.65 + noise3(v.x * freq * 2.3, v.y * freq * 2.3, v.z * freq * 2.3, seed + 7) * 0.35;
    const len = v.length() || 1;
    v.multiplyScalar(1 + (n - 0.5) * amount / len);
    v.y *= flatten;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  m.computeVertexNormals();
  return m;
}

export function roundedBox(radius = 0.06, segments = 2): BufferGeometry {
  return clean(new RoundedBoxGeometry(1, 1, 1, segments, radius));
}

export function boulder(seed: number, detail = 3, rough = 0.45): BufferGeometry {
  return displace(new IcosahedronGeometry(1, detail), rough, 1.6, seed);
}

/** 树冠：几团鼓起的叶簇 */
export function crown(style: string, seed: number): BufferGeometry {
  const parts: BufferGeometry[] = [];
  if (style === 'pine') {
    for (let i = 0; i < 3; i++) {
      const r = 0.95 - i * 0.24, h = 0.75 - i * 0.12;
      const c = new ConeGeometry(r, h, 9, 1);
      c.translate(0, -0.45 + i * 0.42, 0);
      parts.push(displace(c, 0.14, 3.2, seed + i, 1));
    }
  } else if (style === 'mushroom') {
    const cap = new SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
    cap.scale(1.15, 0.7, 1.15);
    cap.translate(0, -0.25, 0);
    parts.push(displace(cap, 0.1, 2.2, seed));
  } else if (style === 'crystal') {
    for (let i = 0; i < 6; i++) {
      const h = 0.9 + hash(seed + i) * 0.9;
      const c = new CylinderGeometry(0.0, 0.22 + hash(seed + i * 3) * 0.12, h, 6, 1);
      c.translate(0, h / 2, 0);
      c.rotateZ((hash(seed + i * 5) - 0.5) * 1.1);
      c.rotateY(i * 1.05);
      c.translate(0, -0.6, 0);
      parts.push(clean(c));
    }
  } else {
    const n = style === 'sakura' ? 8 : 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + hash(seed + i) * 0.6;
      const rr = i === 0 ? 0 : 0.42 + hash(seed + i * 7) * 0.12;
      const s = i === 0 ? 0.72 : 0.5 + hash(seed + i * 3) * 0.16;
      const b = new IcosahedronGeometry(s, 2);
      b.translate(Math.cos(a) * rr, (i === 0 ? 0.12 : -0.08 + hash(seed + i * 11) * 0.3), Math.sin(a) * rr);
      parts.push(clean(b));
    }
    const merged = mergeGeometries(parts.map(p => clean(p)));
    return displace(merged, 0.22, 2.6, seed, style === 'sakura' ? 0.85 : 0.95);
  }
  const g = mergeGeometries(parts.map(p => clean(p)));
  g.computeVertexNormals();
  return g;
}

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
  const g = mergeGeometries([clean(body), clean(top), clean(bottom)]);
  g.computeVertexNormals();
  return g;
}

export function trunk(): BufferGeometry {
  const g = new CylinderGeometry(0.4, 0.5, 1, 9, 4);
  return displace(g, 0.08, 4, 3);
}

export function cylinder(sides = 10): BufferGeometry {
  return clean(new CylinderGeometry(0.5, 0.5, 1, sides, 1));
}

/** 竖直的晶簇（霜晶、浮空石、晶柱），在 [-0.5,0.5]³ 内 */
export function crystals(seed: number, count = 5): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const main = i === 0;
    const h = main ? 1 : 0.45 + hash(seed + i) * 0.4;
    const r = main ? 0.3 : 0.12 + hash(seed + i * 3) * 0.08;
    const body = new CylinderGeometry(r, r, h * 0.78, 6, 1);
    body.translate(0, h * 0.39, 0);
    const tip = new ConeGeometry(r, h * 0.22, 6, 1);
    tip.translate(0, h * 0.78 + h * 0.11, 0);
    let g = mergeGeometries([clean(body), clean(tip)]);
    if (!main) {
      g.rotateZ((hash(seed + i * 5) - 0.5) * 1.2);
      g.rotateY(i * 1.3 + hash(seed) * 3);
      g.translate((hash(seed + i * 7) - 0.5) * 0.4, 0, (hash(seed + i * 9) - 0.5) * 0.4);
    }
    g = clean(g);
    parts.push(g);
  }
  const g = mergeGeometries(parts);
  g.translate(0, -0.5, 0);
  g.computeVertexNormals();
  return g;
}

export function coil(): BufferGeometry {
  const s = clean(new IcosahedronGeometry(0.78, 3));
  const r1 = new TorusGeometry(0.95, 0.08, 8, 28);
  r1.rotateX(Math.PI / 2);
  const r2 = new TorusGeometry(0.82, 0.07, 8, 28);
  r2.rotateX(Math.PI / 2);
  r2.translate(0, -0.42, 0);
  const r3 = r2.clone();
  r3.translate(0, 0.84, 0);
  const g = mergeGeometries([s, clean(r1), clean(r2), clean(r3)]);
  g.computeVertexNormals();
  return g;
}

export function bramble(seed: number): BufferGeometry {
  const parts: BufferGeometry[] = [displace(new IcosahedronGeometry(0.85, 2), 0.35, 2.5, seed)];
  for (let i = 0; i < 26; i++) {
    const v = new Vector3(hash(seed + i) - 0.5, hash(seed + i * 3) - 0.3, hash(seed + i * 7) - 0.5).normalize();
    const g = new ConeGeometry(0.06, 0.45, 4, 1);
    g.translate(0, 0.22, 0);
    rotateTo(g, v);
    g.translate(v.x * 0.75, v.y * 0.75, v.z * 0.75);
    parts.push(clean(g));
  }
  const g = mergeGeometries(parts.map(p => clean(p)));
  g.computeVertexNormals();
  return g;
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

/** 石灯笼（在 [-0.5,0.5]³ 内，盒子是灯笼的底座） */
export function lantern(): BufferGeometry {
  const prof = [[0.0, -0.5], [0.46, -0.5], [0.46, -0.42], [0.3, -0.38], [0.22, -0.1], [0.22, 0.3], [0.4, 0.34], [0.42, 0.42], [0.0, 0.5]];
  const g = new LatheGeometry(prof.map(([r, y]) => new Vector2(r!, y!)), 8);
  return clean(g);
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

export function sphere(detail = 3): BufferGeometry {
  return clean(new IcosahedronGeometry(1, detail));
}

/** 火油罐：圆肚窄口的陶罐（在 [-0.5,0.5]³ 内） */
export function pot(): BufferGeometry {
  const prof = [[0.0, -0.5], [0.3, -0.5], [0.42, -0.36], [0.5, -0.12], [0.47, 0.12], [0.32, 0.3], [0.2, 0.36], [0.22, 0.44], [0.27, 0.5], [0.0, 0.5]];
  const g = new LatheGeometry(prof.map(([r, y]) => new Vector2(r!, y!)), 16);
  return clean(g);
}

/** 泉眼的石盆：外沿厚、中间凹（在 [-0.5,0.5]³ 内） */
export function basin(): BufferGeometry {
  const prof = [[0.0, -0.5], [0.46, -0.5], [0.5, -0.3], [0.5, 0.42], [0.46, 0.5], [0.38, 0.5], [0.36, 0.2], [0.0, 0.16]];
  const g = new LatheGeometry(prof.map(([r, y]) => new Vector2(r!, y!)), 14);
  return clean(g);
}

/** 鼓风机的风口：沿 +z 张开的喇叭（在 [-0.5,0.5]³ 内） */
export function horn(): BufferGeometry {
  const prof = [[0.0, -0.5], [0.3, -0.5], [0.3, -0.25], [0.24, -0.15], [0.3, 0.1], [0.42, 0.34], [0.5, 0.46], [0.48, 0.5], [0.4, 0.44], [0.0, 0.3]];
  const g = new LatheGeometry(prof.map(([r, y]) => new Vector2(r!, y!)), 14);
  g.rotateX(Math.PI / 2);
  const ring = new TorusGeometry(0.31, 0.05, 6, 16);
  ring.translate(0, 0, -0.2);
  const merged = mergeGeometries([clean(g), clean(ring)]);
  merged.computeVertexNormals();
  return merged;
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
  const g = mergeGeometries(parts.map(p => clean(p)));
  g.computeVertexNormals();
  return g;
}

/** 臼炮的炮管：粗短、朝 +z 微微仰起 */
export function mortarBarrel(): BufferGeometry {
  const prof = [[0, -0.5], [0.42, -0.5], [0.47, -0.32], [0.38, 0.18], [0.42, 0.36], [0.48, 0.5], [0.32, 0.5], [0.29, 0.2], [0, 0.1]];
  const g = new LatheGeometry(prof.map(([r, y]) => new Vector2(r!, y!)), 18);
  g.rotateX(0.42);
  return clean(g);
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
  const g = mergeGeometries([clean(body), clean(cap), clean(nozzle)]);
  g.computeVertexNormals();
  return g;
}

/** 弩箭：细杆加箭头，沿 +z */
export function bolt(): BufferGeometry {
  const shaft = new CylinderGeometry(0.28, 0.28, 0.8, 6);
  shaft.rotateX(Math.PI / 2);
  shaft.translate(0, 0, -0.08);
  const tip = new ConeGeometry(0.5, 0.24, 6);
  tip.rotateX(Math.PI / 2);
  tip.translate(0, 0, 0.38);
  const g = mergeGeometries([clean(shaft), clean(tip)]);
  g.computeVertexNormals();
  return g;
}

/** 弹射板：金属板，上面一道朝 +z 的箭头棱 */
export function pad(): BufferGeometry {
  const plate = clean(new RoundedBoxGeometry(1, 0.6, 1, 2, 0.12));
  plate.translate(0, -0.2, 0);
  const arrow = new ConeGeometry(0.34, 0.5, 3);
  arrow.rotateX(Math.PI / 2);
  arrow.rotateZ(Math.PI);
  arrow.scale(1, 0.5, 1);
  arrow.translate(0, 0.2, 0.1);
  const g = mergeGeometries([plate, clean(arrow)]);
  g.computeVertexNormals();
  return g;
}
