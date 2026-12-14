// 按形状做实例化绘制。物体和部位点都不建场景节点，每个可见点写一份模型视图矩阵和颜色。
import type { Camera, Geometry, OGLRenderingContext } from 'ogl';
import { Box, Mat4, Mesh, Program, Quat, Renderer, Sphere, Transform, Vec3 } from 'ogl';
import type { SimView } from '@ningine/core';

// 用 GLSL ES 1.00 写，WebGL1 和 WebGL2 都能跑
const VERTEX = /* glsl */ `
attribute vec3 position;
attribute vec3 normal;
attribute mat4 instanceModelView;
attribute vec3 instanceColor;
uniform mat4 projectionMatrix;
varying vec3 vNormal;
varying vec3 vColor;
void main() {
  // 盒子的面法线沿局部坐标轴，球只做等比缩放，所以归一化后方向正确。
  vNormal = normalize(mat3(instanceModelView) * normal);
  vColor = instanceColor;
  gl_Position = projectionMatrix * instanceModelView * vec4(position, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vNormal;
varying vec3 vColor;
void main() {
  vec3 lightDirection = normalize(vec3(0.3, 1.0, 0.6));
  float light = 0.35 + 0.65 * max(dot(normalize(vNormal), lightDirection), 0.0);
  gl_FragColor = vec4(vColor * light, 1.0);
}
`;

const BACKGROUND: readonly [number, number, number] = [0.11, 0.12, 0.14];

export interface SceneRenderer {
  readonly gl: OGLRenderingContext;
  resize(width: number, height: number, pixelRatio: number): void;
  render(camera: Camera): void;
  dispose(): void;
}

function createBatch(scene: Transform, program: Program, createGeometry: () => Geometry) {
  let mesh: Mesh | undefined;
  let matrices = new Float32Array(0);
  let colors = new Float32Array(0);
  let count = 0;

  function releaseMesh() {
    if (!mesh) return;
    mesh.setParent(null);
    mesh.geometry.remove();
    mesh = undefined;
  }

  return {
    dispose: releaseMesh,
    add(modelView: Mat4, color: readonly number[]) {
      if (count * 16 === matrices.length) {
        // OGL 用 bufferSubData 更新属性，不能原地扩容。收集完本帧后再重建一次网格。
        releaseMesh();
        const capacity = Math.max(16, count * 2);
        const nextMatrices = new Float32Array(capacity * 16);
        const nextColors = new Float32Array(capacity * 3);
        nextMatrices.set(matrices);
        nextColors.set(colors);
        matrices = nextMatrices;
        colors = nextColors;
      }
      modelView.toArray(matrices, count * 16);
      colors.set(color, count * 3);
      count++;
    },

    finish() {
      if (count === 0) {
        if (mesh) mesh.visible = false;
        return;
      }

      if (!mesh) {
        const geometry = createGeometry();
        const usage = geometry.gl.DYNAMIC_DRAW;
        geometry.addAttribute('instanceModelView', { size: 16, instanced: 1, data: matrices, usage });
        geometry.addAttribute('instanceColor', { size: 3, instanced: 1, data: colors, usage });
        mesh = new Mesh(geometry.gl, { geometry, program });
        mesh.setParent(scene);
      } else {
        // 只上传本帧用到的部分。数量不变时复用上帧的视图。
        const matrix = mesh.geometry.attributes.instanceModelView!;
        const color = mesh.geometry.attributes.instanceColor!;
        if (matrix.data!.length !== count * 16) {
          matrix.data = matrices.subarray(0, count * 16);
          color.data = colors.subarray(0, count * 3);
        }
        matrix.needsUpdate = color.needsUpdate = true;
      }
      mesh.visible = true;
      mesh.geometry.setInstancedCount(count);
      count = 0;
    },
  };
}

interface PointInfo {
  batch: ReturnType<typeof createBatch>;
  local: Mat4;
  radius: number;
}

export function createSceneRenderer(canvas: HTMLCanvasElement, sim: SimView, colorOf: (point: number) => readonly number[]): SceneRenderer {
  const renderer = new Renderer({ canvas, antialias: true });
  const gl = renderer.gl;
  gl.clearColor(BACKGROUND[0], BACKGROUND[1], BACKGROUND[2], 1);

  const scene = new Transform();
  const program = new Program(gl, { vertex: VERTEX, fragment: FRAGMENT });
  // OGL 的 Program.remove() 只删除 program。链接完成后即可标记着色器待删除。
  gl.deleteShader(program.vertexShader);
  gl.deleteShader(program.fragmentShader);
  if (!gl.getProgramParameter(program.program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program.program);
    program.remove();
    throw new Error('着色器链接失败 ' + message);
  }
  const boxes = createBatch(scene, program, () => new Box(gl));
  const spheres = createBatch(scene, program, () => new Sphere(gl, { radius: 1, widthSegments: 24, heightSegments: 16 }));

  // 点的局部变换和形状创建后不变，拆分后仍然可用。
  const points: PointInfo[] = [];
  const local = new Float32Array(sim.transformStride);
  const position = new Vec3();
  const rotation = new Quat();
  const scale = new Vec3();
  const unit = new Vec3(1, 1, 1);
  const objectMatrix = new Mat4();
  const world = new Mat4();
  const modelView = new Mat4();

  function pointInfo(point: number): PointInfo {
    const shape = sim.pointShape(point);
    sim.pointLocalTransform(point, local);
    position.fromArray(local);
    rotation.fromArray(local, 3);
    if (shape.kind === 'box') scale.set(shape.hx * 2, shape.hy * 2, shape.hz * 2);
    else scale.set(shape.radius, shape.radius, shape.radius);
    return {
      batch: shape.kind === 'box' ? boxes : spheres,
      local: new Mat4().compose(rotation, position, scale),
      radius: shape.kind === 'box' ? Math.hypot(shape.hx, shape.hy, shape.hz) : shape.radius,
    };
  }

  return {
    gl,

    dispose() {
      boxes.dispose();
      spheres.dispose();
      gl.useProgram(null);
      program.remove();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },

    resize(width, height, pixelRatio) {
      renderer.dpr = pixelRatio;
      renderer.setSize(width, height);
    },

    render(camera) {
      camera.updateMatrixWorld();
      camera.updateFrustum();
      const t = sim.transforms;
      for (let i = 0; i < sim.objectCount; i++) {
        if (!sim.objectAlive(i)) continue;
        const o = i * sim.transformStride;
        position.set(t[o]!, t[o + 1]!, t[o + 2]!);
        rotation.set(t[o + 3]!, t[o + 4]!, t[o + 5]!, t[o + 6]!);
        objectMatrix.compose(rotation, position, unit);

        // 按当前归属遍历，自动跳过已移除的点，拆出的点跟着新物体走。
        for (const point of sim.objectPoints(i)) {
          const info = points[point] ??= pointInfo(point);
          world.multiply(objectMatrix, info.local);
          world.getTranslation(position);
          if (!camera.frustumIntersectsSphere(position, info.radius)) continue;
          modelView.multiply(camera.viewMatrix, world);
          info.batch.add(modelView, colorOf(point));
        }
      }
      boxes.finish();
      spheres.finish();
      // 已逐点剔除，不能再用原点处的单位几何体剔除整批。
      renderer.render({ scene, camera, frustumCull: false, sort: false });
    },
  };
}
