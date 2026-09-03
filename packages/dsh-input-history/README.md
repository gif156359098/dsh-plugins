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

- **数据源（v0.1.2-alpha.4 修复）**：DSH 0.1.2 官方对早期对话做窗口化隐藏
  （需点「加载更早」）后，chat 快照 `legacy.nodes` 只含已加载窗口，键盘 ↑
  翻不到窗口外输入。本插件改为**后台主动扩窗**：会话打开后循环调用官方
  `ISession.loadOlder()`（每页 ~50 条，直至窗口条目不再增长，上限 40 页）
  → chat 窗口含全部用户输入 → `freshEntries` 完整。**无需用户点「加载更早」
  （扩展的是数据窗口，不影响对话区 UI 的显示裁剪）**。
  - 备选数据面 `turnOutline` 投影（host 全量 fold，右侧 timeline 同源）在
    冷开时**不 seed**（其种子依赖 `replace` 窗口基线；`loadOlder` 走
    `prepend` 路径不带投影），故不作主路径；纯函数
    `deriveOutlineEntries`/`mergeOutlineWithWindow` 保留（测试锁定，
    未来投影可靠时可作增强：窗口外预览补全）。
  - 导航状态机容忍**头部扩展**（扩窗在旧→新序下于头部新增更早条目）：同项
    内容不变或预览→完整文本前缀关系时保持激活、cursor 随头部增量偏移；
    尾部扩展（新发消息）仍按会话变更重置（原行为）。
- 回忆为纯文本，不重建 chip
- 无设置项
- 输入表面兼容：`<textarea>`（官方 ≤0.1.1-rc.2）与 contenteditable（官方
  后续版本，deepseek-harness main 已迁移 Lexical）均可识别；若官方后续
  变更 input API（`setDraft` 等），插件按异常放行降级，不会破坏官方输入
- 消息来源兼容：0.1.2 起会话快照不再携带 `nodes`（会话数据迁移至
  dsh-client-ui-conversation 的 view assembly），历史条目改经 chat 视图
  快照的 `legacy.nodes` 兼容投影读取（官方 StatsLine 同源）；chat 视图
  未激活时降级为无历史（不破坏官方输入）
