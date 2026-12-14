// 单位模型由部位矩阵缩放。盒子边长为 1，球体半径为 1。
import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, Float32BufferAttribute, ConeGeometry, CylinderGeometry, IcosahedronGeometry, LatheGeometry, PlaneGeometry,
  Mesh, MeshStandardMaterial, type MeshStandardMaterialParameters, OctahedronGeometry, SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three';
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

export function cylinder(sides = 10): BufferGeometry {
  return plainGeometry(new CylinderGeometry(0.5, 0.5, 1, sides, 1));
}

export function sphere(detail = 3): BufferGeometry {
  return plainGeometry(new IcosahedronGeometry(1, detail));
}

const primitives = {
  box: BoxGeometry, rounded: RoundedBoxGeometry, cone: ConeGeometry, cylinder: CylinderGeometry,
  octa: OctahedronGeometry, ico: IcosahedronGeometry, plane: PlaneGeometry, sphere: SphereGeometry, torus: TorusGeometry,
};
type XYZ = [number, number, number];
type Solid = {
  [K in keyof typeof primitives]: { shape: K; args: ConstructorParameters<(typeof primitives)[K]> }
}[keyof typeof primitives];

export type Primitive = (Solid | { shape: 'triangles'; vertices: XYZ[] }
  | { shape: 'lathe'; profile: [number, number][]; sides: number }) & {
  position?: XYZ;
  rotation?: XYZ;
  scale?: XYZ;
};

/** 使用 Three.js 构造参数装配静态部件。依次应用旋转（弧度）、缩放和平移。 */
function baseGeometry(part: Primitive): BufferGeometry {
  if (part.shape === 'triangles') {
    if (!part.vertices.length || part.vertices.length % 3) throw new Error('三角形顶点数必须是 3 的正倍数');
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(part.vertices.flat(), 3));
    g.computeVertexNormals();
    return g;
  }
  return part.shape === 'lathe'
    ? new LatheGeometry(part.profile.map(([x, y]) => new Vector2(x, y)), part.sides)
    : Reflect.construct(primitives[part.shape], part.args) as BufferGeometry;
}

export function primitive(part: Primitive): BufferGeometry {
  const g = baseGeometry(part);
  if (part.rotation) {
    const [x, y, z] = part.rotation;
    if (x) g.rotateX(x);
    if (y) g.rotateY(y);
    if (z) g.rotateZ(z);
  }
  if (part.scale) g.scale(...part.scale);
  if (part.position) g.translate(...part.position);
  return g;
}

/** 命名部件共用材质，保留局部变换供宿主逐帧修改。调用方拥有返回的资源。 */
export type MeshKit<M extends string, K extends string> = {
  materials: Record<M, MeshStandardMaterialParameters>;
  parts: Record<K, Primitive & { material: M; cast?: boolean; receive?: boolean }>;
};

export function assembleMeshes<M extends string, K extends string>(kit: MeshKit<M, K>) {
  const materials = new Map<M, MeshStandardMaterial>();
  return Object.fromEntries((Object.keys(kit.parts) as K[]).map(name => {
    const { material, rotation, scale, position, cast, receive } = kit.parts[name];
    if (!Object.hasOwn(kit.materials, material)) throw new Error('部件 ' + name + ' 缺少材质 ' + material);
    let m = materials.get(material);
    if (!m) {
      m = new MeshStandardMaterial(kit.materials[material]);
      materials.set(material, m);
    }
    const mesh = new Mesh(baseGeometry(kit.parts[name]), m);
    if (position) mesh.position.set(...position);
    if (rotation) mesh.rotation.set(...rotation);
    if (scale) mesh.scale.set(...scale);
    mesh.castShadow = !!cast;
    mesh.receiveShadow = !!receive;
    return [name, mesh];
  })) as Record<K, Mesh<BufferGeometry, MeshStandardMaterial>>;
}

export type Part = Primitive & { copy?: XYZ; pair?: boolean };

/** 平移副本沿用原网格，左右成对的部位分别构建，旋转沿 Z 轴反向。 */
export function pieces(part: Part): BufferGeometry[] {
  const mesh = primitive(part);
  if (part.copy) return [mesh, mesh.clone().translate(...part.copy)];
  if (!part.pair) return [mesh];
  const [x, y, z] = part.position ?? [0, 0, 0], [rx, ry, rz] = part.rotation ?? [0, 0, 0];
  return [mesh, primitive({ ...part, position: [-x, y, z], rotation: [rx, ry, -rz] })];
}

/** 以顶点颜色和分组编号区分同一批次里的各部位。 */
export function paint(mesh: BufferGeometry, color: string, group: number): BufferGeometry {
  const g = plainGeometry(mesh), n = g.getAttribute('position').count;
  const rgb = new Color(color), colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) rgb.toArray(colors, 3 * i);
  g.setAttribute('color', new BufferAttribute(colors, 3));
  g.setAttribute('aPart', new BufferAttribute(new Float32Array(n).fill(group), 1));
  return g;
}

/** 局部 +Z 方向的等距截面，宽度可随距离变化。 */
export function strip(length: number, segments: number, halfWidth: (z: number) => number): BufferGeometry {
  if (!Number.isSafeInteger(segments) || segments < 1) throw new RangeError('无效截面数量');
  const positions: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * length, b = ((i + 1) / segments) * length;
    const wa = halfWidth(a), wb = halfWidth(b);
    positions.push(-wa, 0, a, wa, 0, a, wb, 0, b, -wa, 0, a, wb, 0, b, -wb, 0, b);
  }
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(positions, 3));
}
