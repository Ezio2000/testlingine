// 装饰：不进模拟的云、浮石、火山口，以及空岛与星巅脚下的云海。
import {
  Color, IcosahedronGeometry, Mesh, MeshStandardMaterial, PlaneGeometry, Matrix4, Quaternion, Euler,
  type Scene, Vector2, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { scenery } from './shapes';
import type { Theme } from './themes';
import type { Scenery } from '../picture';
import { field, type Clock } from './field';
import { disposeOwned, geometry, InstanceLayer } from '@ningine/renderer-three';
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
  private layers: { batch: InstanceLayer; items: Scenery['decor'] }[] = [];
  private extra: Mesh[] = [];
  private sea?: Mesh;
  private transform = { position: new Vector3(), rotation: new Euler(), scale: new Vector3(), matrix: new Matrix4(), q: new Quaternion() };
  readonly vents;

  constructor(scene: Scene, level: Scenery, theme: Theme, clock: Clock) {
    this.vents = level.decor.filter(d => d.kind === 'vent');
    for (const kind of ['cloud','rock']) {
      const items = level.decor.filter(d => d.kind === kind);
      if (!items.length) continue;
      const cloud = kind === 'cloud';
      const base = new Color(theme.cloudSea ?? '#ffffff').lerp(new Color('#ffffff'), theme.night ? 0.35 : 0);
      const material = new MeshStandardMaterial(cloud
        ? { color: base, roughness: 1, emissive: base, emissiveIntensity: theme.night ? 0.55 : 0.35, transparent: true, opacity: 0.78, depthWrite: false }
        : { color: new Color(theme.slab).lerp(new Color('#ffffff'), 0.25), roughness: 0.9, flatShading: true });
      const batch = new InstanceLayer(scene, cloud ? cloudGeometry() : boulder(17, 1, 0.6), material, items.length);
      batch.castShadow = !cloud;
      this.layers.push({ batch, items });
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

  update(time: number): void {
    const { position, rotation, scale, matrix, q } = this.transform;
    for (const { batch, items } of this.layers) {
      items.forEach(({ kind, x, y, z, scale: size = 1, rot = 0 }, i) => {
        if (kind === 'cloud') {
          position.set(x + Math.sin(time * 0.05 + i) * 2, y + Math.sin(time * 0.3 + i) * 0.2, z + time * 0.15 % 20);
          rotation.set(0, rot + i, 0);
          scale.setScalar(size);
        } else {
          position.set(x, y + Math.sin(time * 0.6 + i) * 0.3, z);
          rotation.set(time * 0.1 + i, time * 0.13 + i * 2, 0);
          scale.set(size, size * 0.8, size);
        }
        batch.put(matrix.compose(position, q.setFromEuler(rotation), scale));
      });
      batch.finish();
    }
  }

  dispose(): void { disposeOwned(this.sea, ...this.extra, ...this.layers.map(l => l.batch)); }
}
