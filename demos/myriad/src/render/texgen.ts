import { surfaceBaker, surfaces } from '@ningine/presets/materials';
import cavestone from './shaders/cavestone.glsl' with { type: 'text' };
import starstone from './shaders/starstone.glsl' with { type: 'text' };
import cloudstone from './shaders/cloudstone.glsl' with { type: 'text' };

// 每章只为实际引用到的配方生成采样分支。
const recipes = {
  ...surfaces,
  cavestone: { strength: 7, body: cavestone },
  starstone: { strength: 5, body: starstone },
  cloudstone: { strength: 4, body: cloudstone },
};
export type Recipe = keyof typeof recipes;
export const generateTextures = surfaceBaker(recipes);
