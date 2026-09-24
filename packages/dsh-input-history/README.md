# @gif156359098/dsh-input-history

DSH profile web 输入框的键盘历史导航插件：↑/↓ 切换当前会话的历史输入记录，
与 @ 候选菜单、IME、多行光标移动互不冲突。数据模型复刻 Claude Code 的
「会话输入历史」：**有限容量**（默认最近 256 条）、**窗口无关完整文本**、
跨刷新持久（随会话日志）、navStayOpen 时 ↑ 一次抵达最新条目。

## 功能

- ↑ 回忆上一条已发送输入；↓ 前进到更新一条；↓ 越过最新恢复正在编辑的草稿
- 导航填入历史文本后**光标自动落末尾**（官方 setDraft 自带
  `root.selectEnd()` 语义；插件不额外干预，避免 rAF 与编辑器 DOM 同步
  竞争导致光标卡在中间）
- 历史仅限当前会话，**完整文本、窗口无关**：数据源是 host 侧事件流
  （append-only 会话日志）fold 出的用户输入索引，经官方认证通道
  `/api/dsh-input-history` 按需拉取——不依赖客户端事件窗口、不依赖
  渲染可见性（长会话进入分页裁切/「加载更早」后依旧完整回忆）
- **视觉行守卫（Claude Code 语义）**：以当前**视觉行**判定边界——↑ 仅
  光标位于首视觉行时拦截，↓ 仅末视觉行时拦截，中间行（含空行、跨块、
  soft-wrap 的第二行）按官方默认行为移动光标；contenteditable 用 caret
  rect 与首/末块 rect band 判定（修复旧实现 Range.toString() 跨 Lexical
  多块不含换行导致「空行误判首行」的 bug）——**三行内容光标停在第二空行
  按 ↑，光标正确移动到第一行而非触发历史**
- 多行草稿边界规则（textarea 表面为字符串换行近似）
- 工具行（权限下拉框右侧）显示「历史 n/m」徽标，仅导航中可见：`back === 0`
  （越过最新）表示再按 ↓ 将恢复草稿，`role="status"` 播报
- 收录 user/steering 文本（含 slash 命令）；纯图片/空/连续重复跳过；
  **rewind/compaction 不删除已收录条目**（checkpoint 副本不收录、不污染）
- 设置项：**历史容量上限（16–1024，默认 256）**，设置 → 插件配置 →
  「输入历史」即时生效（已加载会话按新容量重新拉取）
- Shift/Alt/Ctrl/Meta 修饰键组合一律放行（Shift+↑/↓ 保留文本选区扩展）

## 使用

接入 profile（替换为你的仓库路径）：

```bash
dsh plugin --profile web add link:E:/tester/projects/dsh-plugins/packages/dsh-input-history
```

重启 `dsh web` 后生效（host 改动需重启；仅 client 改动走 HMR）。

## 开发

```bash
pnpm install
pnpm build        # lib/index.js + lib/client.js
pnpm typecheck
pnpm test         # 纯函数核心单测（56 用例）
```

## 架构（v2）

| 层                          | 职责                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| host `src/input-index.ts`   | 订阅 `session/event` firehose 增量 fold 每会话用户输入索引（完整文本、LRU 16 会话）；**首次查询时用 `session.snapshotEvents()` 冷构建**（`InputIndexStore.resolve`）。冷构建的判据是索引的 `built` 标记而不是「索引是否存在」：官方 Session 的**存量事件不在 `session/event` 上重放**（seed 不发布），恢复/加载的会话在插件订阅之后进入 store 时会先建出空索引 ⇒ 只判存在会让历史永久缺失（2026-09-23 桌面壳事故：真实 7 条只回 2 条、真实 5 条回 0 条） |
| host `src/api.ts`           | `connection.fetch.register` 注册 `GET /api/dsh-input-history?sessionId=&limit=`（官方认证自动生效；`/api/file` 同款扩展点），返回 `{entries, total, hasMore:false}`。**注册必须带 `requestBody: 'buffered'`**：官方 `ConnectionFetchRoute` 该字段必填但漏填不报错，缺了会让 bridge 对 GET 走 streaming 分支（构造带 body 的 `Request` 抛 TypeError），路由恒返回一个无 body 的裸 400——详见 `src/index.ts` 的 `ConnectionFetchLike` 注释                  |
| host `src/index.ts`         | 组装：事件订阅（global）+ manifest 设置项 `input-history.maxEntries`（`ctx.inject(['settings'])` 官方异步注入）                                                                                                                                                                                                                                                                                                                                          |
| client `session-current.ts` | **当前主视图会话判据**：0.1.6-alpha.2 起官方 `SessionListState` 已无 `current`（导航归视图所有者），改判「被 `mainView` 引用的会话」（官方 ui-layout / ui-workspace / ui-cordis 同款）。漏改会让插件全程静默失效（不拉取、不拦键、零报错）                                                                                                                                                                                                               |
| client `cache.ts`           | 打开会话时拉取最近 `maxEntries` 条 + **chat 快照增量**（新发送消息在窗口尾部，同步追加）                                                                                                                                                                                                                                                                                                                                                                 |
| client `index.ts` 拉取      | 拉取失败按 250ms/750ms/2s **退避重试**（最多 4 次），会话切换即作废；退避用尽后仍失败则在按键（真正要用历史时）触发一次节流补拉。原因：客户端显示的会话来自列表目录，而 host 按需加载会话，两者竞态期间查询会拿到 404 `session not found`（桌面壳下就是控制台那条 `dsh-app://app/api/dsh-input-history… 404`）                                                                                                                                           |
| client `draft-source.ts`    | **草稿读取来源**：优先官方 `SessionInput.state`（`InputState.draft`，空输入框就是 `""`），DOM `innerText` 仅兜底并统一做空白归一。用 innerText 当草稿会把「视觉为空」读成 `"\n"`：↓ 要多按一次（徽标 0/n 却仍显示最新条目），且写回时每次多一个空段（输入框越按越高）                                                                                                                                                                                    |
| client `visual-line.ts`     | 视觉行判定（pure `lineFromRects` + DOM 薄层 `resolveVisualLine`）                                                                                                                                                                                                                                                                                                                                                                                        |
| client `settings-card.tsx`  | 官方 PluginCard 同构设置卡片（CSS Modules + design token）                                                                                                                                                                                                                                                                                                                                                                                               |

**降级**：`/api` 查询失败且缓存无数据 → chat 窗口节点派生（原行为兜底；
**退避重试用尽之前不会停在降级态**——旧实现只拉一次、失败即永久降级，直到
用户切走再切回才恢复）；
任何异常放行按键（不破坏官方输入。历史导航是增值能力，绝不让插件异常
吞掉官方输入行为）。

## 已知限制

- 回忆为纯文本，不重建 chip（chip 属富文本输入，超出了「输入历史」的边界）
- 输入表面兼容：`<textarea>`（官方 ≤0.1.1-rc.2）与 contenteditable（官方
  后续版本，deepseek-harness main 已迁移 Lexical）均可识别；官方后续变更
  input API（`setDraft` 等）时按异常放行降级
- 消息来源兼容：0.1.2 起会话快照不再携带 `nodes`，chat 视图快照的
  `legacy.nodes` 兼容投影用于**增量收口**（新消息必在窗口尾部）；host
  索引是完整来源
- 容量语义：导航只能到达最近 `maxEntries` 条（**不再翻页加载更早**——
  设计决策：有限容量 + 无分页，与 Claude Code 的会话内历史一致）
