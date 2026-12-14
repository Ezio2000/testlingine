import { DoubleSide, FrontSide, ShaderMaterial, UniformsLib, UniformsUtils, type Blending, type IUniform } from 'three';
import { NOISE } from '@ningine/renderer-three';
import vertexShader from './shaders/field.vert.glsl' with { type: 'text' };
import fragment from './shaders/field.frag.glsl' with { type: 'text' };

export type Clock = IUniform<number>;

/** 各图层共用一份帧时钟。云层在世界空间采样，其余图层用局部坐标。 */
export function field(profile: 'RIFT' | 'CLOUD' | 'PATH', uTime: Clock, uniforms: Record<string, IUniform>,
  options: { blending?: Blending } = {}) {
  const fog = profile === 'CLOUD';
  return new ShaderMaterial({
    defines: { [profile]: 1 }, vertexShader, fragmentShader: fog ? NOISE + fragment : fragment,
    uniforms: { ...(fog ? UniformsUtils.clone(UniformsLib.fog) : {}), ...uniforms, uTime },
    transparent: true, depthWrite: false, side: fog ? FrontSide : DoubleSide, fog, ...options,
  });
}
