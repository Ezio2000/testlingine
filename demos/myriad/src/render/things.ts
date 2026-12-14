// 非地形部位点的实例化绘制。外观由材料（与关卡给出的提示）决定，状态从状态纹理读取。
import type { BufferGeometry, Scene } from 'three';
import type { Theme } from './themes';
import type { Picture, Scenery } from '../picture';
import { crown as treeCrown } from '@ningine/presets/geometry';
import type { TextureSet } from '@ningine/renderer-three';
import { SurfaceMeshes, type SurfaceModel, type AtlasUniforms } from '@ningine/presets/materials';
import { make, type Form } from './shapes';
import assets from '../content/models.json';

/** 外观模式：0 普通 1 木桶 2 线圈 3 炽热 4 晶体 5 水球 6 树叶 7 符文石 8 翅膀 */
export type Model = Omit<SurfaceModel, 'layer' | 'geometry'> & { form: Form; args?: number[]; key?: string; layer?: string };
export const models = assets as unknown as Record<string, Model>;
const cache = new Map<string, BufferGeometry>();
function model(name: string, theme: Theme) {
  const style = theme.foliage.style;
  const crown = style === 'sakura' ? 'blossom' : style === 'autumn' ? 'round' : style;
  const spec: Model = name === 'Leaves' ? {
    form: 'pine', mode: style === 'crystal' ? 4 : 6,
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

const effects = {
  vertex: /* glsl */ `
  if (uMode == 6) {
    float sway = sin(uTime * 1.7 + aSeed * 6.0 + position.x * 1.5) * 0.035 + sin(uTime * 3.1 + aSeed * 3.0) * 0.015;
    transformed.x += sway * (position.y + 1.0);
    transformed.z += sway * 0.7 * (position.y + 1.0);
  }
  if (uMode == 8) {
    float flap = sin(uTime * 9.0 + aSeed * 5.0) * 0.6;
    float k = clamp(position.x + 0.5, 0.0, 1.0);
    transformed.y += sin(flap) * k * 0.9;
  }`,
  fragment: /* glsl */ `
  float var = fract(vSeed * 7.31);
  if (uMode == 1) {
    // 木桶：两道铁箍、上下桶口
    float y = abs(vLocal.y);
    float band = smoothstep(0.02, 0.0, abs(y - 0.33)) + smoothstep(0.03, 0.0, abs(y - 0.46));
    alb = mix(alb, vec3(0.16, 0.15, 0.15), clamp(band, 0.0, 1.0));
    rough = mix(rough, 0.35, band);
    float lid = smoothstep(0.48, 0.5, y);
    alb = mix(alb, uTint * 0.4, lid * 0.6);
  } else if (uMode == 2) {
    float c = sb.g;
    gEmissive += uGlow * (0.25 + c * 3.5) * (0.8 + 0.2 * sin(uTime * 30.0));
    rough = 0.3;
  } else if (uMode == 3) {
    float n = vnoise3(vTexPos * 3.0 + vec3(0.0, uTime * 0.8, 0.0));
    float hot = smoothstep(0.3, 0.9, s.glow + n * 0.6);
    alb = mix(vec3(0.05, 0.03, 0.02), alb, 0.4);
    gEmissive += uGlow * (0.45 + 1.5 * hot) * (0.75 + 0.25 * sin(uTime * 11.0 + vSeed * 9.0));
    rough = 0.8;
  } else if (uMode == 4) {
    vec3 vd = normalize(vViewPosition);
    float rim = pow(1.0 - abs(dot(normalize(vNormal), -vd)), 2.0);
    alb = mix(alb, uTint, 0.5);
    gEmissive += uGlow * (0.35 + rim * 1.6 + s.glow * 1.2) * (0.85 + 0.15 * sin(uTime * 2.0 + vSeed * 4.0));
    gEmissive += uGlow * sb.g * 2.5;
    rough = 0.12;
  } else if (uMode == 5) {
    vec3 vd = normalize(vViewPosition);
    float rim = pow(1.0 - abs(dot(normalize(vNormal), -vd)), 3.0);
    alb = uTint * 0.35;
    gEmissive += vec3(0.6, 0.9, 1.0) * rim * 0.8;
    rough = 0.05;
  } else if (uMode == 6) {
    alb *= 0.85 + var * 0.3;
    vec3 vd = normalize(vViewPosition);
    float rim = pow(1.0 - abs(dot(normalize(vNormal), -vd)), 3.0);
    gEmissive += uGlow * (0.4 + rim);
    rough = 0.75;
  } else if (uMode == 7) {
    float rune = smoothstep(0.6, 0.85, s.glow + vnoise3(vTexPos * 4.0) * 0.4);
    gEmissive += uGlow * rune * 2.2 * (0.6 + 0.4 * sin(uTime * 3.0 + vSeed * 5.0));
  } else if (uMode == 8) {
    alb = uTint * (0.6 + s.height * 0.5);
    rough = 0.7;
  }`,
};

export class Things extends SurfaceMeshes {
  private terrainPoints: Uint8Array;

  constructor(scene: Scene, private level: Scenery, theme: Theme, textures: TextureSet, shared: AtlasUniforms) {
    super(scene, shared, name => {
      const spec = model(name, theme);
      const layer = textures.index.get(spec.layer ?? name) ?? textures.index.get('Stone') ?? 0;
      return { ...spec, layer };
    }, effects);
    this.terrainPoints = new Uint8Array(level.pointCount + 1);
    for (const c of level.columns) {
      if (!c) continue;
      if (c.capPoint >= 0) this.terrainPoints[c.capPoint] = 1;
      if (c.basePoint >= 0) this.terrainPoints[c.basePoint] = 1;
    }
    for (const l of level.liquids) this.terrainPoints[l.point] = 1;
  }

  private kindName(source: Picture, point: number): string | null {
    const mat = source.material(point);
    const hint = point < this.level.pointCount ? this.level.hints.get(point) : undefined;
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
    this.sync(source, source.alpha, p => this.kindName(source, p), p => !!this.terrainPoints[p]);
  }
}
