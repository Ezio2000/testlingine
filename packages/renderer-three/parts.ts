import { type BufferGeometry, Color, DoubleSide, FrontSide, Matrix4, MeshStandardMaterial, Quaternion, type Scene, Vector3 } from 'three';
import { TRANSFORM_STRIDE, type Game } from '@ningine/game';
import { PointBatch } from './batch';
import { interpolate } from './transform';
import { NOISE, TRIPLANAR } from './glsl';
import { SURFACE_STATE, type AtlasUniforms } from './surface-state';

export interface PartModel {
  geometry: () => BufferGeometry;
  layer: number;
  tint?: string;
  metal?: number;
  mode?: number;
  glow?: string;
  texScale?: number;
  extra?: [number, number, number];
  shadow?: boolean;
  double?: boolean;
}

interface PartEffects {
  /** 顶点变换后可调整 transformed，片元采样后可修改 alb、rough、gEmissive。 */
  vertex?: string;
  fragment?: string;
}

const material = (shared: AtlasUniforms, spec: PartModel, effects: PartEffects) => {
  const u = {
    ...shared,
    uLayer: { value: spec.layer },
    uTint: { value: new Color(spec.tint ?? '#ffffff') },
    uGlow: { value: new Color(spec.glow ?? '#000000') },
    uMode: { value: spec.mode ?? 0 },
    uTexScale: { value: spec.texScale ?? 0.9 },
  };
  const m = new MeshStandardMaterial({ roughness: 1, metalness: spec.metal ?? 0, side: spec.double ? DoubleSide : FrontSide });
  const key = JSON.stringify([effects.vertex, effects.fragment]);
  m.customProgramCacheKey = () => key;
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aPoint; attribute float aSeed;
        uniform float uTime; uniform int uMode;
        varying vec3 vTexPos; varying vec3 vTexN; varying vec3 vR0; varying vec3 vR1; varying vec3 vR2;
        varying float vPoint; varying float vSeed; varying vec3 vLocal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        mat3 imx = mat3(instanceMatrix);
        vec3 sc = vec3(length(imx[0]), length(imx[1]), length(imx[2]));
        vR0 = imx[0] / sc.x; vR1 = imx[1] / sc.y; vR2 = imx[2] / sc.z;
        vTexPos = position * sc + aSeed * 13.7;
        vTexN = normalize(normal / sc);
        vLocal = position; vPoint = aPoint; vSeed = aSeed;
        ${effects.vertex ?? ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        precision highp sampler2DArray;
        uniform sampler2DArray uAlbedo; uniform sampler2DArray uNormal;
        uniform float uTime, uLayer, uTexScale; uniform vec3 uTint, uGlow; uniform int uMode;
        varying vec3 vTexPos; varying vec3 vTexN; varying vec3 vR0; varying vec3 vR1; varying vec3 vR2;
        varying float vPoint; varying float vSeed; varying vec3 vLocal;
        ${NOISE}
        ${TRIPLANAR}
        ${SURFACE_STATE}
        vec3 gEmissive; float gRough; vec3 gN;`)
      .replace('#include <map_fragment>', `
        Surf s = triplanar(uAlbedo, uNormal, uLayer, vTexPos, normalize(vTexN), uTexScale, 4.0);
        vec3 alb = s.albedo * uTint;
        float rough = s.rough;
        vec3 tn = s.n;
        gEmissive = vec3(0.0);
        vec4 sa, sb; readState(vPoint, sa, sb);
        ${effects.fragment ?? ''}
        // 状态：焦黑、潮湿、霜冻、燃烧、高温、带电、受击
        alb = mix(alb, vec3(0.04, 0.035, 0.03), sa.b * 0.9);
        alb *= 1.0 - sa.a * 0.32;
        rough = mix(rough, 0.2, sa.a * 0.7);
        alb = mix(alb, vec3(0.8, 0.9, 1.0), sb.r * 0.75);
        rough = mix(rough, 0.25, sb.r * 0.8);
        // 燃烧：表面随火势熏黑，只有斑驳的余烬发光，大件木构不会整块过曝成白色
        float flick = 0.55 + 0.45 * vnoise3(vTexPos * 4.0 + vec3(uTime * 2.7, uTime * 3.3, 0.0));
        float embers = smoothstep(0.45, 0.8, vnoise3(vTexPos * 7.0 + vec3(0.0, uTime * 0.7, 0.0)));
        alb *= 1.0 - sa.g * 0.6;
        gEmissive += vec3(1.0, 0.34, 0.06) * sa.g * flick * (0.22 + embers * 1.5);
        gEmissive += vec3(1.0, 0.3, 0.06) * pow(sa.r, 1.4) * 1.1;
        gEmissive += vec3(0.5, 0.8, 1.0) * sb.g * (0.5 + 0.5 * sin(uTime * 37.0 + vSeed * 20.0)) * 1.6;
        gEmissive += vec3(1.0) * sb.b * 1.2;
        gRough = clamp(rough, 0.04, 1.0);
        diffuseColor.rgb = alb;
        gN = normalize(mat3(vR0, vR1, vR2) * tn);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', `normal = normalize((viewMatrix * vec4(gN, 0.0)).xyz);
        #ifdef DOUBLE_SIDED
          normal *= faceDirection;
        #endif`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gEmissive;');
  };
  return m;
};

class Batch extends PointBatch {
  constructor(scene: Scene, geometry: BufferGeometry, private surface: MeshStandardMaterial, readonly spec: PartModel) {
    super(scene, geometry, surface, { attribute: 'aSeed', size: 1, castShadow: spec.shadow });
  }

  override dispose(): void { super.dispose(); this.surface.dispose(); }
}

/** 依部位缓存几何体、局部变换与材质批次。由实时归属决定世界变换。 */
export class PartMeshes {
  readonly aim = new Map<number, number>();
  private readonly batches = new Map<string, Batch>();
  private readonly parts: ({ batch: Batch; local: Matrix4 } | null | undefined)[] = [];
  private readonly matrix = new Matrix4();
  private readonly world = new Matrix4();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private readonly scale = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly scratch = new Float32Array(TRANSFORM_STRIDE);
  private readonly position = [0, 0, 0];

  constructor(private scene: Scene, private shared: AtlasUniforms,
    private model: (key: string) => PartModel, private effects: PartEffects = {}) {}

  private bindPart(game: Game, p: number, key: string | null) {
    if (key === null) return null;
    let batch = this.batches.get(key);
    if (!batch) {
      const spec = this.model(key);
      batch = new Batch(this.scene, spec.geometry(), material(this.shared, spec, this.effects), spec);
      this.batches.set(key, batch);
    }
    const shape = game.view.pointShape(p);
    if (shape.kind === 'box') this.scale.set(shape.hx * 2, shape.hy * 2, shape.hz * 2);
    else this.scale.setScalar(shape.radius);
    if (batch.spec.extra) this.scale.multiply(this.v.fromArray(batch.spec.extra));
    game.view.pointLocalTransform(p, this.scratch);
    const local = new Matrix4().compose(this.v.fromArray(this.scratch), this.q.fromArray(this.scratch, 3), this.scale);
    return { batch, local };
  }

  /** keyOf 对每个点调用一次。返回 null 跳过。换局或改变映射后调用 rebind。 */
  sync(game: Game, alpha: number, keyOf: (point: number) => string | null, skipObject?: (firstPoint: number) => boolean): void {
    for (const o of game.liveObjects) {
      const points = game.view.objectPoints(o);
      if (!points.length || skipObject?.(points[0]!)) continue;
      interpolate(game, alpha, o, this.v, this.q);
      this.world.compose(this.v, this.q, this.scale.setScalar(1));
      for (const p of points) {
        let part = this.parts[p];
        if (part === undefined) this.parts[p] = part = this.bindPart(game, p, keyOf(p));
        if (!part) continue;
        const yaw = this.aim.get(p);
        if (yaw === undefined) this.matrix.multiplyMatrices(this.world, part.local);
        else {
          game.view.pointPosition(p, this.position);
          this.matrix.compose(this.v.fromArray(this.position), this.q.setFromAxisAngle(this.up, yaw), this.scale.setFromMatrixScale(part.local));
        }
        part.batch.add(this.matrix, p, (p * 0.6180339) % 1);
      }
    }
    for (const batch of this.batches.values()) batch.finish();
  }

  rebind(): void {
    this.parts.length = 0;
    this.aim.clear();
  }

  dispose(): void {
    this.rebind();
    for (const batch of this.batches.values()) batch.dispose();
    this.batches.clear();
  }
}
