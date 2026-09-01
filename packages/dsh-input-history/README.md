# @gif156359098/dsh-input-history

DSH profile web 输入框的键盘历史导航插件：↑/↓ 切换当前会话的历史输入记录，
与 @ 候选菜单、IME、多行光标移动互不冲突。

## 功能

- ↑ 回忆上一条已发送输入；↓ 前进到更新一条；↓ 越过最新恢复正在编辑的草稿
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

- 历史覆盖已加载消息窗口（官方每页 50 条；滚动"加载更早"后自动纳入）
- 回忆为纯文本，不重建 chip
- 无设置项
- 输入表面兼容：`<textarea>`（官方 ≤0.1.1-rc.2）与 contenteditable（官方
  后续版本，deepseek-harness main 已迁移 Lexical）均可识别；若官方后续
  变更 input API（`setDraft` 等），插件按异常放行降级，不会破坏官方输入
- 消息来源兼容：0.1.2 起会话快照不再携带 `nodes`（会话数据迁移至
  dsh-client-ui-conversation 的 view assembly），历史条目改经 chat 视图
  快照的 `legacy.nodes` 兼容投影读取（官方 StatsLine 同源）；chat 视图
  未激活时降级为无历史（不破坏官方输入）
