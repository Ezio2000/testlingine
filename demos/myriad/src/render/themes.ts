import type { TextureSet } from '@ningine/renderer-three';
import type { TextureLayer } from '@ningine/presets/materials';
import type { Recipe } from './texgen';
import type scales from '../content/scales.json';
import type weather from '../content/weather.json';
import themes from '../content/themes.json';
import palette from '../content/palette.json';
import type { ChapterId } from '../catalog';
import type { StageTheme } from '@ningine/presets/lighting';
// 十个世界的视觉主题：天空、光照、雾、调色、天气、水色、贴图配方与配色。
// 贴图由 GPU 按配方程序化生成（见 render/texgen.ts），同一配方在不同主题下换色。

/** 一个贴图层：配方 + 三个颜色参数（深、中、亮）+ 一个变化参数 */
export type Layer = TextureLayer<Recipe>;

export function textureLayer(textures: TextureSet, name: string): number {
  const layer = textures.index.get(name);
  if (layer === undefined) throw new Error('缺少贴图层：' + name);
  return layer;
}

export interface Theme extends StageTheme {
  weather: keyof typeof weather;
  camera?: { yaw?: number; pitch?: number; zoom?: number };
  aurora?: boolean;
  /** 云海在脚下（空岛、星巅） */
  cloudSea?: string;
  lightning?: boolean;
  water: { shallow: string; deep: string; foam: string };
  /** 地表与基座的贴图（按材料名） */
  layers: Partial<Record<string, Layer>>;
  /** 树冠的颜色与形状 */
  foliage: { a: string; b: string; style: 'round' | 'pine' | 'sakura' | 'autumn' | 'mushroom' | 'crystal' };
  /** 立体沙盘四周的剖面底色 */
  slab: string;
  /** 环境音色基调（Hz）与情绪 */
  music: { root: number; mode: keyof typeof scales; pace: number };
}

// 每章只写颜色与变化项。岩层等可以显式覆盖默认配方，平铺顺序决定图集层号。
const recipes: Record<string, Recipe> = palette.recipes as Record<string, Recipe>;
export type Palette = Record<string, Omit<Layer, 'recipe'> & { recipe?: Recipe }>;
export type Style = Omit<Theme, 'bloom' | 'layers'> & { bloom?: Theme['bloom']; layers: Palette };
function theme(t: Style): Theme {
  const layers: Theme['layers'] = {};
  for (const [id, layer] of Object.entries({ ...palette.common as unknown as Palette, ...t.layers })) {
    layers[id] = { recipe: recipes[id]!, ...layer };
  }
  // 大多数世界共用昼夜两种泛光强度，雪地单独提高阈值。
  const bloom = t.night
    ? { strength: 0.55, radius: 0.45, threshold: 1.0 }
    : { strength: 0.35, radius: 0.4, threshold: 2.2 };
  return { bloom, ...t, layers };
}

export const THEMES = Object.fromEntries(Object.entries(themes).map(([id, t]) => [id, theme(t as unknown as Style)])) as Record<ChapterId, Theme>;
