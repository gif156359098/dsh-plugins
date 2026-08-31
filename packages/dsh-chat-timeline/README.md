# dsh-chat-timeline

> [!WARNING]
> **已退役（since 0.1.2-alpha.2）**：官方 0.1.2 起已内置对话时间线导航（ScrollNav），不再推荐使用。

复刻 DeepSeek 官网右侧「对话导航栏」（ScrollNav）的 DSH 插件：34px 毛玻璃竖轨
（每条用户消息一个 8×2px 短横线）+ 悬停展开文字面板 + 滚动高亮 + 点击跳转 +
自动加载更早历史 + 少于 2 条用户消息自动隐藏。

与社区同名插件（jjxjjjjiik-bot/dsh-chat-timeline）的差异：

1. **数据源**：host 侧会话投影（`dshChatTimeline`）持久化枚举所有用户消息，
   client 按速度优先读取：投影 → 已加载节点 → 后台 `loadOlder`。
2. **左右可配**：设置 → 插件配置 → 对话时间线，支持聊天区域左侧/右侧（默认右侧），
   实时生效。
3. **视觉 DSH 规范**：尺寸/结构/交互逐条对应官网 ScrollNav，颜色一律走
   `--dsw-alias-*` design token + `color-mix` 半透明（深浅主题自动适配），
   无硬编码主题色。

## 工作原理

- Host 侧仅注册设置命名空间（enabled + side）。
- Client 侧把 React 子树（createRoot）挂到**对话输出容器**（官方
  `[data-chat-flow]`）内部末尾（挂载点带 `data-dsh-chat-timeline` 标记），
  挂载点自身以 `position: fixed` 悬浮于视口——containing block 是视口
  （flow 及祖先无 transform/filter），完全脱离聊天区 DOM/正常流/层叠上下文，
  滚动内容与其无关，不会被任何 UI 节点排挤或遮挡（官方 ScrollNav 同款架构）。
  挂载点跟随 flow 的生命周期：官方切换「对话/轨迹/记忆」type 标签时
  ChatView 按当前 view 条件渲染、整体卸载，挂载点随 flow 消失 → rail 自动
  隐藏；切回「对话」后 flow 重建，由挂载看护轮询（500ms）检测并重建 rail。
- 挂载点位置由 wiring 实时测量官方滚动容器 rect 计算：高度 = `min(300, 可视高)`
  （官网 ScrollNav 固定 300px），垂直居中；水平方向贴聊天区边缘内侧 12px
  （右侧 `innerWidth − rect.right + 12`，左侧 `rect.left + 12`，对称镜像）。
  测量用 ResizeObserver（侧栏折叠/工作台开合）+ scroll + window resize +
  500ms 轮询兜底。
- 视觉结构逐条对应官网 ScrollNav：折叠态为毛玻璃胶囊背景（blur 5px）+
  等距短横线（8×2px，间距 30px，轨高 300px）；悬停展开毛玻璃面板
  （blur 16px + 阴影 + 细边框，> 8 条消息固定 240px 宽否则自适应），
  预览文字渐显（opacity 0→1），当前阅读项品牌蓝高亮 + 横线 scale(1.5)。
- 滚动容器识别与官方 `scrollerOf()` 同构：`flow.closest('[data-conversation-scroll]')
?? flow.parentElement`，同时兼容 ChatView 自带滚动与 column-host 外层统一
  滚动两种官方布局模式；行坐标用 `getBoundingClientRect` 差值（官方 flowTop
  同款），不依赖 offsetParent 链。
- 当前阅读位置按官方 ScrollNav 算法：距滚动容器视口 40% 线最近的消息行高亮。
- **数据源（全会话覆盖）**：host 侧注册 `dshChatTimeline` 会话投影——增量
  统计整个会话的用户直接发送消息（seq/时间/80 字预览/持久 id），持久化缓存
  保证刷新秒出；官方分页收起的更早历史也在其中，timeline 全历史可见。client
  读取优先级：投影（`session.projections.faceOf`）→ 已加载快照节点（投影缺席
  时降级）。点击跳转：目标行未加载时循环官方 `loadOlder` 补页（等待
  `loadingOlder` 完成、上限 60 次），行出现后平滑滚动；行锚点走
  `[data-chat-flow]` 内 `data-chat-flow-key` → `anchorSeq` 映射。

## 开发

- `pnpm install`（仓库根一次）
- `pnpm build` / `pnpm typecheck` / `pnpm test`（普通终端跑测试）
