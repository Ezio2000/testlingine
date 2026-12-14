# 万象守望

用 ningine 做的 3D 塔防演示：**先布置，再观战**。

每一章给你一套装置：弩塔、臼炮、喷火塔这类传统塔，也有火药桶、火油罐、霜晶、雷塔、滚石、鼓风机、弹射板、引力石这类不按常理出牌的机关。布置时间不限，装置可以摆在地图上任何能站人的地方，没有塔位，也没有固定路线：摆一道墙，敌人的路线立刻改道。点「开战」之后就只能看了——装置自己判断时机：火药桶等敌人扎堆才炸，滚石等敌人走近才滚，弹射板把踩上来的敌人弹下悬崖，炮弹炸断木桥，弩箭飞过火堆变成火箭。

燃烧、冰冻、导电、爆炸、坍塌全部由 `data/` 里的 JSONC 规律描述，在 ningine 的确定性模拟里运行。游戏宿主从只读视图和事件获取状态，用 spawn、impulse、setAttribute、remove 命令驱动战斗，通过 `@ningine/game` 订阅放电和心核吞噬的生效事件。同一份布置永远得到同一个结局，结算后可以看回放，回放与原局逐位一致。

## 运行

先在仓库根目录 `npm ci`，再安装渲染依赖。Three.js 运行时由独立的 `vendor/` 项目提供，类型由工作区的 `@ningine/renderer-three` 提供。

```bash
npm ci --prefix demos/myriad/vendor
node demos/myriad/scripts/build.mjs --serve
```

打开 http://localhost:8010/ 。不带 `--serve` 时把压缩后的网页输出到 `demos/myriad/dist/`（`index.html`、`game.js`、`project.json`、`rapier_wasm3d_bg.wasm`），可以放到任何静态服务器上。地址参数 `?level=0..9` 直接进入某一章的布置阶段，`?q=low|medium|high` 指定画质。

网页和无头脚本启动时都会调用仓库的 `scripts/build.mjs --core`，从 `dist/core/` 读取配套的 ESM 和 WASM。开发服务器监听 Demo 源码、数据和核心包的 TypeScript 文件。

数据目录本身也是合法的 ningine 项目，自带一个实验室场景：

```bash
npm run dev -- --project demos/myriad/data
```

无头模拟按布置把关卡从头跑到尾：

```bash
npm run test:myriad                                            # 类型检查、回归测试与网页构建
node demos/myriad/scripts/simulate.mjs [章节id...]              # 参考布置，必须守住
node demos/myriad/scripts/simulate.mjs [章节id...] --idle       # 什么都不摆，必须失守
node demos/myriad/scripts/simulate.mjs [章节id...] --search 8   # 随机生成 8 份启发式布置，逐一模拟，打印最好的一份
```

单独运行 TypeScript 检查前，先用 `node demos/myriad/scripts/build.mjs --data` 生成最新的玩法和表现数据。`npm run test:myriad` 会自动完成这一步。

## 操作

| 阶段 | 输入 | 作用 |
| --- | --- | --- |
| 布置 | 点选装置，再点地面 | 摆下一件；红色虚影表示这里放不了 |
| 布置 | 石垒：按住拖动 | 沿拖动方向筑墙，最多八块 |
| 布置 | 鼓风机、弹射板：按住拖动 | 拖出的方向就是风向、弹射方向 |
| 布置 | 点一下已摆的装置 | 拿起来（顺手选中，换个地方再放） |
| 布置 | Z / 撤销按钮、清空按钮、Enter | 撤销、清空、开战 |
| 任何时候 | 拖动空地 / WASD、右键拖动 / Q E / 双指、滚轮 / 捏合 | 平移、旋转、缩放 |
| 观战 | F、空格 / Esc | 1× / 2× / 4× 速度、暂停 |

布置阶段地面上的流光虚线是敌人此刻的路线，每摆一件就重算一次；裂隙旁边站着的就是待会儿要从那里出来的敌人。

## 装置

| 装置 | 怎么运作 |
| --- | --- |
| 石垒 | 挡路、逼敌人绕行；敌人会砸墙 |
| 弩塔 | 每 0.9 秒朝 7.5 米内最近的敌人（含飞行的）射一支真实飞行的弩箭；箭杆可燃，飞过火堆就成了火箭 |
| 臼炮 | 每 2.7 秒朝 3~11 米内最密的敌群抛一发炮弹，引信按飞行时间截好；炸碎木桥、冰面、树冠，引爆附近的火药桶 |
| 喷火塔 | 敌人进入 3.8 米就喷出燃烧的火团，落到哪儿烧到哪儿 |
| 雷塔 | 周期放电，顺着水、金属和湿透的敌人一跳一跳地传 |
| 火药桶 | 三个以上的敌人挤在一起、或大块头贴近时点燃引信；火与电也会把它点着，连环引爆 |
| 火油罐 | 任何敌人靠近就破裂起火，2.2 米内猛烈放热，草地上会燎原 |
| 滚石 | 停稳时，敌人走近就朝它滚过去碾压；坡上滚得更远，滚进深水就沉了 |
| 霜晶 | 持续冻结周围的水和敌人：水面冻成路，冻住的敌人一碰就碎；遇火即化 |
| 泉眼 | 打湿周围一切：防火、灭火、让电流蔓延，火灵沾水即伤 |
| 荆棘 | 刺伤并缠住经过的敌人；极易燃 |
| 鼓风机 | 每 3 秒朝风口方向吹出一阵狂风，把敌人吹下悬崖、吹进水里 |
| 弹射板 | 踩上来的敌人被弹飞出去，越重飞得越近 |
| 引力石 | 每 2.5 秒把 5 米内的敌人吸到一起，正好喂给炸药和炮弹 |
| 星坠信标 | 敌群聚集或巨物靠近时召来一颗陨星，只能用一次 |

火药桶、滚石、塔、鼓风机、弹射板、引力石、信标的触发条件写在宿主的装置逻辑里（读视图、下命令）；伤害、燃烧、冰冻、导电和爆炸全靠 `data/modifiers/` 的规律。

## 涌现的规则

全部写在 `data/modifiers/`，宿主里没有一行“如果着火就扣血”之类的代码。

| 组合 | 发生了什么 |
| --- | --- |
| 火 + 草 / 木头 / 敌人 | `Radiate` 按温差加热 1.3 以内的点，到燃点就 `Ignite`；草的燃点和燃料随位置起伏，火线参差不齐。烧焦的草会慢慢长回来 |
| 火 + 木桥、树、木塔 | 可燃尽的部位烧完就 `RemovePoint`，物体断开后由引擎拆成几块各自坠落 |
| 弩箭 + 火 | 弩箭是可燃的木杆，穿过火焰被点着，扎中敌人或落进草里就点火 |
| 炮弹落地 | `ShellBlast` 伤害、`ShellBreach` 震碎硬度不超过 3 的部位（木桥、薄冰、树冠、草皮），`ShellChain` 点燃旁边的火药桶 |
| 火药 + 火、电、敌群 | 引信烧完时 `Kaboom` 加热、伤害、吹干周围，`Breach` 震碎硬度不超过 4 的部位，`ChainFuse` 让附近的火药只剩极短的引信；宿主据此施加径向冲量 |
| 霜晶 + 水、敌人、熔岩 | `Chill` 降温；水面结冰后可以通行，敌人冻住后停下，熔岩冻到 380 度以下凝成硬壳——敌我都能走 |
| 冻住的敌人 + 滚石 | `Shatter` 一击粉碎 |
| 雷塔 + 水、金属、湿透的敌人 | `Arc` 放电，`Spread` 和 `Conduct` 沿水面和金属传导；电量高时还会点燃可燃物和火药 |
| 泉眼 + 火 | 浇湿就熄灭；湿了的东西点不着，但会导电 |
| 薄冰 + 热 | 升温到 3 度以上就融化，冰面上的一切坠入湖底 |
| 浮空石 + 电、爆炸 | 浮空石碎了，压在上面的平台连同敌人一起坠落 |
| 魔像、飞龙、泰坦 | 多个部位连成一个刚体。核心碎了，羁绊（`Bond`）沿连接衰减，石块崩成碎石；飞龙烧掉一只翅膀就飞不起来 |
| 鼓手、霜灵、火灵 | 鼓手用临时修正给周围敌人加速；霜灵冻结身边的水面给同伴铺路；火灵一路点燃草地，被浇湿会受伤 |

## 十个世界

| 章 | 世界 | 特点 | 装置 |
| --- | --- | --- | --- |
| 一 | 翠谷 | 河谷、两座木桥和一处浅滩，西岸干草，东岸森林 | 石垒、弩塔、火药桶、火油罐、滚石 |
| 二 | 赤岩峡谷 | 三条峡谷穿过台地；炸塌石拱堵路，或者在台地上居高临下 | 弩塔、臼炮、火药桶、滚石、石垒、弹射板 |
| 三 | 霜湖 | 最近的路是横穿冰湖；冰能被火化开 | 弩塔、喷火塔、火油罐、火药桶、霜晶、石垒 |
| 四 | 雷泽 | 雨夜，一切湿透，火点不着；浅水和金属废墟导电，落雷随时劈下 | 雷塔、弩塔、荆棘、滚石、石垒 |
| 五 | 天空群岛 | 空中关卡：浮岛、木桥、压在浮空石上的平台，飞行敌人从天上的裂隙出来 | 弹射板、鼓风机、弩塔、雷塔、火药桶、石垒 |
| 六 | 熔炉 | 熔岩河、烧得发烫的铁桥、喷熔岩弹的火山口 | 臼炮、弩塔、霜晶、鼓风机、弹射板、雷塔、石垒 |
| 七 | 千阶城 | 多层关卡：四层台地，高架桥上下都是路，木楼板会塌 | 臼炮、弩塔、火药桶、滚石、火油罐、荆棘、石垒 |
| 八 | 晶洞 | 地底迷宫、地下河、导电晶簇和会爆的孢子菇 | 弩塔、喷火塔、雷塔、泉眼、火药桶、引力石、石垒 |
| 九 | 樱寺 | 锦鲤池、竹林、石灯笼；吹倒灯笼会点着苔藓 | 喷火塔、弩塔、鼓风机、火油罐、泉眼、荆棘、弹射板、石垒 |
| 十 | 星陨之巅 | 盘旋上升的浮岛，流星雨，最后一波里有泰坦 | 弩塔、臼炮、喷火塔、雷塔、火药桶、霜晶、弹射板、引力石、鼓风机、星坠信标、石垒 |

[每章的 `plan`](src/content/chapters.json) 保存参考布置。无头搜索输出的布置可直接填入该字段，标题画面和无头模拟共用它。平衡的标准是：什么都不摆必输，参考布置能赢，乱摆多半会输。

## 确定性回放

开战时按布置顺序在第 0 步生成装置。装置用 requestId 对应布置序号，敌人的 label 记录兵种，实例按生成回执的主体点区分。仅回放旧的无标记日志时根据材料兼容识别。结算时记录命令日志、步数和状态哈希。观看回放时先用 `replay(sim, log, 0)` 校验场景、内容指纹和 Rapier 版本，再逐步投递日志中的命令。回放跳过敌人控制，装置逻辑只用于还原特效。每帧最多推进到记录步，再核对模拟状态哈希。

## 引擎与游戏的分工

[宿主](src/main.ts) 管理关卡、会话、输入命令和资源生命周期。[Session](src/game/session.ts) 继承 `GameSession`，在每局的 `Game` 上依次注册事件处理、出兵、装置、环境、敌人和结算。游戏逻辑可独立无头运行。

- [公共数据契约](src/contracts.ts) 定义关卡外观、工具布置、HUD 和事件。渲染与界面只消费契约，不能导入游戏实现或表现适配器，包括类型导入。
- [表现适配器](src/present.ts) 从会话生成 [Picture](src/picture.ts)。每局创建一次，变换数组随用随读，角色和装置通过回调提供绘制参数。路线只在导航版本变化时转换。宿主负责开启插值，独立无头模拟不保存历史变换。
- [GameView](src/render/view.ts) 通过 `event` 接收事件，通过 `frame` 绘制。同关重新布置或回放时用 `bind` 换绑数据并重置临时显示状态，跨关时先释放画面资源。点变化由每个观察者独立消费，命令在规律步之间的写入也能显示。
- [关卡构建器](src/levels/builder.ts) 将地形和结构依次交给 SceneBuilder，按返回的点编号登记导航表面、心核和外观提示。气候、难度、关卡结构与素材配方由游戏决定。
- [无头模拟](src/headless.ts) 使用 runSteps 推进，游戏提供胜负与终止条件。GameClock 负责追帧上限和插值进度，TickQueue 保持同一物理步的出兵顺序。
- [事件处理](src/game/events.ts) 按变化更新生命、速度、燃烧、冻结和带电状态。按 `MODIFIER_APPLIED` 的来源和目标区分 Devour 吞噬与击杀、Arc 命中与 CoilVent 空放。点火提示与初始朝向使用独立的表现随机数。
- [画面](src/render/view.ts) 使用预设的柱形地形、液面和草丛组件。游戏决定哪些格子长草、冰层下的水面高度和环境配色。[物体](src/render/things.ts) 选择模型与特殊着色效果，引擎负责批次和变换缓存。
- [状态纹理](src/render/state.ts) 换局时初始化，之后只重新计算有变化的部位和受击闪光。粒子与音效共用对局的燃烧和带电集合。地形基座移除后只重建受影响的区块。
- [装置](src/game/devices.ts) 预览用 Project.radius 读取范围规律，或用实体的 initialValue 读取 TriggerRadius。战斗用 nearby 筛选候选敌人，再检查水平射程和高度。臼炮按水平距离统计敌群密度。爆炸源点已移除，冲量从移除事件的世界坐标计算，只检查存活的动态物体。
- [布置](src/game/placement.ts) 统一求解点放、拖墙、拖动定向和自动布置。预览和提交共享同一批有效落点，红色落点不会消耗库存。用 requestId 将装置与生成回执关联。投射物在生成时直接携带初速度。火药桶通过 setAttribute 加热，湿度和燃点继续由 Ignite 判断。
- [导航](src/game/navigation.ts) 提供心核目标、支撑面有效性、落脚层选择，以及爬坡、障碍和危险代价，由 `@ningine/navigation` 计算多层格网和流场。[敌人](src/game/enemies.ts) 使用当前质量、速度和重心施加冲量，停滞后尝试侧跳和重新选择落脚点。提示箭头沿流场显示地面路线，碰撞、冲量和地形变化会影响实际轨迹。
- 修改 [属性](data/attributes.jsonc)、材料或预制体可调整 Avoidance、TriggerRadius、TriggerCount、Cooldown、JumpHeight、MoveInterval 和各类环境代价。距离用米，时间用秒。执行 `node demos/myriad/scripts/build.mjs --data` 同步编译产物和名称类型。修改模拟定义后，旧日志会因内容指纹不匹配而拒绝回放。

## 实体装配

每种装置和敌人都有一个 JSONC 入口。[鼓风机](data/entities/tools/gust.jsonc)定义部位、行为、外观和预览。[飞龙](data/entities/enemies/wyvern.jsonc)继承[飞行模板](data/entities/base/fly.jsonc)，在同一文件中声明身体、双翼、材料、角色造型和翼膜模型。实体 ID 是文件名去掉 `.jsonc`，在整个项目中唯一。编译器自动发现文件，工具栏按 `order` 排序。

### 查出一个值来自哪里

在仓库根目录执行。第一条命令列出全部实体，第二条打印完整定义，后两条只查看选定字段。

```bash
node demos/myriad/scripts/inspect.mjs
node demos/myriad/scripts/inspect.mjs wyvern
node demos/myriad/scripts/inspect.mjs wyvern prefab.points.body.values.Health
node demos/myriad/scripts/inspect.mjs gust origins
```

`parents` 从最上层模板排到直接父项。`origins` 标明最终字段的文件、行列。`prefab.points` 列出每个部位的形状、材料、标签、属性值和来源。飞龙的身体基础生命为 130，关卡的 `hpScale` 在生成时应用。`logic` 与 `display` 分别给出玩法和表现数据，`resources` 列出引用的资源，`chapters` 列出使用它的关卡。

### 新增实体

1. **调整参数或组合已有行为**。在 `data/entities/tools/breeze.jsonc` 写入下列内容即可新增一个变体。它沿用鼓风机的物理结构、图标和模型，覆盖作用半径、行为顺序、触发节奏及显示文字。加入关卡时在该章 `kit` 中添加 `"breeze": 1`。

   ```jsonc
   {
     "entity": {
       "extends": "gust",
       "body": { "overrides": { "base.TriggerRadius": 5.75 } },
       "behavior": { "components": ["push", "attract"], "cadence": "rule" },
       "appearance": { "name": "回旋风", "hint": "沿指定方向推开敌人，并吸引附近目标" }
     }
   }
   ```

2. **复用外观**。在 `data/entities/enemies/runner.jsonc` 中写入 `{"entity":{"extends":"goblin","behavior":{"speed":2.6},"body":{"overrides":{"body.Health":73}}}}`，再在章节的 `waves` 引用 `runner`。对象逐字段继承，数组整体替换。只借用同类实体的外观时可将 `appearance` 写成实体 ID。共享部件由 `appearance.base` 引用。
3. **增加专属资源**。把新的预制体、材料或 `resources` 作为 `entity` 的同级分区写在同一文件。共享模型、组合造型和角色部件见[共享资源](data/shared/shapes.jsonc)。`appearance.models` 用部位名指定独立模型，例如 `{"horn":"Crystal"}`。`appearance.preview` 可以指定预览专用模型或用 `false` 显示碰撞轮廓。`feedback` 为装置指定 `place` 粒子或 `shot` 提示，为敌人指定 `spawn`、`kill`、`devoured` 提示。参见[事件反馈](src/content/cues.json)和[粒子组合](src/content/bursts.json)。
4. **增加行为或控制器**。在[装置注册表](src/game/devices.ts)或[敌人注册表](src/game/enemies.ts)注册共享实现。将前置组件排在使用者之前。独立控制器通过 `behavior.controller` 指定。旧扩展的 `mount` 闭包迁入数据列，控制器在允许执行组合的阶段返回 `true`。详见[引擎接口](../../README.md#装配实体与调度行为)。

下面的示例让一个控制器按出场后的时间切换阶段，只在中间阶段执行已有组件。把 `phases` 注册到敌人的 `controllers` 中即可使用。回放步末的 tick 比对应实战步开始时大一。

```ts
import { ComponentData } from '@ningine/game';
import type { EnemyRegistry } from './game/enemies';

const stage = new ComponentData(({ game }) => ({ start: game.view.tick, index: 0 }));
const phase = (age: number) => age < 60 ? 0 : age < 180 ? 1 : 2;
const controllers: EnemyRegistry['controllers'] = {
  phases: {
    columns: [stage],
    update(_, entity, _state, tick) {
      const row = entity.get(stage);
      row.index = phase(tick - row.start);
      return row.index === 1;
    },
    replay(_, entity, _state, tick) {
      const row = entity.get(stage);
      row.index = phase(tick - 1 - row.start);
    },
  },
};
```

### 运行时状态

- `session.foes` 和 `session.devices` 是按锚点索引的存活表，使用 `.values()` 按生成顺序遍历。装置消失后从表中删除，`session.placements` 仍保留开战布置，用于回放和结算。规划时调整布置只改变当前沙盘。
- [运动预设](../../presets/behaviors/motion.ts)用 `motionData` 存储运动快照，`foe.pose` 引用同一行。每步末同步坐标、速度和刚体归属。移动与脱困共享 `progress`。生命值、速度倍率和心核血量由[事件系统](src/game/events.ts)在规律步末按变化更新，写入统一走游戏命令。
- [动作预设](../../presets/behaviors/actions.ts)按需分配 `actionClock`。感知结果只在当步有效，`selected` 按锚点重新查询当前存活表，`centroid` 读取本步中心。自定义动作通过 `action(fn, options)` 注册，`fn(session, entity, device, tick)` 成功触发后调用 `commit(entity)` 开始冷却。
- 画面通过 [Picture](src/picture.ts) 读取表现所需的数据。泉眼提示从存活装置及部位推导，渲染层独立持有插值和闪光状态。

### 编译和运行

[内容编译](scripts/content.mjs)输出模拟项目 `dist/project.json`，并分别生成 `dist/catalog/logic` 和 `dist/catalog/display`。只修改源文件。无头脚本只生成所需的玩法表，运行包不含模型、图标或声音。[Defs](src/core/defs.ts) 以同一份项目建立两个实体目录。每局装置按布置序号绑定，敌人按生成标签绑定。表现适配器提供实体 ID 和部位局部序号，表现层据此选择模型。

移除实体前用查询命令检查关卡引用，再检查继承和共享资源的使用处。执行 `node demos/myriad/scripts/build.mjs --data` 校验实体和行为依赖，随后用 `npm run test:myriad` 检查完整类型、无 DOM 的玩法编译、业务回归及网页构建。只调整外观不会改变模拟哈希。

## 调整内容和验证

- [章节表](src/content/chapters.json) 的声明顺序决定关卡顺序，键同时标识地形和主题。它定义库存、气候、难度与波次。[布局](src/content/layouts.json)引用地标预制体，[寺庙和宝塔](data/prefabs/landmarks.jsonc)通过 `extends` 共用前三层。[波次](src/game/waves.ts) 共用一个出兵序列生成器，预览按基础数量排序，开战按 swarm 调节数量和间隔。
- [地形生成器](src/levels/worlds.ts) 使用种子生成各章地形，固定铺面、水池和地标由布局指定。
- [主题](src/content/themes.json) 按材料覆盖[共享调色板](src/content/palette.json)。着色器、动画和受击闪光由渲染层处理。
- 运行 `npm run test:myriad` 检查内容表类型、跨表资源引用、无 DOM 的玩法编译、实体装配、行为回归和构建。独立画面测试在初始化物理之前验证插值、增量写入和订阅释放。运行 `npm run check:layers` 与 `npm run test:bundles` 检查源码和实际打包依赖。

## 目录

| 路径 | 内容 |
| --- | --- |
| `data/` | ningine 数据项目：属性、标签、材料、规律、预制体和实验室场景 |
| `data/entities/`、`data/shared/` | 实体定义、基础模板和共享造型 |
| `src/content/` | 章节、参考布置、布局、主题、反馈和音效数据 |
| `src/core/` | 项目名称类型、预制体部位解析、气候和生命值覆盖 |
| `src/contracts.ts`、`src/picture.ts`、`src/present.ts` | 共享数据、只读画面接口与会话适配器 |
| `src/game/` | 一局游戏：布置、多层导航与流场、敌人跳跃/滚动/飞行控制、装置逻辑、波次、灾害、爆炸冲量 |
| `src/levels/` | 关卡构建器（地形柱、液面、桥、浮岛、石拱、宝塔……）、十个世界的生成过程 |
| `src/render/` | 使用 @ningine/renderer-three 的渲染组件与 [可选预设](../../presets)，定义本作的材质配方、状态纹理、模型、组合特效和布置叠加层 |
| `src/ui/` | 界面、图标、事件音效与调式。主入口通过 @ningine/presets/controls 的 MapControls 绑定工具操作 |
| `scripts/` | 构建与无头模拟（含布置搜索） |
| `vendor/` | three.js 依赖（独立的 npm 项目） |

画面没有使用任何图片或音频文件：贴图由程序化 GLSL 配方在载入时生成，音效和音乐由 WebAudio 合成。
