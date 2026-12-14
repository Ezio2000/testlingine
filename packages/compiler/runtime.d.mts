import type { Attribute, Binding, CompiledProject, Definitions, ObjectDesc, PointDesc, Quat, Vec3 } from '@ningine/core';

export function checkedValue(def: Attribute, value: number): number;
export function overrideBinding(definitions: Definitions, base: Binding, attributes?: Record<string, number>, addTags?: readonly string[]): Binding;
export function instantiatePrefab(project: Pick<CompiledProject, 'definitions' | 'prefabs'>, name: string, options?: {
  position?: Vec3;
  rotation?: Quat;
  overrides?: Record<string, number>;
  perPoint?: (point: PointDesc, index: number) => { attributes?: Record<string, number>; addTags?: readonly string[] };
}): ObjectDesc;
