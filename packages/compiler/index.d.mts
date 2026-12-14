import type { CompiledProject } from '@ningine/core';

export function readProject(directory: string): Record<string, string>;
export function compileProject(files: Readonly<Record<string, string>>): CompiledProject;
export * from './runtime.mjs';
export function generateTypes(project: CompiledProject): string;

export interface CompiledEntity {
  id: string;
  kind: string;
  order?: number;
  logic: Record<string, unknown> & { prefab: string; anchor: string; overrides?: Record<string, number>; components?: string[]; controller?: string };
  appearance?: string | Record<string, unknown>;
  feedback?: Record<string, unknown>;
}

export function compileContent(files: Readonly<Record<string, string>>): {
  project: CompiledProject;
  entities: CompiledEntity[];
  resources: Record<string, Record<string, unknown>>;
  inspect(id: string): {
    id: string;
    parents: string[];
    order?: number;
    definition: Record<string, unknown>;
    origins: Record<string, string>;
    prefab?: Record<string, unknown>;
  };
  resourceSource(group: string, key: string): string | undefined;
};
