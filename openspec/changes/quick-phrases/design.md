# Design

## Context

见 `proposal.md` — Why。影响实现的关键现状：

- 仓库是 the agent harness 私有插件 monorepo，每个插件双面包（host `src/index.ts` + client `src/client/`）；当前依赖锁定 `@deepseek-ai/* 0.2.0-rc.2`，而官方快捷键服务自 0.2.1 起才提供，因此本变更必须先整体升级到 `0.2.2-rc.1`。
- composer 是会话作用域槽位系统：`conversation.input.left`（工具行左侧紧凑控件，list）、`conversation.input.overlay`（composer 卡片内浮层，list）都提供 `SessionStandardProps`：`useInput`（`InputState`：draft / draftRev / phase / attachmentIds）与 `inputActions`（`captureInsertion()`、`insertText(text, span)`、`setDraft(text)`、`submit()` 等）。
- 官方 input-trigger 管线（`ctx.inputTriggers`）的 `PickOutcome` 只有 `{text, continue?}` / `{insert}` / `{claim}`，**没有“提交”语义**；且 `TriggerChar` 仅支持 `'/' | '@'`，第三前缀必须改官方包。
- 官方设置形态：schemastery `Config` 由 Loader 自动收集（字段须 `.volatile()`），UI 用 `SettingsForm`；插件自管数据按仓库先例落 `$DSH_HOME/plugins/<dir>/config.json`。

## Goals / Non-Goals

**Goals:**

- 一次点击/一次快捷键即可取用短语，且不永久占用垂直空间。
- 插入与发送两种语义都可靠，且不吞掉用户已有草稿与附件。
- 复用官方图标、按钮、Modal、SettingsForm 与快捷键设置页；不自绘键位管理。
- 数据完全本地、可迁移、损坏可恢复。

**Non-Goals:**

- 不做跨设备同步、云备份或团队共享短语。
- 不注册 `/` / `@` 触发器，不把短语混入斜杠命令菜单。
- 不做 AI 生成/改写短语；提炼只做频次统计。
- 不改官方包（不新增 TriggerChar、不 patch input-trigger）。

## Decisions

### D1 入口与面板：工具行按钮 + `conversation.input.overlay` 官方 Menu 组合浮层

工具行按钮放 `conversation.input.left`（“+”与权限选择器之间），使用官方 `Button variant="toolbar"` + `IconSparkleRegular`（`size=16`，16 网格 / 1px 描边）。面板渲染在 `conversation.input.overlay`，以 composer 卡面 rect 用 `position:fixed` 定位（`spaceAbove > 320` 时向上开、宽度与 composer 完全一致、向上留 4px、超出视口钳制）；卡面与官方 @ 面板同源（`MenuSurface` 材质 + `--dsw-elevation-prominent` elevation 阴影 + `--dsw-alias-border-l1` 描边、16px 圆角），内部由 `MenuGroup + MenuItemButton` 组合：无边框搜索行、11px 分组标题、35px 行高、选中行深蓝底 + 细蓝边、send 行尾「即发」胶囊、候选行尾纯文本 `×N`、单行键位 footer；管理齿轮在搜索行右侧。面板打开后数据加载阶段不渲染空白或占位文字，而是立即渲染 7 行 shimmer 骨架（2 个分组标题占位 + 4/3 行短语占位，`[data-quick-phrases-skeleton]`，`aria-busy` 标记，`prefers-reduced-motion` 关闭动效），数据就绪后原地替换为列表；模块级缓存 `cachedPayload` + `pendingLoad` 让二次打开与并发加载都命中缓存/复用同一请求，避免重复闪烁。

- **Alternatives**：① 常驻 chip 条（占空间，短语多时挤压输入区）；② 注册 `/` source 复用官方菜单（`PickOutcome` 无提交语义，且会在用户输入 `/` 时混入短语组）；③ `conversation.input.activity` 展开式（会隐藏附件控件，语义过重）；④ 全局命令面板（可发现性差）。
- **Rationale**：overlay 是会话作用域组件，能直接拿到 `useInput/inputActions`，插入与提交都是一等能力；视觉仍与官方菜单同构。

### D2 面板状态与光标锚点

每个会话的 overlay 组件自持面板状态：`open`、`query`、`highlight`、`capturedSpan`。点击按钮或快捷键时先 `captureInsertion()` 记录选择区与 `draftRev`，再打开面板；采纳插入时用该 span 调 `insertText`，draftRev 已变则 `insertText` 返回 `false`，面板保持打开并提示“草稿已变化”，绝不覆盖新内容。关闭时 `inputActions` 无 focus 方法，用 `document.querySelector('[data-composer-seat] textarea, [data-composer-seat] [contenteditable]')`（实现时以真实 DOM 为准）恢复焦点。

### D3 快捷键：官方 `ctx.shortcuts.register`

根上下文注册命令：`id: 'quick-phrases.open'`、`aliases: ['quick-phrases']`、`defaults: {}`（默认不绑定）、`regions: ['editable']`。`resolve(context)` 在非 editable 或插件未就绪时返回 `{status:'pass'}`；否则 `{status:'handled', run()}` 派发插件内 `PhrasePanelBus.toggle(activeSessionId)`。活动会话由每个 overlay 在挂载时向 bus 登记（`Map<SessionId, toggle>`），并监听本 composer 区域 `focusin` 更新“最近聚焦会话”；无登记时 no-op。设置页的录制/冲突/持久化完全由官方 `dsh-client-ui-shortcuts` 负责。

- **Alternatives**：自绘全局 keydown（与官方快捷键冲突、无法进设置页）；用 input-trigger 的 `toggleSource`（同 D1 的提交语义问题）。

### D4 数据模型与存储分工

- **设置项**（schema `Config`，`ctx.settings`）：`defaultAction: 'insert' | 'send'`（默认 insert）、`miningEnabled: boolean`（默认 true）、`maxPhraseLength: number`（默认 20）、`minOccurrences: number`（默认 5）、`miningLimit: number`（默认 20）。全部字段 `markVolatile`。
- **自管数据** `$DSH_HOME/plugins/dsh-quick-phrases/config.json`：

```json
{
  "version": 1,
  "phrases": [
    { "id": "p_...", "text": "同意", "action": "send", "order": 0, "createdAt": 0, "updatedAt": 0 }
  ],
  "mining": { "counts": { "同意": { "count": 12, "lastAt": 0 } }, "ignored": ["重新生成"] }
}
```

- **Rationale**：官方 `SettingsForm` 只能编辑文本/数字/密钥，编不了数组；短语与计数放 host 文件、用管理对话框 CRUD，符合仓库 `dsh-usage-stats`/`dsh-settings-sync` 先例。
- **约束**：短语文本 trim 后非空、长度 ≤ 200；同文本重复创建时提示而非静默合并；`counts` 超过 2000 个键时按 `lastAt` 淘汰最旧，防止无限增长。

### D5 Host 侧 API 与生命周期

`ctx.webServer.register` 全部包在 `ctx.effect(() => …, 'quick-phrases:routes')` 中（fiber 卸载即注销，避免热重载 duplicate route）：

- `GET /quick-phrases/config` → `{ phrases, mining }`（不含设置项）
- `PUT /quick-phrases/config` → 校验并原子写（临时文件 + rename）
- `POST /quick-phrases/mine` → 立即重算候选（读取最新 counts，应用参数）

读文件损坏时备份为 `config.json.bak-<timestamp>` 并以空库启动。写入采用串行队列避免并发覆盖。提炼计数在 host 订阅 `session/event`（口径参考 `packages/dsh-usage-stats` 的既有实现），只处理成功提交的用户纯文本消息，事件处理做 500ms 去抖。

### D6 发送语义

发送 = 先 `insertText(phrase, capturedSpan)`，成功后立即 `submit()`；这样草稿里有内容时提交“原草稿 + 短语”，而不是丢弃草稿。若 `insertText` 失败或 `phase !== 'plain'`，不调用 `submit()` 并显示 notice。单条 `action` 覆盖全局默认；面板行尾“即发”徽标仅对 `send` 行显示。

### D7 UI 形态

- 管理对话框可从面板头部齿轮打开，也可从插件设置卡片的「短语管理」按钮打开（官方 `Modal`），包含默认动作 segmented、提炼开关与参数、短语列表 CRUD、提炼候选的“转入手动/忽略”。设置卡片仍在官方 `SettingsForm` 的“字段 + 保存”形态内，但在字段前增加两行入口：「短语管理」直接打开同一 `ManageDialog`，「全局快捷键」深链官方「设置 → 通用设置 → 快捷键」；不新增自绘键位管理组件。
- 管理 `Modal` 由官方 portal 到 `document.body`，不在面板 DOM 内：面板的外部 `pointerdown` 关闭必须在 target 命中 `[role=dialog]` 或 `[data-quick-phrases-manage-dialog]` 仍存在时跳过，否则点 Modal 会把面板与 Modal 一起卸载。面板 `.layer` 的 `z-index` 固定低于官方 Modal 的 1000（取 900），保证 Modal 的动作区不被面板盖住。
- 管理 Modal 的样式类由 quick-phrases 的 `dialog.module.css` 提供；CSS Modules 的 hash 必须以 `pkgId` 为命名空间（`scripts/css-modules.mjs` 的 `filename = pkgId + '/' + fileId`），否则与同仓库 `dsh-turn-status` 的同名 `dialog.module.css` 撞成同一哈希，后加载的旧式 shell 样式会覆盖官方 Modal（padding/border/gap 全被污染）。`dialog.module.css` 只放 `className` 限宽与 `contentClassName` 滚动区，区块间距放内层 `.sections`。
- 面板与管理对话框均用 CSS Modules + 官方 token；图标一律 import 官方 primitives，不手写 SVG。

## Risks / Trade-offs

- **[overlay 被 composer 卡片裁剪，浮层显示不全]** → 先用 `scripts/browser-probe.mjs` 断言面板几何（可见高度、不被裁剪）；不可行则退回 `conversation.input.dock` 的文档流内面板，或 portal 到 `body` + 锚点定位。
- **[`capturedSpan` 过期导致插入失败]** → `insertText` 返回值判定；失败提示且不发送，不覆盖新草稿。
- **[快捷键在活动会话判断上歧义]** → 以“最近 focusin 的 composer”为准，未登记时 no-op；真机探针覆盖两个会话切换。
- **[依赖整体升级引入两份 `dsh-session` / 裸导入缺失]** → 严格按 AGENTS 升级清单：6 个 package.json + `packageExtensions` + 版本行，根 `pnpm install` 后 `pnpm typecheck && pnpm build`，并重扫官方客户端包裸导入。
- **[官方 Modal 无焦点管理]** → 保留自实现：打开聚焦、关闭还原、Tab 陷阱、busy 时 `onClose` 置 no-op。
- **[`session/event` 高频写入放大]** → 去抖 + 只统计短句 + counts 上限淘汰；写盘失败不阻塞对话。
- **[提炼误报（“同意”类词被当口语）]** → 阈值可调 + 忽略列表 + 总开关；默认阈值 5。

## Migration Plan

1. 分支内先完成依赖升级（0.2.0-rc.2 → 0.2.2-rc.1）并保证全仓库 typecheck/build 绿，独立提交，便于回滚。
2. 新增 `packages/dsh-quick-phrases`，注册进 `pnpm-workspace.yaml` 与 profile 的 `dsh.profile.bundles`；`pnpm pack:local && pnpm install:local`（桌面 profile 用 `install:local:desktop`），刷新客户端页面验证。
3. 无历史数据需要迁移：首次启动生成 `config.json`（version 1）。
4. 回滚：移除 profile 中的 bundle 条目并卸载包即可；`config.json` 保留不删，重装后继续使用。依赖升级回滚需整仓库回退同一次提交（不可只降单包）。

## Open Questions

（无。所有会影响规格/任务拆分的决策已在上文确定；实现细节如面板精确像素在探针阶段按官方基准校准。）
