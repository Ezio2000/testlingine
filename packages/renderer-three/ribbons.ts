import {
  BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, NormalBlending,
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
