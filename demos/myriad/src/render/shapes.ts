// 特殊物件在这里组装，地貌和植被使用通用几何体。
// 盒形外观的几何体在 [-0.5, 0.5]³ 内（按盒子尺寸缩放），球形外观的半径为 1（按半径缩放）。
import {
  BufferGeometry, ConeGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, LatheGeometry,
  Quaternion, Vector2, Vector3,
} from 'three';
import { geometry } from '@ningine/renderer-three';
import { boulder, trunk, crystals, crown } from '@ningine/presets/geometry';
import forms from '../../dist/catalog/display/forms.json';
import kits from '../content/scenery.json';

export type SceneryKits = {
  [K in keyof typeof kits]: geometry.MeshKit<string & keyof typeof kits[K]['materials'], string & keyof typeof kits[K]['parts']>;
};
export const scenery = kits as unknown as SceneryKits;

const { shapeHash, plainGeometry, displace, joinShapes } = geometry;

const generated = { barrel, wing, bramble, boulder, trunk, crystals,
  cylinder: geometry.cylinder, roundedBox: geometry.roundedBox, sphere: geometry.sphere,
};
export const symbols = (names: readonly string[]) => names.map((name, i) => `const int ${name.toUpperCase()} = ${i};`).join('\n');
export type Parts = geometry.Primitive[];
export type Form = keyof typeof forms | keyof typeof generated | 'pine' | 'mushroom';

export function make(name: Form, args: number[] = []): BufferGeometry {
  if (name === 'pine' || name === 'mushroom') return crown(name, args[0]!);
  if (Object.hasOwn(generated, name)) return generated[name as keyof typeof generated](args[0]!, args[1], args[2]);
  const parts = forms[name as keyof typeof forms] as unknown as Parts;
  if (parts.length === 1) return plainGeometry(geometry.primitive(parts[0]!));
  const meshes = parts.map(geometry.primitive);
  if (name === 'coil') {
    const loop = parts.at(-1)!;
    meshes.push(meshes.at(-1)!.clone().translate(0, -2 * loop.position![1], 0));
  }
  return joinShapes(meshes);
}

function barrel(): BufferGeometry {
  const pts: Vector2[] = [];
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const y = t - 0.5;
    const r = 0.43 + Math.sin(t * Math.PI) * 0.07;
    pts.push(new Vector2(r, y));
  }
  const body = new LatheGeometry(pts, 18);
  const top = new CylinderGeometry(0.43, 0.43, 0.02, 18);
  top.translate(0, 0.5, 0);
  const bottom = top.clone();
  bottom.translate(0, -1, 0);
  return joinShapes([body, top, bottom]);
}

function bramble(seed: number): BufferGeometry {
  const parts: BufferGeometry[] = [displace(new IcosahedronGeometry(0.85, 2), 0.35, 2.5, seed)];
  const up = new Vector3(0, 1, 0), rotation = new Quaternion();
  for (let i = 0; i < 26; i++) {
    const v = new Vector3(shapeHash(seed + i) - 0.5, shapeHash(seed + i * 3) - 0.3, shapeHash(seed + i * 7) - 0.5).normalize();
    const g = new ConeGeometry(0.06, 0.45, 4, 1);
    g.translate(0, 0.22, 0);
    g.applyQuaternion(rotation.setFromUnitVectors(up, v));
    g.translate(v.x * 0.75, v.y * 0.75, v.z * 0.75);
    parts.push(g);
  }
  return joinShapes(parts);
}

/** 翅膀膜：在 x 方向展开的扇形，带指骨 */
function wing(): BufferGeometry {
  const pos: number[] = [];
  const fingers = 4;
  for (let i = 0; i < fingers; i++) {
    const a0 = -0.5 + (i / fingers), a1 = -0.5 + ((i + 1) / fingers);
    const tip0 = 0.5 - Math.abs(a0) * 0.3, tip1 = 0.5 - Math.abs(a1) * 0.3;
    // 两个三角形组成一片膜：根部在 x=-0.5
    pos.push(-0.5, 0, 0, tip0, 0, a0 * 0.9, tip1 * 0.8, 0, (a0 + a1) * 0.45);
    pos.push(-0.5, 0, 0, tip1 * 0.8, 0, (a0 + a1) * 0.45, tip1, 0, a1 * 0.9);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
