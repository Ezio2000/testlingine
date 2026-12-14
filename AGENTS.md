# 用 Ningine 开发游戏

## 从这里开始

- 用 Node 22+ 在仓库根目录执行 `npm ci`。完整测试还需要 Bun。
- 只改材料和规律，读项目的 JSONC 源文件和 [Schema](packages/compiler/schemas/project.json)。游戏里用源名称，编号由编译器分配。不要编辑 dist 或自动生成的名称文件。
- 写玩法，先看 [可运行的火炬示例](examples/torches.mjs)，执行 `npm run example`。TypeScript 入口为 `@ningine/game`，Node 可导入构建后的 `dist/game/index.mjs`。同一进程使用同一份 Game 和 WASM。
- [Game](packages/game/index.ts) 负责一局的推进、命令与回放。[Project](packages/game/project.ts) 用名称查询定义，可跨局复用。[README](README.md) 说明公式、叠加和休眠语义。

## 选一个信息来源

| 需求 | 推荐写法 |
| --- | --- |
| 预制体初值、范围 | `game.defs.initialValue('Torch', 'head', 'Temperature')`、`game.defs.radius('HeatRadiation')` |
| 当前状态 | `game.attribute(p, 'Temperature')`、`game.hasTag(p, 'Burning')`。已知属性在点上缺失时返回 null，未知名称会报错 |
| 物理查询 | `game.view.objectMass(o)`、`objectVelocity(o, out)`、`objectCenterOfMass(o, out)`、`nearby(p, radius, ids)`。向量写入 xyz，候选写入 Int32Array 并返回写入数 |
| 创建或修改 | `game.spawn('Torch', { position: [0,0,0], requestId: 1 })`、`setAttribute(p, name, value)`、`impulse(o, x, y, z)`、`remove(o)`，下一物理步按顺序执行 |
| 绑定生成结果 | 从 OBJECT_SPAWNED 取 object 与 points，用 `e.points[game.defs.part('Torch', 'head')]` 取部位。requestId 关联请求，label 携带可回放的游戏身份 |
| 拆分与移除 | `game.view.pointObject[p]` 返回当前归属。POINT_REMOVED 的 position 是移除瞬间的坐标 |
| 状态变化 | 创建 Game 时传 `onTagChange(point, name, present)` 或 `onAttributeChange(point, name, value)`，只报告规律步末存活点净变化 |
| 规律来源 | 传 `observeModifiers: ['HeatRadiation']`，读 MODIFIER_APPLIED 的 modifier、point（来源）、other（目标）。临时修正使用属性通知 |

每个物理步调用一次 `game.step()`，随即读完 `game.view.events`，下一步会清空。游戏决定 AI、奖励和表现。需要按帧回放时保存 game.log 和终止 tick，用同一场景和 `{ replay: log }` 新建 Game，推进至该 tick 后比较 `game.hash()`。投递回放时不再生成玩法命令。结束时在 finally 中调用 `game.destroy()`。

## 最小验证

- `npm run validate -- --project demos/elements` 检查 JSONC。失败先看文件、行列和字段路径。
- `npm run --silent simulate -- --project demos/elements --scene Torches --steps 60 --observe HeatRadiation --expect-hash 54f00791` 输出一行 JSON，哈希不符时失败。换项目时改场景名，删掉示例的订阅和预期哈希，建立自己的基准。
- Myriad 另需 `npm ci --prefix demos/myriad/vendor`。改数据后运行 `node demos/myriad/scripts/build.mjs --data`。用 `node demos/myriad/scripts/test.mjs` 验证业务，用 `node demos/myriad/scripts/simulate.mjs vale` 跑实际关卡。通用场景命令只执行 JSONC，不会生成游戏波次。
- 公共接口改动运行 `npm test`，跨包引用通过公开入口。确定性基准变化需要说明原因。
