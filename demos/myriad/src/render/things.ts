// 非地形部位点的实例化绘制。外观由材料（与关卡给出的提示）决定，状态从状态纹理读取。
import type { BufferGeometry, Scene } from 'three';
import type { Session } from '../game/session';
import type { Theme } from '../levels/themes';
import type { BuiltLevel } from '../levels/types';
import { crown as treeCrown } from '@ningine/presets/geometry';
import type { TextureSet } from '@ningine/renderer-three';
import { SurfaceMeshes, type SurfaceModel, type AtlasUniforms } from '@ningine/presets/materials';
import * as S from './shapes';

/** 外观模式：0 普通 1 木桶 2 线圈 3 炽热 4 晶体 5 水球 6 树叶 7 符文石 8 翅膀 */
type KindSpec = Omit<SurfaceModel, 'layer'> & { layer: string };

const geoCache = new Map<string, BufferGeometry>();
function geo(key: string, make: () => BufferGeometry): () => BufferGeometry {
  return () => { let g = geoCache.get(key); if (!g) { g = make(); geoCache.set(key, g); } return g; };
}

function specs(theme: Theme): Record<string, KindSpec> {
  const style = theme.foliage.style;
  const crown = style === 'sakura' ? 'blossom' : style === 'autumn' ? 'round' : style;
  const plank = geo('rbox3', () => S.roundedBox(0.03, 1));
  return {
    Granite: { geometry: geo('boulder', () => S.boulder(3)), layer: 'Granite', texScale: 0.9, extra: [1.04, 1.04, 1.04] },
    GolemStone: { geometry: geo('rune', () => S.boulder(9, 2, 0.55)), layer: 'Granite', mode: 7, glow: '#ffb24a', extra: [1.08, 1.08, 1.08] },
    TitanStone: { geometry: geo('titan', () => S.boulder(21, 2, 0.6)), layer: 'Granite', mode: 7, glow: '#9a7aff', tint: '#5a5478', extra: [1.08, 1.08, 1.08] },
    MeteorRock: { geometry: geo('meteor', () => S.boulder(5, 3, 0.5)), layer: 'Lava', mode: 3, glow: '#ff6a1a', texScale: 0.7 },
    Ember: { geometry: geo('ember', () => S.boulder(7, 2, 0.4)), layer: 'Lava', mode: 3, glow: '#ff8a2a', texScale: 1.6 },
    Flame: { geometry: geo('sphere2', () => S.sphere(2)), layer: 'Lava', mode: 3, glow: '#ffb04a', shadow: false },
    FrostCore: { geometry: geo('frost', () => S.crystals(4, 6)), layer: 'ThinIce', mode: 4, glow: '#7ee6ff', tint: '#c8f2ff', extra: [1.3, 1.08, 1.3] },
    Levistone: { geometry: geo('levi', () => S.crystals(8, 4)), layer: 'ThinIce', mode: 4, glow: '#5fd8ff', tint: '#a8e8ff', extra: [1.4, 1.1, 1.4] },
    Crystal: { geometry: geo('crys', () => S.crystals(12, 5)), layer: 'Crystal', mode: 4, glow: '#d68cff', tint: '#e8c4ff', extra: [1.5, 1.05, 1.5] },
    TeslaFrame: { geometry: geo('rbox', () => S.roundedBox(0.08)), layer: 'Metal', metal: 0.85, texScale: 1.2 },
    TeslaCoil: { geometry: geo('coil', S.coil), layer: 'Metal', metal: 0.9, mode: 2, glow: '#7fd4ff', tint: '#e8a36a' },
    PowderKeg: { geometry: geo('barrel', S.barrel), layer: 'Plank', mode: 1, tint: '#d04a2a', extra: [1.0, 1.0, 1.0] },
    // 关卡里的火药桶是本色木桶；玩家的火药桶是醒目的红色
    Barrel: { geometry: geo('barrel', S.barrel), layer: 'Plank', mode: 1, tint: '#9a6a44' },
    SporePod: { geometry: geo('spore', () => treeCrown('mushroom', 5)), layer: 'Leaves', mode: 6, glow: '#ff6ad8', tint: '#ff8ae0', extra: [1.1, 1.0, 1.1] },
    Crate: { geometry: geo('rbox', () => S.roundedBox(0.08)), layer: 'Crate', texScale: 1.0 },
    Masonry: { geometry: geo('rbox6', () => S.roundedBox(0.06)), layer: 'Masonry', texScale: 0.9 },
    WaterOrb: { geometry: geo('sphere3', () => S.sphere(3)), layer: 'ThinIce', mode: 5, tint: '#5ec8ff', shadow: false },
    Bramble: { geometry: geo('bramble', () => S.bramble(3)), layer: 'Leaves', mode: 6, tint: '#4a7a30', extra: [1.15, 1.0, 1.15] },
    Leaves: { geometry: geo('crown-' + style, () => treeCrown(crown, 1)), layer: 'Leaves', mode: style === 'crystal' ? 4 : 6,
      glow: style === 'crystal' || style === 'mushroom' ? theme.foliage.b : undefined, tint: style === 'crystal' ? theme.foliage.b : undefined,
      extra: style === 'pine' ? [1.0, 1.25, 1.0] : [1.25, 1.1, 1.25] },
    'Leaves:pine': { geometry: geo('crown-pine', () => treeCrown('pine', 1)), layer: 'Leaves', mode: 6, extra: [1.05, 1.3, 1.05] },
    Trunk: { geometry: geo('trunk', S.trunk), layer: 'Trunk', texScale: 1.4, extra: [0.85, 1.0, 0.85] },
    Root: { geometry: geo('trunk', S.trunk), layer: 'Root', extra: [0.55, 1.6, 0.55] },
    Bamboo: { geometry: geo('cyl', () => S.cylinder(8)), layer: 'Bamboo', texScale: 1.6 },
    'Stone:lantern': { geometry: geo('lantern', S.lantern), layer: 'Stone', extra: [1.6, 1.0, 1.6] },
    WyvernWing: { geometry: geo('wing', S.wing), layer: 'Leaves', mode: 8, tint: '#7a4a8a', double: true, shadow: true },
    Plank: { geometry: plank, layer: 'Plank', texScale: 1.0 },
    Beam: { geometry: plank, layer: 'Beam', texScale: 1.0 },
    FirePot: { geometry: geo('pot', S.pot), layer: 'Clay', texScale: 1.3 },
    Spring: { geometry: geo('basin', S.basin), layer: 'Stone', texScale: 1.1 },
    FanHorn: { geometry: geo('horn', S.horn), layer: 'Metal', metal: 0.75, tint: '#e8b080', texScale: 1.4 },
    Beacon: { geometry: geo('beacon', () => S.crystals(17, 6)), layer: 'Beacon', mode: 4, glow: '#ffc860', tint: '#ffe6a8', extra: [1.5, 1.05, 1.5] },
    // 塔基用深色石材，和关卡里的浅色房子区分开
    TowerStone: { geometry: geo('rbox8', () => S.roundedBox(0.08)), layer: 'Masonry', tint: '#7a8494', texScale: 0.8 },
    Crossbow: { geometry: geo('crossbow', S.crossbow), layer: 'Plank', tint: '#e0b888', texScale: 1.6 },
    MortarBarrel: { geometry: geo('mortar', S.mortarBarrel), layer: 'Metal', metal: 0.75, tint: '#c88a4a', texScale: 1.2 },
    FlamerTank: { geometry: geo('tank', S.tank), layer: 'Metal', metal: 0.7, tint: '#d8683a', texScale: 1.2 },
    Bolt: { geometry: geo('bolt', S.bolt), layer: 'Plank', tint: '#f0d8a8', shadow: false },
    Shell: { geometry: geo('sphere2', () => S.sphere(2)), layer: 'Metal', metal: 0.6, tint: '#3a3a42' },
    PadPlate: { geometry: geo('pad', S.pad), layer: 'Metal', metal: 0.55, tint: '#f2b830', texScale: 1.4 },
    Lodestone: { geometry: geo('lode', () => S.crystals(29, 4)), layer: 'Granite', mode: 4, glow: '#b070ff', tint: '#5a3a8a', extra: [1.5, 1.05, 1.5] },
  };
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

  constructor(scene: Scene, private level: BuiltLevel, theme: Theme, textures: TextureSet, shared: AtlasUniforms) {
    const models = specs(theme);
    super(scene, shared, name => {
      const spec = Object.hasOwn(models, name) ? models[name]! : {
        geometry: geo('rbox5', () => S.roundedBox(0.05)), layer: name, metal: name === 'Metal' ? 0.8 : 0, texScale: 0.6,
      };
      const layer = textures.index.get(spec.layer) ?? textures.index.get('Stone') ?? 0;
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

  private kindName(session: Session, point: number): string | null {
    if (session.isFoeCore(point)) return null;
    const mat = session.materialAt(point);
    const hint = point < this.level.pointCount ? this.level.hints.get(point) : undefined;
    switch (mat) {
      case 'Pedestal': case 'HeartStone': return null;
      case 'Millstone': return 'Granite';
      case 'FanBase': return 'Masonry';
      case 'SpringWater': return 'WaterOrb';
      case 'TeslaCoil': {
        const shape = session.view.pointShape(point);
        return shape.kind === 'sphere' && shape.radius < 0.1 ? null : mat;
      }
      case 'Leaves': return hint === 'pine' ? 'Leaves:pine' : mat;
      case 'Stone': return hint === 'lantern' ? 'Stone:lantern' : mat;
      default: return mat;
    }
  }

  update(session: Session): void {
    this.sync(session.driver, session.alpha, p => this.kindName(session, p), p => !!this.terrainPoints[p]);
  }
}
