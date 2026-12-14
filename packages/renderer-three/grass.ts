// 草丛：长在可燃地表上的实例化草簇。随风摇摆；着火时发光收缩，烧焦变黑变矮，结霜发白。
import {
  Float32BufferAttribute, BufferGeometry, Color, DoubleSide, InstancedBufferAttribute, InstancedMesh, Matrix4,
  MeshStandardMaterial, Quaternion, type Scene, Vector3,
} from 'three';
import { NOISE } from './glsl';
import { SURFACE_STATE, type SurfaceUniforms } from './surface-state';

function tuftGeometry(): BufferGeometry {
  const pos: number[] = [], nor: number[] = [], h: number[] = [];
  const blades = 7;
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + i * 0.7;
    const r = 0.05 + (i % 3) * 0.04;
    const bx = Math.cos(a) * r, bz = Math.sin(a) * r;
    const lean = 0.12 + (i % 2) * 0.1;
    const tx = bx + Math.cos(a) * lean, tz = bz + Math.sin(a) * lean;
    const height = 0.22 + ((i * 37) % 10) / 10 * 0.16;
    const w = 0.035;
    const px = -Math.sin(a) * w, pz = Math.cos(a) * w;
    // 一片草叶：底宽顶尖
    const verts = [[bx - px, 0, bz - pz, 0], [bx + px, 0, bz + pz, 0], [tx, height, tz, 1]];
    for (const [x, y, z, k] of verts) { pos.push(x!, y!, z!); nor.push(Math.cos(a) * 0.3, 0.9, Math.sin(a) * 0.3); h.push(k!); }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setAttribute('aTip', new Float32BufferAttribute(h, 1));
  return g;
}

export interface GrassPatch {
  x: number; y: number; z: number;
  point: number;
  density: number;
  style?: 'dry' | 'moss';
}

export class GrassField {
  readonly mesh?: InstancedMesh<BufferGeometry, MeshStandardMaterial>;

  constructor(scene: Scene, patches: Iterable<GrassPatch>, shared: SurfaceUniforms, colors: [string, string], seed = 1) {
    const matrices: number[] = [], points: number[] = [], styles: number[] = [];
    const matrix = new Matrix4(), position = new Vector3(), size = new Vector3();
    const q = new Quaternion(), up = new Vector3(0, 1, 0);
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (const c of patches) {
      const count = Math.round(c.density * (0.6 + rnd() * 0.8));
      for (let i = 0; i < count; i++) {
        position.set(c.x + 0.08 + rnd() * 0.84, c.y, c.z + 0.08 + rnd() * 0.84);
        const scale = 0.7 + rnd() * 0.7;
        q.setFromAxisAngle(up, rnd() * Math.PI * 2);
        const height = scale * (0.8 + (points.length % 5) * 0.1);
        matrix.compose(position, q, size.set(scale, height, scale)).toArray(matrices, points.length * 16);
        points.push(c.point);
        styles.push(c.style === 'dry' ? 1 : c.style === 'moss' ? 2 : 0);
      }
    }
    if (!points.length) return;
    const g = tuftGeometry();
    g.setAttribute('aPoint', new InstancedBufferAttribute(new Float32Array(points), 1));
    g.setAttribute('aDry', new InstancedBufferAttribute(new Float32Array(styles), 1));
    const u = {
      uState: shared.uState, uTime: shared.uTime,
      uA: { value: new Color(colors[0]) }, uB: { value: new Color(colors[1]) },
    };
    const m = new MeshStandardMaterial({ roughness: 0.85, side: DoubleSide });
    m.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float aPoint; attribute float aTip; attribute float aDry;
          uniform float uTime;
          varying float vTip; varying float vPoint; varying float vDry; varying vec3 vWorld;
          ${NOISE}
          ${SURFACE_STATE}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec4 sa, sb; readState(aPoint, sa, sb);
          vec3 wp = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float alive = sb.a;
          float burnt = max(sa.b, sa.g * 0.5);
          float k = alive * (1.0 - burnt * 0.75) * (1.0 - sb.r * 0.25);
          transformed.y *= k;
          transformed.xz *= mix(1.0, 0.6, burnt);
          float wind = sin(uTime * 1.9 + wp.x * 0.7 + wp.z * 0.45) * 0.5 + sin(uTime * 3.7 + wp.x * 2.1) * 0.25;
          transformed.x += wind * 0.06 * aTip * k;
          transformed.z += wind * 0.035 * aTip * k;
          vTip = aTip; vPoint = aPoint; vDry = aDry; vWorld = wp;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform vec3 uA, uB; uniform float uTime;
          varying float vTip; varying float vPoint; varying float vDry; varying vec3 vWorld;
          ${NOISE}
          ${SURFACE_STATE}
          vec3 gE;`)
        .replace('#include <map_fragment>', `
          vec4 sa, sb; readState(vPoint, sa, sb);
          float v = vnoise3(vWorld * 0.9);
          vec3 c = mix(uA, uB, clamp(vTip * 0.8 + v * 0.4, 0.0, 1.0));
          if (vDry > 0.5 && vDry < 1.5) c = mix(c, vec3(0.78, 0.66, 0.3), 0.8);
          if (vDry > 1.5) c *= 0.8;
          c = mix(c, vec3(0.03, 0.025, 0.02), sa.b);
          c = mix(c, vec3(0.88, 0.94, 1.0), sb.r * 0.85);
          c *= 1.0 - sa.a * 0.3;
          diffuseColor.rgb = c * (0.55 + 0.45 * vTip);
          gE = vec3(1.0, 0.4, 0.08) * sa.g * vTip * 3.0 * (0.6 + 0.4 * sin(uTime * 13.0 + vWorld.x * 5.0));`)
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gE;');
    };
    const mesh = new InstancedMesh(g, m, points.length);
    mesh.instanceMatrix.array.set(matrices);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    scene.add(mesh);
    this.mesh = mesh;
  }

  dispose(): void {
    if (!this.mesh) return;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
