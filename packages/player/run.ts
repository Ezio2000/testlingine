import { GameClock } from '@ningine/game/clock';
import type { App, Platform, PlayerOptions, Renderer, RendererFactory } from './types';
import type { CompiledProject } from '@ningine/core';
import {
  clearEvents,
  createSim,
  destroySim,
  enqueueCommand,
  initPhysics,
  isRuleStepDue,
  loadScene,
  PHYSICS_DT,
  RAPIER_WASM_FILE,
  hashState, hashToHex, matches,
  stepPhysics,
  stepRules,
  viewOf,
} from '@ningine/core';
import { createPerfStats, formatAndReset, recordFrame, recordPhysicsStep, recordRuleStep } from './perf';

export type * from './types';
export type { CompiledProject } from '@ningine/core';

// 一帧最多补多少个物理步。卡顿之后不追帧，宁可让模拟慢下来。
const MAX_STEPS_PER_FRAME = 5;
const STEP_MS = PHYSICS_DT * 1000;

// 性能面板多久刷新一次
const PERF_REFRESH_MS = 500;

// 点击冲量：沿视线的水平分量推一把，再加一点向上的分量
const CLICK_IMPULSE_FORWARD = 4;
const CLICK_IMPULSE_UP = 4;

function rgb(hex: string) {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
}

export async function run(platform: Platform, project: CompiledProject, options: PlayerOptions = {}): Promise<App> {
  // Rapier 的 wasm 在每个物理步里都会调用全局的 performance.now()（内部计时）。
  // 缺了它，wasm 能加载，但第一步就会抛出看不懂的 "RuntimeError: unreachable"。
  const perf = (globalThis as { performance?: { now?: unknown } }).performance;
  if (typeof perf?.now !== 'function') {
    throw new Error('当前平台没有全局 performance.now()，Rapier 无法运行。请在平台层补上它。');
  }

  await initPhysics((imports) => platform.instantiateWasm(RAPIER_WASM_FILE, imports));

  if (project.version !== 2) throw new Error('无法识别的项目版本');
  const scene = project.scenes.find(s => s.name === options.scene) ?? project.scenes[0];
  if (!scene) throw new Error('项目没有可运行的场景');
  const { name, bounds } = scene;
  const sim = createSim(project.definitions);
  const simView = viewOf(sim);
  const app: App = { scene: name, sim: simView, paused: false, setRenderer, destroy };
  let renderer: Renderer | undefined;
  let cancelFrame: (() => void) | undefined;
  let destroyed = false;
  let generation = 0;

  function detach() {
    generation++;
    const old = renderer;
    renderer = undefined;
    old?.dispose();
  }

  function setRenderer(factory: RendererFactory | null) {
    if (destroyed) throw new Error('播放器已销毁');
    detach();
    if (!factory) return;
    const current = generation;
    const colors = project.presentation.colors.map(rgb);
    const styles = project.presentation.styles.map(s => ({ condition: s.condition, color: rgb(s.color) }));
    renderer = factory({
      sim: simView,
      bounds,
      colorOf(point) {
        for (const style of styles) if (matches(simView, style.condition, point)) return style.color;
        return colors[simView.pointMaterial[point]!]!;
      },
      onPick(pick) {
        // 忽略来自已卸载实例的延迟输入。
        if (current !== generation || !renderer) return;
        enqueueCommand(sim, {
          type: 'impulse',
          object: pick.object,
          ix: pick.direction[0] * CLICK_IMPULSE_FORWARD,
          iy: CLICK_IMPULSE_UP,
          iz: pick.direction[2] * CLICK_IMPULSE_FORWARD,
          px: pick.point[0],
          py: pick.point[1],
          pz: pick.point[2],
        });
      },
    });
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    try {
      cancelFrame?.();
    } finally {
      try {
        detach();
      } finally {
        destroySim(sim);
      }
    }
  }

  const showDebugText = platform.showDebugText?.bind(platform);
  const stats = createPerfStats();
  let last: number;
  let lastPerfRefresh: number;
  const clock = new GameClock(STEP_MS);

  function frame(): void {
    if (destroyed) return;
    cancelFrame = undefined;
    try {
      advance();
      if (!destroyed) cancelFrame = platform.requestFrame(frame);
    } catch (error) {
      destroy();
      throw error;
    }
  }

  function advanceStep(): void {
    // 真实时间只在这里量，不进 sim
    const t0 = platform.now();
    stepPhysics(sim);
    const t1 = platform.now();
    recordPhysicsStep(stats, t1 - t0);
    if (isRuleStepDue(sim)) {
      stepRules(sim);
      recordRuleStep(stats, platform.now() - t1);
    }
  }

  function advance(): void {
    const now = platform.now();
    const interval = now - last;
    last = now;
    if (app.paused) clock.reset();
    else clock.advance(interval, advanceStep, MAX_STEPS_PER_FRAME);

    if (showDebugText !== undefined && now - lastPerfRefresh >= PERF_REFRESH_MS) {
      lastPerfRefresh = now;
      const perfText = formatAndReset(stats, {
        scene: name,
        objects: simView.liveObjectCount,
        activePoints: simView.activePointCount,
        points: simView.pointCount,
      });
      showDebugText(`Tick ${sim.tick}   ·   Hash ${hashToHex(hashState(sim))}\n${perfText}`);
    }

    const drawStart = platform.now();
    renderer?.render();
    recordFrame(stats, interval, platform.now() - drawStart);
    if (!destroyed) clearEvents(sim);
  }

  try {
    loadScene(sim, scene);
    setRenderer(options.renderer ?? null);
    lastPerfRefresh = last = platform.now();
    cancelFrame = platform.requestFrame(frame);
  } catch (error) {
    destroy();
    throw error;
  }
  return app;
}
