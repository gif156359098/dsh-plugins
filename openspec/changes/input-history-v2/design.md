## Context

现状与动机见 proposal.md。约束与事实（均为代码级核实，dsh 0.1.2-rc.1 官方安装源码）：

- 客户端明文数据面：chat 视图快照 legacy.nodes（由 conversation assembler 从「事件窗口」组装）、turnOutline 投影（每 turn 仅首条 prompt 的 50 字符预览）、后台扩窗（loadThrough(0)/loadOlder）——全部依赖客户端事件窗口（follow 尾页 50 条消息 + 翻页），窗口/渲染可见性外必然缺失；且插件构建产物长期未包含投影注册（lib/index.js 为空 apply），主数据面从未真正运行。
- host 侧权威面：会话日志 append-only（raw log）；`ctx.on('session/event', (session, event))` 是官方 firehose（dsh-session-title/dsh-goal 等同款自维护 fold 先例）；`session/created`/`session/disposed` 提供生命周期；live Session 有 `snapshotEvents(from, to)` 范围读。
- 官方通道：`dsh-client-connection` 的 `connection.fetch.register(route)`（log-export 的 `/api/session.export` 先例，Host/Origin fence + 浏览器认证自动生效）与 `connection.rpc.handle`；client 侧 `fetch` 同源调用即可（log-export client 同款）。
- 官方 projection-cache 在装配中对每单元在 turn/end 等强制点全量写盘（原子替换整记录 JSON）——大状态单元的确定开销，故不再走投影通道。
- 设置项模式：`ctx.inject(['settings'], cb)` + `installSection`（官方异步注入；AGENTS.md 教训：异步 service 禁止 apply 内直接访问）；设置卡片 UI 镜像官方 PluginCard/`fields.module.css`（仓库 UI 一致性规范，模板：dsh-turn-status）。

## Goals / Non-Goals

**Goals:**

- 数据面唯一化：host 输入索引 + 官方认证查询 API + client 会话级缓存；删除投影/扩窗/turnOutline 合并的全部既旧数据路径。
- 有限容量（maxEntries 可配置）的 Claude Code 式体验：近端完整文本、视觉行守卫、发送即回忆、降级不破坏官方行为。
- 修复光标误判：空行/多块下的视觉行判定不再基于字符串 \n。

**Non-Goals:**

- 不做跨会话/跨项目历史（保持 design 3.1「仅当前会话」语义；用户确认有限容量语义）。
- 不做历史搜索（Claude Code 的 Ctrl+R 是独立功能，YAGNI）。
- 不做历史分页/无限翻（用户确认「有限容量可接受」；翻到最旧即止）。
- 不重建 chip（回忆为序列化纯文本，既有行为）。
- 不改导航状态机/徽标/按键守卫（修饰键/IME/@ 菜单）既有正确行为。

## Decisions

### D1. 数据通道：connection fetch route（GET）

选 `connection.fetch.register({ path: '/api/dsh-input-history', methods: ['GET','HEAD'], fetch })`。理由：官方扩展点（log-export 先例）→ 认证零成本；client 侧裸 `fetch` 无新依赖；GET + query 参数与「按需查询」语义匹配；响应即 JSON。

备选：`connection.rpc.handle(channel, handler)`（POST JSON）——能力等价但 client 需构造 WebConnectionRpc；`typert` 自定义 Remote——工具链重。均不选。

### D2. host 索引自管（不注册投影单元）

自订阅 `ctx.on('session/event')` 维护 `Map<SessionId, InputIndex>`，增量 O(1)。理由：投影单元（含 host-only 无 wire）也会被 projection-cache 全量 checkpoint 写盘（无 opt-out，README 明示「every unit's state is checkpointed」）且受 stateVersion/冷读框架约束；自管索引同时获得「不持久化、重启冷构建、LRU 清理」的自主权。生命周期：`session/created` 建空索引（fold 继承前缀由首次全量 snapshots 覆盖——用 `session.snapshotEvents()` 含继承），`session/disposed` 删除；LRU 上限 16 防泄漏；首次查询时若索引缺失（插件晚于会话启动）用 `session.snapshotEvents()` 一次性 fold（O(n) 一次性，live 会话必然存在——client 打开的会话被 session-controller promote）。

备选：host-only 投影单元 + `stateOf` 读取——保留框架冷读但付出 checkpoint 写放大；不用。

### D3. client 增量：chat 快照订阅（同步）

订阅 `uiConversation.binding(sessionId)` 的 chat 快照变化，检测 legacy.nodes 中 `seq > lastSeen` 的 user/steering 节点并追加到缓存（同步发布语义，发送后立即可见）。理由：新发消息必然位于窗口尾部即快照可见；Sync 通道（无帧延迟）；插件已依赖 uiConversation。

备选：事件窗口 eventSource（不在 SessionFace 契约面）/ 轮询 / host 推送帧——分别因契约面外、延迟、复杂度不选。

### D4. 视觉行守卫：DOM caret rect（薄层）+ 纯函数决策

`resolveVisualLine(editable) → 'first' | 'middle' | 'last'`：collapsed selection 的 `range.getBoundingClientRect()`（插入符矩形）与首/末内容块 rect 的「行 band」比较（行高容差 ±0.5~0.6 行），空块（<p><br></p>）有 rect 故空行场景正确。守卫纯逻辑（`arrowAllowed(dir, line)`）可单测（mock rect 数据）。textarea 旧表面保留 \n 判定（无块模型；注释说明 soft-wrap 近似）。

备选：import Lexical 读段落模型——payload/耦合大；基于文本块（children）判定——无法覆盖 soft-wrap 视觉行。不选。

### D5. 设置项

host `ctx.inject(['settings'], cb)` → `installSection(ctx, NS, ...)`（官方模式）；schema `maxEntries`（整数 16..1024 默认 256）；client 设置卡片镜像官方 PluginCard + fields 样式（dsh-turn-status 模板），读取值用于 fetch limit 与导航深度。

### D6. 降级

fetch/索引失败 → `deriveEntries(chat 窗口节点)`（现状 v1 行为，仅窗口内）；一切异常 → 放行按键。host 半缺席（headless）→ 客户端数据面为空（无历史导航）。

### D7. 删除面

删除 `src/projection.ts`、`src/client/projection-types.ts`、投影注册、`schedulePreload`/扩窗、`currentInputHistory`/turnOutline 读取、`buildHistoryEntries`/`mergeOutlineWithWindow`/`deriveOutlineEntries`/`leadingGrowth` 中投影相关注释（保留函数语义一致的导航机率）；保留 `deriveEntries`（降级）、导航状态机、`NavStore`、`HistoryBadge`、`history.ts` 其余纯函数。

## Risks / Trade-offs

- **[索引冷构建阻塞首查 O(n)]** → 一次性（打开会话时即 fetch 触发），本机回环；超长会话首查在 10ms~100ms 量级，可接受；后续增量 O(1)。
- **[chat 快照增量依赖窗口尾部]** → 新发消息必然在尾部（同步可见）；重开会话直接 fetch 全量（不依赖快照拼接）。
- **[route/connection 契约随官方演进]** → 注册失败只影响数据通道（降级窗口面），不破坏官方输入；connects 依旧。
- **[RAM 增长（索引 entries 全量）]** → 会话级 LRU(16) + 每次会话切换清理；文本总量有限（用户会话量级）。
- **[设置卡片 UI 一致性]** → 照官方 PluginCard 镜像模板（仓库既有命令），不做发明样式。

## Migration Plan

1. `pnpm install`（新增 devDeps：dsh-settings/dsh-client-ui-settings）。
2. 实现（按 tasks.md 顺序）：host 索引/API/设置 → client 缓存/视觉行/设置卡片/数据面 → 测试。
3. `pnpm build && pnpm typecheck`；重启 `dsh web`（host 半生效；client 半 HMR）。
4. 验证清单：10 条输入长会话冷开 → ↑ 翻到最近 256 条完整文本（无窗口裁切缺失）；发送后立即 ↑；三行空行光标 ↑ 移动非历史；设置 maxEntries=64 生效；降级（停用 route）→ 窗口面兜底。
5. **回滚**：git revert + 重启；旧构建（lib/）需重新 build；数据面无持久化副作用。

## Open Questions

- 是否需要把「仅当前会话」扩展为跨会话（Claude Code 按 cwd）？—— 用户已确认保持会话内；如未来需要，索引扩展为按 cwd 持久化即可（不影响本设计的数据面结构）。
- 历史条目是否需要额外元数据展示（时间/turn）？—— 当前徽标只显示位置，YAGNI。
