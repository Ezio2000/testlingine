// 特殊物件在这里组装，地貌和植被使用通用几何体。
// 盒形外观的几何体在 [-0.5, 0.5]³ 内（按盒子尺寸缩放），球形外观的半径为 1（按半径缩放）。
import { BufferGeometry, ConeGeometry, IcosahedronGeometry, Quaternion, Vector3 } from 'three';
import { geometry } from '@ningine/renderer-three';
import { boulder, trunk, crystals, crown } from '@ningine/presets/geometry';
import forms from '../../dist/catalog/display/forms.json';
import kits from '../content/scenery.json';

export type SceneryKits = {
  [K in keyof typeof kits]: geometry.MeshKit<string & keyof typeof kits[K]['materials'], string & keyof typeof kits[K]['parts']>;
};
export const scenery = kits as unknown as SceneryKits;

const { shapeHash, plainGeometry, displace, joinShapes } = geometry;

const generated = { bramble, boulder, trunk, crystals,
  cylinder: geometry.cylinder, roundedBox: geometry.roundedBox, sphere: geometry.sphere,
};
export const symbols = (names: readonly string[]) => names.map((name, i) => `const int ${name.toUpperCase()} = ${i};`).join('\n');
export type Parts = (geometry.Primitive & { copy?: [number, number, number] })[];
export type Form = keyof typeof forms | keyof typeof generated | 'pine' | 'mushroom';

export function make(name: Form, args: number[] = []): BufferGeometry {
  if (name === 'pine' || name === 'mushroom') return crown(name, args[0]!);
  if (Object.hasOwn(generated, name)) return generated[name as keyof typeof generated](args[0]!, args[1], args[2]);
  const parts = forms[name as keyof typeof forms] as unknown as Parts;
  const meshes = parts.flatMap(part => {
    const mesh = geometry.primitive(part);
    return part.copy ? [mesh, mesh.clone().translate(...part.copy)] : [mesh];
  });
  return meshes.length === 1 ? plainGeometry(meshes[0]!) : joinShapes(meshes);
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
