import { OBJECT_SPAWNED, OBJECT_SPLIT, POINT_REMOVED, type SimEvent } from '@ningine/core';
import { instantiatePrefab } from '@ningine/compiler/runtime';
import type { Game, PrefabInstance, PrefabOptions, Project } from './index';

export interface EntityDefinition {
  prefab: string;
  anchor: string;
  overrides?: Record<string, number>;
  components?: readonly string[];
  controller?: string;
}

export interface EntityPlan<D extends EntityDefinition> {
  readonly id: string;
  readonly data: D;
  readonly project: Project;
  readonly anchor: number;
  readonly root: ReturnType<Project['points']>[number];
  /** 读取已应用实体覆盖的部位属性，省略部位时取锚点。 */
  initialValue(attribute: string, part?: string): number | null;
  /** 以预制体为基础，先应用实体变体，再应用本次生成的覆盖。 */
  instantiate(options?: PrefabOptions): ReturnType<Project['instantiate']>;
}

/** 每种数据只声明一次。行按局、按锚点隔离，同一实体的多个行为可声明同一列。 */
export class ComponentData<T> {
  constructor(readonly create: (entity: Entity<EntityDefinition>, spawn: SimEvent) => T) {}
}

export interface Entity<D extends EntityDefinition> {
  readonly game: Game;
  readonly plan: EntityPlan<D>;
  readonly point: number;
  readonly instance: PrefabInstance;
  get<T>(key: ComponentData<T>): T;
}

type Step<C, D extends EntityDefinition, S> = (context: C, entity: Entity<D>, state: S, tick: number) => void;

interface Lifecycle<C, D extends EntityDefinition, S> {
  requires?: readonly string[];
  columns?: readonly ComponentData<unknown>[];
  validate?(plan: EntityPlan<D>): void;
  init?(context: C, entity: Entity<D>, state: S, spawn: SimEvent): void;
  sync?(context: C, entity: Entity<D>, state: S, tick: number, rule: boolean): void;
  replay?: Step<C, D, S>;
  split?(context: C, entity: Entity<D>, state: S, event: SimEvent): void;
  removed?(context: C, entity: Entity<D>, state: S, event: SimEvent): void;
  dispose?(context: C, entity: Entity<D>, state: S): void;
}

/** 函数属于定义。实例只持有数据，长期状态应声明在 columns 中。 */
export interface Component<C, D extends EntityDefinition, S> extends Lifecycle<C, D, S> {
  update?: Step<C, D, S>;
}

export interface Controller<C, D extends EntityDefinition, S> extends Lifecycle<C, D, S> {
  /** 返回 true 时继续执行本步的组件组合。其余阶段始终按声明顺序分发。 */
  update(context: C, entity: Entity<D>, state: S, tick: number): boolean | void;
}

export interface Registry<C, D extends EntityDefinition, S> {
  /** 目录中每个实体都需要的基础数据。 */
  columns?: readonly ComponentData<unknown>[];
  components: Record<string, Component<C, D, S>>;
  controllers?: Record<string, Controller<C, D, S>>;
  validate?(plan: EntityPlan<D>): void;
}

export interface EntityBinding<C, D extends EntityDefinition, S> {
  /** 默认读取命令的 label。返回 undefined 忽略其他系统的物体。 */
  identify?(event: SimEvent): string | undefined;
  create(context: C, entity: Entity<D>, spawn: SimEvent): S;
  active?(context: C): boolean;
}

type Part = { id: string; index: number };
export interface EntityInstances<S> extends ReadonlyMap<number, S> {
  part(point: number): Part | undefined;
}

// 调度表在定义载入时生成。热路径只遍历当前阶段实际需要执行的函数。
function compile<C, D extends EntityDefinition, S>(plan: EntityPlan<D>,
  common: readonly ComponentData<unknown>[], components: Component<C, D, S>[], controller?: Controller<C, D, S>) {
  const systems = controller ? [...components, controller] : components;
  const columns = new Set(common);
  for (const system of systems) for (const key of system.columns ?? []) columns.add(key);
  return {
    plan, columns: [...columns], systems, controller,
    update: components.flatMap(c => c.update ?? []),
    sync: systems.flatMap(c => c.sync ?? []),
    replay: systems.flatMap(c => c.replay ?? []),
    split: systems.flatMap(c => c.split ?? []),
    removed: systems.flatMap(c => c.removed ?? []),
  };
}
type Program<C, D extends EntityDefinition, S> = ReturnType<typeof compile<C, D, S>>;
const attach = Symbol('attach');

/** 载入时解析全部名称并校验，每局只为收到的生成回执分配实例。 */
export class EntityCatalog<C, D extends EntityDefinition, S> {
  private readonly plans = new Map<string, Program<C, D, S>>();

  constructor(private readonly project: Project, definitions: Readonly<Record<string, D>>,
    registry: Registry<C, D, S>, extra?: Partial<Registry<C, D, S>>) {
    const available = { ...registry.components, ...extra?.components };
    const common = [...(registry.columns ?? []), ...(extra?.columns ?? [])];
    const controllers = { ...registry.controllers, ...extra?.controllers };
    for (const [id, data] of Object.entries(definitions)) {
      let stage = 'prefab';
      try {
        const { prefab, anchor, overrides } = data;
        const index = project.part(prefab, anchor);
        const variant = overrides && {
          definitions: project.definitions,
          prefabs: { [prefab]: { parts: project.parts(prefab), ...project.instantiate(prefab, { overrides }) } },
        };
        const points = variant?.prefabs[prefab]?.points ?? project.points(prefab);
        const plan: EntityPlan<D> = {
          id, data, project, anchor: index, root: points[index]!,
          initialValue(attribute, part) {
            const point = points[part === undefined ? index : project.part(prefab, part)]!;
            return (point.initial ?? project.binding(point.material)).values[project.attributeId(attribute)] ?? null;
          },
          instantiate: options => variant ? instantiatePrefab(variant, prefab, options) : project.instantiate(prefab, options),
        };
        stage = 'definition';
        registry.validate?.(plan);
        extra?.validate?.(plan);
        const seen = new Set<string>();
        function resolve<T extends Pick<Component<C, D, S>, 'requires' | 'validate'>>(name: string, table?: Record<string, T>): T {
          stage = name;
          if (!table || !Object.hasOwn(table, name)) throw new Error('未注册组件或控制器');
          const item = table[name]!;
          if ('mount' in item) throw new Error('请把 mount 迁移为共享方法和 columns');
          for (const dep of item.requires ?? []) if (!seen.has(dep)) throw new Error('缺少前置组件 ' + dep);
          item.validate?.(plan);
          return item;
        }
        const components = (data.components ?? []).map(name => {
          stage = name;
          if (seen.has(name)) throw new Error('重复组件');
          const item = resolve(name, available);
          seen.add(name);
          return item;
        });
        const controller = data.controller === undefined ? undefined : resolve(data.controller, controllers);
        if (controller && typeof controller.update !== 'function') throw new Error('控制器缺少 update');
        this.plans.set(id, compile(plan, common, components, controller));
      } catch (cause) {
        throw new Error(`实体 ${id} / ${stage}：${String(cause)}`, { cause });
      }
    }
  }

  get(id: string): EntityPlan<D> {
    const result = this.plans.get(id);
    if (!result) throw new Error('未知实体 ' + id);
    return result.plan;
  }

  /** 以锚点为键。拆分时各部位按实时归属查询，锚点死亡或销毁游戏时自动释放。 */
  attach(game: Game, context: C, binding: EntityBinding<C, D, S>): EntityInstances<S> {
    if (game.defs !== this.project) throw new Error('实体目录与游戏使用了不同项目');
    return game.entities[attach](context, binding, this.plans);
  }
}

class Row<C, D extends EntityDefinition, S> implements Entity<D> {
  readonly instance: PrefabInstance;
  readonly point: number;
  readonly plan: EntityPlan<D>;

  constructor(readonly game: Game, readonly owner: object, readonly program: Program<C, D, S>, event: SimEvent) {
    this.plan = program.plan;
    this.instance = game.instance(event, this.plan.data.prefab);
    this.point = this.instance.part(this.plan.data.anchor);
  }

  get<T>(key: ComponentData<T>): T {
    const column = this.game.entities.column(key);
    if (!column.has(this.point)) throw new Error('实体未分配该组件数据 ' + this.plan.id);
    return column.get(this.point)!;
  }
}

/** 每局独占部位归属和类型列。各目录的状态表同时就是稳定的调度序列。 */
export class EntityWorld {
  private readonly parts = new Map<number, Entity<EntityDefinition> & { owner: object }>();
  private readonly columns = new Map<ComponentData<unknown>, Map<number, unknown>>();

  constructor(private readonly game: Game) {}

  column<T>(key: ComponentData<T>): ReadonlyMap<number, T> { return this.storage(key); }

  private storage<T>(key: ComponentData<T>): Map<number, T> {
    let values = this.columns.get(key);
    if (!values) this.columns.set(key, values = new Map());
    return values as Map<number, T>;
  }

  part(point: number): Part | undefined {
    const row = this.parts.get(point);
    return row && { id: row.plan.id, index: row.instance.points.indexOf(point) };
  }

  [attach]<C, D extends EntityDefinition, S>(context: C, binding: EntityBinding<C, D, S>,
    plans: ReadonlyMap<string, Program<C, D, S>>): EntityInstances<S> {
    const world = this, { game, parts, columns } = world;
    const states = new Map<number, S>();
    type Entry = Row<C, D, S>;
    // owner 是目录本次挂载的唯一标识。多个目录消费同一事件流，只有归属方派发。
    function find(point: number): Entry | undefined {
      const row = parts.get(point);
      return row?.owner === states ? row as Entry : undefined;
    }
    function detach(row: Entry) {
      states.delete(row.point);
      for (const p of row.instance.points) if (parts.get(p) === row) parts.delete(p);
    }
    function release(row: Entry, state: S, count: number, errors: unknown[]) {
      const { point, program } = row;
      for (let i = count - 1; i >= 0; i--) {
        try { program.systems[i]!.dispose?.(context, row, state); } catch (error) { errors.push(error); }
      }
      for (const key of program.columns) columns.get(key)?.delete(point);
    }
    function spawn(event: SimEvent) {
      const id = binding.identify ? binding.identify(event) : event.label;
      if (id === undefined) return;
      const program = plans.get(id);
      if (!program) throw new Error('生成回执引用未知实体 ' + id);
      const row = new Row(game, states, program, event);
      const { point, instance } = row;
      for (const p of instance.points) if (parts.has(p)) throw new Error('部位重复绑定 ' + p);
      let stage = 'columns', count = 0, state!: S;
      try {
        for (const key of program.columns) {
          world.storage(key).set(point, key.create(row, event));
        }
        stage = 'create';
        state = binding.create(context, row, event);
        for (const system of program.systems) {
          stage = program.plan.data.components?.[count] ?? program.plan.data.controller!;
          system.init?.(context, row, state, event);
          count++;
        }
        states.set(point, state);
        for (const p of instance.points) parts.set(p, row);
      } catch (cause) {
        const errors = [cause];
        release(row, state, count, errors);
        throw new Error(`装配实体 ${id} / ${stage} 失败：${String(cause)}`, {
          cause: errors.length > 1 ? new AggregateError(errors) : cause,
        });
      }
    }
    // 没有订阅某阶段的整组实体无需遍历。会发命令的阶段必须保持锚点加入顺序。
    const programs = [...plans.values()];
    game.use({
      before: programs.some(p => p.controller || p.update.length) ? tick => {
        if (binding.active && !binding.active(context)) return;
        for (const [point, state] of states) {
          const row = find(point)!;
          const { controller, update } = row.program;
          if (controller && controller.update(context, row, state, tick) !== true) continue;
          for (const run of update) run(context, row, state, tick);
        }
      } : undefined,
      event(e) {
        if (e.kind === OBJECT_SPAWNED) return spawn(e);
        if (e.kind !== POINT_REMOVED && e.kind !== OBJECT_SPLIT) return;
        const row = find(e.point);
        if (!row) return;
        const { point, program } = row, state = states.get(point)!;
        if (e.kind === OBJECT_SPLIT) {
          for (const split of program.split) split(context, row, state, e);
          return;
        }
        parts.delete(e.point);
        if (e.point !== point) {
          for (const removed of program.removed) removed(context, row, state, e);
          return;
        }
        const errors: unknown[] = [];
        detach(row);
        for (const removed of program.removed) {
          try { removed(context, row, state, e); } catch (error) { errors.push(error); }
        }
        release(row, state, program.systems.length, errors);
        if (errors.length) throw new AggregateError(errors, '移除实体失败');
      },
      after: programs.some(p => p.sync.length) ? (tick, rule) => {
        for (const [point, state] of states) {
          const row = find(point)!;
          for (const sync of row.program.sync) sync(context, row, state, tick, rule);
        }
      } : undefined,
      replay: programs.some(p => p.replay.length) ? tick => {
        if (binding.active && !binding.active(context)) return;
        for (const [point, state] of states) {
          const row = find(point)!;
          for (const replay of row.program.replay) replay(context, row, state, tick);
        }
      } : undefined,
      dispose() {
        const errors: unknown[] = [];
        for (const point of [...states.keys()].reverse()) {
          const row = find(point)!;
          const state = states.get(point)!;
          detach(row);
          release(row, state, row.program.systems.length, errors);
        }
        if (errors.length) throw new AggregateError(errors, '释放实体行为失败');
      },
    });
    return Object.assign(states, { part: (point: number) => find(point) && this.part(point) });
  }
}
