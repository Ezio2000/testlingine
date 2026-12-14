import { InstancedBufferAttribute, InstancedMesh, type BufferGeometry, type Material, Matrix4, MeshBasicMaterial, PlaneGeometry, type Color, type Scene } from 'three';

interface BatchOptions {
  capacity?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** 除 aPoint 外的每实例数据，如随机种子或动画参数。 */
  attribute: string;
  size: 1 | 2 | 3 | 4;
}

/** 按帧写入矩阵与部位点。批次拥有几何体副本，原几何体和材质由调用方管理。 */
export class PointBatch {
  private mesh: InstancedMesh;
  private points: InstancedBufferAttribute;
  private values: InstancedBufferAttribute;
  count = 0;
  get capacity() { return this.points.count; }

  constructor(private scene: Scene, private geometry: BufferGeometry,
    private material: Material, private options: BatchOptions) {
    const { capacity = 32, size } = options;
    if (!Number.isSafeInteger(capacity) || capacity <= 0) throw new RangeError('实例容量必须为正整数');
    this.points = new InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.values = new InstancedBufferAttribute(new Float32Array(capacity * size), size);
    this.mesh = this.make();
  }

  private make(): InstancedMesh {
    const g = this.geometry.clone();
    g.setAttribute('aPoint', this.points);
    g.setAttribute(this.options.attribute, this.values);
    const m = new InstancedMesh(g, this.material, this.capacity);
    m.frustumCulled = false;
    m.castShadow = this.options.castShadow ?? true;
    m.receiveShadow = this.options.receiveShadow ?? true;
    m.count = 0;
    this.scene.add(m);
    return m;
  }

  private grow(): void {
    const expand = (a: InstancedBufferAttribute) => {
      const data = new Float32Array(a.array.length * 2);
      data.set(a.array);
      return new InstancedBufferAttribute(data, a.itemSize);
    };
    const old = this.mesh;
    this.points = expand(this.points);
    this.values = expand(this.values);
    this.mesh = this.make();
    this.mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    old.removeFromParent();
    old.geometry.dispose();
    old.dispose();
  }

  add(matrix: Matrix4, point: number, x: number, y = 0, z = 0, w = 0): void {
    if (this.count === this.capacity) this.grow();
    const i = this.count++;
    this.mesh.setMatrixAt(i, matrix);
    this.points.setX(i, point);
    switch (this.values.itemSize) {
      case 1: this.values.setX(i, x); break;
      case 2: this.values.setXY(i, x, y); break;
      case 3: this.values.setXYZ(i, x, y, z); break;
      case 4: this.values.setXYZW(i, x, y, z, w); break;
    }
  }

  finish(): void {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.points.needsUpdate = this.values.needsUpdate = true;
    this.count = 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}

/** 固定容量的实例图层。坐标、大小与颜色按本帧提交顺序写入，满时跳过多余实例。 */
export class InstanceLayer extends InstancedMesh {
  private cursor = 0;
  private pose = new Matrix4();

  constructor(scene: Scene, geometry: BufferGeometry, material: Material, capacity: number, order = 0) {
    super(geometry, material, capacity);
    this.frustumCulled = false;
    this.renderOrder = order;
    this.count = 0;
    scene.add(this);
  }

  put(matrix: Matrix4, color?: Color): number {
    if (this.cursor >= this.instanceMatrix.count) return -1;
    const index = this.cursor++;
    this.setMatrixAt(index, matrix);
    if (color) this.setColorAt(index, color);
    return index;
  }

  stamp(x: number, y: number, z: number, scale: number, color?: Color): number {
    return this.put(this.pose.makeScale(scale, scale, scale).setPosition(x, y, z), color);
  }

  finish(): void {
    this.count = this.cursor;
    this.cursor = 0;
    this.instanceMatrix.needsUpdate = true;
    if (this.instanceColor) this.instanceColor.needsUpdate = true;
  }
}

/** 朝向相机的实例平面，片元可读取 vUv2 与每实例的 vData。 */
export class Billboards extends InstanceLayer {
  private readonly values: InstancedBufferAttribute;
  constructor(scene: Scene, capacity: number, aspect: number, order: number, fragment: string) {
    const plane = new PlaneGeometry(1, aspect);
    const values = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
    plane.setAttribute('aData', values);
    const m = new MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false });
    m.customProgramCacheKey = () => fragment;
    m.onBeforeCompile = shader => {
      const varyings = 'varying vec2 vData; varying vec2 vUv2;';
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aData; ' + varyings)
        .replace('#include <project_vertex>', `
          vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float w = length(instanceMatrix[0].xyz);
          vec4 mvPosition = center + vec4(position.x * w, position.y * w, 0.0, 0.0);
          gl_Position = projectionMatrix * mvPosition;
          vData = aData; vUv2 = uv;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + varyings)
        .replace('#include <color_fragment>', fragment);
    };
    super(scene, plane, m, capacity, order);
    this.values = values;
  }

  draw(x: number, y: number, z: number, size: number, a: number, b: number): void {
    const index = this.stamp(x, y, z, size);
    if (index >= 0) this.values.setXY(index, a, b);
  }

  override finish(): void {
    super.finish();
    this.values.needsUpdate = true;
  }
}
