// sim 层对外的导出。上层一律从这里 import，不直接伸手进内部文件。

export { GRAVITY_Y, PHYSICS_DT, PHYSICS_HZ, PHYSICS_STEPS_PER_RULE_STEP, RULE_DT, RULE_HZ } from './constants';

export { initPhysics, physicsVersion, RAPIER_WASM_FILE, TRANSFORM_STRIDE } from './physics';
export type { RayHit, WasmImports, WasmInstantiate } from './physics';

export {
  clearEvents,
  createSim,
  DEFAULT_SPATIAL_CELL_SIZE,
  destroySim,
  enqueueCommand,
  hashState,
  isRuleStepDue,
  loadScene,
  registerRule,
  stepPhysics,
  stepRules,
  stepSim,
  viewOf,
} from './world';
export type { ReadonlyNumbers, Sim, SimOptions, SimView } from './world';

export { enqueueReplayStep, replay } from './replay';
export type { Command, CommandLog, ImpulseCommand, LoggedCommand, RemoveCommand, SetAttributeCommand, SpawnCommand } from './commands';
export { MODIFIER_APPLIED, OBJECT_REMOVED, OBJECT_SPAWNED, OBJECT_SPLIT, POINT_REMOVED } from './events';
export type { SimEvent } from './events';
export type { Rule, RuleContext } from './rules';
export { hashToHex } from './hash';
export type * from './sceneTypes';
export type * from './definitions';
export { SimulationError } from './errors';
export { matches } from './expressions';
export { StrictMath, STRICT_MATH_VERSION } from './strictMath';
export { worldPosition, worldHalfExtents, halfExtents, sceneBounds } from './geometry';
