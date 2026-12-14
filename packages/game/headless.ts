/** 逐步运行 Game 或宿主对局。由调用方决定停止条件、消费事件并在 finally 中释放对局。 */
export function runSteps<T extends { step(): unknown }>(session: T, limit: number, options: {
  until?: (session: T) => boolean;
  afterStep?: (session: T) => void;
  /** 可选单调毫秒时钟，仅用于统计 step 调用耗时。 */
  now?: () => number;
} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('步数必须为非负安全整数');
  const { until, afterStep, now } = options;
  let steps = 0, total = 0, maxStep = 0;
  while (steps < limit && !until?.(session)) {
    const start = now?.();
    session.step();
    if (now && start !== undefined) {
      const dt = now() - start;
      total += dt;
      maxStep = Math.max(maxStep, dt);
    }
    steps++;
    afterStep?.(session);
  }
  return { steps, stepMs: steps ? total / steps : 0, maxStep };
}
