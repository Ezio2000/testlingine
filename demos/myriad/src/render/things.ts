// 非地形部位点的实例化绘制。外观由材料（与关卡给出的提示）决定，状态从状态纹理读取。
import {
  BufferGeometry, Color, DoubleSide, FrontSide, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion,
  type Scene, type Texture, Vector3,
} from 'three';
import type { ShapeDesc, SimView } from '@ningine/core';
import type { Theme } from '../levels/themes';
import type { BuiltLevel } from '../levels/types';
import { NOISE, TRIPLANAR } from './glsl';
import * as S from './shapes';
import { STATE_GLSL } from './state';
import type { TextureSet } from './texgen';

export interface SharedUniforms {
  uAlbedo: { value: Texture };
  uNormal: { value: Texture };
  uState: { value: Texture };
  uTime: { value: number };
}

/** 外观模式：0 普通 1 木桶 2 线圈 3 炽热 4 晶体 5 水球 6 树叶 7 符文石 8 翅膀 */
interface KindSpec {
  geometry: () => BufferGeometry;
  layer: string;
  shape: 'box' | 'sphere';
  tint?: string;
  metal?: number;
  mode?: number;
  glow?: string;
  texScale?: number;
  extra?: [number, number, number];
  shadow?: boolean;
  double?: boolean;
}

const geoCache = new Map<string, BufferGeometry>();
function geo(key: string, make: () => BufferGeometry): () => BufferGeometry {
  return () => { let g = geoCache.get(key); if (!g) { g = make(); geoCache.set(key, g); } return g; };
}

function specs(theme: Theme): Record<string, KindSpec> {
  const style = theme.foliage.style;
  return {
    boulder: { geometry: geo('boulder', () => S.boulder(3)), layer: 'Granite', shape: 'sphere', texScale: 0.9, extra: [1.04, 1.04, 1.04] },
    runestone: { geometry: geo('rune', () => S.boulder(9, 2, 0.55)), layer: 'Granite', shape: 'sphere', mode: 7, glow: '#ffb24a', extra: [1.08, 1.08, 1.08] },
    titanstone: { geometry: geo('titan', () => S.boulder(21, 2, 0.6)), layer: 'Granite', shape: 'sphere', mode: 7, glow: '#9a7aff', tint: '#5a5478', extra: [1.08, 1.08, 1.08] },
    meteor: { geometry: geo('meteor', () => S.boulder(5, 3, 0.5)), layer: 'Lava', shape: 'sphere', mode: 3, glow: '#ff6a1a', texScale: 0.7 },
    ember: { geometry: geo('ember', () => S.boulder(7, 2, 0.4)), layer: 'Lava', shape: 'sphere', mode: 3, glow: '#ff8a2a', texScale: 1.6 },
    flame: { geometry: geo('sphere2', () => S.sphere(2)), layer: 'Lava', shape: 'sphere', mode: 3, glow: '#ffb04a', shadow: false },
    frost: { geometry: geo('frost', () => S.crystals(4, 6)), layer: 'ThinIce', shape: 'box', mode: 4, glow: '#7ee6ff', tint: '#c8f2ff', extra: [1.3, 1.08, 1.3] },
    levistone: { geometry: geo('levi', () => S.crystals(8, 4)), layer: 'ThinIce', shape: 'box', mode: 4, glow: '#5fd8ff', tint: '#a8e8ff', extra: [1.4, 1.1, 1.4] },
    crystal: { geometry: geo('crys', () => S.crystals(12, 5)), layer: 'Crystal', shape: 'box', mode: 4, glow: '#d68cff', tint: '#e8c4ff', extra: [1.5, 1.05, 1.5] },
    frame: { geometry: geo('rbox', () => S.roundedBox(0.08)), layer: 'Metal', shape: 'box', metal: 0.85, texScale: 1.2 },
    coil: { geometry: geo('coil', () => S.coil()), layer: 'Metal', shape: 'sphere', metal: 0.9, mode: 2, glow: '#7fd4ff', tint: '#e8a36a' },
    keg: { geometry: geo('barrel', () => S.barrel()), layer: 'Plank', shape: 'box', mode: 1, tint: '#d04a2a', extra: [1.0, 1.0, 1.0] },
    // 关卡里的火药桶是本色木桶；玩家的火药桶是醒目的红色
    barrel: { geometry: geo('barrel', () => S.barrel()), layer: 'Plank', shape: 'box', mode: 1, tint: '#9a6a44' },
    spore: { geometry: geo('spore', () => S.crown('mushroom', 5)), layer: 'Leaves', shape: 'sphere', mode: 6, glow: '#ff6ad8', tint: '#ff8ae0', extra: [1.1, 1.0, 1.1] },
    crate: { geometry: geo('rbox', () => S.roundedBox(0.08)), layer: 'Crate', shape: 'box', texScale: 1.0 },
    masonry: { geometry: geo('rbox6', () => S.roundedBox(0.06)), layer: 'Masonry', shape: 'box', texScale: 0.9 },
    orb: { geometry: geo('sphere3', () => S.sphere(3)), layer: 'ThinIce', shape: 'sphere', mode: 5, tint: '#5ec8ff', shadow: false },
    bramble: { geometry: geo('bramble', () => S.bramble(3)), layer: 'Leaves', shape: 'sphere', mode: 6, tint: '#4a7a30', extra: [1.15, 1.0, 1.15] },
    crown: { geometry: geo('crown-' + style, () => S.crown(style, 1)), layer: 'Leaves', shape: 'sphere', mode: style === 'crystal' ? 4 : 6,
      glow: style === 'crystal' || style === 'mushroom' ? theme.foliage.b : undefined, tint: style === 'crystal' ? theme.foliage.b : undefined,
      extra: style === 'pine' ? [1.0, 1.25, 1.0] : [1.25, 1.1, 1.25] },
    pinecrown: { geometry: geo('crown-pine', () => S.crown('pine', 1)), layer: 'Leaves', shape: 'sphere', mode: 6, extra: [1.05, 1.3, 1.05] },
    trunk: { geometry: geo('trunk', () => S.trunk()), layer: 'Trunk', shape: 'box', texScale: 1.4, extra: [0.85, 1.0, 0.85] },
    root: { geometry: geo('trunk', () => S.trunk()), layer: 'Root', shape: 'box', extra: [0.55, 1.6, 0.55] },
    bamboo: { geometry: geo('cyl', () => S.cylinder(8)), layer: 'Bamboo', shape: 'box', texScale: 1.6 },
    lantern: { geometry: geo('lantern', () => S.lantern()), layer: 'Stone', shape: 'box', extra: [1.6, 1.0, 1.6] },
    wing: { geometry: geo('wing', () => S.wing()), layer: 'Leaves', shape: 'box', mode: 8, tint: '#7a4a8a', double: true, shadow: true },
    plank: { geometry: geo('rbox3', () => S.roundedBox(0.03, 1)), layer: 'Plank', shape: 'box', texScale: 1.0 },
    pot: { geometry: geo('pot', () => S.pot()), layer: 'Clay', shape: 'box', texScale: 1.3 },
    basin: { geometry: geo('basin', () => S.basin()), layer: 'Stone', shape: 'box', texScale: 1.1 },
    horn: { geometry: geo('horn', () => S.horn()), layer: 'Metal', shape: 'box', metal: 0.75, tint: '#e8b080', texScale: 1.4 },
    beacon: { geometry: geo('beacon', () => S.crystals(17, 6)), layer: 'Beacon', shape: 'box', mode: 4, glow: '#ffc860', tint: '#ffe6a8', extra: [1.5, 1.05, 1.5] },
    // 塔基用深色石材，和关卡里的浅色房子区分开
    tower: { geometry: geo('rbox8', () => S.roundedBox(0.08)), layer: 'Masonry', shape: 'box', tint: '#7a8494', texScale: 0.8 },
    crossbow: { geometry: geo('crossbow', () => S.crossbow()), layer: 'Plank', shape: 'box', tint: '#e0b888', texScale: 1.6 },
    mortar: { geometry: geo('mortar', () => S.mortarBarrel()), layer: 'Metal', shape: 'box', metal: 0.75, tint: '#c88a4a', texScale: 1.2 },
    tank: { geometry: geo('tank', () => S.tank()), layer: 'Metal', shape: 'box', metal: 0.7, tint: '#d8683a', texScale: 1.2 },
    bolt: { geometry: geo('bolt', () => S.bolt()), layer: 'Plank', shape: 'box', tint: '#f0d8a8', shadow: false },
    shell: { geometry: geo('sphere2', () => S.sphere(2)), layer: 'Metal', shape: 'sphere', metal: 0.6, tint: '#3a3a42' },
    pad: { geometry: geo('pad', () => S.pad()), layer: 'Metal', shape: 'box', metal: 0.55, tint: '#f2b830', texScale: 1.4 },
    lodestone: { geometry: geo('lode', () => S.crystals(29, 4)), layer: 'Granite', shape: 'box', mode: 4, glow: '#b070ff', tint: '#5a3a8a', extra: [1.5, 1.05, 1.5] },
  };
}

const material = (shared: SharedUniforms, spec: KindSpec, layer: number) => {
  const u = {
    ...shared,
    uLayer: { value: layer },
    uTint: { value: new Color(spec.tint ?? '#ffffff') },
    uGlow: { value: new Color(spec.glow ?? '#000000') },
    uMode: { value: spec.mode ?? 0 },
    uTexScale: { value: spec.texScale ?? 0.9 },
  };
  const m = new MeshStandardMaterial({ roughness: 1, metalness: spec.metal ?? 0, side: spec.double ? DoubleSide : FrontSide });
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
        if (uMode == 6) {
          float sway = sin(uTime * 1.7 + aSeed * 6.0 + position.x * 1.5) * 0.035 + sin(uTime * 3.1 + aSeed * 3.0) * 0.015;
          transformed.x += sway * (position.y + 1.0);
          transformed.z += sway * 0.7 * (position.y + 1.0);
        }
        if (uMode == 8) {
          float flap = sin(uTime * 9.0 + aSeed * 5.0) * 0.6;
          float k = clamp(position.x + 0.5, 0.0, 1.0);
          transformed.y += sin(flap) * k * 0.9;
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        precision highp sampler2DArray;
        uniform sampler2DArray uAlbedo; uniform sampler2DArray uNormal;
        uniform float uTime, uLayer, uTexScale; uniform vec3 uTint, uGlow; uniform int uMode;
        varying vec3 vTexPos; varying vec3 vTexN; varying vec3 vR0; varying vec3 vR1; varying vec3 vR2;
        varying float vPoint; varying float vSeed; varying vec3 vLocal;
        ${NOISE}
        ${TRIPLANAR}
        ${STATE_GLSL}
        vec3 gEmissive; float gRough; vec3 gN;`)
      .replace('#include <map_fragment>', `
        Surf s = triplanar(uAlbedo, uNormal, uLayer, vTexPos, normalize(vTexN), uTexScale, 4.0);
        vec3 alb = s.albedo * uTint;
        float rough = s.rough;
        vec3 tn = s.n;
        gEmissive = vec3(0.0);
        vec4 sa, sb; readState(vPoint, sa, sb);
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
          float alive = 1.0 - sa.b;
          gEmissive += uGlow * rune * 2.2 * (0.6 + 0.4 * sin(uTime * 3.0 + vSeed * 5.0));
        } else if (uMode == 8) {
          alb = uTint * (0.6 + s.height * 0.5);
          rough = 0.7;
        }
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

class Batch {
  mesh: InstancedMesh;
  points: InstancedBufferAttribute;
  seeds: InstancedBufferAttribute;
  count = 0;
  constructor(private scene: Scene, private geometry: BufferGeometry, private material: MeshStandardMaterial, private shadow: boolean, private capacity = 32) {
    this.points = new InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.seeds = new InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.mesh = this.make();
  }
  private make(): InstancedMesh {
    const g = this.geometry.clone();
    g.setAttribute('aPoint', this.points);
    g.setAttribute('aSeed', this.seeds);
    const m = new InstancedMesh(g, this.material, this.capacity);
    m.frustumCulled = false;
    m.castShadow = this.shadow;
    m.receiveShadow = true;
    m.count = 0;
    this.scene.add(m);
    return m;
  }
  add(matrix: Matrix4, point: number, seed: number): void {
    if (this.count >= this.capacity) {
      const cap = this.capacity * 2;
      const old = this.mesh;
      const p = new InstancedBufferAttribute(new Float32Array(cap), 1); p.array.set(this.points.array as Float32Array);
      const s = new InstancedBufferAttribute(new Float32Array(cap), 1); s.array.set(this.seeds.array as Float32Array);
      this.points = p; this.seeds = s; this.capacity = cap;
      this.mesh = this.make();
      (this.mesh.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array as Float32Array);
      this.scene.remove(old); old.geometry.dispose(); old.dispose();
    }
    matrix.toArray(this.mesh.instanceMatrix.array, this.count * 16);
    (this.points.array as Float32Array)[this.count] = point;
    (this.seeds.array as Float32Array)[this.count] = seed;
    this.count++;
  }
  finish(): void {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.points.needsUpdate = true;
    this.seeds.needsUpdate = true;
    this.count = 0;
  }
  dispose(): void { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.dispose(); this.material.dispose(); }
}

export class Things {
  private kinds = new Map<string, Batch>();
  private specs: Record<string, KindSpec>;
  private kindOf: (Batch | null | undefined)[] = [];
  private localOf: (Matrix4 | undefined)[] = [];
  private terrainPoints: Uint8Array;
  private m = new Matrix4();
  private o = new Matrix4();
  private q = new Quaternion();
  private q2 = new Quaternion();
  private v = new Vector3();
  private s = new Vector3();
  private local = new Float32Array(7);
  /** 由其他模块绘制的点（敌人核心、心核） */
  skip = new Set<string>();
  /** 会转向目标的部位：点 → 朝向（绕竖轴），只用于画面 */
  readonly aim = new Map<number, number>();
  private aimQ = new Quaternion();
  private aimUp = new Vector3(0, 1, 0);
  private aimS = new Vector3();
  private aimP = [0, 0, 0];

  constructor(private scene: Scene, private level: BuiltLevel, theme: Theme, private textures: TextureSet, private shared: SharedUniforms, private pointMat: string[]) {
    this.specs = specs(theme);
    this.terrainPoints = new Uint8Array(level.pointCount + 1);
    for (const c of level.columns) {
      if (!c) continue;
      if (c.capPoint >= 0) this.terrainPoints[c.capPoint] = 1;
      if (c.basePoint >= 0) this.terrainPoints[c.basePoint] = 1;
    }
    for (const l of level.liquids) this.terrainPoints[l.point] = 1;
  }

  private kindName(point: number, shape: ShapeDesc): string | null {
    const mat = this.pointMat[point] ?? '';
    if (this.skip.has(mat)) return null;
    const hint = point < this.level.pointCount ? this.level.hints.get(point) : undefined;
    switch (mat) {
      case 'Granite': case 'Millstone': return 'boulder';
      case 'FirePot': return 'pot';
      case 'Spring': return 'basin';
      case 'SpringWater': return 'orb';
      case 'FanBase': return 'masonry';
      case 'FanHorn': return 'horn';
      case 'Beacon': return 'beacon';
      case 'TowerStone': return 'tower';
      case 'Crossbow': return 'crossbow';
      case 'MortarBarrel': return 'mortar';
      case 'FlamerTank': return 'tank';
      case 'Bolt': return 'bolt';
      case 'Shell': return 'shell';
      case 'PadPlate': return 'pad';
      case 'Lodestone': return 'lodestone';
      case 'GolemStone': return 'runestone';
      case 'TitanStone': return 'titanstone';
      case 'MeteorRock': return 'meteor';
      case 'Ember': return 'ember';
      case 'Flame': return 'flame';
      case 'FrostCore': return 'frost';
      case 'Levistone': return 'levistone';
      case 'Crystal': return 'crystal';
      case 'TeslaFrame': return 'frame';
      case 'TeslaCoil': return shape.kind === 'sphere' && shape.radius < 0.1 ? null : 'coil';
      case 'PowderKeg': return 'keg';
      case 'Barrel': return 'barrel';
      case 'SporePod': return 'spore';
      case 'Crate': return 'crate';
      case 'Masonry': return 'masonry';
      case 'WaterOrb': return 'orb';
      case 'Bramble': return 'bramble';
      case 'Leaves': return hint === 'pine' ? 'pinecrown' : 'crown';
      case 'Trunk': return 'trunk';
      case 'Root': return 'root';
      case 'Bamboo': return 'bamboo';
      case 'WyvernWing': return 'wing';
      case 'Plank': case 'Beam': return 'plank:' + mat;
      case 'Pedestal': case 'HeartStone': return null;
      case 'Stone': return hint === 'lantern' ? 'lantern' : 'block:Stone';
      default: return 'block:' + mat;
    }
  }

  private batch(name: string): Batch {
    let b = this.kinds.get(name);
    if (b) return b;
    const [base, mat] = name.split(':') as [string, string | undefined];
    const spec = base === 'block'
      ? { geometry: geo('rbox5', () => S.roundedBox(0.05)), layer: mat!, shape: 'box' as const, metal: mat === 'Metal' ? 0.8 : 0, texScale: 0.6 }
      : base === 'plank' ? { ...this.specs.plank!, layer: mat! } : this.specs[base]!;
    const idx = this.textures.index;
    const layer = idx.get(spec.layer) ?? idx.get('Stone') ?? 0;
    b = new Batch(this.scene, spec.geometry(), material(this.shared, spec, layer), spec.shadow !== false);
    (b as unknown as { spec: KindSpec }).spec = spec;
    this.kinds.set(name, b);
    return b;
  }

  update(view: SimView, prev: Float32Array, alpha: number): void {
    const t = view.transforms;
    const first = this.level.objectCount === 0 ? 0 : 0;
    for (let o = first; o < view.objectCount; o++) {
      if (!view.objectAlive(o)) continue;
      const pts = view.objectPoints(o);
      if (!pts.length) continue;
      const p0 = pts[0]!;
      if (p0 < this.terrainPoints.length && this.terrainPoints[p0]) continue;
      // 插值
      const i = o * 7;
      const valid = i + 6 < prev.length && (prev[i + 3] !== 0 || prev[i + 4] !== 0 || prev[i + 5] !== 0 || prev[i + 6] !== 0);
      const a = valid ? alpha : 1;
      this.v.set(
        valid ? prev[i]! + (t[i]! - prev[i]!) * a : t[i]!,
        valid ? prev[i + 1]! + (t[i + 1]! - prev[i + 1]!) * a : t[i + 1]!,
        valid ? prev[i + 2]! + (t[i + 2]! - prev[i + 2]!) * a : t[i + 2]!,
      );
      this.q.set(t[i + 3]!, t[i + 4]!, t[i + 5]!, t[i + 6]!);
      if (valid && a < 1) { this.q2.set(prev[i + 3]!, prev[i + 4]!, prev[i + 5]!, prev[i + 6]!); this.q2.slerp(this.q, a); this.q.copy(this.q2); }
      this.o.compose(this.v, this.q, this.s.set(1, 1, 1));
      for (const p of pts) {
        let batch = this.kindOf[p];
        if (batch === undefined) {
          const name = this.kindName(p, view.pointShape(p));
          batch = name ? this.batch(name) : null;
          this.kindOf[p] = batch;
        }
        if (!batch) continue;
        let L = this.localOf[p];
        if (!L) {
          const shape = view.pointShape(p);
          view.pointLocalTransform(p, this.local);
          const spec = (batch as unknown as { spec: KindSpec }).spec;
          const e = spec.extra ?? [1, 1, 1];
          const sc = shape.kind === 'box' ? [shape.hx * 2, shape.hy * 2, shape.hz * 2] : [shape.radius, shape.radius, shape.radius];
          L = new Matrix4().compose(
            new Vector3(this.local[0], this.local[1], this.local[2]),
            new Quaternion(this.local[3], this.local[4], this.local[5], this.local[6]),
            new Vector3(sc[0]! * e[0], sc[1]! * e[1], sc[2]! * e[2]),
          );
          this.localOf[p] = L;
        }
        const yaw = this.aim.get(p);
        if (yaw !== undefined) {
          // 炮塔类：位置照旧，朝向换成瞄准方向
          view.pointPosition(p, this.aimP);
          this.aimS.setFromMatrixScale(L);
          this.m.compose(this.v.set(this.aimP[0]!, this.aimP[1]!, this.aimP[2]!), this.aimQ.setFromAxisAngle(this.aimUp, yaw), this.aimS);
          batch.add(this.m, p, (p * 0.6180339) % 1);
          continue;
        }
        this.m.multiplyMatrices(this.o, L);
        batch.add(this.m, p, (p * 0.6180339) % 1);
      }
    }
    for (const b of this.kinds.values()) b.finish();
  }

  /** 换成另一局的点表：各点的外观缓存作废，批次与材质沿用 */
  rebind(pointMat: string[]): void {
    this.pointMat = pointMat;
    this.kindOf = [];
    this.localOf = [];
    this.aim.clear();
  }

  dispose(): void {
    for (const b of this.kinds.values()) b.dispose();
    this.kinds.clear();
  }
}
