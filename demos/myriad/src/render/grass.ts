// 草丛：长在可燃地表上的实例化草簇。随风摇摆；着火时发光收缩，烧焦变黑变矮，结霜发白。
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, InstancedBufferAttribute, InstancedMesh, Matrix4,
  MeshStandardMaterial, Quaternion, type Scene, type Texture, Vector3,
} from 'three';
import type { BuiltLevel } from '../levels/types';
import { NOISE } from './glsl';
import { STATE_GLSL } from './state';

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
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('aTip', new BufferAttribute(new Float32Array(h), 1));
  return g;
}

export class Grass {
  mesh?: InstancedMesh;

  constructor(level: BuiltLevel, scene: Scene, shared: { uState: { value: Texture }; uTime: { value: number } }, colors: { a: string; b: string }, density: number, pointMat: string[]) {
    const items: { x: number; y: number; z: number; point: number; s: number; r: number }[] = [];
    let seed = 1;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (const c of level.columns) {
      if (!c || !c.cap || c.capPoint < 0) continue;
      if (c.cap !== 'Grass' && c.cap !== 'DryGrass' && c.cap !== 'Moss') continue;
      void pointMat;
      const n = Math.round(density * (c.cap === 'Moss' ? 0.6 : 1) * (0.6 + rnd() * 0.8));
      for (let i = 0; i < n; i++) {
        items.push({ x: c.x + 0.08 + rnd() * 0.84, y: c.top, z: c.z + 0.08 + rnd() * 0.84, point: c.capPoint, s: 0.7 + rnd() * 0.7, r: rnd() * Math.PI * 2 });
      }
    }
    if (!items.length) return;
    const g = tuftGeometry();
    const pts = new InstancedBufferAttribute(new Float32Array(items.map(i => i.point)), 1);
    const capOf = new Map<number, string>();
    for (const c of level.columns) if (c && c.cap) capOf.set(c.capPoint, c.cap);
    const dry = new InstancedBufferAttribute(new Float32Array(items.map(i => {
      const cap = capOf.get(i.point);
      return cap === 'DryGrass' ? 1 : cap === 'Moss' ? 2 : 0;
    })), 1);
    g.setAttribute('aPoint', pts);
    g.setAttribute('aDry', dry);
    const u = {
      ...shared,
      uA: { value: new Color(colors.a) }, uB: { value: new Color(colors.b) },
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
          ${STATE_GLSL}`)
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
          ${STATE_GLSL}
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
    const mesh = new InstancedMesh(g, m, items.length);
    const mat = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 1, 0);
    items.forEach((it, i) => {
      q.setFromAxisAngle(up, it.r);
      mat.compose(new Vector3(it.x, it.y, it.z), q, new Vector3(it.s, it.s * (0.8 + (i % 5) * 0.1), it.s));
      mesh.setMatrixAt(i, mat);
    });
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
    (this.mesh.material as MeshStandardMaterial).dispose();
  }
}
