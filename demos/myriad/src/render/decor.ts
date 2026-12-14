// 装饰：不进模拟的云、浮石、火山口，以及空岛与星巅脚下的云海。
import {
  Color, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Quaternion,
  type Scene, Vector2, Vector3, Euler,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { scenery } from './shapes';
import type { Theme } from './themes';
import type { Decor } from '../contracts';
import type { Scenery } from '../picture';
import { field, type Clock } from './field';
import { disposeOwned, geometry } from '@ningine/renderer-three';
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

  constructor(scene: Scene, level: Scenery, theme: Theme, clock: Clock) {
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
    for (const v of this.vents) for (const mesh of Object.values(geometry.assembleMeshes(scenery.vent))) {
      mesh.position.add(new Vector3(v.x, v.y, v.z));
      scene.add(mesh);
      this.extra.push(mesh);
    }
    if (theme.cloudSea) {
      let minY = 0;
      for (const c of level.columns) if (c) minY = Math.min(minY, c.bottom);
      const center = new Vector2(level.width / 2, level.depth / 2);
      const material = field('CLOUD', clock, {
        uCenter: { value: center }, uColor: { value: new Color(theme.cloudSea) }, uShade: { value: new Color(theme.backdrop[1]) },
      });
      this.sea = new Mesh(new PlaneGeometry(320, 320), material);
      this.sea.rotation.x = -Math.PI / 2;
      this.sea.position.set(center.x, minY - 6, center.y);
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
  }

  dispose(): void { disposeOwned(this.clouds, this.rocks, this.sea, ...this.extra); }
}
