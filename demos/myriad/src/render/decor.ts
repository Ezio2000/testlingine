// 装饰：不进模拟的云、浮石、火山口，以及空岛与星巅脚下的云海。
import {
  Color, DoubleSide, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Quaternion,
  type Scene, ShaderMaterial, UniformsLib, UniformsUtils, Vector3, ConeGeometry, Euler,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Theme } from './themes';
import type { Decor } from '../contracts';
import type { Scenery } from '../picture';
import { NOISE } from '@ningine/renderer-three';
import { boulder } from '@ningine/presets/geometry';

function cloudGeometry(): IcosahedronGeometry {
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const g = new IcosahedronGeometry(0.5 + (i % 3) * 0.18, 2);
    g.translate((i - 3) * 0.42, Math.sin(i * 1.7) * 0.12 + (i === 3 ? 0.2 : 0), Math.cos(i * 2.3) * 0.25);
    parts.push(g.index ? g.toNonIndexed() : g);
  }
  const m = mergeGeometries(parts);
  m.scale(1, 0.55, 0.7);
  m.computeVertexNormals();
  return m as IcosahedronGeometry;
}

export class DecorView {
  private euler = new Euler();
  private clouds?: InstancedMesh;
  private rocks?: InstancedMesh;
  private cloudItems: Decor[] = [];
  private rockItems: Decor[] = [];
  private sea?: Mesh;
  private m = new Matrix4();
  private q = new Quaternion();
  readonly vents: Decor[] = [];
  private seaMat?: ShaderMaterial;

  constructor(scene: Scene, level: Scenery, theme: Theme) {
    for (const d of level.decor) {
      if (d.kind === 'cloud') this.cloudItems.push(d);
      else if (d.kind === 'rock') this.rockItems.push(d);
      else if (d.kind === 'vent') this.vents.push(d);
    }
    if (this.cloudItems.length) {
      const base = new Color(theme.cloudSea ?? '#ffffff').lerp(new Color('#ffffff'), theme.night ? 0.35 : 0);
      const mat = new MeshStandardMaterial({ color: base, roughness: 1, emissive: base, emissiveIntensity: theme.night ? 0.55 : 0.35, transparent: true, opacity: 0.78, depthWrite: false });
      this.clouds = new InstancedMesh(cloudGeometry(), mat, this.cloudItems.length);
      this.clouds.frustumCulled = false;
      scene.add(this.clouds);
    }
    if (this.rockItems.length) {
      const mat = new MeshStandardMaterial({ color: new Color(theme.slab).lerp(new Color('#ffffff'), 0.25), roughness: 0.9, flatShading: true });
      this.rocks = new InstancedMesh(boulder(17, 1, 0.6), mat, this.rockItems.length);
      this.rocks.frustumCulled = false;
      this.rocks.castShadow = true;
      scene.add(this.rocks);
    }
    for (const v of this.vents) {
      const cone = new Mesh(new ConeGeometry(1.1, 1.3, 10, 1, true), new MeshStandardMaterial({ color: '#1a1412', roughness: 0.9, side: DoubleSide }));
      cone.position.set(v.x, v.y + 0.3, v.z);
      const glow = new Mesh(new IcosahedronGeometry(0.45, 1), new MeshStandardMaterial({ color: '#000000', emissive: new Color('#ff5a12'), emissiveIntensity: 2.2 }));
      glow.position.set(v.x, v.y + 0.85, v.z);
      glow.scale.set(1, 0.4, 1);
      scene.add(cone, glow);
      this.extra.push(cone, glow);
    }
    if (theme.cloudSea) {
      let minY = 0;
      for (const c of level.columns) if (c) minY = Math.min(minY, c.bottom);
      this.seaMat = new ShaderMaterial({
        uniforms: { ...UniformsUtils.clone(UniformsLib.fog), uTime: { value: 0 }, uColor: { value: new Color(theme.cloudSea) }, uShade: { value: new Color(theme.backdrop[1]) } },
        vertexShader: `varying vec3 vW; #include <fog_pars_vertex>
          void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition; #include <fog_vertex> }`.replace(/#include <(\w+)>/g, '\n#include <$1>\n'),
        fragmentShader: `uniform float uTime; uniform vec3 uColor; uniform vec3 uShade; varying vec3 vW;
          ${NOISE}
          #include <common>
          #include <fog_pars_fragment>
          void main() {
            vec2 p = vW.xz * 0.045 + vec2(uTime * 0.008, uTime * 0.005);
            float c = fbm3(vec3(p, uTime * 0.01)) * 0.7 + fbm3(vec3(p * 2.7, uTime * 0.02)) * 0.3;
            float puff = smoothstep(0.35, 0.75, c);
            vec3 col = mix(uShade, uColor, 0.4 + puff * 0.6);
            float r = length(vW.xz - vec2(${(level.width / 2).toFixed(1)}, ${(level.depth / 2).toFixed(1)}));
            gl_FragColor = vec4(col, (0.55 + puff * 0.45) * smoothstep(140.0, 60.0, r));
            #include <fog_fragment>
          }`,
        transparent: true, depthWrite: false, fog: true,
      });
      this.sea = new Mesh(new PlaneGeometry(320, 320), this.seaMat);
      this.sea.rotation.x = -Math.PI / 2;
      this.sea.position.set(level.width / 2, minY - 6, level.depth / 2);
      this.sea.renderOrder = -5;
      scene.add(this.sea);
    }
  }
  private extra: Mesh[] = [];

  update(time: number): void {
    if (this.clouds) {
      this.cloudItems.forEach((d, i) => {
        const s = d.scale ?? 3;
        this.q.setFromAxisAngle(new Vector3(0, 1, 0), (d.rot ?? 0) + i);
        this.m.compose(new Vector3(d.x + Math.sin(time * 0.05 + i) * 2, d.y + Math.sin(time * 0.3 + i) * 0.2, d.z + time * 0.15 % 20), this.q, new Vector3(s, s, s));
        this.clouds!.setMatrixAt(i, this.m);
      });
      this.clouds.instanceMatrix.needsUpdate = true;
    }
    if (this.rocks) {
      this.rockItems.forEach((d, i) => {
        const s = d.scale ?? 1;
        this.q.setFromEuler(this.euler.set(time * 0.1 + i, time * 0.13 + i * 2, 0));
        this.m.compose(new Vector3(d.x, d.y + Math.sin(time * 0.6 + i) * 0.3, d.z), this.q, new Vector3(s, s * 0.8, s));
        this.rocks!.setMatrixAt(i, this.m);
      });
      this.rocks.instanceMatrix.needsUpdate = true;
    }
    if (this.seaMat) this.seaMat.uniforms.uTime!.value = time;
  }

  dispose(): void {
    for (const o of [this.clouds, this.rocks, this.sea, ...this.extra]) {
      if (!o) continue;
      o.removeFromParent();
      o.geometry.dispose();
    }
  }
}
