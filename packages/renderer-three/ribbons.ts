import {
  BufferAttribute, BufferGeometry, Float32BufferAttribute, DoubleSide, DynamicDrawUsage, Mesh, NormalBlending,
  type Blending, type Scene, ShaderMaterial, Vector3,
} from 'three';

/** 面向视点的线段批次。每帧 add 后调用 finish，超出容量的线段丢弃。 */
export class RibbonBatch {
  private readonly mesh;
  private readonly positions;
  private readonly colors;
  private readonly segment = new Vector3();
  private readonly side = new Vector3();
  private count = 0;

  constructor(scene: Scene, capacity: number, blending: Blending = NormalBlending, order = 0) {
    if (!Number.isSafeInteger(capacity) || capacity <= 0) throw new RangeError('线段容量无效');
    const geometry = new BufferGeometry();
    this.positions = new BufferAttribute(new Float32Array(6 * 3 * capacity), 3).setUsage(DynamicDrawUsage);
    this.colors = new BufferAttribute(new Float32Array(6 * 4 * capacity), 4).setUsage(DynamicDrawUsage);
    geometry.setAttribute('position', this.positions);
    geometry.setAttribute('color', this.colors);
    geometry.setDrawRange(0, 0);
    this.mesh = new Mesh(geometry, new ShaderMaterial({
      vertexShader: 'attribute vec4 color; varying vec4 vC; void main(){ vC = color; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec4 vC; void main(){ gl_FragColor = vC; }',
      transparent: true, depthWrite: false, blending, side: DoubleSide,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    scene.add(this.mesh);
  }

  add(eye: Vector3, a: Vector3, b: Vector3, halfWidth: number, r: number, g: number, blue: number, alpha: number): void {
    if (this.count + 6 > this.positions.count) return;
    const dir = this.segment.subVectors(b, a);
    const side = this.side.subVectors(eye, a).crossVectors(dir, this.side).normalize().multiplyScalar(halfWidth);
    for (const [p, k] of [[a, 1], [b, 1], [b, -1], [a, 1], [b, -1], [a, -1]] as const) {
      this.positions.setXYZ(this.count, p.x + side.x * k, p.y + side.y * k, p.z + side.z * k);
      this.colors.setXYZW(this.count++, r, g, blue, alpha);
    }
  }

  finish(): void {
    this.mesh.geometry.setDrawRange(0, this.count);
    this.positions.needsUpdate = this.colors.needsUpdate = true;
    this.count = 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** 沿 XZ 路径生成带状网格。aT 为累计距离，aS 为左右边（-1、1）。 */
export function pathGeometry(paths: Iterable<readonly { x: number; y: number; z: number }[]>,
  halfWidth: number, { lift = 0, step = Infinity, miterLimit = 0.5 } = {}): BufferGeometry {
  const pos: number[] = [], ts: number[] = [], ss: number[] = [];
  for (const route of paths) {
    if (route.length < 2) continue;
    // 在台阶边缘升到较高表面，转弯处两段共用同一对边顶点。
    const pts: Vector3[] = [];
    for (const node of route) {
      const p = new Vector3(node.x, node.y + lift, node.z);
      const prev = pts.at(-1);
      if (prev && Math.abs(prev.y - p.y) > step) {
        const edge = prev.clone().lerp(p, 0.5);
        edge.y = Math.max(prev.y, p.y);
        pts.push(edge);
      }
      pts.push(p);
    }
    const sides = pts.slice(1).map((b, i) => {
      const a = pts[i]!;
      return new Vector3(a.z - b.z, 0, b.x - a.x).normalize();
    });
    const offsets = pts.map((_, i) => {
      const before = sides[i - 1] ?? sides[0]!, after = sides[i] ?? before;
      const normal = before.clone().add(after).normalize();
      return normal.multiplyScalar(halfWidth / Math.max(miterLimit, normal.dot(after)));
    });
    let dist = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const end = dist + pts[i]!.distanceTo(pts[i + 1]!);
      for (const [index, side] of [[i, -1], [i + 1, -1], [i + 1, 1], [i, -1], [i + 1, 1], [i, 1]] as const) {
        const p = pts[index]!, offset = offsets[index]!;
        pos.push(p.x + offset.x * side, p.y, p.z + offset.z * side);
        ts.push(index === i ? dist : end);
        ss.push(side);
      }
      dist = end;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('aT', new Float32BufferAttribute(ts, 1));
  g.setAttribute('aS', new Float32BufferAttribute(ss, 1));
  return g;
}
