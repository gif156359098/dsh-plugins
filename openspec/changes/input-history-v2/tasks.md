## 1. 依赖与类型清理

- [x] 1.1 package.json devDeps：新增 @deepseek-ai/dsh-settings、@deepseek-ai/dsh-client-ui-settings（0.1.2-rc.1），移除 @deepseek-ai/dsh-session-projection；根目录 pnpm install 更新 lockfile；验证 pnpm --filter @gif156359098/dsh-input-history typecheck 通过（projection 相关 import 清理后）
- [x] 1.2 删除 src/projection.ts、src/client/projection-types.ts、test/projection.test.ts；验证移除后残留引用（grep dshInputHistory/PROJECTION_KEY）且 typecheck 通过

## 2. Host：输入索引与查询 API

- [x] 2.1 新建 src/input-index.ts：InputIndex 类（Map<SessionId, {entries, watermark, currentTurn}>）+ 纯 fold（textOf/收录口径/rewind 保留/turn 归属，从投影逻辑平移）；增量 apply(session,event)；cold 构建 buildFromEvents(events)；LRU(16) 替换策略；验证单测覆盖：user 收录/steering 同口径/context 排除/append 过滤/replace 不收录/空文本跳过/多块拼接/turn 归属/rewind 保留/增量顺序
- [x] 2.2 新建 src/api.ts：GET /api/dsh-input-history 路由处理器（sessionId 校验 400、limit clamp 到 [1,maxEntries]、响应 {entries,total,hasMore:false}、内部异常 500 外壳）；验证单测覆盖参数校验与切片
- [x] 2.3 重构 src/index.ts：inject ['sessions','connection']（settings 走 ctx.inject 异步）；apply 内订阅 session/created/session/event/session/disposed；connection.fetch.register 注册路由；ctx.inject(['settings']) 注册 installSection（maxEntries schema）；验证 pnpm build 产物 lib/index.js 含索引订阅与路由注册，typecheck 通过

## 3. Client：缓存、视觉行守卫、数据面与设置

- [x] 3.1 新建 src/client/cache.ts：InputHistoryCache（per-session {entries,total,generation}、in-flight 合并、fetch(url) 拉取、chat 快照增量追加（seq 单调）、生成守卫、派生 string[] 缓存）；验证单测覆盖：拉取/增量/竞态（generation）/去重
- [x] 3.2 新建 src/client/visual-line.ts：resolveVisualLine(editable) → 'first'|'middle'|'last'（caret rect vs 首/末块 band，行高容差）；纯函数 arrowAllowed(dir,line)（↑ 仅 first 拦截、↓ 仅 last 拦截）；验证单测覆盖 mock rect：单行/首行/末行/中间行/空行第 2 行/wrap 场景
- [x] 3.3 新建 src/client/settings.ts + settings.module.css：官方 PluginCard 风格卡片（dsh-turn-status 模板：--dsw-alias-* token、12px 圆角、字段行 border-top），字段 maxEntries（数字输入 16..1024）；验证 typecheck 通过且样式字段与官方 fields.module.css 一致
- [x] 3.4 重构 src/client/history.ts：删除 buildHistoryEntries/mergeOutlineWithWindow/deriveOutlineEntries；deriveProjectionEntries 改名/保留为缓存派生（或直接内联）；保留 deriveEntries（降级）、navStep/navInterrupt/leadingGrowth/sameOrderEvolution/caret 辅助（textarea）；验证既有导航单测仍通过（调整 import）
- [x] 3.5 重构 src/client/index.ts：数据面改为 InputHistoryCache 为主（会话切换 fetch + 快照订阅增量）；删除 currentInputHistory/currentTurnOutline/chatWindowNodes 旧编排与 schedulePreload/扩窗；守卫改视觉行（contenteditable resolveVisualLine；textarea
      近似）；最终 freshEntries = 缓存派生（降级 deriveEntries）；验证 typecheck + 既有交互单测（history.test.ts 适配）通过

## 4. 测试与质量门

- [x] 4.1 test/input-index.test.ts + test/api.test.ts：完整覆盖（见 2.1/2.2 验证项）；pnpm --filter @gif156359098/dsh-input-history test 在普通终端通过（DSH 沙箱内 fork/exec EPERM，需普通终端）
- [x] 4.2 test/cache.test.ts + 视觉行用例：完整覆盖（见 3.1/3.2/4.2 验证项）；同上跑通
- [x] 4.3 README.md 更新：数据源节改为「host 输入索引 + 官方认证查询 API + client 缓存」，已知限制更新（有限容量 maxEntries、视觉行守卫、降级面），删除扩窗/投影描述；验证 README 与实现一致
- [x] 4.4 全量质量门：pnpm lint && pnpm format && pnpm build && pnpm typecheck 全部通过（test 在普通终端执行）

## 5. 集成验证

- [ ] 5.1 重启 dsh web 后手工验证：构造 >maxEntries/长会话（窗口分页场景）冷开直接按 ↑ 逐条回忆——窗口外条目为完整文本且可达 maxEntries 深度（此前只剩最新几条）；会话切换后再切换回，历史可回忆
- [ ] 5.2 回归手测：发送后立即按 ↑ 回忆到刚发送内容；三行草稿（第 2 行空行）光标在空行按 ↑ 光标移至第 1 行且不触发历史；↑/↓ 边界、Shift/Alt/Ctrl/Meta、IME、@ 菜单守卫、徽标、越过最新恢复草稿、导航中发送重置——全部与既有行为一致
- [ ] 5.3 设置验证：设置卡片修改 maxEntries=64 → 历史深度变为 64；设置服务缺席（临时 patch 禁用）→ 默认 256 且功能正常
