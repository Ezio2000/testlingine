// 分块柱形地形。每个格子可指定表面、侧面和支撑点，负编号表示未绑定。
import { Float32BufferAttribute, Color, Mesh, type MeshStandardMaterial, type Scene } from 'three';
import { columnGeometry, GridMeshes, standardSurface } from '@ningine/renderer-three';
import { ATLAS, type AtlasUniforms } from '../materials/state';

export interface TerrainCell {
  top: number; bottom: number;
  side: number; cap: number;
  capPoint: number; basePoint: number;
  bed?: boolean;
}

export interface TerrainUniforms extends AtlasUniforms {
  uGlow: { value: Color };
  uBed: { value: Color };
}

function terrainMaterial(u: TerrainUniforms): MeshStandardMaterial {
  return standardSurface(u, {
    vertexStage: 'worldpos_vertex',
    varyings: `varying vec3 vWPos, vWNorm; varying vec2 vLayers, vPoint; varying float vAo, vKind;`,
    vertexHeader: `attribute vec2 aLayers, aPoint; attribute float aAo, aKind;`,
    vertex: `
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNorm = normalize(mat3(modelMatrix) * objectNormal);
        vLayers = aLayers; vPoint = aPoint; vAo = aAo; vKind = aKind;`,
    fragmentHeader: `${ATLAS}
      uniform vec3 uBed;`,
    fragment: `
        vec3 wn = normalize(vWNorm);
        vec4 sa, sb;
        bool hasCap = vLayers.x >= 0.0 && vPoint.x >= 0.0;
        if (hasCap) readState(vPoint.x, sa, sb); else { sa = vec4(0.0); sb = vec4(0.0, 0.0, 0.0, 1.0); }
        float capAlive = hasCap ? sb.a : 0.0;
        float depth = vPoint.y - vWPos.y;
        float wob = vnoise3(vWPos * vec3(5.0, 1.0, 5.0)) * 0.12 + vnoise3(vWPos * 13.0) * 0.05;
        float capMix = capAlive * max(smoothstep(0.45, 0.75, wn.y), 1.0 - smoothstep(0.07 + wob, 0.13 + wob, depth));
        Surf side = triplanar(uAlbedo, uNormal, vLayers.y, vWPos, wn, 0.42, 6.0);
        Surf cap = side;
        if (capMix > 0.001) cap = triplanar(uAlbedo, uNormal, vLayers.x, vWPos, wn, 0.5, 6.0);
        vec3 alb = mix(side.albedo, cap.albedo, capMix);
        float rough = mix(side.rough, cap.rough, capMix);
        vec3 tn = normalize(mix(side.n, cap.n, capMix));
        float hgt = mix(side.height, cap.height, capMix);
        float glow = mix(side.glow, cap.glow, capMix);
        // 宏观色彩起伏，打破平铺感
        float macro = vnoise3(vWPos * 0.13) * 0.6 + vnoise3(vWPos * 0.41) * 0.4;
        alb *= 0.82 + 0.36 * macro;
        alb *= mix(0.62, 1.0, hgt) * vAo;
        if (vKind > 0.5 && vKind < 1.5) { alb *= uBed; rough = 0.6; }
        // 状态：焦黑、潮湿、霜冻、燃烧、高温、带电
        float charred = sa.b * capMix;
        float ember = smoothstep(0.66, 0.92, vnoise3(vWPos * 10.0 + vec3(0.0, uTime * 0.6, 0.0)));
        float ash = vnoise3(vWPos * 2.3) * 0.6 + vnoise3(vWPos * 9.0) * 0.4;
        vec3 burnt = mix(vec3(0.03, 0.026, 0.024), vec3(0.16, 0.15, 0.14), smoothstep(0.35, 0.8, ash)) * (0.75 + hgt * 0.5);
        alb = mix(alb, burnt, charred);
        float wet = sa.a * capMix;
        alb *= 1.0 - wet * 0.38;
        rough = mix(rough, 0.18, wet * 0.85);
        float frost = sb.r * capMix;
        alb = mix(alb, vec3(0.82, 0.9, 0.98) * (0.85 + hgt * 0.2), frost * 0.85);
        rough = mix(rough, 0.3, frost);
        float flick = 0.55 + 0.45 * vnoise3(vWPos * 3.0 + vec3(uTime * 2.3, uTime * 3.1, 0.0));
        float firePatch = smoothstep(0.5, 0.92, vnoise3(vWPos * 3.1 + vec3(0.0, uTime * 0.9, uTime * 0.4)));
        gEmissive = vec3(1.0, 0.28, 0.04) * sa.g * capMix * (0.02 + firePatch * 0.4) * flick;
        gEmissive += vec3(1.0, 0.25, 0.04) * smoothstep(0.75, 1.0, sa.r) * 0.6 * (1.0 - capMix * 0.7);
        gEmissive += vec3(1.0, 0.25, 0.04) * charred * ember * smoothstep(0.02, 0.35, sa.r) * 0.7 * (1.0 - frost);
        gEmissive += vec3(0.45, 0.75, 1.0) * sb.g * (0.5 + 0.5 * sin(uTime * 40.0 + vWPos.x * 9.0)) * 1.5;
        gEmissive += uGlow * glow * 1.6;
        gRough = clamp(rough, 0.04, 1.0);
        diffuseColor.rgb = alb;
        gN = tn;`,
  });
}

export class ColumnTerrain extends GridMeshes<TerrainCell> {
  readonly material: MeshStandardMaterial;

  constructor(scene: Scene, width: number, depth: number, cells: readonly (TerrainCell | null)[],
    uniforms: TerrainUniforms, chunkSize = 8, private bevel = 0.07) {
    super(scene, width, depth, cells, chunkSize, c => c.basePoint);
    this.material = terrainMaterial(uniforms);
    this.chunks.flush();
  }

  protected build(cx: number, cz: number): Mesh | undefined {
    const lay: number[] = [], pts: number[] = [], ao: number[] = [], kind: number[] = [];
    const write = (c: TerrainCell, shade: number, k: number) => {
      lay.push(c.cap, c.side);
      pts.push(c.capPoint, c.top);
      ao.push(shade);
      kind.push(k);
    };
    // 遮蔽按初始高度计算，与支撑点的当前存活状态无关。
    const height = (x: number, z: number, top: number) => {
      const n = this.cell(x, z, true);
      return n && n.top > top + 0.2 ? Math.min(1, (n.top - top) / 0.6) : 0;
    };
    const size = this.chunkSize;
    const g = columnGeometry(cx * size, cz * size, size, {
      cell: (x, z) => this.cell(x, z), bevel: this.bevel,
      minStep: this.bevel * 0.6, minSide: 0.005, minOverhang: 0.01,
      top(c, x, z, dx, dz, edge) {
        const n = height(x + dx, z, c.top) + height(x, z + dz, c.top) + height(x + dx, z + dz, c.top);
        write(c, 1 - n * (edge ? 0.2 : 0.14), c.bed ? 1 : 0);
      },
      side(c, neighbor, lower, up) {
        if (lower) write(c, up ? 0.8 : 0.6, 2);
        else write(c, up ? 1 : neighbor ? 0.5 : 0.7, c.bed ? 1 : neighbor ? 0 : 2);
      },
    });
    if (!g) return;
    g.setAttribute('aLayers', new Float32BufferAttribute(lay, 2));
    g.setAttribute('aPoint', new Float32BufferAttribute(pts, 2));
    g.setAttribute('aAo', new Float32BufferAttribute(ao, 1));
    g.setAttribute('aKind', new Float32BufferAttribute(kind, 1));
    const mesh = new Mesh(g, this.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  override dispose(): void {
    super.dispose();
    this.material.dispose();
  }
}

export { FluidLayers, type FluidCell } from './fluids';
