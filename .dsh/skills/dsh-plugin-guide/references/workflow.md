# 第三方 DSH 插件开发流程（蒸馏对照）

> 面向本仓库的参考：先给官方机制的可执行规则，再逐条映射到本仓库现有做法。官方文档里只适用于官方仓库内部的内容（仓库内部包分组与路径、内部脚本、PR 与审查流程、GIF 评审、快照/verify 门禁）一律剔除，不构成本仓库要求。

## 1. 插件形态与包组成

- **两个概念，两种 manifest**：*组合包*（bundle，npm 包，`package.json` 声明 `dsh.bundle`）与 *profile*（`$DSH_HOME/profiles/<name>`，声明 `dsh.profile`）互斥——没有东西同时是两者。
- **组合包必需三件**：`package.json`（`"type": "module"` + `dsh.bundle.patch`）、`cordis.patch.yml`（patch 条目 YAML 数组）、插件入口模块。
- `dsh.bundle.patch` 可为单文件字符串或有序文件列表（`["./base.patch.yml", "./web.patch.yml"]`）；列表按序作为同一层应用，文件内相对插件路径相对该文件解析。
- patch 行写法固定：`- insert:` 下列 `- id: <行 id>` + `- name: <包名>`（组合包里**按包名**引用，Node 解析才能找到已安装代码；`--patch` overlay 里才用绝对路径）。
- **能力面声明**（面向浏览器端的包）：`package.json` 的 `dsh.client`（本仓库为 `{ "platform": "web" }`），配合 `exports` 暴露 `./client`，客户端产物是 `window.__ModuleLoader__.load({ id, factory })` 包裹的 bundle（本仓库 `scripts/build.mjs` 生成）。
- **exports**：至少 `"."`、`"./client"`、`"./package.json"`；要提供元信息/本地化文案时必须加 `"./locale/*.json": "./locale/*.json"`（资源解析走 Node 内部 ESM 解析器，缺此项会 `ERR_PACKAGE_PATH_NOT_EXPORTED` 并静默回退）。
- **files** 必须包含运行期真正被读取的一切：`lib`、`locale/*.json`、`docs`、`cordis.patch.yml`、`icon.svg`、`src`（本仓库约定），并用 `!lib/.css-src` 排除构建中间产物。
- **兼容范围**：组合包用 `engines.dsh` 的 SemVer 范围声明支持的 DSH 版本（如 `"engines": { "dsh": ">=0.2.0 <0.3.0" }`）；缺省时安装与启动改按 `@deepseek-ai/dsh*` peer 依赖范围校验，不满足即拒绝。
- **依赖分区**：需与宿主共享实例的 dsh 包同时写 `peerDependencies` 与 `devDependencies`（运行期取安装内的 peer 副本，dev 副本供类型检查/测试）；需独立版本的第三方依赖与无状态 dsh 工具包写 `dependencies`；行号无关库包也可不声明 `dsh.bundle`（仅作普通依赖，安装时告警但不激活层）。
- **git 直装前提**：作者提供自包含 `prepare` 脚本（从 `src/` 产出发布入口，不依赖 monorepo 上下文、不做类型检查）；用户需在 profile 的 `pnpm-workspace.yaml` 写 `allowBuilds: { <pkg>: true }` 授权（等于允许安装时在本机执行该包代码，须锁 commit SHA）。不想让用户授权就发 npm 或交 tarball。
- 标 deliverable 的最小包组成：`package.json` 声明 `icon`、`locale/`、`docs/`、`cordis.patch.yml`、`exports`、`files` 齐全，且 `main` 指向构建产物 `lib/index.js`（不指向 `src`）。

## 2. 插件导出约定

- **函数型插件**（最常见）：具名导出 `name`、`inject`、`Config`、`apply`，**不要有 default export**。
- **服务型插件**：`export default class X extends Service { static inject = [...]; constructor(ctx) { super(ctx, '<服务名>') } }`。
- **对象型**：`export default { name, inject, apply }`。
- **硬规则：两种形态不得混用**（同一模块既 default export 又有具名 `name/inject`）——Loader 会丢弃函数插件的命名空间，结果是 `inject` 静默丢失；这是官方记录过的真实事故。
- 最小函数插件：`export const name = '…'; export function apply(ctx, config) { … }`；加载时框架调用 `apply`，`inject` 声明的服务在 `apply` 前必定就绪。
- **必需依赖**写 `export const inject = ['tools', 'llm']`；服务消失时插件自动 dispose，恢复后自动重新加载。
- **可选依赖不写 `inject`，用 `ctx.get('<name>')` 在用到的地方查询**（`const metrics = ctx.get('metrics'); metrics?.record(...)`）。`ctx.<name>` 属性代理对拓扑敏感，只可用于已声明 inject 的服务；可选读取一律 `ctx.get`。
- **注册必须是 effect**：`ctx.on()`、`ctx.tools.register()`、`ctx.llm.registerAdapter()`、`ctx.effect(() => cleanup)` 在卸载时自动撤销；带 disposer 的服务注册（如 `webServer.register()`）必须挂到 `ctx.effect(() => service.register(…), '<label>')`，不接住返回的注销函数就会留下僵尸注册并撞重复路径。
- 需要顺序的清理放进**同一个** `ctx.effect()` 返回的 disposer：多个异步 disposer 逆序启动但并发执行，不保证逐个完成。
- 提前终止实例用 `const fiber = ctx.plugin(p); await fiber.dispose()`；dispose 保证递归卸载子插件并等待全部异步清理。子插件用 `ctx.plugin(child)` 创建独立 Fiber。

## 3. Config 与 Schemastery

- `Config` 的**类型与同名 schema 一起导出**：`export interface Config {…}` + `export const Config: Schema<Config> = Schema.object({ greeting: Schema.string().default('Hello'), maxRetries: Schema.number().default(3), mode: Schema.union(['fast','accurate']).default('fast') })`。
- **禁止把普通对象当 `Config`**（不满足 Cordis 要求的 Standard Schema 接口）；不合法配置在插件加载时失败并给出明确错误。
- **必须可配置**：凡是不同部署可能需要不同值的参数都必须做成配置字段（可在 `cordis.yml` 改值而不改代码）。**`const TIMEOUT = 30000` 这类 `DEFAULT_*` 常量和测试钩子不算可配置**；协议常量、外部规范、安全不变量保持固定。
- 能靠 schema 自证的约束写进 schema（`required()`、`union`、上下界），做到「配置错误要响亮」；跨服务引用靠依赖注入与启动期校验。
- 改 `cordis.yml` 的 `config` 触发插件热替换（卸载旧实例→加载新实例），因注册皆为 effect 不会残留旧注册。
- **读取配置一律 `.get()`，并兜底 schema 默认值**（不要假设宿主已合并默认值）。
- **本仓库注意（.volatile 兜底）**：官方设置体系只收集带 volatile 标记的字段，字段全无 volatile 时整条描述符被丢弃、设置页恒显示「不可配置」（静默无异常、typecheck 不报）。因此所有配置字段必须包一层 volatile；但 `.volatile()` 只有 schemastery ≥3.18.3 才有，profile 顶层可能更旧，**裸调用会在模块顶层抛 `TypeError` 使插件整体 `failed to import`** ⇒ 统一走 `markVolatile()` 包装（`packages/dsh-turn-status/src/volatile-field.ts`、`packages/dsh-input-history/src/volatile-field.ts`）。
- 设置命名空间 = profile 里该插件条目的 `cordis.patch.yml` 行 **id**（宿主用 `entry.options.id`，不再由插件自报），客户端读取用的常量必须与 patch 行 id 一致并有测试守住。

## 4. 工具

- 依赖声明 `inject = ['tools']`，注册在 `apply` 内：`ctx.tools.register(defineTool({ … }))`（注册即 effect，卸载自动撤销）。
- `defineTool` 字段：`name`、`description`、`parameters`（DSL 对象，`{ type, required, description }` 等，也可嵌套 schema）、`output: { schema, render }`、`async execute(args, …)`。
- **契约**：`defineTool` 依 `parameters` 推导并校验 `args`；`execute` 返回 `output.schema` 声明的**规范值**（canonical value），`output.render(args, value)` 才把它转成面向模型的内容块（如 `[{ type: 'text', text: value }]`）。两者职责不得混：不要在 `execute` 里直接拼模型文本。
- **execute 上下文**：`apply(ctx, config)` 的 `ctx` 与 `config` 通过闭包捕获（不依赖模块级全局单例）；需要写共享状态时挂到服务或实例上。
- **UI 呈现与执行分离**：工具的 UI 呈现元数据（`presentationMeta` 等）随工具声明，**Host 侧 presenter 必须保持纯函数**；Web 卡片从**原始 tool call/result 事件 + 持久化的结果元数据**派生，未知/畸形数据回落到通用形态；**纯视觉信息不许写进会话日志**。
- 面向模型的契约（提示词、工具 schema、工具结果、诊断）只写任务相关概念，不出现 UI/传输/实现词汇。
- **错误处理**：用带稳定 code 的结构化失败（官方统一基类 `HarnessError`）；预期内的工具失败要显式报错而非吞掉或返回伪成功；错误信息本地化且可操作；失败须让依赖工作停止并可见地报告未知状态。
- **模型可见 ⟺ 已记录**：任何进入模型请求的内容都必须可从会话日志重建；新增模型可见输入要新增会话事件。
- 开启 HMR / 重新加载后，注册随 fiber 重建；不要自己维护全局工具表。

## 5. 事件

- 监听：`ctx.on('event-name', handler)`；派发：`ctx.emit(...)` / `ctx.bail(...)` / `await ctx.serial(...)` / `await ctx.waterfall(...)`。命名统一 `namespace/action`（如 `agent/pre-step`、`tools/result`、`session/event`）。
- **`emit`（广播）**：所有监听器同步执行，返回值被忽略。
- **`bail`（短路）**：监听器按顺序执行，**第一个不是 `null`/`false`/`undefined` 的返回值**成为最终结果并停止后续；想继续就返回 `null`/`false`/`undefined`。
- **`serial`（顺序）**：按注册顺序依次并**等待异步结果**，第一个非 `null`/`false`/`undefined` 的返回值终止后续。
- **`parallel`（并发）**：所有监听器并发执行并等待全部完成（返回结果集合）；只用于无顺序依赖的通知/收集，副作用须自幂等。
- **`waterfall`（流水线）**：每个监听器包装下游返回值；**必须调用 `next()`** 把控制权交给下游，不调用即短路——这是有意的拦截/网关设计，非 bug。
- **类型安全事件**用声明合并：`declare module '@deepseek-ai/cordis' { interface Events { 'my-plugin/ready': (payload: { id: string }) => void; 'my-plugin/transform': (input: string, next: () => Promise<string>) => Promise<string> } }`；事件的 JSDoc 需标 `@mode` 与 payload `@param`。
- **监听即 effect**：`ctx.on()` 注册的监听器在插件 dispose 时自动移除，不需要手动 `off`/`removeListener`。
- 区分两套：`turn/*`、`step/*`、`tool/call`、`tool/result`、`compaction/*` 是**持久化的会话事件类型**，不是同名 Cordis 事件；要观察它们请监听 `session/event` 并检查 `event.type`。

## 6. 服务

- 角色三分：**Service Definition**（定义 Cordis 服务与 Request/Result 类型）、**Service Provider**（实现）、**Consumer**（如工具把能力暴露给模型）。三者合起来构成一个 capability seam。
- 拆分判据：**只有角色需要独立演进/替换时才分不同包**，不要预防性拆分；简单的工具插件一个包承担多角色即可。
- Provider 与 Consumer **只依赖 Definition**，彼此不依赖；Definition 拥有 `Request`/`Result` 类型。
- 提供服务用 Service 基类：`export default class Metrics extends Service { static inject = ['llm']; constructor(ctx) { super(ctx, 'metrics') } record(...) {} }`（`super(ctx, '<name>')` 完成注册）；等价的显式声明形式 `ctx.provide('<name>')` 只在确有必要时用。类型用声明合并补齐：`declare module '@deepseek-ai/cordis' { interface Context { metrics: MetricsService } }`。
- 消费方 `export const inject = ['metrics']` 后用 `ctx.metrics.record(...)`；Service Provider 可通过 `ctx.plugin(MyCapLocal)` 挂载实现。
- **可逆 disposal**：服务消失时依赖它的插件自动 dispose，服务恢复后自动重载；插件卸载会撤销其提供的服务与全部注册（注册器 `register()` 返回 disposer，直接或经文档化句柄接入 `ctx.effect`）。
- 服务隔离：`cordis.yml` 用 group + `isolate` 让不同插件组各看各的服务实例（同服务多实例互不影响）。
- 设计纪律：**显式优于隐式**——默认值通过显式的 `resolve(request): Spec` 步骤完成，不要在 `run()` 里藏 `?? default`；公共方法只保留有当前调用方的能力，避免「只有一个内部调用者的公共服务方法」。
- 内置服务（`tools`、`llm`、`agents` 等）的公开方法与类型以官方包的 TypeScript 接口为准，不要维护静态清单。

## 7. 实践

### LLM adapter 接入要点

- 形态：`export default` 不需要；写 `class MyAdapter extends LlmAdapter { async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> }`，插件 `inject = ['llm']`，在 `apply` 里 `ctx.llm.registerAdapter(config.providers, adapter)`（`registerAdapter` 注册即 effect）。
- 注册参数第一项是该适配器处理的**提供方路由列表**；`GenerateOptions.provider` 选中适配器，`GenerateOptions.model` 传适配器自有的模型 id（无需启动期注册）；能公布模型选项时覆写 `listModels()`。
- **StreamChunk 协议**：`block-start` → `text-delta` / `tool-call-delta`（`argumentsDelta` 为原始 JSON 文本增量，可一次或分片）→ `block-end`（带完整 block）；每个 `block-start` 必须有对应 `block-end`；`index` 从 0 递增；`usage` 必须在 `finish` 之前；`finish` 必须是最后一个分片（`{ kind: 'stop' }` 或 `{ kind: 'tool-calls' }`）。工具调用 id 用 `brandString<ToolCallId>(…)` 生成品牌化 id。
- 覆写 `resolveModel(provider, model, signal?)`：一次查询返回确切提供方/模型身份与可选 `context`/`reasoning` 元数据（有序不透明 ID + 展示名 + 可选默认值，保留上游权威可选列表含 `off`）；异步查询必须响应可选 `signal`；缺省 `reasoning` 表示该模型无推理强度能力。
- 不支持 `GenerateOptions` 中某字段时**抛带稳定 code 的 `LlmError`，不得静默丢弃**；`new LlmError` 只接受 `LLM_FAILURE_CODES` 内置 code，适配器自有 code 用 `LlmError.fromFailure({ message, code, status })`；不要指望普通 `Error` 被自动转换。
- 每个提供方 HTTP 请求合并 `attributionHeaders()` 并传 `options.signal`；实际接入应有独立 `Config`（如 `apiKey`、`providers` 数组）且 `apiKey` 走 `Schema.string().required()`。

### 动态 cordis 的边界

- 运行期插件配置由 Plugin Manager 写进**当前 profile**，影响该 profile 的会话，并跨进程重启持久化；纯配置组合包通过 patch 插入插件行。
- 管理结果必须核对：`application: applied` 才算生效；返回 `restart-required` 的条目**尚未激活**；失败条目需修配置。启用 HMR 时新工具可出现在同一个运行中会话里。
- 修改配置前先读组合包 patch；停用走条目禁用或移除组合包。
- 边界：动态安装只改**配置层**（组合包/行/`!!js` 配置），不改变插件代码本身的加载语义——宿主半新实现仍需重载/重启进程才对既有会话生效；插件不要假设运行期一切皆可热替换。

## 8. 发布与安装

- **安装路径**：`dsh plugin --profile <name> add <registry 包名 | ./本地目录 | ./pkg-0.1.0.tgz | github:user/repo#<sha>>`；`dsh plugin` 在 profile 目录内转发给 pnpm，所有 pnpm 子命令可用。首次使用会初始化 profile（`@deepseek-ai/dsh-base` 为第一个组合包）。
- profile manifest 结构：`dependencies`（树外插件依赖）+ `dsh.profile` 及其有序 `bundles` 列表；`dsh.profile.bundles` 会自动追加所有声明 `dsh.bundle` 的已装包。移除用 `dsh plugin --profile <name> remove <pkg>`（同时移除依赖与层）。
- **层顺序（后应用者胜出）**：① `dsh.profile.bundles` 按列表顺序 → ② profile 自己的 `cordis.patch.yml` → ③ `$DSH_HOME/cordis.patch.yml` → ④ 各 `--patch <path>` 按 argv 顺序。
- **patch 替换行时整体替换 `config`，不做深合并** ⇒ 覆盖他人行必须**重述该行全部键**；用户可直接在 profile patch 覆盖你的行，因此把用户大概率保留的默认值放 schema，其余交给 `cordis.yml`。
- 验证层：`dsh --profile <name> --dump-config` 应看到 `# == <包名>` 层；再启动。表层组合包可挂 `cmdlineArgs` 提供方用 `parseCmdline` 解析自有 flag，被这些参数配置的行用 `!!js ctx.<svc>.<field> ?? <fallback>`（`!!js` 而非 `!js`）。
- **分发三选**：npm（发布时已有构建产物）／tarball（`pnpm pack`，无构建权限）／git（需 `prepare` + `allowBuilds`）。posted 包元信息：`package.json` 顶层 `icon`（相对 manifest 路径、`.svg/.png/.jpg/.jpeg/.webp`、≤256 KiB、realpath 需在包内），宿主转 base64 data URL；缺失即回落默认图标。
- **locale 元信息**：`locale/<lang>.json` 形状 `{ "meta": { "title": …, "description": …, "detail": "docs/DETAIL.md" } }`，以 `locale/en.json` 为锚扫同目录 `/<^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/">` 语言文件；`meta.detail` 指向包内 Markdown（完整 GFM，可多图，相对图片按文档所在目录解析，原始 HTML 标签被丢弃）。
- 打包核对：`npm pack --dry-run --json` 查 `locale/*.json`、`docs/**`（含 `docs/images/*`）、`icon.svg`、`lib/**` 是否进包，`!lib/.css-src` 是否生效。

## 9. 本项目对应实践

- **官方教程的 `scratch-plugin/` + `--patch` 仅用于一次性验证**；本仓库是 **pnpm workspace monorepo**（根 `pnpm-workspace.yaml`，单 `pnpm-lock.yaml`），所有插件在 `packages/<包名>/`，根命令聚合：`pnpm build` / `pnpm typecheck` / `pnpm test` / `pnpm lint` / `pnpm format`（提交前 `lint` + `format` 必须过；`pnpm test` 在 DSH 沙箱内因 fork/exec EPERM 跑不了，需普通终端）。
- **双面包结构**：host 半 `src/index.ts` + 浏览器半 `src/client/`（含 `*.tsx`、`*.module.css`），包内 `scripts/build.mjs` 用 esbuild CLI 产 `lib/index.js`（node ESM，external `@deepseek-ai/*`/`react*`）与 `lib/client.js`（browser CJS + `window.__ModuleLoader__.load` 包裹）。
- **CSS Modules 编译**：`scripts/css-modules.mjs` 在构建期把 `.module.css` 编成 `[hash]_[local]`（hash 用 `pkgId + '/' + fileId` 防跨包同名覆盖），普通 `.css` 走 `cssModules:false` 全局注入分支；源码出现未被替换的裸 `.css` import 时构建 fail-fast。
- **导出与依赖**：本仓库插件用函数型具名导出（`name` / `inject` / `Config` / `apply`），`Config` 字段一律 `markVolatile(...)`，客户端配置读取走 `ctx.configForms.get(<行 id>)` 并 `.get()` 取快照兜底默认值；插件行 id 与设置命名空间同名并有测试断言。
- **`package.json` 关键字段**：`exports` 含 `.` / `./client` / `./package.json` / `./locale/*.json`；`files` 固定 `["locale/*.json","lib","!lib/.css-src","docs","src","cordis.patch.yml","icon.svg"]`；`dsh.bundle.patch: "./cordis.patch.yml"` + `dsh.client.platform: "web"`；顶层 `icon: "./icon.svg"`。官方建议的 `engines.dsh` 与 `peerDependencies` 本仓库**尚未声明**（仅列 `devDependencies` 靠构建 external）；若兼容边界需要机器校验，补这两处并保持官方依赖版本整仓库一起升。
- **`cordis.patch.yml`** 形状：`- insert:` / `- id: <包名>` / `- name: '@sb156359098/<包名>'`（行 id 即设置命名空间）。
- **开发期热同步：`pnpm dev`**（`scripts/dev.mjs`）监听 `packages/*/src`、`locale`、`icon.svg`、`docs`，改动即用该包 `scripts/build.mjs` 秒级重建并把 `lib/`+`locale`+`icon.svg`+`docs` **先删再拷**同步进 `$DSH_HOME/profiles/desktop/node_modules/<pkg>/`（绕开 pnpm 硬链接；不用目录链接，`install_bundle(本地目录)` 对有依赖的插件会踩 `ENOENT .../node_modules/node_modules`）。`pnpm dev --once` 只跑一次，`--filter <名>` 过滤。
- **生效方式**：client 半刷新页面；host 半文件变化**不会**自动重组，需在插件页关→开该插件或让 agent 调 `set_plugin`。改 `package.json`（依赖/exports/`dsh`）或新增包必须走 `pnpm pack:local && pnpm install:local:desktop`。
- **本地打包安装**：`pnpm pack:local`（`scripts/pack-local.mjs`）把声明 `dsh.bundle` 的活跃包打成 `dist-tgz/*.tgz`（git-ignored）；`pnpm install:local` / `pnpm install:local:desktop`（`scripts/install-local.mjs`）对每个 tarball 执行 `dsh plugin --profile <p> add <绝对路径>`，自动处理 pnpm store/lockfile 摘除残留/同版本跳过、按 `DSH_BIN`→PATH→pnpm 全局等解析 `dsh`、按 `$DSH_HOME` 定位 profile；`desktop` profile 被官方 CLI 独占 ⇒ 自动走直接模式（自写 profile `dependencies` + `dsh.profile.bundles` 再 `pnpm install`）。**装完刷新客户端页面**（宿主会认 profile 变更自行重载插件树），仍未生效再重启客户端。
- **运行中的 DSH 装的是 tarball 快照，不是仓库源码**：改完代码要重新 `pack:local && install:local(:desktop)` 才算交付；日常调试用 `pnpm dev`。
- **元信息走 `locale/en.json` + `locale/zh.json`** 的 `meta.title/description/detail`（`detail` 指向 `docs/DETAIL.md` / `docs/DETAIL.zh.md`），`docs/images/*` 随 `files` 的 `docs` 进包；`README.md` 的截图同理（`docs` 不在 `files` 里 README 会破图）。图标 `icon.svg` 为 36×36 网格、纯填充无描边、官方品牌色板、颜色写死（`<img>` 里拿不到 `currentColor`、不跟随主题）。
- **发布**：`pnpm publish:npm`（`scripts/publish-npm.mjs`：按依赖拓扑顺序发布，跳过 registry 已有版本，发布前断言官方 registry 与 `lib/` 已构建，`--dry-run`/`--otp`/`--tag`）与 `pnpm publish:git`（`scripts/publish-git.mjs`：每包生成 `release/<pkg>` 分支供 `dsh plugin add github:<user>/dsh-plugins#release/<pkg>`，基于 `git subtree split` 或单提交快照）；包发现统一走 `scripts/lib/package-discovery.mjs`（跳过 `dsh.retired` 的归档包）。改包名须同步四处：`package.json.name`、`cordis.patch.yml` 的 `insert[].name`、客户端 `plugins.bundle.config` 槽位 `key`、跨包依赖。
- **不适用于本仓库的官方内部内容**：官方 monorepo 的包分组与路径（`packages/<group>/<pkg>`）、`tsdown` 构建链与内部脚本、`pnpm dsh web` 从官方源码启动、PR/标签/评审流程、designer 图标评审、GIF 录屏要求、官方 snapshot/verify/hygiene 门禁、官方内部 postmortem 与 notes 链接——均不搬进本仓库规则，本仓库用上文 `pnpm *` 脚本与 `AGENTS.md` 门禁替代。

> 来源：deepseek-ai/deepseek-harness @ 9e7a0955（2026-12-17）：docs/user/develop/**；本仓库对应：AGENTS.md、packages/*、scripts/*
