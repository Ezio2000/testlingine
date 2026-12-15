# Ningine 0.2

用 `.ning` 定义部位点、材料、特性和行为的 3D 确定性模拟引擎。修改数据即可组合已有的选择器、条件和效果。添加新的底层操作需要扩展引擎。

## 写游戏

先读 [AI 开发指南](AGENTS.md) 和 [火炬示例](examples/torches.mjs)。执行 `npm ci` 后可以直接试运行。

```bash
npm run example
npm run validate -- --project demos/elements
npm run --silent simulate -- --scene Torches --steps 60 --observe HeatRadiation
npm run test:game
```

`simulate` 默认执行项目首场景 600 个物理步。支持多次传入 `--observe 规律名`，也可用 `--expect-hash` 校验输出。输出包含场景、步数、哈希、存活物体数和事件计数。自定义游戏循环可用 `npm run build:game` 构建独立的 ESM 和 WASM。

## 运行

使用 Node 22 或更高版本、npm。测试还需要 Bun。

```bash
npm ci
npm run dev -- --project demos/elements
```

打开 [播放器](http://localhost:8000/)，点击顶部场景按钮可在当前页面切换，地址保持不变。新场景从第 0 步开始，保留暂停状态。点击「重新开始」可重置当前场景。点击物体施加冲量，在「模拟信息」查看步数、当前状态哈希和耗时。手机与电脑在同一局域网时，可打开终端输出的 Network 地址。

| 场景 | 自动演示 |
| --- | --- |
| Torches | 第一根火炬头的初始温度为 500。第二根受热变黄、点燃变橙，最后两个木头部位耗尽，留下铁柄和底座。 |
| Bridge | 中间的木板烧尽后，两段桥面分别从桥墩上落下。 |
| Reinforced | 增加一条跨过中央木板的逻辑连接，木板消失后桥面仍属同一刚体。 |

试一试把 [火炬场景](demos/elements/scenes/torches.ning) 的第二根火炬从 `[0.4, 0, 0]` 移到 `[0.8, 0, 0]`。两根火炬的间距变成 1.2，超过[热辐射半径](demos/elements/modifiers/radiation.ning) 0.9。保存后等终端显示编译成功，刷新页面，只有第一根会燃烧。恢复原数据后再跑基准测试。

```bash
npm run validate -- --project demos/elements
npm run build -- --project demos/elements
npm run build:core
npm run build:player
npm run build:renderer-webgl
npm run build:navigation
npm run build:renderer-three
npm run build:presets
```

前三个项目命令（dev、validate、build）省略项目参数时默认加载 demos/elements。网页输出到 dist/web/，可部署到静态 HTTP 服务器。独立核心和播放器分别输出到 `dist/core/`、`dist/player/`，各自包含 ESM 和 Rapier WASM。可用 `build:renderer-webgl` 单独生成 `dist/web/renderer-webgl.js`。网页通过 import map 加载这个模块，部署时请一并更新 HTML 和脚本。

在浏览器入口 HTML 的 `<main id="app">` 上设置 `data-renderer="none"` 可跳过下载 WebGL 模块。页面仍能暂停、切换场景和查看「模拟信息」。

## 编写数据项目

编译器递归读取项目目录下的 `.ning` 文件。把下面的完整示例保存为 `demo/project.ning`，在仓库根目录运行 `npm run validate -- --project demo`。两个木球相距 0.8，第一个球会加热第二个球。

```ning
attr Temperature {default: 20, max: 500}
attr Fuel {min: 0}
tags [Burning]

trait Flammable {attributes: {Fuel: 40}}
material Wood {traits: {Flammable: {}}}

rule Ignite {
  when Temperature >= 300, Fuel > 0, !#Burning
  add #Burning
}

rule HeatRadiation -> Nearby(0.9) {
  when #Burning, Fuel > 0
  where Temperature < self.Temperature
  Temperature += 0.6 * (self.Temperature - target.Temperature) perSecond
}

prefab Torch fixed {
  point head Wood sphere(0.24) at [0, 1.5, 0]
}

scene Torches {
  bounds [-1.3, 0, -0.5] [1.3, 1.8, 0.5]
  place Torch at [-0.4, 0, 0] {overrides: {"head.Temperature": 500}}
  place Torch at [0.4, 0, 0]
}

presentation {
  materials {Wood: "#d49355"}
  when #Burning -> "#ff591b"
  when Temperature >= 150 -> "#ffbd45"
}
```

同一类声明按名称跨文件引用，可以先引用后定义。名称用英文字母或下划线开头，后面可接字母、数字、下划线和连字符。对象与数组用逗号分隔，允许尾逗号。名称可直接写，包含空格、中文或点号的文本用双引号，转义方式与 JSON 相同。`true`、`false`、`null` 在数据值中有特殊含义。注释用 `//` 或 `/* … */`。

| 声明 | 用法 |
| --- | --- |
| `attr`、`tags` | 属性可指定 `default`、`min`、`max`。标签按列表声明，同一文件写一个 `tags` 列表。 |
| `trait`、`material` | 特性组合 `attributes` 和 `tags`。材料还可以绑定特性并覆盖参数，如 `material DryWood {traits: {Flammable: {Fuel: 10}}}`。 |
| `rule` | 以来源条件、目标、目标条件和效果描述全局规律。 |
| `prefab` | 在名称后可写 `extends 父项`，再选 `fixed` 或 `dynamic`。部位用 `point 名称 材料 形状 at [x,y,z]`，形状为 `sphere(半径)` 或 `box(半宽, 半高, 半深)`。可追加对象设置 `rotation`、`attributes`、`tags`、`traits`。`connect a -> b -> c` 创建 a 与 b、b 与 c 两条无向连接。 |
| `scene`、`defaultScene` | `bounds` 指定取景范围的最小和最大坐标。`place` 按顺序放置实例，可追加 `rotation` 和 `overrides`。`defaultScene Torches` 选择首场，省略时按名称排序。 |
| `presentation` | 可选的 `materials` 配色表后可写多条 `when 条件 -> "颜色"`，首个匹配的样式优先。 |
| `entity`、`resources` | 每个文件最多声明一个实体，以文件名去掉 `.ning` 为 ID。资源按组命名。参见 [Myriad 实体装配](demos/myriad/README.md#实体装配)。 |

从 JSONC 迁移时，把各分区的成员拆成独立声明，去掉外层对象和 `$schema`。`readProject` 只扫描 `.ning`，`compileProject` 和 `compileContent` 的输入仍是文件名到源文本的映射。编译器将声明展开到[项目 Schema](packages/compiler/schemas/project.json) 校验，输出仍为版本 2。可参考 [Wood](demos/elements/materials/materials.ning)、[Flammable](demos/elements/traits/flammable.ning) 和带连接的 [Torch](demos/elements/prefabs/torch.ning)。

属性按全局默认值、材料特性及其参数、材料自身、部位特性及其参数、部位自身、实例覆盖的顺序应用。同层特性默认值冲突时，必须在使用者的 attributes 中显式指定值。标签取并集。定义及命名部位按名称排序分配 ID，显式数组保留声明顺序。

属性名只能使用英文字母、数字和下划线，首字符不能是数字。属性名和标签名不能与 `self`、`target` 或下列公式函数重名，区分大小写。

声明 `attr Temperature {default: 20}` 后，所有点都有温度。声明 `attr IgnitionTemperature {}` 后，仅显式赋值的点具有燃点。可用 `when has IgnitionTemperature` 判断存在性。缺失值在编译产物和查询接口中为 `null`，数值比较（包括 `!=`）不匹配，依赖缺失值或写向缺失属性的数值效果跳过。零是有效值。

预制体的 `extends` 指向另一个预制体名。子项默认沿用父项的 `fixed`，按名称补充部位，遇到同名部位时整体替换。子项的连接追加到父项之后。编译器展开继承链再校验连接，拒绝未知父项、循环引用、无效或重复连接。参见 [Temple 和 Pagoda 共用前三层](demos/myriad/data/prefabs/landmarks.ning)。

### Modifier 语义

`rule 名称 on 触发器 -> 目标 { … }` 定义一条规律。省略 `on 触发器` 时默认为 `OnTick`，省略 `-> 目标` 时默认为 `Self`。每秒 60 个物理步，每 6 步跑一次规律，每次代表 0.1 秒。规律内每条语句单独一行，也可用分号分隔。

- `when` 检查来源点，`where` 逐个检查选中的目标点。两者各可写一次，作用于整条规律。逗号分隔的条件需要全部满足，可嵌套 `all(…)` 和 `any(…)`。例如 `where !#Frozen, any(#Water, Wet >= 0.5)`。
- `#Burning` 和 `!#Burning` 判断标签有无，`has Fuel` 和 `!has Fuel` 判断属性有无。属性比较支持 `<`、`<=`、`==`、`!=`、`>`、`>=`。
- 目标可用 `Self`、`Other`、`Connected` 或 `Nearby(2)`。附近查询按形状中心的真实距离过滤，包含边界，排除自身，按点编号返回所有结果。直接连接只查一跳。
- 每条规律至少有一个效果。`=`、`+=`、`-=` 写入目标的基础值，末尾的 `perSecond` 将右值乘以规律步时长。`add #Burning` 添加标签，`drop #Burning` 移除标签，`remove` 移除目标点。`modify` 施加临时修正。
- `OnTick` 在每个点生成后首次匹配，状态变化会唤醒点。稳定的自身规律可以休眠，持续修正的来源及符合来源条件的范围和连接规律保持活跃。
- 每步先用基础值和步初标签计算临时修正，再用统一的生效值快照判断永久效果。两个阶段都先算 OnTick，再算事件。各批按来源点编号、规律名、对方点编号、目标点编号、效果顺序累计。设置覆盖之前的写入，标签以最后一次操作为准。基础值提交后应用同一批临时修正，下一步重新匹配条件。

### 触发器

[完整示例](examples/triggers/project.ning) 用同名属性统计 14 种触发器的执行次数。下面的命令会输出接触、离开和拆分的次数，并核对最终状态。

```sh
npm run --silent simulate -- --project examples/triggers --scene Test --steps 48 --observe OnCollisionEnter --observe OnExitRadius --observe OnSplit --expect-hash ac5d6757
```

把下表第一列写在 `on` 之后。每条规律有一个触发器。事件也能作用于休眠点，条件在执行时判断。

| 触发器 | 触发时机 |
|---|---|
| `OnTick` | 每个规律步检查活跃点 |
| `OnSpawn` | 加载场景或生成物体后，每个新点一次 |
| `OnRemove` | 每个移除点一次。移除前记录 Connected 或 Nearby 目标，用来源的末状态对仍存活的目标施加永久效果 |
| `OnSplit` | 拆分后归属新物体的每个点一次。留在原物体的点跳过 |
| `OnTagAdded(Burning)` | 指定标签从无到有 |
| `OnTagRemoved(Burning)` | 指定标签从有到无 |
| `OnAttributeChanged(Temperature)` | 指定属性的生效值改变，包括出现或缺失 |
| `OnAttributeCrossed(Temperature, 100, Up)` | Up 表示从低于阈值变成大于等于，Down 表示从高于变成小于等于。两端都要有值 |
| `OnModifierApplied(HeatRadiation)` | 指定规律的永久效果提交。沿用原来源和目标，每步每对至多一次，独立于宿主订阅 |
| `OnCollisionEnter` | 两个碰撞形状从分离变为接触，每个物理步采样 |
| `OnCollisionExit` | 接触结束 |
| `OnEnterRadius(2)` | 两个点中心距离首次或再次落入范围，包含边界，每个规律步采样 |
| `OnExitRadius(2)` | 两点从范围内移到范围外 |
| `OnTimer(10, 5)` | 从生成后的第一个规律步算起，第 10 步首次触发，此后每 5 步一次。省略第二个参数时只触发一次，拆分不重置计时 |

碰撞和范围事件按点对双向触发。可用 `when` 限定来源，用 `-> Other` 选中对方。OnModifierApplied 也可用 Other 选中原目标。对方移除也会引发退出，存活的一侧仍可用 Self。其他触发器没有 Other。除 OnRemove 外，执行前已移除的来源和目标都会跳过。

每个规律步只取一次事件队列。步末产生的事件在下一规律步执行，包括标签和属性的净变化、规律生效以及规律导致的移除与拆分。生成时的初值不算变化。事件产生的临时修正只维持当前规律步。范围按规律步采样，两个采样点之间短暂穿过可能不会触发。只有声明相应事件才追踪接触和范围，密集场景的开销随点对数增加。

例如在已有的火炬项目中，可以给刚点燃的点增加一次升温效果。

```ning
rule IgnitionBoost on OnTagAdded(Burning) {
  Temperature += 50
}
```

### 临时修正

例如两座塔都让附近物体的摩擦减半，在 `Once` 下只应用一次。下面假设项目声明了 Tower 标签和 Friction 属性。

```ning
rule Slippery -> Nearby(2) {
  when #Tower
  modify Once Friction Multiply 0.5
}
```

`modify 叠加方式 属性 运算 公式` 中的叠加方式必须显式指定。先按目标、规律和效果序号聚合各来源贡献，然后组合各条效果。

| stacking | 同一效果的不同来源 |
|---|---|
| Once | 只应用一次。跨点时数值公式不能读取 self。 |
| PerSource | 逐个应用，两次减半剩四分之一。 |
| Min / Max | 选择最小或最大贡献值，再应用一次。 |

先将所有 `Add` 加到基础值，再乘所有 `Multiply`。将属性的 min 与所有 `AtLeast` 取最大值作为下限，max 与所有 `AtMost` 取最小值作为上限，最后限幅。下限大于上限会停止模拟。每步从基础值重算，离开范围、断开连接或移除来源后，之前的贡献自动失效。期间的永久变化会保留。

### 公式与确定性

条件右值和数值效果直接写数字或公式，无需引号。多行公式需放在括号内。编译器将公式解析为引用属性 ID 的表达式树，核心只执行树。支持十进制及科学计数法、`self.X`、`target.X`、括号、一元正负号和四则运算。乘除优先，同级左结合。

函数包括 `min(a,b)`、`max(a,b)`、`clamp(x,lo,hi)`、`sin(x)`、`cos(x)`、`tan(x)`、`atan2(y,x)`、`exp(x)`、`log(x)`（自然对数）和 `pow(x,y)`。角度使用弧度。公式使用 Float64，与属性比较或提交属性时舍入到 Float32。除零、非法上下限或非有限结果使模拟停止，修正数据后应重新创建模拟。

模拟代码和公式共用 `StrictMath` 的七个超越函数，算法从 [Sun fdlibm 5.3](https://netlib.org/fdlibm/) 移植。修改计算结果时递增 `STRICT_MATH_VERSION`。独立数学库遵循 IEEE 特殊值语义，公式禁止非有限中间结果。

### 热学示例

[演示数据](demos/elements/modifiers/radiation.ning) 按温差加热更冷的邻居，非燃烧点向 20 度回温，温度上限 500。该模型未模拟能量守恒。若要双向换热，可用下面的规律匹配具备正热容量的点，双方各作为一次来源。

```ning
rule Exchange -> Nearby(2) {
  when HeatMass > 0, SpecificHeat > 0
  where HeatMass > 0, SpecificHeat > 0
  Temperature += 0.1 * (self.Temperature - target.Temperature) / (target.HeatMass * target.SpecificHeat) perSecond
}
```

`HeatMass` 是独立的内容属性，与 Rapier 的刚体质量没有自动关联。它与 `SpecificHeat` 的乘积决定热容量。两个方向使用相同的传热系数和步初温度，忽略舍入和限幅时，双方交换的热量大小相等、方向相反。

## 包与接口

采用 npm Workspaces。游戏可以直接调用 [引擎](packages)，也可以按需选择 [预设](presets)。预设只通过公开入口使用引擎。引擎包可以单独构建，源码与包清单均不得依赖预设或演示项目。

| 包 | 职责 |
| --- | --- |
| @ningine/core | 无 DOM 的模拟内核、属性列、标签位集、命令、事件和回放。只有 physics.ts 接触 Rapier。 |
| @ningine/compiler | Node 端解析 `.ning`，通过 Ajv 校验后解析引用，生成可序列化的 CompiledProject。 |
| @ningine/game | 按名称读取定义和状态，装配实体，调度系统，推进模拟和回放。依赖 core 和编译器的纯数据 runtime。 |
| @ningine/player | 帧调度、性能统计、呈现条件和点选响应。依赖 core 和 game/clock，无 DOM 或图形依赖。 |
| @ningine/navigation | 独立的多层格网与加权流场，无物理、画面或游戏数据依赖。 |
| @ningine/renderer-three | 可选的 Three.js 舞台、相机、插值、实例批次、纹理、区块和粒子工具。 |
| @ningine/renderer-webgl | 拥有画布、OGL 资源、相机、尺寸适配和点选。仅从 player 和 core 导入类型。 |
| @ningine/browser | 浏览器入口、WASM 加载、帧调度、错误展示及渲染器装配。独立子路径提供资源下载和 Web Audio 合成。 |
| @ningine/presets | 通过九个子路径分别导入行为、材质、地形、植被、造型、特效、光照、控制和音频。 |
| @ningine/elements | 独立演示项目，只有包元数据与 `.ning` 文件。 |

`compileProject(readProject(directory))` 返回版本、模拟定义、预制体、场景和表现数据。宿主先用 `initPhysics(instantiate)` 注入 WASM 加载器，随后调用 `createSim(project.definitions)` 和 `loadScene(sim, project.scenes[0])`。使用 `stepSim(sim)` 推进一步，通过 `viewOf(sim)` 只读查询。读取事件后调用 `clearEvents(sim)`，结束时用 `destroySim(sim)` 释放 WASM 内存。编译产物在模拟期间按只读数据使用。

- 属性 ID 是 definitions.attributes 的下标，标签 ID 是 definitions.tags 的下标。通过 `view.hasAttribute(point, id)`、`view.baseAttribute(point, id)`、`view.attribute(point, id)` 和 `view.hasTag(point, id)` 查询存在性、基础值、生效值和标签。运行中生成物体也会初始化所有属性和标签。
- 编译器的 `generateTypes(project)` 返回属性和标签名称的 TypeScript 联合类型源码。`project.prefabs[name].parts` 将部位名映射到局部下标。浏览器可从 `@ningine/compiler/runtime` 导入 `instantiatePrefab(project, name, { position, rotation, overrides })`。覆盖键写成 `部位名.属性名`，未知名称、非有限值和越界值会报错。可选的 `perPoint(point, index)` 返回 `{ attributes, addTags }`，在具名覆盖前应用。
- 视图的 `objectFixed(id)` 和 `objectMass(id)` 返回固定标记和刚体质量。`objectVelocity(id, out)`、`objectAngularVelocity(id, out)`、`objectCenterOfMass(id, out)` 依次查询世界坐标中的重心线速度、角速度和重心，写入调用者提供的三个数。失效编号返回 false、0 或零向量。`nearby(point, radius, out)` 按点编号升序将球内其他存活点写入 Int32Array，包含边界，返回实际写入数。
- `spawn` 可携带安全整数 `requestId`、字符串 `label` 和世界线速度 `velocity: [vx, vy, vz]`。每条命令产生一条 `OBJECT_SPAWNED` 事件，含 requestId、label、object 和生成时的 points 快照。场景加载和拆分不发该事件。`POINT_REMOVED` 与 `OBJECT_REMOVED` 的 position 分别是形状中心和刚体原点的最后世界坐标。
- `{ type: 'setAttribute', point, attribute, value }` 通过命令日志回放，沿用原生规律的基础值写入语义。值按属性范围限制，发生变化后唤醒该点，临时修正在规律步重算。已移除的点和缺失属性跳过，非法属性编号、非有限数值报错。
- 通过 `createSim(definitions, { observeModifiers: ['HeatRadiation'] })` 订阅永久效果。读取 `view.events` 里的 `MODIFIER_APPLIED`，`modifier` 为规律名，`point` 为来源，`other` 为目标。每步按规律、来源、目标去重。订阅只影响事件，不参与模拟指纹。未知规律和仅含临时修正的规律会在创建时报错。
- 基础值或标签有净变化时报告最终写入来源。Set 覆盖之前的贡献，后续非零加减保留各自来源，标签取最后一次写入。若目标同批移除，仅报告申请移除的规律，在 `POINT_REMOVED` 前发出。临时修正后的最终属性值请用 `onAttributeChange` 观察。
- `createSim` 的 `onTagChange(point, id, present)` 在规律步移除和拆分后通知存活点的最终标签变化，包含更换材料，每点每标签至多一次。初始标签可在场景加载或生成后从视图读取。
- 可向 createSim 传入 `onShapeReady(point, read)` 和 `onAttributeChange(point, id, value)`。创建或拆分重建碰撞体时用 `read(id)` 初始化，之后只在规律步末通知最终生效值变化，每点每属性至多一次。当前 Friction 示例没有绑定 Rapier 摩擦。
- 连续三维坐标，Y 轴向上。每个物体是一个刚体，每个部位点是一个碰撞形状。盒子参数为半边长，旋转用单位四元数。连接是逻辑关系，不要求形状接触。
- 外部用 enqueueCommand 发送 impulse、spawn、setAttribute 或 remove。实时命令和回放在入队时保存快照并校验，调用方随后可复用物体描述和初速度数组。物体和点编号须为安全整数，冲量、作用点、初速度和属性值须能表示为有限的 Float32。无效命令同步抛错，不入队也不写入日志。每个物理步先按队列顺序执行命令，再执行物理。到达规律步后运行已注册的原生规律和数据 Modifier。原生规律主要供测试夹具使用，立即写入。数据规律延迟提交。
- 同批点按编号排序去重移除，再按物体编号处理消失与拆分。保留最小点编号的一块沿用原物体，其余按最小点编号分配新物体，角速度不变，线速度按新重心换算。点和物体编号不回收。事件顺序为 POINT_REMOVED、OBJECT_REMOVED、OBJECT_SPLIT。
- 命令日志可 JSON 往返。replay 在第一步之前检查场景名、初始状态、模拟定义及执行版本指纹、Rapier 版本。颜色和取景框不参与校验。使用原生规律时需自行按同一顺序注册。执行指纹包含 StrictMath 版本，0.1 日志不能直接回放。
- 构建时 esbuild 用转发模块替换 Rapier 的 WASM 导入，运行平台提供 performance.now 和 WebAssembly。升级 Rapier 时要复核胶水模块与确定性结果。

### 用 Game 开发游戏

下面的例子沿用 [火炬示例](examples/torches.mjs) 的 WASM 初始化和已编译的 `data`，可在同一个进程里构建场景、模拟和回放。

```ts
import { Game, Project, SceneBuilder, runSteps } from '@ningine/game';

const project = new Project(data);
const builder = new SceneBuilder(project);
builder.box('Stone', { position: [0, -0.5, 0], halfExtents: [4, 0.5, 4], fixed: true });
const torch = builder.prefab('Torch', { position: [0, 0, 0] });
const scene = builder.build('Garden');
const game = new Game(project, { scene, trackPoints: true });
try {
  const heat = game.watchPoints({ attributes: ['Temperature'], tags: [], writes: true });
  game.setAttribute(torch.part('head'), 'Temperature', 500);
  runSteps(game, 60, {
    afterStep() {
      for (const p of heat.pending) {
        if (game.view.pointAlive[p]) console.log(p, game.attribute(p, 'Temperature'));
      }
      heat.pending.clear();
    },
  });
  heat.dispose();

  const record = game.captureReplay();
  const copy = new Game(project, { scene, replay: record.log });
  try {
    runSteps(copy, record.tick);
    if (!copy.verifyReplay(record)) throw new Error('回放不一致');
  } finally { copy.destroy(); }
} finally { game.destroy(); }
```

- [场景](packages/game/scene.ts) 按追加顺序分配初始编号。可用 `project.createPoint` 和 `gridConnections` 组合物体，或直接调用 `add`、`box`、`sphere`、`prefab`。盒子使用半边长。默认根据旋转后的形状计算包围盒，空场景需显式给出边界。构建后将物体描述当作只读数据使用。
- [预制体实例](packages/game/instance.ts) 用 `game.instance(spawnEvent, prefabName)` 或生成时的点列表绑定。调用者提供匹配的预制体名。`part(name)` 保留原点编号，`objectOf(name)` 跟随拆分，移除后返回 null。
- [变化订阅](packages/game/changes.ts) 需要 `trackPoints: true`。每个订阅单独收集存活点初值、生成、拆分、移除及规律步净变化。省略属性或标签过滤器表示全选，空数组表示忽略。显示层可选 `writes: true`，外部命令写入后和本轮规律结算时都会提示重读。`pending` 只表示需要刷新，消费后调用 `clear()`。用 `new PointSet(game, predicate, filter).points` 按需维护匹配集合，过滤器须覆盖判断所需的全部字段。换局时调用订阅的 `dispose()`。
- [查询](packages/game/query.ts) 支持 `game.query.nearby(pointOrXYZ, radius)`、`box(center, halfExtents)`、`cylinder(center, radius, halfHeight)`、`nearest(center, radius, accept?)`。按形状中心判断，包含边界，点编号升序，传入来源点时排除自身。迭代中不要步进。`dynamicWithin` 按动态刚体原点筛选，`groundAt(x, z, from, depth)` 返回射线命中高度或 null。`changeVelocity` 按当前质量把速度增量换成普通冲量命令。
- [时间](packages/game/clock.ts) 由宿主提供。默认以秒调用 `clock.advance(dt * speed, step, maxSteps, remaining)`，回放时传入剩余步数。追帧超过上限后按构造时指定的余量比例保留时间，抵达末尾时 `clock.alpha` 为 1。渲染器挂载时用 `game.setInterpolation(true)` 开启变换历史，卸载时关闭。无头运行默认不复制。`ticks` 按秒四舍五入，`intervalTicks` 至少为一步，`TickQueue` 同步数按加入顺序取出。游戏自己选择定时任务和种子，`Rng` 的玩法和表现序列可分别创建。
- [无头运行](packages/game/headless.ts) 也可传入自定义的 `Session`。每次步进前检查 `until`，步进后立即调用 `afterStep`，可选 `now` 只测量步进耗时。宿主负责释放资源。回放记录包含命令日志、终止步和模拟哈希，另存玩法所需的初始布置等数据。跳过规律的 `settle()` 沙盘不支持导出回放。

### 从实体源文件编译

[编译器](packages/compiler/entities.mjs) 递归发现含 `entity` 的 `.ning` 文件。专属的 `prefab`、`material` 和 `resources` 可以和实体写在一个文件中，其他实体也能按名称复用。`compileContent(readProject(directory))` 返回以下字段。

| 字段 | 内容 |
| --- | --- |
| `project` | 与 `compileProject` 相同的项目数据。实体的行为和外观、具名扩展资源、源码位置均留在模拟项目之外。 |
| `entities` | 具体实体按 `order` 升序排列，未指定的排在最后，同序按 ID 排列。每项含 `id`、`kind`、`order`、`logic`、`appearance` 和 `feedback`。 |
| `resources` | 以组名、资源名索引的原始数据。同组同名会报错。 |
| `inspect(id)` | 展开后的定义、继承链、字段来源及命名部位的初值。初值包含实体覆盖，运行时的关卡倍率和命令另行计算。 |
| `resourceSource(group, name)` | 资源的文件、行号和列号。未知资源返回 `undefined`。 |

`entity.extends` 引用另一实体的 ID。`abstract: true` 仅定义模板。`abstract` 和 `order` 只对本文件有效。其余字段按对象递归合并，数组整体替换，允许为 null 的可选字段可以用 null 清除。具体实体必须有 `kind`、`body.prefab`、`body.anchor`。同一继承链保持相同的 `kind`。实体继承与物理预制体的 `extends` 各自独立。

`body`、`behavior` 和 `gameplay` 展开到同一份 `logic`，跨区同名字段会报错。游戏按类型把这些记录交给 `EntityCatalog`，单独解析 `appearance` 和 `feedback`。编译器负责结构、继承和物理引用。宿主负责组件注册、资源引用、特有字段和生成目标。参见 [Myriad 的实体装配](demos/myriad/README.md#实体装配)。

### 装配实体与调度行为

[EntityCatalog](packages/game/entities.ts) 在载入项目时按声明顺序检查 `requires`、调用 `validate(plan)`，并为每种定义编好各阶段的共享函数列表。同一个 `Project` 的多局游戏可复用目录。每局的 `game.entities` 独立管理锚点、部位归属和组件数据。

以下代码沿用火炬示例中的 `data` 和物理初始化。所有灯共享一份 `sync` 实现，每盏灯的灯头归属保存在自己的数据行。

```ts
import { ComponentData, EntityCatalog, Game, Project, type EntityDefinition } from '@ningine/game';

const project = new Project(data);
const head = new ComponentData(() => ({ body: null as number | null }));
const lamps = new EntityCatalog<undefined, EntityDefinition, number>(project, {
  lamp: { prefab: 'Torch', anchor: 'base', overrides: { 'head.Temperature': 500 }, components: ['watch'] },
}, {
  components: {
    watch: {
      columns: [head],
      sync(_context, entity) {
        entity.get(head).body = entity.instance.objectOf('head');
      },
    },
  },
});
const game = new Game(project, { scene: 'Torches' });
try {
  const live = lamps.attach(game, undefined, { create: (_, entity) => entity.point });
  game.spawn(lamps.get('lamp').instantiate({ position: [1.1, 0, 0] }), { label: 'lamp' });
  game.step();
  const heads = game.entities.column(head);
  for (const base of live.keys()) console.log(base, heads.get(base)?.body);
} finally { game.destroy(); }
```

**身份和数据归属**

- `plan.root` 是锚点描述，`plan.initialValue(attribute, part?)` 读取变体初值。实例化时依次应用实体 `overrides`、单次 `perPoint` 和单次 `overrides`。模拟属性、标签和物理变换以当前 `game.view` 为准。
- `attach` 按生成回执的 `label` 查找定义。多个目录应分别用 `identify(event)` 筛选自己的回执，返回 `undefined` 跳过。每个点只能绑定一次。返回的只读 Map 以锚点为键，按生成顺序保存该目录的存活状态。用 `game.entities.part(point)` 跨目录查询实体 ID 和局部部位序号。拆分后仍用 `instance.objectOf` 查询实时刚体。
- `ComponentData` 对象本身标识数据列。注册表的 `columns` 适用于整类实体，组件和控制器的 `columns` 只分配给装配了它们的实例。同一列声明多次只创建一行。工厂 `(entity, spawn) => value` 应为可变数据返回新对象。`entity.get(key)` 读取本实体的行，未分配时抛错。用 `game.entities.column(key)` 获取按锚点索引的只读 Map，支持按列遍历。Map 中的行由所属系统更新。

**调度与生命周期**

[Game.use](packages/game/index.ts) 注册时将系统加入对应阶段，按注册顺序执行。单个目录按实体生成顺序推进，每个实体内部按组件声明顺序执行。影响命令和随机数的操作保持原有顺序。

| 阶段 | 行为 |
| --- | --- |
| 生成回执 | 分配列，调用绑定的 `create(context, entity, spawn)`，再依次调用组件和控制器的 `init(context, entity, state, spawn)`。全部成功后登记存活状态。失败时逆序释放已初始化的行为，删除本次分配的行，报告实体和失败环节。 |
| 实战 `before` | `active(context)` 允许时执行 `update(context, entity, state, tick)`。若有控制器，先执行控制器，只有返回 `true` 才继续本步的组件组合。 |
| 模拟及 `event` | 模拟内核负责物理和规律。按事件顺序分发 `split` 与 `removed`，末参数为事件。锚点移除时先撤销存活登记和部位关联，通知移除后逆序释放。 |
| `after` | 调用 `sync(context, entity, state, tick, rule)` 刷新派生状态。 |
| 回放 | 用录制命令代替 `before`，照常分发事件并同步。随后按需调用 `replay(context, entity, state, tick)` 还原表现或控制阶段。命令日志不保存自定义列。 |
| 沙盘与销毁 | `settle` 只分发事件。销毁游戏时逆注册顺序清理系统，目录内逆生成顺序清理存活实例。`dispose(context, entity, state)` 仍可读取数据行，随后清除该行。 |

**从旧版行为接口迁移**

`.ning` 的组件名称和控制器引用保持不变。TypeScript 或 JavaScript 扩展需要迁移。将旧 `mount` 返回对象上的方法直接写在组件定义上，把闭包内的可变状态移入 `ComponentData`。共享函数使用显式参数获取实例数据。配置通过 `entity.plan.data` 读取，生成事件仅传给数据工厂、`create` 和 `init`。控制器原先调用 `run()` 的分支改为返回 `true`，每步最多执行一次组合，需要观察执行结果时使用 `sync`。

### 可选导航和 Three.js 渲染

[Navigation](packages/navigation/index.ts) 接受宽度、深度、表面数组、可选静态障碍、爬升与下落限制和净空高度。同一个 x/z 格可以有多层。用 `setGoals` 选终点，调用 `solve((node, bottom, top, weight) => cost)` 计算流场，代价为非负数，null 表示禁行。动态障碍先 `resetObstacles()` 再 `addObstacle(...)`。改变目标或障碍后需重新求解。读取 `next`、`dist` 或 `route`。默认按平面距离计费，`locate` 选择距脚底最近的有效格心。`route(x, z, y)` 中的 y 是脚底高度。可以用 `edgeCost(distance, rise)` 自定义爬坡代价，用 `locateScore(horizontal, above, sameCell)` 自定义落脚层，返回 Infinity 排除候选。参考 [Myriad 的通行策略](demos/myriad/src/game/navigation.ts)。

**从最小示例开始。** 运行 `npm run example` 可单独验证无界面的模拟。要给同一场景加画面，参考 [自定义火炬渲染](examples/custom-renderer.ts)。示例直接用 `MeshBasicMaterial` 表示冷热，点击「推进 1 秒」可看到第二支火炬变色，60 步时哈希为 `54f00791`。仓库内可以复用 Myriad 的 Three.js 安装。

```bash
npm ci --prefix demos/myriad/vendor
npm run example:three
```

[Three.js 组件](packages/renderer-three/index.ts) 只在类型层面引用 Game。渲染器通过 `view.transformStride` 读取每个物体在 `view.transforms` 中所占的长度。插值只需 `Poses`，实例绘制只需 `PartSource`。可以传入 Game，或由宿主实现[独立数据源](demos/myriad/src/present.ts)。

- `RenderStage` 创建场景、相机和渲染器。调用 `resize(width, height, pixelRatio)` 和 `draw(dt)` 即可直绘。按需用 `postprocess()` 添加后处理。舞台的 `dispose()` 释放渲染器、后处理和自建环境贴图，宿主负责自己加入场景的对象。对独占的网格子树可调用 `disposeOwned`，一次调用中共享的几何体、材质只释放一次，贴图需要显式传入。
- `OrbitCamera` 负责取景、平移、旋转、缩放和射线。`CanvasInput` 跟踪指针、双指变换和键盘，派生类映射动作。销毁时调用 `dispose()` 解绑事件。
- `PartMeshes` 由调用方提供几何体和材质工厂。`sync(game, alpha, keyOf)` 缓存每个部位的外观键，返回 null 跳过，换局或改变映射后调用 `rebind()`。批次释放几何体副本及工厂创建的材质，原几何体由宿主释放。`PointBatch` 支持逐帧 `add` 和 `finish`，材质归调用者。
- `bakeTextures` 接收片元着色器、颜色附件和逐层参数。`standardSurface` 把自定义采样接入标准材质的光照和阴影。`PointTexture` 的子类自行选择每点像素数和编码方式。通过 `subscribe(updates)` 绑定一份独占的 `PointUpdates`，可由 `game.watchPoints(filter)` 提供。换绑或销毁纹理时释放上一份订阅。
- `ChunkMeshes` 把多次 `invalidate` 合并成一次 `flush`。`GridMeshes` 跟踪支撑点变化，`columnGeometry` 生成柱体的可见面，`tileGeometry` 生成水平格面，`scatter` 按密度和种子生成实例变换。
- `ParticlePool` 管理粒子寿命、运动与批量绘制，类型编号由自定义片元着色器解释。`PointLights` 与 `RibbonBatch` 可独立使用。
- 浏览器还可分别从 `@ningine/browser/assets` 导入 `fetchBuffer` 获取下载进度，从 `@ningine/browser/audio` 导入 `AudioSynth` 合成波形和噪声。在用户操作中调用 `start()`，把 `currentTime` 加上延迟秒数作为 `tone` 或 `noiseHit` 的首个参数。用 `playCue` 调度多层音效，用完调用 `dispose()`。

渲染器的 `geometry.pieces` 支持按平移量 `copy` 复制或用 `pair` 左右成对放置。自定义三角面可用 `{ shape: 'triangles', vertices }`，每三个 xyz 顶点组成一个面。`geometry.paint` 写入顶点颜色和分组编号，`geometry.strip` 按截面宽度构造条带。`svgTexture` 先绘制底图，在图像就绪后重绘，调用方持有并释放纹理。`PointTexture` 的子类可用 `fadeChannel` 更新瞬时强度。

### 选择预设

行为预设可在无头模拟中使用，与画面及音频预设相互独立。按 `@ningine/presets/子路径` 导入，包根没有统一入口。参考 [Myriad 的画面装配](demos/myriad/src/render/view.ts)。

| 子路径 | 提供的实现 |
| --- | --- |
| [behaviors](presets/behaviors) | `pursuit` 提供移动、脱困与追踪，`sensors`、`action` 和 `actuator` 提供目标选择、动作和实例状态 |
| [materials](presets/materials) | `surfaceBaker`、22 个具名配方、全集 `surfaces`、三平面采样和使用双像素状态的 `SurfaceMeshes` |
| [terrain](presets/terrain) | `ColumnTerrain` 的分层表面与遮蔽，`FluidLayers` 的水、熔岩和冰 |
| [vegetation](presets/vegetation) | `GrassField` 的草簇造型、风摆和状态响应 |
| [geometry](presets/geometry) | 石块、树干、树冠和晶簇 |
| [lighting](presets/lighting) | `Stage`、`StageTheme`、`detectQuality`，提供天空、光雾、阴影、泛光和调色 |
| [effects](presets/effects) | `ParticleEffects`、`ParticleKind`、闪电、冲击波和闪光 |
| [controls](presets/controls) | `CameraRig` 的俯视、跟随和震屏，`MapControls` 的键鼠、触摸与工具手势 |
| [audio](presets/audio) | `AmbientSynth` 的环境声与配乐。在用户操作中调用 `start()`，用 `setMusic` 选择调式，每帧 `tick(dt)`，结束时 `dispose()` |

按需选择配方时，直接导入需要的名称。还可以追加自己的 GLSL 配方，参考 [Myriad 的三个扩展配方](demos/myriad/src/render/texgen.ts)。

```ts
import { rock, snow, surfaceBaker } from '@ningine/presets/materials';

const bake = surfaceBaker({ rock, snow });
const atlas = bake(stage.renderer, [
  ['Cliff', { recipe: 'rock', colors: ['#332e29', '#877764', '#b9a993'] }],
  ['Cap', { recipe: 'snow', colors: ['#bfd0dd', '#e6f0ff', '#ffffff'] }],
], 256);
```

`ColumnTerrain` 的 `side`、`cap` 使用 `atlas.index` 中的层号。初次和换局调用 `bind(view)`，支撑点移除时调用 `removed(point)`，再按帧 `sync(view)`。地表、草丛、液面和 `SurfaceMeshes` 共用[双像素状态布局](presets/materials/state.ts)，[游戏](demos/myriad/src/render/state.ts)负责把属性写入通道。所有使用者释放后调用 `atlas.dispose()`。

独立 ESM 输出到 `dist/navigation/index.mjs`、`dist/renderer-three/index.mjs` 和 `dist/presets/<子路径>.mjs`。部署预设时保留共享分块。行为预设把 `@ningine/game` 留作外部依赖，使用独立 ESM 时将它解析到宿主使用的同一份 `dist/game/index.mjs`。浏览器可通过 import map 映射 `three`、`three/`（Three.js 0.187.0，含 examples/jsm）和 `@ningine/renderer-three`。音频预设可独立使用。

### 播放器与可拆卸渲染器

`run(platform, project, options)` 的第三个参数现为选项对象。场景名移至 `options.scene`，省略 `options.renderer` 即可无图形运行。宿主提供 [Platform](packages/player/types.ts) 中的 WASM 加载、单调时钟和异步帧调度服务。`requestFrame` 返回取消函数。调试文字输出可选，宿主无需提供画布、窗口或指针事件。

```ts
import { run } from '@ningine/player';

const app = await run(platform, project, { scene: 'Bridge' });
// 宿主在需要画面时再加载具体实现。host 是有明确宽高的容器。
const { webGLRenderer } = await import('@ningine/renderer-webgl');
app.setRenderer(webGLRenderer(host));
app.setRenderer(null); // 卸载后模拟仍在推进
app.destroy();         // 停止调度并释放当前渲染器和模拟
```

自定义渲染器实现 `RendererFactory`。工厂接收只读模拟视图 `sim`、场景范围 `bounds`、颜色查询 `colorOf` 和命中回调 `onPick`，同步返回包含 `render()`、`dispose()` 的实例。每帧推进完成后绘制，暂停时仍可绘制。播放器负责将点选转换为命令，卸载后忽略旧实例发来的点选。

切换时先销毁旧实例，再创建新实例，保留场景、步数和暂停状态。运行中切换失败时异常交给调用者，播放器继续无图形运行。工厂负责清理创建失败前已分配的资源。启动或帧执行失败时播放器自动释放已接管的资源。`destroy()` 可重复调用，销毁后不要继续使用模拟视图。

### 出错处理

编译器报告 `.ning` 文件和行列，校验错误还包含字段路径。模拟开始推进后，`stepPhysics`、`stepRules` 和 `stepSim` 共用同一个错误出口。捕获 `SimulationError` 后可通过 `phase`（physics 或 rules）、`tick`、`location` 查看失败位置，`cause` 保留原始异常。物理步的 tick 与命令日志一致，表示已完成的步数。

失败时可能已经提交部分操作，后续推进会抛出同一个错误。宿主应销毁该模拟并重新创建。浏览器会展开「模拟信息」显示错误，可用「重新开始」重载项目。编译和回放开始前的校验失败不会触发模拟停机。

## 验证

| 命令 | 检查 |
| --- | --- |
| npm test | 类型、包边界、模拟行为、回放、数据编译、导航、演示与网页构建 |
| npm run test:core | 独立构建核心，运行 43 项行为测试和 600 步 Node、Bun 确定性对照，无需演示、播放器或编译器 |
| npm run test:game | 名称校验、命令、规律事件、标签通知、逐步回放和无头场景基准 |
| npm run test:bundles | 用 esbuild 检查独立模拟、独立渲染、预设、自定义示例和 Myriad 的实际依赖与输出 |
| npm run test:myriad | 独立检查 Myriad 类型、业务回归与网页构建，首次运行先安装 [渲染依赖](demos/myriad/README.md) |
| npm run test:player | Node 和 Bun 上独立验证无图形运行、帧调度、渲染器替换、点选及资源释放 |
| npm run test:content | 数据错误、纯数据信号传播、冲突、动态生成、3 个演示的状态和事件 |
| npm run test:content:determinism | Node 和 Bun 上的演示基准 |

CI 在 Linux x64 跑完整测试，Linux arm64 和 macOS arm64 跑确定性测试。测试按稳定行为增长，材料和场景用统一校验，避免枚举两两组合。调试和 2005 点压力场景保留在 tests/data 中作为夹具。

所有平台和运行时也逐项核对 [StrictMath 固定向量](tests/strictMath.txt)。每行依次为函数名、参数和期望值，数值为高位在前的 IEEE 754 双精度十六进制表示。基准来自独立编译的 fdlibm 5.3 C 实现，禁用内建函数、严格别名优化及浮点融合。保留正负零，NaN 统一编码为 `7ff8000000000000`。

基准变更必须说明原因。0.2 移除逐点 Modifier 绑定，将属性存在性和生效值纳入状态哈希，600 步核心基准由 `a12cf599` 变为 `8c50e228`。演示基准还反映燃点缺省和温差公式的变化。Rapier 仍为 0.21.0。
