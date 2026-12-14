// 单位模型由部位矩阵缩放。盒子边长为 1，球体半径为 1。
import { BufferGeometry, ConeGeometry, CylinderGeometry, IcosahedronGeometry, SphereGeometry, Vector3 } from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export function shapeHash(n: number): number { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const h = (a: number, b: number, c: number) => shapeHash(a * 157 + b * 113 + c * 271 + seed * 19.19);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return lerp(
    lerp(lerp(h(xi, yi, zi), h(xi + 1, yi, zi), u), lerp(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
    lerp(lerp(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), lerp(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
}

/** 只保留 position / normal 两个属性，便于合并 */
export function plainGeometry(g: BufferGeometry): BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  return out;
}

export function joinShapes(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts.map(plainGeometry));
  g.computeVertexNormals();
  return g;
}

export function displace(g: BufferGeometry, amount: number, freq: number, seed: number, flatten = 1): BufferGeometry {
  const m = mergeVertices(plainGeometry(g), 1e-4);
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
  return plainGeometry(new RoundedBoxGeometry(1, 1, 1, segments, radius));
}

export function boulder(seed: number, detail = 3, rough = 0.45): BufferGeometry {
  return displace(new IcosahedronGeometry(1, detail), rough, 1.6, seed);
}

/** 树冠按种子生成，默认使用圆形叶簇 */
export function crown(style: 'pine' | 'mushroom' | 'crystal' | 'round' | 'blossom', seed: number): BufferGeometry {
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
      const h = 0.9 + shapeHash(seed + i) * 0.9;
      const c = new CylinderGeometry(0.0, 0.22 + shapeHash(seed + i * 3) * 0.12, h, 6, 1);
      c.translate(0, h / 2, 0);
      c.rotateZ((shapeHash(seed + i * 5) - 0.5) * 1.1);
      c.rotateY(i * 1.05);
      c.translate(0, -0.6, 0);
      parts.push(plainGeometry(c));
    }
  } else {
    const n = style === 'blossom' ? 8 : 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + shapeHash(seed + i) * 0.6;
      const rr = i === 0 ? 0 : 0.42 + shapeHash(seed + i * 7) * 0.12;
      const s = i === 0 ? 0.72 : 0.5 + shapeHash(seed + i * 3) * 0.16;
      const b = new IcosahedronGeometry(s, 2);
      b.translate(Math.cos(a) * rr, (i === 0 ? 0.12 : -0.08 + shapeHash(seed + i * 11) * 0.3), Math.sin(a) * rr);
      parts.push(plainGeometry(b));
    }
    const merged = mergeGeometries(parts.map(plainGeometry));
    return displace(merged, 0.22, 2.6, seed, style === 'blossom' ? 0.85 : 0.95);
  }
  return joinShapes(parts);
}

export function trunk(): BufferGeometry {
  const g = new CylinderGeometry(0.4, 0.5, 1, 9, 4);
  return displace(g, 0.08, 4, 3);
}

export function cylinder(sides = 10): BufferGeometry {
  return plainGeometry(new CylinderGeometry(0.5, 0.5, 1, sides, 1));
}

/** 沿 Y 轴生成的晶簇，在 [-0.5,0.5]³ 内 */
export function crystals(seed: number, count = 5): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const main = i === 0;
    const h = main ? 1 : 0.45 + shapeHash(seed + i) * 0.4;
    const r = main ? 0.3 : 0.12 + shapeHash(seed + i * 3) * 0.08;
    const body = new CylinderGeometry(r, r, h * 0.78, 6, 1);
    body.translate(0, h * 0.39, 0);
    const tip = new ConeGeometry(r, h * 0.22, 6, 1);
    tip.translate(0, h * 0.78 + h * 0.11, 0);
    const g = mergeGeometries([plainGeometry(body), plainGeometry(tip)]);
    if (!main) {
      g.rotateZ((shapeHash(seed + i * 5) - 0.5) * 1.2);
      g.rotateY(i * 1.3 + shapeHash(seed) * 3);
      g.translate((shapeHash(seed + i * 7) - 0.5) * 0.4, 0, (shapeHash(seed + i * 9) - 0.5) * 0.4);
    }
    parts.push(g);
  }
  const g = mergeGeometries(parts);
  g.translate(0, -0.5, 0);
  g.computeVertexNormals();
  return g;
}

export function sphere(detail = 3): BufferGeometry {
  return plainGeometry(new IcosahedronGeometry(1, detail));
}
