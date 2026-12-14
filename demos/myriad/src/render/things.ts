// 非地形部位点的实例化绘制。外观由材料（与关卡给出的提示）决定，状态从状态纹理读取。
import type { BufferGeometry, Scene } from 'three';
import type { Theme } from './themes';
import type { Picture, Scenery } from '../picture';
import { crown as treeCrown } from '@ningine/presets/geometry';
import type { TextureSet } from '@ningine/renderer-three';
import { SurfaceMeshes, type SurfaceModel, type AtlasUniforms } from '@ningine/presets/materials';
import { make, symbols, type Form } from './shapes';
import assets from '../../dist/catalog/display/models.json';

import finish from './shaders/finish.glsl' with { type: 'text' };
import motion from './shaders/motion.glsl' with { type: 'text' };

const finishes = ['plain', 'barrel', 'coil', 'heated', 'crystal', 'water', 'foliage', 'rune', 'wing'] as const;
const motions = ['still', 'sway', 'flap'] as const;
export type Model = Omit<SurfaceModel, 'layer' | 'geometry' | 'mode' | 'motion'> & {
  form: Form; args?: number[]; key?: string; layer?: string;
  finish?: typeof finishes[number]; motion?: typeof motions[number];
};

export const models = assets as unknown as Record<string, Model>;
const cache = new Map<string, BufferGeometry>();
function model(name: string, theme: Theme) {
  const style = theme.foliage.style;
  const crown = style === 'sakura' ? 'blossom' : style === 'autumn' ? 'round' : style;
  const spec: Model = name === 'Leaves' ? {
    form: 'pine', finish: style === 'crystal' ? 'crystal' : 'foliage', motion: style === 'crystal' ? 'still' : 'sway',
    glow: style === 'crystal' || style === 'mushroom' ? theme.foliage.b : undefined,
    tint: style === 'crystal' ? theme.foliage.b : undefined,
    extra: style === 'pine' ? [1, 1.25, 1] : [1.25, 1.1, 1.25],
  } : Object.hasOwn(models, name) ? models[name]! : {
    form: 'roundedBox', args: [0.05], metal: name === 'Metal' ? 0.8 : 0, texScale: 0.6,
  };
  const key = name === 'Leaves' ? 'crown-' + style : spec.form === 'pine' ? 'crown-pine'
    : spec.key ?? [spec.form, ...spec.args ?? []].join(':');
  return { ...spec, geometry() {
    let g = cache.get(key);
    if (!g) {
      g = name === 'Leaves' ? treeCrown(crown, 1) : make(spec.form, spec.args);
      cache.set(key, g);
    }
    return g;
  } };
}

// 顶点运动和表面效果可以独立组合。编号只在上传时按同一张名称表生成。

const effects = { vertex: symbols(motions) + motion, fragment: symbols(finishes) + finish };

export class Things extends SurfaceMeshes {
  constructor(scene: Scene, private level: Scenery, theme: Theme, textures: TextureSet, shared: AtlasUniforms) {
    super(scene, shared, name => {
      const spec = model(name, theme);
      const layer = textures.index.get(spec.layer ?? name) ?? textures.index.get('Stone') ?? 0;
      return { ...spec, layer, mode: finishes.indexOf(spec.finish ?? 'plain'), motion: motions.indexOf(spec.motion ?? 'still') };
    }, effects);
  }

  private kindName(source: Picture, point: number): string | null {
    const mat = source.material(point);
    const hint = this.level.hints.get(point);
    switch (mat) {
      case 'Pedestal': case 'HeartStone': return null;
      case 'Millstone': return 'Granite';
      case 'FanBase': return 'Masonry';
      case 'SpringWater': return 'WaterOrb';
      case 'TeslaCoil': {
        const shape = source.view.pointShape(point);
        return shape.kind === 'sphere' && shape.radius < 0.1 ? null : mat;
      }
      case 'Leaves': return hint === 'pine' ? 'Leaves:pine' : mat;
      case 'Stone': return hint === 'lantern' ? 'Stone:lantern' : mat;
      default: return mat;
    }
  }

  update(source: Picture): void {
    this.sync(source, source.alpha, p => this.kindName(source, p), p => p < this.level.terrainEnd);
  }
}
