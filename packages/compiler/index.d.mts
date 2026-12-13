import type { CompiledProject } from '@ningine/core';

export function readProject(directory: string): Record<string, string>;
export function compileProject(files: Readonly<Record<string, string>>): CompiledProject;
export * from './runtime.mjs';
export function generateTypes(project: CompiledProject): string;
