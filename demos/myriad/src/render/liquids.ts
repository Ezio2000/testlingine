// 液面：水（深浅、岸边泡沫、结冰、带电）、熔岩（流动的壳与裂缝、凝固）、薄冰（融化后消失）。
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, ShaderMaterial, UniformsLib, UniformsUtils,
  type Scene, type Texture, Vector3,
} from 'three';
import type { Theme } from '../levels/themes';
import type { BuiltLevel, LiquidTile } from '../levels/types';
import { NOISE } from './glsl';
import { STATE_GLSL } from './state';

const VERT = /* glsl */ `
  attribute float aPoint; attribute float aShore; attribute float aDepth;
  varying vec3 vW; varying float vPoint; varying float vShore; varying float vDepth;
  #include <fog_pars_vertex>
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz; vPoint = aPoint; vShore = aShore; vDepth = aDepth;
    vec4 mvPosition = viewMatrix * w;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const COMMON = /* glsl */ `
  uniform float uTime; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uSky; uniform vec3 uHorizon;
  varying vec3 vW; varying float vPoint; varying float vShore; varying float vDepth;
  ${NOISE}
  ${STATE_GLSL}
  #include <common>
  #include <fog_pars_fragment>
  vec3 waveNormal(vec2 p, float t, float amp) {
    float e = 0.08;
    float h0 = fbm3(vec3(p * 1.3, t * 0.35)) + fbm3(vec3(p * 3.1 + 7.0, t * 0.6)) * 0.5;
    float hx = fbm3(vec3((p + vec2(e, 0.0)) * 1.3, t * 0.35)) + fbm3(vec3((p + vec2(e, 0.0)) * 3.1 + 7.0, t * 0.6)) * 0.5;
    float hz = fbm3(vec3((p + vec2(0.0, e)) * 1.3, t * 0.35)) + fbm3(vec3((p + vec2(0.0, e)) * 3.1 + 7.0, t * 0.6)) * 0.5;
    return normalize(vec3((h0 - hx) * amp, 1.0, (h0 - hz) * amp));
  }
  vec3 shade(vec3 base, vec3 n, float rough, float specK, out float fres) {
    vec3 v = normalize(cameraPosition - vW);
    fres = 0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    vec3 refl = mix(uHorizon, uSky, clamp(reflect(-v, n).y * 1.5, 0.0, 1.0));
    vec3 h = normalize(uSunDir + v);
    float spec = pow(max(dot(n, h), 0.0), mix(420.0, 40.0, rough)) * specK;
    float diff = max(dot(n, uSunDir), 0.0) * 0.35 + 0.65;
    return base * diff + refl * fres * 0.45 + uSunColor * spec * 0.9;
  }`;

const WATER_FRAG = /* glsl */ `
  uniform vec3 uShallow; uniform vec3 uDeep; uniform vec3 uFoam;
  ${COMMON}
  void main() {
    vec4 sa, sb; readState(vPoint, sa, sb);
    float frozen = sb.r;
    vec3 n = waveNormal(vW.xz, uTime, 0.55 * (1.0 - frozen));
    float depthK = smoothstep(0.1, 1.4, vDepth);
    vec3 base = mix(uShallow, uDeep, depthK);
    // 岸边泡沫
    float foamN = fbm3(vec3(vW.xz * 2.4, uTime * 0.5));
    float foam = smoothstep(0.35, 0.95, vShore) * smoothstep(0.42, 0.7, foamN + 0.25 * sin(uTime * 1.6 + vShore * 9.0));
    base = mix(base, uFoam, foam * 0.75);
    float fres;
    vec3 col = shade(base, n, 0.08, 1.0, fres);
    float alpha = mix(0.62, 0.9, depthK) + fres * 0.2 + foam * 0.3;
    // 结冰：不透明的冰面与裂纹
    if (frozen > 0.01) {
      float crack = 1.0 - smoothstep(0.0, 0.05, abs(fbm3(vec3(vW.xz * 1.7, 3.0)) - 0.5));
      vec3 ice = mix(vec3(0.62, 0.82, 0.92), vec3(0.95, 0.99, 1.0), fbm3(vec3(vW.xz * 4.0, 1.0)));
      ice = mix(ice, vec3(1.0), crack * 0.6);
      float f2; vec3 ic = shade(ice, normalize(vec3(0.0, 1.0, 0.0) + n * 0.05), 0.15, 0.6, f2);
      col = mix(col, ic, frozen);
      alpha = mix(alpha, 0.96, frozen);
    }
    // 带电：亮蓝色的焦散闪烁
    float charge = sb.g;
    if (charge > 0.01) {
      float arcs = pow(1.0 - abs(fbm3(vec3(vW.xz * 3.5, uTime * 6.0)) - 0.5) * 2.0, 18.0);
      col += vec3(0.55, 0.85, 1.0) * charge * (0.6 + arcs * 4.0);
    }
    // 爆炸余热：水面泛白冒汽
    col = mix(col, vec3(0.92, 0.95, 0.97), sa.r * 0.3);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
    #include <fog_fragment>
  }`;

const LAVA_FRAG = /* glsl */ `
  ${COMMON}
  void main() {
    vec4 sa, sb; readState(vPoint, sa, sb);
    float heat = smoothstep(0.35, 0.9, sa.r);
    vec2 p = vW.xz * 0.9 + vec2(uTime * 0.05, uTime * 0.03);
    float cells = fbm3(vec3(p * 2.0, uTime * 0.12));
    float crack = 1.0 - smoothstep(0.0, 0.12, abs(cells - 0.5));
    float pulse = 0.75 + 0.25 * sin(uTime * 1.7 + vW.x * 0.9 + vW.z * 1.3);
    vec3 crust = vec3(0.05, 0.03, 0.025) + vec3(0.06, 0.03, 0.02) * fbm3(vec3(vW.xz * 6.0, 0.0));
    vec3 hot = mix(vec3(1.0, 0.25, 0.02), vec3(1.0, 0.78, 0.25), crack);
    float molten = heat * clamp(crack * 1.4 + (1.0 - cells) * 0.5, 0.0, 1.0);
    vec3 n = waveNormal(vW.xz * 0.6, uTime * 0.3, 0.25);
    float fres;
    vec3 col = shade(crust, n, 0.9, 0.2, fres);
    col += hot * molten * 1.7 * pulse;
    col += vec3(1.0, 0.3, 0.05) * heat * 0.12;
    gl_FragColor = vec4(col, 1.0);
    #include <fog_fragment>
  }`;

const ICE_FRAG = /* glsl */ `
  ${COMMON}
  void main() {
    vec4 sa, sb; readState(vPoint, sa, sb);
    if (sb.a < 0.5) discard;
    float melt = clamp(sa.a, 0.0, 1.0);
    float cr = 1.0 - smoothstep(0.0, 0.035, abs(fbm3(vec3(vW.xz * 1.3, 5.0)) - 0.5));
    float cr2 = 1.0 - smoothstep(0.0, 0.02, abs(fbm3(vec3(vW.xz * 3.7, 9.0)) - 0.5));
    float dust = smoothstep(0.45, 0.75, fbm3(vec3(vW.xz * 1.1, 2.0)));
    vec3 ice = mix(vec3(0.16, 0.42, 0.58), vec3(0.55, 0.8, 0.9), fbm3(vec3(vW.xz * 2.5, 1.0)) * 0.8);
    ice = mix(ice, vec3(0.92, 0.97, 1.0), max(cr * 0.75, cr2 * 0.4));
    ice = mix(ice, vec3(0.9, 0.95, 1.0), dust * 0.35);
    ice = mix(ice, vec3(0.3, 0.5, 0.62), melt * 0.5);
    float fres;
    vec3 col = shade(ice, vec3(0.0, 1.0, 0.0), 0.12, 0.7, fres);
    col += vec3(1.0, 0.4, 0.1) * sa.g * 1.5;
    gl_FragColor = vec4(col, 0.9 - melt * 0.25);
    #include <fog_fragment>
  }`;

export class Liquids {
  readonly meshes: Mesh[] = [];
  private uniforms: Record<string, { value: unknown }>;

  constructor(level: BuiltLevel, theme: Theme, scene: Scene, state: { value: Texture }, time: { value: number }, sunDir: Vector3) {
    const fog = UniformsUtils.clone(UniformsLib.fog);
    this.uniforms = {
      ...fog,
      uState: state, uTime: time,
      uSunDir: { value: sunDir.clone().normalize() }, uSunColor: { value: new Color(theme.sun.color).multiplyScalar(theme.sun.intensity / 3) },
      uSky: { value: new Color(theme.sky[0]) }, uHorizon: { value: new Color(theme.sky[1]).multiplyScalar(0.8) },
      uShallow: { value: new Color(theme.water.shallow) }, uDeep: { value: new Color(theme.water.deep) }, uFoam: { value: new Color(theme.water.foam) },
    };
    const W = level.width;
    const liquidAt = new Map<number, LiquidTile>();
    for (const l of level.liquids) liquidAt.set(l.z * W + l.x, l);
    const land = (x: number, z: number) => !!level.columns[z * W + x] && x >= 0 && z >= 0 && x < W && z < level.depth;
    const groups: Record<string, LiquidTile[]> = { water: [], lava: [], ice: [] };
    for (const l of level.liquids) groups[l.kind === 'lava' ? 'lava' : l.kind === 'ice' ? 'ice' : 'water']!.push(l);
    const build = (tiles: LiquidTile[], yOff: (l: LiquidTile) => number) => {
      const pos: number[] = [], pt: number[] = [], shore: number[] = [], depth: number[] = [];
      for (const l of tiles) {
        const y = l.level + yOff(l);
        // 四个角各自是否靠岸
        const corner = (cx: number, cz: number) => {
          let s = 0;
          for (const [dx, dz] of [[cx - 1, cz - 1], [cx, cz - 1], [cx - 1, cz], [cx, cz]]) {
            const x = l.x + dx!, z = l.z + dz!;
            if (land(x, z)) s = 1;
          }
          return s;
        };
        const v = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([dx, dz]) => ({ x: l.x + dx!, z: l.z + dz!, s: corner(dx!, dz!) }));
        for (const k of [0, 3, 2, 0, 2, 1]) {
          const c = v[k]!;
          pos.push(c.x, y, c.z); pt.push(l.point); shore.push(c.s); depth.push(l.level - l.bed);
        }
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('aPoint', new BufferAttribute(new Float32Array(pt), 1));
      g.setAttribute('aShore', new BufferAttribute(new Float32Array(shore), 1));
      g.setAttribute('aDepth', new BufferAttribute(new Float32Array(depth), 1));
      g.computeBoundingSphere();
      return g;
    };
    const add = (tiles: LiquidTile[], frag: string, transparent: boolean, yOff: (l: LiquidTile) => number, order = 0) => {
      if (!tiles.length) return;
      const m = new ShaderMaterial({
        uniforms: this.uniforms, vertexShader: VERT, fragmentShader: frag, transparent, fog: true,
        depthWrite: !transparent, side: DoubleSide,
      });
      const mesh = new Mesh(build(tiles, yOff), m);
      mesh.renderOrder = order;
      mesh.receiveShadow = false;
      scene.add(mesh);
      this.meshes.push(mesh);
    };
    add(groups.water!, WATER_FRAG, true, () => -0.02, 2);
    add(groups.lava!, LAVA_FRAG, false, () => -0.02);
    // 冰下的冷水
    add(groups.ice!.map(l => ({ ...l, level: l.level - 0.22, bed: l.level - 3 })), WATER_FRAG, true, () => 0, 1);
    add(groups.ice!, ICE_FRAG, true, () => 0.002, 3);
  }

  dispose(): void {
    for (const m of this.meshes) { m.removeFromParent(); m.geometry.dispose(); (m.material as ShaderMaterial).dispose(); }
  }
}
