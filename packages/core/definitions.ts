// 编译器和模拟内核的边界。只含可 JSON 往返的数据，所有引用已解析成下标。
import type { ObjectDesc, SceneData } from './sceneTypes';

export interface Attribute {
  name: string;
  default: number | null;
  min?: number;
  max?: number;
}

export interface Binding {
  values: readonly (number | null)[];
  tags: readonly number[];
}

export type Operand = number | { self: number } | { target: number }
  | { op: '+' | '-' | '*' | '/' | 'neg' | 'min' | 'max' | 'clamp'
      | 'sin' | 'cos' | 'tan' | 'atan2' | 'exp' | 'log' | 'pow'; args: Operand[] };
export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { tag: number; exists: boolean }
  | { attribute: number; exists: boolean }
  | { attribute: number; op: '<' | '<=' | '==' | '!=' | '>' | '>='; value: Operand };

export interface Modification {
  type: 'ModifyAttribute';
  attribute: number;
  operation: 'Add' | 'Multiply' | 'AtLeast' | 'AtMost';
  stacking: 'Once' | 'PerSource' | 'Min' | 'Max';
  value: Operand;
}

export type Effect =
  | Modification
  | { type: 'RemovePoint' }
  | { type: 'AddTag' | 'RemoveTag'; tag: number }
  | { type: 'SetAttribute' | 'AddAttribute' | 'SubtractAttribute'; attribute: number; value: Operand; perSecond: boolean };

export type Trigger =
  | { type: 'OnSpawn' | 'OnRemove' | 'OnSplit' | 'OnCollisionEnter' | 'OnCollisionExit' }
  | { type: 'OnTagAdded' | 'OnTagRemoved'; tag: number }
  | { type: 'OnAttributeChanged'; attribute: number }
  | { type: 'OnAttributeCrossed'; attribute: number; threshold: number; direction: 'Up' | 'Down' }
  | { type: 'OnModifierApplied'; modifier: string }
  | { type: 'OnEnterRadius' | 'OnExitRadius'; radius: number }
  | { type: 'OnTimer'; delaySteps: number; repeatSteps?: number };

export interface Modifier {
  /** 缺省为 OnTick。 */
  trigger?: Trigger;
  name: string;
  target: 'Self' | 'Other' | 'Connected' | { radius: number };
  requirements: Condition[];
  targetRequirements: Condition[];
  effects: Effect[];
}

export interface Definitions {
  attributes: readonly Attribute[];
  tags: readonly string[];
  materials: readonly (Binding & { name: string })[];
  modifiers: readonly Modifier[];
}

export interface CompiledProject {
  version: 2;
  definitions: Definitions;
  prefabs: Record<string, ObjectDesc & { readonly parts: Readonly<Record<string, number>> }>;
  scenes: SceneData[];
  presentation: {
    colors: string[];
    styles: { condition: Condition; color: string }[];
  };
}
