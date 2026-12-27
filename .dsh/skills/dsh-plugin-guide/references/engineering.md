# 第三方 DSH 插件工程规范（官方蒸馏）

> 定位：面向本仓库第三方 DSH 插件开发（host + client 双面包）。官方规则中与本仓库既有约定重叠处标注「本项目 AGENTS.md 已有」；冲突时以本项目 AGENTS.md 与当前宿主实测为准。UI 样式、插件页槽位、打包清单与图标规范不在此重复。

## 1. 插件导出形态与入口（适用于：两者）

- 函数插件：具名导出 `name` / `inject` / `Config` / `apply`；`Config` 同时以 `interface` 与 Schemastery schema 值两种形态存在。
- 服务插件：默认导出服务类，由 Loader 加载。两种形态不得混用：函数插件的四件套旁再加 `export default` 会让 Loader 丢弃该插件的命名空间。
- Host 入口只导出 Loader 所需、Service Definition 类与错误类；测试从包内源码相对路径导入，绝不为测试增加第五个导出。
- Client 入口（`/client`）是公开浏览器 API：只导出 Cordis 加载所需（`apply` / `inject` / `Config`）、供组件类型消费的 store 工厂（`ReturnType<typeof createXXXStore>`）与共享类型；组件、纯函数、常量、store 句柄保持内部。
- 功能插件不得运行时 import 或 re-export 另一个功能插件的值，也不得靠 `dsh.client.external` 获得它们；跨插件用 `import type` + 注入的 Cordis 服务 + slots。
- 客户端 manifest 声明 `dsh.client.platform: 'web'` 与 `./client` 导出；`immediately` 仅用于基础设施；`dsh.client.inject` 只是提示，激活顺序由 Cordis 服务 `inject` 决定。
- 包模块顶层不使用 `await` / `for await` / `await using`；异步工作在显式函数里启动并自行处理 rejection。
- `package.json` 的 `exports` 只用标准键：`.`、`./client`、`./types`、`./src/*`、`./package.json`、`./locale/*.json`、`./cordis.patch.yml`；`files` 覆盖全部运行时相对 import 与产物。本项目 AGENTS.md 已有：`locale/*.json`、`docs`、`icon.svg` 的 `exports` / `files` 规则。
- 不新增自定义 `resolve` 钩子，也不为单个 specifier 打补丁。
- 一个 UI 功能 = 一个插件包；多域包按域隔离，只在 `apply` 里注册，禁止模块级副作用。

## 2. 注册即 effect 与生命周期/HMR（适用于：两者）

- 一切贡献都经 `ctx.effect()` / `ctx.on()`；注册表 `register()` 返回 disposer，必须接住并挂到当前 fiber 的 effect scope，fiber 卸载/热重载时撤销。本项目 AGENTS.md 已有：host 路由注册必须 `ctx.effect(() => ctx.webServer.register(…), '<label>')`。
- 插件绝不读取 Cordis 根上下文（`ctx[Context.root]`、`symbols.root`、`Symbol.for('cordis.root')`）：读服务走 `inject`，需要观察所有 scope 的监听器显式传 `{ global: true }`。
- `dispose` 必须达到完全停稳：发出终止/中止后等待子进程退出；完成清理与最终持久化所需的资源、监听器保留到消费方结束。
- 分发器逐个隔离并报告监听器异常，不让分发 promise reject，也不阻断后续监听器；抛异常监听器的所有者按错误处理规范修复其改动的状态，仅捕获不等于恢复。
- 一次异步操作由一个生命周期控制器或事务表达；拆出独立的就绪、取消、释放、预留或哨兵状态时，必须有独立所有者或落定时刻。
- 后台任务保有与前台相同的清理、报告与所有权义务；重试须可安全重复、可取消、有明确所有者与预算。

## 3. inject 与 ctx.get（适用于：两者）

- 已声明依赖用 `ctx.<name>`；可选服务用 `ctx.get(name)`。属性代理对拓扑敏感，`ctx.get` 读全局服务存储；不要用属性访问兜底可选服务。
- 所需服务写进 `inject` 数组，让 Cordis 等待服务就绪；模块图 `external` 与 Cordis 服务 `inject` 是不同层，不混用。

## 4. Config 与失败要响亮（适用于：两者）

- 插件禁止硬编码可调项：随部署变化的选择必须是经校验、可在 `cordis.yml` 改动的 `Config` 字段；`DEFAULT_*` 常量或测试钩子不算可配置。协议常量、外部规范、安全不变量保持固定。
- 显式优于隐式：默认值在拥有该实现的 `resolve(request): Spec` 步骤里产生，不在 `run()` 里埋 `?? default`。
- 配置错误在加载时失败（自包含时），否则在最早可解析点失败；绝不静默跳过缺失的引用对象。本项目 AGENTS.md 已有：`markVolatile()` 降级调用与 schema 默认兜底。
- 变更输入按旧值效果分级（G.9）：无效果值忽略且不报错（如空列表、显式默认值）；效果丢失值不失败但要能让写入方得知；不可忽略值（例如关闭保护、禁止写入的开关）必须失败并给出原因与替代方式。禁止对已移除字段一律 `z.never()` 拒绝一切取值。
- 独立条目（提供方路由、preset、账号等有自身标识、可独立增删者）经注册表注册，每个条目一个插件与一行配置；注册表服务的 `register(entry)` 返回 disposer，不要把条目清单塞进单个插件的 `Config`（B.2）。
- 公开默认值、公开操作集、格式或引入的外部概念要有当前消费方证据或相关先例，否则要求显式取值或推迟。

## 5. 边界校验与类型（适用于：两者）

- 信任同进程类型化边界：不要为静态接口已要求的值增加运行时校验、兜底或敌意输入测试。运行时校验只发生在 parser / config、队列、模型或工具 JSON、持久化文件、worker、进程、线缆边界。
- 在集成处把外部数据转换为领域类型（G.7）：领域类型不得暴露供应商专属字段或状态码；写回外部系统时在同一处转回。
- 让类型无法表示无效状态（G.8）：可辨识联合 + 显式判别；切换判别标签，闭合联合以 `assertNever` 收尾，可合并扩展的联合走有文档的默认分支。
- 外部输入先运行时校验再解析成已验证类型；无法得到合法值时拒绝。生命周期转换若输入未保证阶段合法，先检查阶段再构造下一合法变体。
- 可选输入必须写明传入与不传入两种行为；`?.` / `??` 不得用来替代「字段是否存在」的判断。未知、空集合/空串、字段不存在是三件不同事实，用三个表示（如 `{ kind: 'unknown' | 'empty' | 'value' }`），不压平成同一个 `null`/`undefined`。
- 只存状态，派生值用函数/方法计算（G.4）；缓存仅用于性能且只有一个所有者，记录其反映的输入版本，可删除而不影响正确性。
- 不写嵌套条件表达式（G.5）；只用 `condition ? A : B`，操作数保持字面量级或简单短路形式。
- 公共接口参数不使用回调（G.2），改用 `Promise`、`AsyncIterable`、类型化事件（`ctx.on()`）或服务；事件处理函数、`ctx.on` 监听器、waterfall 的 `next()` 与同步不保留的回调除外。
- 不新增到 `unknown` 的断言（`as unknown` / `<unknown>`）；用类型化取值或运行时校验替代。
- 不透明跨边界 id 使用 `Branded<B>`（`dsh-brand`），禁止裸 `string`。
- 对完整结果施加界限（字节、token、条目、时间）：在完整发出/保留值（含包装与元数据）已知处限制；覆盖极小值、精确上限、超大单块与多字节字节上限。
- 每个抽象、状态机、选项、防御性拷贝与兼容路径都绑定当前契约或生产消费方。

## 6. 状态、事件与能力 seam（适用于：两者）

- 状态只在提交点发布：操作成功后才发通知、更新派生状态；缓存、提示、UI 回显、重放与查询视图从同一权威来源派生。
- 共享状态必须有所有者（服务或实例字段）；禁止模块级缓存、单例、全局 `WeakMap`、`Symbol.for` / `globalThis` / `window.__X__` 旁路；不新增全局 `active` / `current` / `selection` / `viewId` 单例。共享状态经 `inject` 取得。
- 异步状态不是同步状态：不要用 `whenIdle()` / `agent/status` 代表某条 `followup()` 的结果；需要逐次结果时显式定义区间（如从持久 inbox 回执到下一次 `idle`），并把输出描述为该区间的输出。
- 时序不承载正确性：正确性来自具名调用点与显式状态，不来自 `microtask`、`setTimeout`、`queueMicrotask` 或渲染 effect 的落点。
- 类型化事件用 declaration merging 扩展；事件 JSDoc 写 `@mode` 与载荷 `@param`；waterfall 监听器必须调用 `next()` 才委托给下游。
- 用生命周期事件驱动插件工作，不用轮询 Agent/Session 状态的循环（B.1）：轮次/消息边界监听 `session/event`；轮次结束前追加事件监听 `agent/turn-stopping`；模型请求前监听 `agent/pre-step`；空闲/运行切换监听 `agent/status`。`session/event` 监听器不得向正在发布该事件的 Session 追加事件。
- 能力 seam 按 definition / provider / consumer 划分，为全部当前消费方设计 Service Definition；工具 schema、Loader、UI、传输与 provider 专属行为留在消费者或提供方，不让单一消费者决定服务契约；只有一个内部调用者的公共服务方法改为私有能力闭包。
- 基础设施（runtime、controller、manager、gateway、共享列表/渲染管线）不承载业务分支与业务专用字段（G.6）；业务能力经 registry、`slots.inject`、waterfall、事件订阅接入，注册表持有结构与 disposal 生命周期，不持有业务判定表。
- 插件贡献走文档化扩展点，不改核心 agent loop；新行为放在拥有它的插件或服务里。
- 发起方拥有的私有链：编排入口取回 Agent 并派生 `agent.session`，局部 helper 闭包持有；`Agent` 与 `Session` 在生命周期、会话日志、服务、权限、worker/进程、持久化与线缆接口保持显式，不把叶子 helper 从 `Session` 放宽为 `Context`。
- 每个模型可见输入必须可从会话日志重建（模型可见 ⟺ 已记录）；新增模型可见输入同时新增会话事件。
- 工具说明写进该工具的 schema `description`，不写进系统提示词段落（P.1）；仅在涉及两个及以上工具的关系规则（如先读后改）或跨工具调用习惯时新增系统提示词段落。模型可见文本只包含任务相关概念，不出现 UI、传输或实现词汇。

## 7. 副作用、清理与安全（适用于：两者）

- 可能被符号链接或 Windows junction 的路径删除前先 `lstatSync().isSymbolicLink()`，用 `unlinkSync` 删链接本身；只有真实目录才用带 `recursive` 的 `rmSync`（Windows 对 junction 调 `rmSync` 会抛 `ERR_FS_EISDIR`）。
- 不可信输出不继承环境变量、不写可预测路径：子进程环境移除匹配 `*KEY*` / `*SECRET*` / `*TOKEN*` / `*PASSWORD*` 的项；临时与 spill 文件放在权限 0700 的私有目录，随机文件名，以 `'wx'` + `0o600` 独占打开。
- 保留超过本次操作的字符串摘录（Session 事件、工具结果 `meta` 等）先复制，避免 V8 切片（长度 ≥13 的 `slice` / `substring` / `split` / 正则捕获）长期引用整个大字符串；可用 `Buffer.from(text, 'utf16le').toString('utf16le')`。
- 迁移与拆包保持可观测行为全等（错误码、诊断、数据流顺序、UI 时机）；行为变化独立提交并写明差异。
- 可能改变热点路径成本的改动在改动前后用同一环境、同一输入测量该路径耗时、内存峰值与稳态内存，给出数字与条件。
- 布局与动画优先用 CSS 与浏览器机制（clamp、容器查询、`@keyframes`、滚动/视图时间线、只动 `transform`/`opacity`）；不用 JS 实时标定，`useLayoutEffect`、ResizeObserver、MutationObserver、逐帧 rAF 仅在 CSS 无法表达或虚拟化、画布、WebGL、第三方命令式控件、需交给 Host/持久化/非样式决策时保留。
- 广泛匹配的 `:has()`、覆盖大片祖先的选择器、深层继承的 CSS 变量会放大样式重算；选择器与变量保持局部。

## 8. 会话相关插件（适用于：host 与 client）

- Session 数据只经 Projection 读取与计算：客户端读已发布的投影值，绝不自己拉 Session 日志；会话内计算注册为单元并推送结果，而不是按需重算。`ProjectionDefinition` 含 `key`、`stateVersion`（从 1 起）、`init`、`apply`、可选 `wire.view`；同一 key 以不同版本注册两次直接抛错。
- 投影状态字段或折叠变化需递增 `stateVersion`（经测试、保留历史含义且旧检查点可恢复的可选字段扩展除外）。`SessionEventMap` 成员默认必读，除非信封带 `ignorable: true`；只有现有判别标签无法阻止不安全解释时才递增 `SESSION_FORMAT_VERSION`。
- 冷读是最后手段（前端规则）：先读 projection 缓存；缓存缺失/过期返回显式状态（如 `{ kind: 'unknown' }`），绝不静默改走完整日志回填。
- 持有与回收遵循同一生命周期判据 `refCount == 0 && inflight == 0`：客户端经显式 `SessionReference` retain/release，不按业务状态枚举可回收对象，不缓存模块级 Session 对象或全局 current id。
- 会话节点：每个 Chat 业务特性注册一个 `ConversationNodeDefinition` 与一个按 key 绑定的渲染器（`conversation.chat.node`）；`match(event)` 只读当前 `SessionEventLike`；多输入 Context 共享稳定业务 id 与确定性 `seq` 重放；高频流式 chunk 做增量更新与合批发布（如 `animation-frame`），禁止逐 chunk 全量重算或 `immediate` 发布；追加速路径不得扫描完整事件窗口。
- 共享列表、席位、分组引擎、Markdown 管线与 `UserMessage` 不承载业务分支或业务字段；扩展用 declaration merging 声明业务 kind / source / payload，并在注册面注册渲染器；分组引擎只消费调用方算出的枚举落位。
- 工具 UI 呈现先设计：host presenter 保持纯函数；web 卡片从原始 call/result 事件与持久化结果元数据推导，遇到未知或畸形数据回退通用形态；纯视觉内容绝不进入会话日志。
- 本项目 AGENTS.md 已有：稳定 DOM 契约（`[data-conversation-scroll]`、`[data-chat-flow]`、`[data-turn-process] > span`、`[data-chat-running]`、`[data-shimmer-text]` 双承载）与探针契约，本规范不重复。

## 9. 客户端组件规则（适用于：client）

- 组件经自己注册项的 `inject` 面取得一切：普通数据、窄 action 回调、保留隔间 `hooks`（由渲染器绑定成 `use<Name>`）；父级渲染点只经派生 `renderSlot` 传 owner 数据。
- 组件不接收 Cordis `ctx`、不导入 service 类去戳、不读 React context、不直接订阅裸 observable（`subscribe` / `useSyncExternalStore`）；订阅生命周期由渲染器持有。
- props 只承载数据与回调，不承载 `ReactNode` / `ReactElement` / `() => JSX.Element`；需要宿主提供位置时声明 child slot 并用 `renderSlot` 渲染。
- 注册进 slot 的是模块作用域声明的稳定 function component；禁止渲染期内联箭头、渲染函数体内定义组件或用 `useCallback` 包内联组件（否则每次渲染换类型导致卸载重挂）。
- store 句柄在 `apply` 内构建，禁止模块级导出句柄；组件只拿窄字段与 action，不拿整个 view store；`persist` 由 spec 的键声明，框架执行持久化，不手工 hydrate。
- `useLayoutEffect` 默认不用；测量先回答「为何在此发生、为何 CSS 无法表达、为何必须像素测量」，通过后收进注入的测量 hook。effect 绝不把渲染期可派生的数据经 setter 推给父层（含清理函数）。
- `key` 必须标明元素代表的实体或实例（如 `turnId`），可变列表禁用 `key={index}`。
- CSS 选择器最右侧复合选择器必须由 class、id、属性或标签名指明目标；不靠无键 `:not()` / `:empty` / `:has()` 匹配，`:has()` 只写在被设置样式的元素自身。`style` 对象只放运行期计算值；TSX 不内联 base64 或大段文本。本项目 AGENTS.md 已有：CSS Modules、哈希命名空间、样式守卫与官方 primitives 用法。
- 共享层隔离：新控件先在功能包落地，出现第二个使用方才提升；不修改基座组件承载单一功能的排序/分支；功能插件间不运行时互相导入。
- 用户搜索匹配当前 locale 可见文本并覆盖值携带的全部语言；名称/标题/标签从词首做子串或模糊子序列匹配，描述/路径/不透明 id 只做连续子串；忽略大小写、宽度、变音符号，多个词须全部命中；排序为名称前缀 > 名称子串 > 模糊名称 > 文本子串，同分保持列表自身顺序；分面筛选保持精确匹配。
- 本项目 AGENTS.md 已有：React UI 一律 `.tsx` JSX 语法糖、样式 CSS Modules、UI 一致性（官方 primitives、design token、Modal 三参数契约、表单 `.volatile()`）、浮层关闭后的焦点恢复与快捷键 `regions`；此处不复述。

## 10. 错误处理原则（适用于：两者）

- 预期失败用类型化、结构化错误：声明类型、稳定判别码、处理相关字段，保留 `cause`，机器身份与展示文本分离；绝不解析 message 做路由。
- 带机器码的错误类继承 `HarnessError`（`dsh-error`，`dsh-llm` 重导出），经领域错误类继承也行，绝不继承裸 `Error`；意外缺陷（如 `assertNever`）可以是普通 `Error`，但隔离处理绝不能把它们变成成功。
- 为每个失败定义处理与报告所有者、隔离范围与失败后保证；不信任状态或未知结果必须可见，不能声称成功、回滚或安全重试。详见 `error-and-prose.md`。

## 11. 测试与验证（适用于：两者；按本项目现有基建）

- 产品可见插件必须有真实组合测试：经 Loader 与 app/process 启动，手搭 `ctx.plugin(...)` 的组合测试不足以替代。
- 注册表贡献用 HMR 安全测试证明 disposal 会撤销注册；测试并发运行时，每个端口、路径、子进程由各自 teardown 拥有。
- 测试描述行为而非正确性；行为废弃时连同其测试一起更新并在提交说明写原因。每项预期失败路径断言 `error.info.name` 与 `error.info.code`，不只断言 message。
- 按改动面选择证据：行为单测、真实运行路径、可见文案的渲染验证；不默认全量重跑。新增可机检规则时同时加检查，而不是只靠人工评审。
- 本项目 AGENTS.md 已有：改完 `pnpm build && pnpm typecheck`，提交前 `pnpm lint && pnpm format`；`pnpm test` 需普通终端（DSH 沙箱内 fork/exec EPERM）；客户端行为用 `scripts/browser-probe.mjs`（无头 Chrome + CDP）断言并自带草稿卫生；不重启/结束用户的 `dsh web` 与浏览器。无测试基建的包至少以构建、类型检查与产物级探针验证。

## 12. 文档与注释（适用于：两者）

- 每个模块与导出有简洁 JSDoc：非显然契约；函数式导出写 `@param` / `@returns`。`strict: true` + `noImplicitAny`；保留的 `any` 说明为何无法收窄。
- 注释只写代码无法表达的契约或理由（不变量、竞态顺序、所有权、安全边界、意外失败）；不复述代码、不叙述控制流、不保存评审历史。事实留在使用处，理由链接到正家；一处解释只放一个正家。
- 行为变更同步更新 README 与 JSDoc 契约；文件以恰好一个末尾换行结束。文案与措辞细则见 `error-and-prose.md`。

> 来源：deepseek-ai/deepseek-harness @ 9e7a0955（2026-12-17）：AGENTS.md, packages/AGENTS.md, packages/client/AGENTS.md, docs/core-guidelines/README.zh.md, docs/core-guidelines/general.zh.md, docs/core-guidelines/frontend.zh.md, docs/core-guidelines/backend.zh.md, docs/core-guidelines/prompt.zh.md, docs/defensive-patterns/README.zh.md, docs/defensive-patterns/general.zh.md, docs/defensive-patterns/client-components.zh.md, docs/defensive-patterns/package-surface.zh.md, docs/defensive-patterns/remote-and-api.zh.md, docs/defensive-patterns/conversation-and-session.zh.md, .agents/skills/dsh-error-handling/SKILL.md, .agents/skills/dsh-error-handling/references/error-codes.md, .agents/skills/dsh-prose-standard/SKILL.md, .agents/skills/dsh-prose-standard/references/examples.md
