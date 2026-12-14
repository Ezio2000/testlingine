import { Color, DoubleSide, FrontSide, MeshStandardMaterial, type Scene } from 'three';
import { NOISE, PartMeshes, type PartModel } from '@ningine/renderer-three';
import { SURFACE_STATE, TRIPLANAR, type AtlasUniforms } from './state';

export interface SurfaceModel extends Omit<PartModel, 'material'> {
  layer: number;
  tint?: string;
  metal?: number;
  mode?: number;
  glow?: string;
  texScale?: number;
  double?: boolean;
}

interface PartEffects {
  /** 顶点变换后可调整 transformed，片元采样后可修改 alb、rough、gEmissive。 */
  vertex?: string;
  fragment?: string;
}

const material = (shared: AtlasUniforms, spec: SurfaceModel, effects: PartEffects) => {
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

export class SurfaceMeshes extends PartMeshes {
  constructor(scene: Scene, shared: AtlasUniforms, model: (key: string) => SurfaceModel, effects: PartEffects = {}) {
    super(scene, key => {
      const spec = model(key);
      return { ...spec, material: () => material(shared, spec, effects) };
    });
  }
}
