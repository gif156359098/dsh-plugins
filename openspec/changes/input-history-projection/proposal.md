## Why

DSH 0.1.2 引入会话事件窗口裁切后，「上下切换历史输入」插件无法稳定回忆**完整**的历史输入：

- 主数据面 `turnOutline` 投影是 host 全量骨架（保证「翻得到」），但官方把它设计成**rail 有界预览**——每个 turn 只保留第一条 human prompt 的 50 字符截断文本，turn 内后续输入/steering 被折叠；
- 完整文本层依赖后台扩窗（`loadThrough(0)`/`loadOlder`），存在 `loadingOlder` 锁竞争（与官方 UI「加载更早」/轨迹视图自动加载互斥时静默放弃）、40 页硬上限、chat 视图未激活时 `legacy.nodes` 为空等弱点——长会话下扩窗后仍只有截断预览；
- 「轨迹」视图并非全量数据源：它与 chat/timeline 消费同一客户端事件窗口（`Session.eventSource`），自身也调用 `session.loadOlder()` 翻页（用户看到「全部轮次」是滚动自动加载的效果）；轨迹记录虽保存完整输入文本，但**绕不开窗口裁切**，不构成新的数据通道。

官方可用的正确通道是 **`ctx.sessionProjections` 自定义投影**（官方 `turnOutline` 同款架构）：host 侧从全量会话日志 fold，随 tail page 的 `projections` 块 seed + 控制流帧推送（higher seq wins），client 经 `projections.faceOf(key)` 读取整值。仓库已有先例：`dsh-chat-timeline` 以此模式注册 `dshChatTimeline` 投影（已退役，但实现是直接可用的模板）。

## What Changes

- **host 半（`src/index.ts`）**：注册自定义投影单元 `dshInputHistory`（`ctx.sessionProjections.register`），对全会话日志 fold 出**完整**用户输入条目（`user/message` 且 `source.kind === 'user'`，含 steering；排除 context/plugin/tool 注入），条目携带 `seq`/`time`/`turn`/`kind`/`text`（`text` 为多 text 块换行拼接的**完整无截断**文本），旧→新排序；沿用 `dsh-session/surface` 的 append-origin 过滤排除替换副本；每事件增量 `apply`，与 turnOutline 相同 O(1) 语义。
- **client 半（`src/client/index.ts`）**：`freshEntries()` 优先读 `projections.faceOf('dshInputHistory')`，仅当投影缺席（`undefined`，能力未 seed/未注册）时降级到现有 `turnOutline` + 窗口文本合并路径（向后兼容，行为不变）。
- **新增 `src/projection.ts`（host fold 纯函数 + 投影定义）与 `src/client/projection-types.ts`（声明合并 `SessionProjectionMap`/`SessionProjectionStateMap` 与共享类型/键名）**，结构与 `dsh-chat-timeline` 同款。
- **依赖**：host 侧新增 `@deepseek-ai/dsh-session-projection`、`@deepseek-ai/dsh-session`、`@deepseek-ai/dsh-session/surface`、`zod`（版本对齐仓库既有：projection 0.1.2-rc.1、zod ^4.4.3）。
- **保留并降级**：后台扩窗（`loadThrough`/`loadOlder` 循环）与 `buildHistoryEntries` 合并逻辑继续作为降级层存在；导航状态机（头部扩展/内容演进容忍、会话变更重置）不变。
- 无 BREAKING：客户端按键行为、徽标、空/去重/多行光标边界等既有交互全部保持。

## Capabilities

### New Capabilities

- `input-history`: 会话完整用户输入枚举与键盘历史导航数据面 —— host 全量 fold 投影（完整文本、窗口无关、增量更新），client 优先读取且投影缺席时降级到既有窗口/预览数据面；导航状态机与交互保持不变。

### Modified Capabilities

（无 —— 仓库尚无既有 specs；本项目没有其它可修改的 capability。）

## Impact

- 代码：`packages/dsh-input-history/src/index.ts`（host 注册投影）、`src/projection.ts`（新增）、`src/client/projection-types.ts`（新增）、`src/client/index.ts`（数据面优先投影）、`src/client/history.ts`（新增从投影条目派生的纯函数，保留既有函数）。
- 测试：`test/history.test.ts` 扩展投影派生/降级用例；新增投影 fold 纯函数单测。
- API：新增投影 key `dshInputHistory`（合并进官方 `SessionProjectionMap`/`SessionProjectionStateMap` 类型表）。
- 依赖：`package.json` 新增 `@deepseek-ai/dsh-session-projection`、`@deepseek-ai/dsh-session`、`zod`（`@deepseek-ai/dsh-session/surface` 为 `dsh-session` 子路径）。
- 影响面：仅本项目插件；不改官方 API 行为；投影缺席/未注册时功能退化为现状（零风险降级）。
