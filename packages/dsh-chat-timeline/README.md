# dsh-chat-timeline

复刻 DeepSeek 官网右侧「对话导航栏」（ScrollNav）的 DSH 插件：常驻竖轨（每条
用户消息一个指示线）+ 悬停预览面板 + 滚动高亮 + 点击跳转 + 自动加载更早历史 +
少于 2 条用户消息自动隐藏。

与社区同名插件（jjxjjjjiik-bot/dsh-chat-timeline）的差异：

1. **层级正确**：rail 内嵌于官方会话容器（frame 内部 z-index 1/10），打开设置/
   产品面板时被全局面板（z-index 20）天然遮住，而非盖在面板上面。
2. **左右可配**：设置 → 插件配置 → 对话时间线，支持聊天区域左侧/右侧（默认右侧），
   实时生效。
3. **视觉 DSH 规范**：全部使用 `--dsw-alias-*` design token，无官网像素级样式移植。

## 工作原理

- Host 侧仅注册设置命名空间（enabled + side）。
- Client 侧把 React 子树（createRoot）挂到官方会话主体容器（position: relative）
  内部，绝对定位贴左/右边缘；数据源为 sessions 快照（user/steering 节点），
  行锚点走 `[data-chat-flow]` 内 `data-chat-flow-key` → `anchorSeq` 映射，
  更早历史用官方 `conversation.loadOlder()` 补页。

## 开发

- `pnpm install`（仓库根一次）
- `pnpm build` / `pnpm typecheck` / `pnpm test`（普通终端跑测试）
