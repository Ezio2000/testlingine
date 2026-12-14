import { type IUniform, MeshStandardMaterial, type MeshStandardMaterialParameters } from 'three';

export interface SurfaceShader {
  varyings: string;
  vertexHeader: string;
  vertex: string;
  vertexStage?: 'begin_vertex' | 'worldpos_vertex';
  /** 使用模型顶点色和内置法线，或由片元写入世界空间法线。 */
  vertexColors?: boolean;
  fragmentHeader: string;
  /** 写入 diffuseColor.rgb、gRough、世界空间法线 gN 和自发光 gEmissive。 */
  fragment: string;
}

/** 自定义几何与表面采样，保留 Three.js 标准材质的光照、雾和阴影。 */
export function standardSurface<U extends Record<keyof U, IUniform>>(
  uniforms: U, source: SurfaceShader, options?: MeshStandardMaterialParameters,
): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ ...options, vertexColors: source.vertexColors ?? options?.vertexColors ?? false });
  const { varyings, vertexHeader, vertex, vertexStage = 'begin_vertex', fragmentHeader, fragment } = source;
  const key = JSON.stringify(source);
  m.customProgramCacheKey = () => key;
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
${vertexHeader}
${varyings}`)
      .replace(`#include <${vertexStage}>`, `#include <${vertexStage}>
${vertex}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
${varyings}
${fragmentHeader}
        vec3 gEmissive; float gRough; vec3 gN;`)
      .replace(source.vertexColors ? '#include <color_fragment>' : '#include <map_fragment>',
        source.vertexColors ? '#include <color_fragment>\n' + fragment : fragment)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', source.vertexColors ? '#include <normal_fragment_maps>' : `normal = normalize((viewMatrix * vec4(gN, 0.0)).xyz);
        #ifdef DOUBLE_SIDED
          normal *= faceDirection;
        #endif`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gEmissive;');
  };
  return m;
}
