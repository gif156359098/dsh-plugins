## Why

DSH 0.1.2 的会话窗口化（follow 尾页 + loadOlder 分页）与 chat 视图的节点可见性限制，使输入历史插件的既有数据面（chat 快照 legacy.nodes / turnOutline 预览 / 后台扩窗）在长会话下塌缩：会话进入窗口裁切后，键盘历史切换只剩最新几条（窗口外/视口外的输入缺失）。同时插件历经多次方案叠罗汉（v1 窗口节点 → legacy.nodes 适配 → 扩窗 → 自定义投影），其主数据面 dshInputHistory 投影还因构建/部署不一致从未在运行环境中生效，实际数据面始终是窗口依赖的降级路径。此外光标边界判定基于字符串 \n 计数，Lexical 多块（跨 <p>）下 Range.toString() 不含换行符，空行场景误判触发历史切换。

本次重构以同类产品（Claude Code 终端输入历史）的成熟模型为准：**有限容量（可配置 maxEntries，默认 256 条完整文本）+ 会话内近端游走 + 视觉行边界守卫**。数据来源改为 host 侧会话日志派生的权威输入索引（增量 O(1)），经官方认证通道（connection fetch route）按需拉取——彻底脱离窗口/虚拟滚动的裁切影响，同时消除投影整值帧/checkpoint 写放大与扩窗 RPC 风暴。

## What Changes

- **host 半重构**（src/index.ts + 新增 src/input-index.ts + src/api.ts）：
  - 新增会话输入索引：订阅 host `session/event` 增量 O(1)（user/message ∧ append-origin ∧ source.kind==='user'；rewind/compaction 的 replace 副本不收录；已收录条目不因截断移除——保留既有 D3 语义）；`session/created` 建空索引、`session/disposed` 清理 + LRU(16)；首次查询 cold 构建（live：snapshotEvents 全量 fold）。
  - 新增查询 API：`GET /api/dsh-input-history?sessionId=X&limit=N`（connection.fetch.register，官方认证自动生效），返回最近 N 条**完整文本**条目（旧→新，limit clamp 到 [1, maxEntries]）。
  - **BREAKING（插件内部）**：移除 `dshInputHistory` 投影注册与 `src/projection.ts`/`src/client/projection-types.ts`；投影不再作为数据通道（消除 tail page seed/control 帧整值负载与 projection-cache 每 turn/end 全量写盘）。
  - 新增设置项 `maxEntries`（默认 256，范围 16..1024）：host 经 `ctx.inject(['settings'])` + installSection 注册（官方异步注入模式）。
- **client 半重构**（src/client/）：新增 `cache.ts`（会话输入缓存：打开拉取一次 + chat 快照同步增量追加 + generation 守卫 + in-flight 合并）、`visual-line.ts`（DOM caret rect → 视觉行判定 'first'|'last'|'else'，Claude Code 语义）；`index.ts` 数据面改为「缓存为主、chat 窗口节点 deriveEntries 为降级」；守卫改为视觉行判定（修复空行 bug）；新增 `settings.ts` + 官方 PluginCard 风格设置卡片（`maxEntries` 字段）。
- **删除**：后台扩窗（schedulePreload/loadThrough/loadOlder 循环）、turnOutline 读取、buildHistoryEntries/mergeOutlineWithWindow/deriveOutlineEntries 合并路径（deriveEntries 保留作降级）；`caretAtFirstLine/caretAtLastLine` 字符串判定被视觉行判定取代（textarea 保留 \n 近似）。
- 导航状态机（navStep/navInterrupt/leadingGrowth/sameOrderEvolution）、NavStore、HistoryBadge、按键守卫（修饰键/IME/@ 菜单/只读）不变。
- 依赖：新增 `@deepseek-ai/dsh-settings`、`@deepseek-ai/dsh-client-ui-settings`（0.1.2-rc.1）；移除 `@deepseek-ai/dsh-session-projection`；`dsh-session/surface` 保留（索引收录规则复用）。

## Capabilities

### New Capabilities

- `input-history`: 会话输入历史数据面与键盘导航——host 全量输入索引（增量 O(1)、窗口无关、有限容量可配置）、经官方 connection 认证通道的按需查询 API、client 会话级缓存与同步增量、视觉行边界守卫（Claude Code 语义）、官方风格设置卡片（maxEntries）。

### Modified Capabilities

（无 —— 仓库尚无既有 specs；本插件能力此前未在 openspec/specs 注册。）

## Impact

- 代码：`packages/dsh-input-history/src/`（index.ts/input-index.ts/api.ts/client/{cache,visual-line,settings,index,history}.ts*）、package.json、README.md。
- 测试：`test/` 扩展（索引 fold/增量/冷构建/清理、路由切片与参数校验、缓存拉取/增量/竞态、视觉行判定 mock rect 数据）。
- API：插件内部数据通道更换（host route + client fetch）；投影 key `dshInputHistory` 从官方类型表声明移除。
- 依赖：新增 dsh-settings/dsh-client-ui-settings，移除 dsh-session-projection。
- 影响面：仅本项目插件；fetch/索引失败时降级为 chat 窗口节点派生（现状行为），零风险回退。
