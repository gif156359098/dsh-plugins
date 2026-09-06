## Context

现状与动机见 proposal.md。本设计的约束与事实（均为代码级核实）：

- 插件双面：host `src/index.ts`（当前空白）+ client `src/client/`；运行时官方包 0.1.2-rc.1。
- 现有数据面：client 每按键 `freshEntries()` = `buildHistoryEntries(turnOutline 投影, chat 窗口 legacy.nodes)`，外加后台 `loadThrough(0)`/`loadOlder` 扩窗（见 `src/client/index.ts`）。它们的不稳定根源已在 proposal 指出。
- 官方通道（本轮调查确认）：
  - `ctx.sessionProjections.register(ProjectionDefinition)`：host 全量 fold 的推送渠道——订阅 `session/event` 后每 committed event 经过每个 unit 的 `apply`（eager drive）；值随 tail page 的 `projections` 块 seed、随控制流帧按 higher-seq-wins 更新；client 经 `projections.faceOf(key)` 读整值（`dsh-chat-timeline` 与官方 `turnOutline` 均为该模式）。
  - `ctx.sessionQuery`（host-only，`readSession`/`readEvent`/…）：完整的"读全量日志"API，但 client 无直达通道，需额外投递（见 D1）。
  - `dsh-session/surface`：browser-safe 纯函数，`isAppendSurfaceEvent` 用于过滤替换副本。
- 仓库先例：`dsh-chat-timeline`（host `src/projection.ts` + client `src/client/projection-types.ts` + `ctx.inject(['sessionProjections'], ...)` 注册 + `faceOf(key).getSnapshot()` 读取）；已退役但实现可直接复用其结构。
- `ProjectionDefinition` 的 schema 类型是 zod 的 `ZodType`（仓库先例用 zod ^4.4.3，官方运行时亦兼容）。

## Goals / Non-Goals

**Goals:**

- host 侧注册 `dshInputHistory` 投影：对每个会话从全量日志 fold 全部用户输入（`source.kind === 'user'`），条目含 `seq`/`time`/`turn`/`kind`/`text`（完整文本、无截断），旧→新；增量 `apply`。
- client 侧以投影为第一数据面：`freshEntries()` 优先读 `faceOf('dshInputHistory')`，派生出去重后的字符串列表；投影缺席时原样走既有路径。
- 导航状态机、徽标、按键守卫、IME/菜单交互零变化；扩窗代码保留为降级增强层。

**Non-Goals:**

- 不修改官方 `turnOutline`/`timeline`/`trajectory` 行为，不做官方 API 的客户端封装。
- 不新增插件设置项；不引入 RPC/自定义协议（投影即官方投递通道）。
- 不处理非当前会话（列表其余会话不做预取——投影由框架按会话 lazy fold，天然按需）。
- 不复刻 trajectory 的 steering 判定状态机（inbox claim）——见 D2。
- 不做历史条目的分页/截断/压缩（完整文本是需求本身；体积权衡见 Risks）。

## Decisions

### D1. 数据通道：自定义 session projection（而非轨迹快照 / sessionQuery / 修扩窗）

选 `ctx.sessionProjections.register`。理由：官方 `turnOutline` 同款架构、client 直达（faceOf）、冷开随 tail page seed、更高 seq 帧更新、框架负责持久化 checkpoint 与每单元 eager drive；仓库已有可复用先例。

备选与为何不选：

| 备选                                                    | 结论                                                                                                                                            |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| client 直接读 trajectory/chat 快照                      | 与现有窗口同源（同一 `Session.eventSource`），**绕不开裁切**；无增益                                                                            |
| host 用 `ctx.sessionQuery.readSession()` 全量拉取后投递 | host-only 无 client 通道，仍需投影/RPC 转发；`readSession` 每次全量克隆更贵；投影框架的 cell 已覆盖 live + persisted（checkpoint 冷读），不必要 |
| 只修扩窗竞态/上限                                       | 治标：仍依赖窗口、仍受 chat 视图激活影响、起播慢                                                                                                |

### D2. 收录口径：`source.kind === 'user'` 全收，不区分子类

投影仅收集 `user/message` 且 `event.data.source?.kind === 'user'` 的事件（即 normal 发送与 steering 发送；DSH 中 steering 同为该口径，`dsh-chat-timeline` 同策略）。**不**复刻 trajectory 的 inbox-claim 状态机来标记 steering——插件语义是"所有用户直接发送的输入都收录"，无需分子类；条目 `kind` 字段保留（一律 `'user'`，为将来区分预留）。排除 context/plugin/tool 注入（它们 `source.kind` 非 `user`）。

备选：完整复刻 `applySplice` 判 steering —— 复杂度高、无消费方，不选。

### D3. 替换副本过滤：`isAppendSurfaceEvent`

只收录 append-origin 的 `user/message`（`surfaceOp === 'append'`，用 `dsh-session/surface` 的 `isAppendSurfaceEvent` 纯函数；`user/message` 属于 `SurfaceEventType`，字段存在性有官方类型保证），排除模型面重排/重放产生的 replace 副本——同一输入不会重复收录。

**rewind 决策（已确认）**：被模型面回退（surface replace）剪掉的原 append 用户消息**仍保留**在历史条目中——历史输入以"用户实际发送过的记录"为准，回退只调整模型上下文，不抹除发送事实；这与 `dsh-chat-timeline` 的"删除被 shadow 消息"（其语义是时间线与模型面一致）不同：本插件回忆的是发送历史（类 shell 软历史），产品语义选择保留。实现约束：投影 `apply` 中**不得**包含 `dropShadowedMessages` 风格的删除逻辑——`assistant/message` 的 `surfaceOp.replace` 只影响模型面索引，投影对已收录条目不做任何移除。

### D4. 投影键与数据类型

- key：`dshInputHistory`（前缀防未来官方/插件 key 冲突；先例 `dshChatTimeline`）。
- 类型（`src/client/projection-types.ts`，声明合并 `SessionProjectionMap`/`SessionProjectionStateMap`）：

```ts
interface InputHistoryEntry {
  seq: number // user/message 事件 seq
  time: number // Unix 毫秒
  turn: number // 归属 turn（按最近的 turn/start）
  kind: 'user'
  text: string // 完整文本（多 text 块换行拼接，无截断）
}
interface InputHistoryProjection {
  entries: InputHistoryEntry[]
} // 旧→新
```

- `turn` 属主判定：按最近一次 `turn/start` 归属；首个 `turn/start` 之前的事件（fork 继承前缀等）`turn` 记 `0`（字段保留为 number，注释说明该哨兵含义）。
- **state 与 wire 不同形（实现细化）**：state = `{ entries, currentTurn }`（`currentTurn` 为 host 内部 fold 属主，**不进 wire**）；wire `view: state => state.entries` 直接输出条目数组——entries 数组引用只在新增条目时变化，turn 边界（currentTurn 更新）不触发 client 推送（帧频最省）；stateSchema 校验含 `currentTurn` 的对象，viewSchema 校验条目数组。client 读取形状 = `readonly InputHistoryEntry[] | undefined`。
- `stateVersion: 1`（序列化字段变化时 bump）。

### D5. 文本提取与派生（复用既有纯函数语义）

- host `textOf(content)`：遍历 `ContentBlock[]`，`type === 'text' && typeof text === 'string'` 拼接，多块以 `\n` 分隔（与 client `deriveEntries` 一致），**不截断**；聚合后 trim 空（纯图片/空文本）跳过。
- client `deriveProjectionEntries(projection)`：entries → string[]（按序、trim 空跳过、连续重复去重——与 `deriveEntries` 同规则），供 `navStep` 使用。
- 排序：投影事件序天然旧→新；不做重排。

### D6. client 数据面优先级与切换语义

`freshEntries()` 顺序：

1. `currentInputHistory()`：`session.projections.faceOf('dshInputHistory').getSnapshot()`
2. 值非 `undefined`（含 `[]`：能力就绪且确无历史）→ `deriveProjectionEntries`
3. `undefined`（未注册/未 seed/读取失败）→ 既有 `buildHistoryEntries(currentTurnOutline(), chatWindowNodes())`

切换语义（对齐 spec「导航状态与交互不变」）：

- **导航未激活时**数据面切换（投影缺席→就绪）无感（下次按键直接读投影）。
  **实现要点（数据面切换显式重置）**：`navStep` 的 `leadingGrowth` 启发式是为"同面头部扩展"设计的；跨面切换（降级面↔投影面）时条目集合不同源，可能被误判为头部扩展导致光标偏移。因此 client 必须在 `freshEntries()` 侧记录当前数据面来源（`'projection' | 'legacy'`），来源变化时主动 `nav.reset()`（与发送新消息同语义），**不要**依赖 `leadingGrowth`/`sameOrderEvolution` 对跨面变化的判定。

- **导航激活期间**同面内容演进保持既有容忍（等长/前缀相容的替换、头部扩展偏移）；**跨面切换**（降级面↔投影面，条目集合通常不等长/不同源）按既有"会话变更"语义经 `navStep` 重置（与发送新消息同路径）——该情形仅在投影迟到时发生，可接受；`navStep` 无需改动。

### D7. host 注册与依赖

- `src/index.ts`：`inject: ['sessionProjections']`（用 `ctx.inject(['sessionProjections'], cb)` 异步注入——projection service 可能缺席（headless/未装配），缺席时跳过注册、不对功能造成破坏；AGENTS.md 教训：异步 service 禁止 apply 内直接 `ctx.<service>`）。
- `package.json` devDeps 新增：`@deepseek-ai/dsh-session-projection` 0.1.2-rc.1、`@deepseek-ai/dsh-session` 0.1.2-rc.1（surface 子路径）、`zod` ^4.4.3。
- 构建：host 半新增 `src/projection.ts`（纯函数 + 投影定义）、client 半新增 `src/client/projection-types.ts`（类型/键）；现有 build.mjs 打包 `src` 全量，无需改脚本。

### D8. 保留为降级层的既有代码

`turnOutline` 读取、`buildHistoryEntries`、`deriveOutlineEntries`、`mergeOutlineWithWindow`、扩窗调度（`schedulePreload`）全部保留不删：投影缺席是官方面板/时序倒挂时的兜底，删除会缩小兼容面。

## Risks / Trade-offs

- **[投影值体积：全量完整文本进入 tail page 的 projections 块 seed 与每帧推送]** → 本地回环（dsh web 本机）可接受；超长会话（万轮）理论上 MB 级；缓解：框架按会话 lazy fold + checkpoint 缓存；若实测超预期，可降级为"条目分级"（每 turn 完整 + 列表索引）——**默认不做**，在 Open Questions 记录。
- **[每事件全量数组重建与 viewSchema 全量校验 O(n)]** → 与官方 `turnOutline`（同样重建 turns 数组 + superRefine 全量校验）同量级；事件频度低（每次发送/边界），先实现；如长会话可感知，收紧为结构性 schema（passthrough）或仅校验变化的 slice。
- **[zod 版本兼容]** → 仓库先例（`dsh-chat-timeline`）用 zod ^4.4.3 且 `ProjectionDefinition` 校验通过；沿用同版本，不引入新冲突面。
- **[投影框架对非 live（持久化）会话的冷读]** → 框架含 checkpoint + cold read 路径（"fold every persisted unit over a stored log suffix"）；风险低；若实测冷会话缺席，降级路径兜底。
- **[跨面切换重置导航]** → 仅投影迟到场景，与发送新消息同语义；可接受（见 D6）。

## Migration Plan

1. `pnpm install`（新增 devDeps，根 workspace 单一 lockfile）。
2. 实现 host 投影（`src/projection.ts` + `src/index.ts` 注册）与 client 读取（`projection-types.ts` + `freshEntries` 优先）+ 单测。
3. `pnpm build && pnpm typecheck`；重启 `dsh web`（host 半生效；client 半 HMR）。
4. 验证：长会话（>50 轮）冷开后按 ↑ 逐条回忆——窗口外条目为**完整原文**（此前为 50 字符预览）。
5. **回滚**：git revert + 重启；投影缺席自动降级为现状行为，无数据一致性风险。

## Open Questions

- **`turn`/`kind` 字段是否被 client 消费？** 当前仅 `text` 消费；字段为调试/将来过滤预留，可安全保留（`kind` 恒为 `'user'`，见 D2）。
- **超长会话投影体积的规模化策略**（见 Risks）：暂不处理，待实测数据后决定。
