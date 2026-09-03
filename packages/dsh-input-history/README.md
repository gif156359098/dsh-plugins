# @gif156359098/dsh-input-history

DSH profile web 输入框的键盘历史导航插件：↑/↓ 切换当前会话的历史输入记录，
与 @ 候选菜单、IME、多行光标移动互不冲突。

## 功能

- ↑ 回忆上一条已发送输入；↓ 前进到更新一条；↓ 越过最新恢复正在编辑的草稿
- 导航填入历史文本后**光标自动落末尾**（官方 setDraft 自带
  `root.selectEnd()` 语义；插件不额外干预，避免 rAF 与编辑器 DOM 同步
  竞争导致光标卡在中间——v0.1.2-alpha.4 修复）
- 历史仅限当前会话（消息日志派生，跨刷新保留，零存储）
- 多行草稿边界规则：↑ 需光标在第一行、↓ 需光标在最后一行，否则正常移动光标
- 工具行（权限下拉框右侧）显示「历史 n/m」徽标，仅导航中可见
  - 徽标常驻占位（未激活时隐藏，不引起工具行布局跳动）
  - `back === 0`（越过最新）表示再按 ↓ 将恢复草稿，hover 有提示
  - `role="status"` 播报，屏幕阅读器可感知导航位置
- 收录 user/steering 文本（含 slash 命令）；纯图片/空/连续重复跳过
- 回忆为序列化纯文本（如 `@src/foo.ts`）；多 text 块（文本+代码）以换行分隔
- Shift/Alt/Ctrl/Meta 修饰键组合一律放行（Shift+↑/↓ 保留文本选区扩展）

## 使用

接入 profile：

```bash
dsh plugin --profile web add link:F:/workspace/dsh-plugins/packages/dsh-input-history
```

重启 `dsh web` 后生效；此后 client 侧改动走 HMR。

## 开发

```bash
pnpm install
pnpm build        # lib/index.js + lib/client.js
pnpm typecheck
pnpm test         # 纯函数核心单测
```

## 已知限制

- **数据源（v0.1.2-rc.1 主数据面 = turnOutline 投影 + 窗口完整文本合并）**：
  DSH 0.1.2 官方对早期对话做窗口化隐藏（需点「加载更早」）后，chat 快照
  `legacy.nodes` 只含已加载窗口。**主数据面改为官方 `turnOutline` 投影**
  ——host 全量 fold（每 turn 一条 prompt 预览），与右侧 timeline 同源，rc.1
  起随 tail page 的 `projections` 块冷开即 seed（不再依赖「加载更早」窗口，
  见 dsh web bundle 的 `session-turn-outline` 行 + Session Controller
  `installWindow → projections.seed`）。`freshEntries` 经
  `buildHistoryEntries` 合并投影与窗口：窗口内 turn 用 `legacy.nodes`
  完整文本（含 steering），窗口外 turn 用投影 prompt 预览——**无需点击
  「加载更早」即翻得到全部历史**（窗口外条目是 50 字符有界预览，悬停
  timeline 可见同源信息）。
  - **后台扩窗（v0.1.2-rc.1 修复）**保留为完整文本层：会话打开后等待
    `openState === 'open'` 再调用官方 **`loadThrough(0)`**（turn rail
    「加载并跳转」同源跳页加载器：每页 200 条、内部 while(hasMore) 循环、
    **无页数上限**）一步把窗口拉到会话最早 → `legacy.nodes` 全量 →
    历史条数与「点击加载更早」完全一致；loadThrough 缺席/静默失败时回退
    `loadOlder()` 循环（50 条/页、40 页上限）。修复了三个点：① rc.1
    的 `loadOlder` 在窗口打开前静默 no-op（旧实现立即调用导致循环首轮
    break）；② 40 页 × 50 条 = 2000 条硬上限，长会话翻不到头；③
    timeline（turnOutline）本身不是完整输入——每个 turn 只记录**第一条**
    human prompt 的 50 字符预览，turn 内后续输入/steering 被官方折叠，
    因此 **turnOutline 只作扩窗期间的「翻得到」兜底，不是条数判据**。
  - 导航状态机容忍**头部扩展**（扩窗/投影演进在旧→新序下头部新增更早条目）
    与**内容演进**（等长且逐项同源：预览→完整文本不重置导航，cursor 保持；
    尾部扩展（发送新消息）/内容实质变化仍按会话变更重置。旧行为）。
  - 投影缺席（未注册的组件/数据未到）时退化为窗口条目（原行为），
    纯函数 `deriveOutlineEntries`/`mergeOutlineWithWindow` 保留。
- 回忆为纯文本，不重建 chip
- 无设置项
- 输入表面兼容：`<textarea>`（官方 ≤0.1.1-rc.2）与 contenteditable（官方
  后续版本，deepseek-harness main 已迁移 Lexical）均可识别；若官方后续
  变更 input API（`setDraft` 等），插件按异常放行降级，不会破坏官方输入
- 消息来源兼容：0.1.2 起会话快照不再携带 `nodes`（会话数据迁移至
  dsh-client-ui-conversation 的 view assembly），历史条目改经 chat 视图
  快照的 `legacy.nodes` 兼容投影读取（官方 StatsLine 同源）；chat 视图
  未激活时降级为无历史（不破坏官方输入）
