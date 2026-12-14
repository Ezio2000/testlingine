import type { Texture } from 'three';

/** 每点两个 RGBA8 像素。通道依次为热度、燃烧、焦黑、潮湿、霜冻、电量、闪光、存活。 */
export interface SurfaceUniforms {
  uState: { value: Texture };
  uTime: { value: number };
}

export interface AtlasUniforms extends SurfaceUniforms {
  uAlbedo: { value: Texture };
  uNormal: { value: Texture };
}

/** 着色器里按点编号取状态 */
export const SURFACE_STATE = /* glsl */ `
uniform sampler2D uState;
void readState(float id, out vec4 a, out vec4 b) {
  int i = int(id + 0.5);
  int columns = textureSize(uState, 0).x / 2;
  int x = (i % columns) * 2, y = i / columns;
  a = texelFetch(uState, ivec2(x, y), 0);
  b = texelFetch(uState, ivec2(x + 1, y), 0);
}
`;
