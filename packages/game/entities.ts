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

export interface Entity<D extends EntityDefinition> extends EntityPlan<D> {
  readonly game: Game;
  readonly instance: PrefabInstance;
  readonly point: number;
  readonly spawn: SimEvent;
}

/** 每个实例独占一组回调。update 只在实战调用，sync 可从物理结果恢复派生状态。 */
export interface Behavior {
  update?(tick: number): void;
  sync?(tick: number, rule: boolean): void;
  replay?(tick: number): void;
  split?(event: SimEvent): void;
  removed?(event: SimEvent): void;
  dispose?(): void;
}

export interface Component<C, D extends EntityDefinition, S> {
  /** 按声明顺序执行，依赖须在本组件之前出现。 */
  requires?: readonly string[];
  validate?(plan: EntityPlan<D>): void;
  mount(context: C, entity: Entity<D>, state: S): Behavior;
}

export interface Controller<C, D extends EntityDefinition, S> extends Omit<Component<C, D, S>, 'mount'> {
  /** 控制器接管常规更新，可在选定的阶段调用 run 执行组合行为。 */
  mount(context: C, entity: Entity<D>, state: S, run: () => void): Behavior;
}

export interface Registry<C, D extends EntityDefinition, S> {
  components: Record<string, Component<C, D, S>>;
  controllers?: Record<string, Controller<C, D, S>>;
  validate?(plan: EntityPlan<D>): void;
}

export interface EntityBinding<C, D extends EntityDefinition, S> {
  /** 默认读取命令的 label。返回 undefined 忽略其他系统的物体。 */
  identify?(event: SimEvent): string | undefined;
  create(context: C, entity: Entity<D>): S;
  active?(context: C): boolean;
}

export interface EntityInstances<S> extends ReadonlyMap<number, S> {
  /** 用原始部位序号关联资源，刚体拆分不影响名称和序号。 */
  part(point: number): { id: string; index: number } | undefined;
}

function release(hooks: Behavior[]): void {
  const failures: unknown[] = [];
  for (const hook of hooks.reverse()) {
    try { hook.dispose?.(); } catch (error) { failures.push(error); }
  }
  if (failures.length) throw new AggregateError(failures, '释放实体行为失败');
}

/** 载入时解析全部名称并校验，每局只为收到的生成回执分配实例。 */
export class EntityCatalog<C, D extends EntityDefinition, S> {
  private readonly plans = new Map<string, {
    plan: EntityPlan<D>; components: Component<C, D, S>[]; controller?: Controller<C, D, S>;
  }>();

  constructor(private readonly project: Project, definitions: Readonly<Record<string, D>>,
    registry: Registry<C, D, S>, extra?: Partial<Registry<C, D, S>>) {
    const available = { ...registry.components, ...extra?.components };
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
        this.plans.set(id, { plan, components, controller });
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
    const states = new Map<number, S>();
    type Entry = { id: string; point: number; points: readonly number[]; hooks: Behavior[]; run(): void };
    const byPart = new Map<number, Entry>(), live = new Set<Entry>();
    const spawn = (event: SimEvent) => {
      const id = binding.identify ? binding.identify(event) : event.label;
      if (id === undefined) return;
      const config = this.plans.get(id);
      if (!config) throw new Error('生成回执引用未知实体 ' + id);
      const { plan } = config;
      let stage = 'prefab';
      const hooks: Behavior[] = [];
      const run = () => {
        for (let i = 0; i < config.components.length; i++) hooks[i]!.update?.(game.view.tick);
      };
      try {
        const instance = game.instance(event, plan.data.prefab);
        const point = instance.part(plan.data.anchor);
        const entity = { ...plan, game, instance, point, spawn: event };
        const state = binding.create(context, entity);
        for (const [index, component] of config.components.entries()) {
          stage = plan.data.components![index]!;
          hooks.push(component.mount(context, entity, state));
        }
        stage = plan.data.controller ?? 'controller';
        const controller = config.controller?.mount(context, entity, state, run);
        if (controller) hooks.push(controller);
        const entry = { id, point, points: event.points!, hooks, run: controller ? () => controller.update?.(game.view.tick) : run };
        live.add(entry);
        states.set(point, state);
        for (const p of entry.points) byPart.set(p, entry);
      } catch (cause) {
        try { release(hooks); } catch (error) { cause = new AggregateError([cause, error], '回滚失败'); }
        throw new Error(`装配实体 ${id} / ${stage} 失败：${String(cause)}`, { cause });
      }
    };
    game.use({
      before() {
        if (!binding.active || binding.active(context)) for (const entry of live) entry.run();
      },
      event(e) {
        if (e.kind === OBJECT_SPAWNED) return spawn(e);
        if (e.kind !== POINT_REMOVED && e.kind !== OBJECT_SPLIT) return;
        const entry = byPart.get(e.point);
        if (!entry) return;
        if (e.kind === OBJECT_SPLIT) {
          for (const hook of entry.hooks) hook.split?.(e);
          return;
        }
        byPart.delete(e.point);
        const ended = e.point === entry.point;
        if (ended) {
          live.delete(entry);
          states.delete(e.point);
          for (const p of entry.points) byPart.delete(p);
        }
        try { for (const hook of entry.hooks) hook.removed?.(e); }
        finally { if (ended) release(entry.hooks); }
      },
      after(tick, rule) {
        for (const entry of live) for (const hook of entry.hooks) hook.sync?.(tick, rule);
      },
      replay(tick) {
        if (!binding.active || binding.active(context)) {
          for (const entry of live) for (const hook of entry.hooks) hook.replay?.(tick);
        }
      },
      dispose() {
        const hooks = Array.from(live).flatMap(entry => entry.hooks);
        live.clear();
        states.clear();
        byPart.clear();
        release(hooks);
      },
    });
    return Object.assign(states, {
      part(point: number) {
        const entry = byPart.get(point);
        return entry && { id: entry.id, index: entry.points.indexOf(point) };
      },
    });
  }
}
