# Tasks

## 1. 依赖升级与基线

- [x] 1.1 按 AGENTS.md 升级清单把 `@deepseek-ai/*` 从 0.2.0-rc.2 升到 0.2.2-rc.1：6 个带官方依赖的 `package.json`、根 `pnpm-workspace.yaml` 的 `packageExtensions` 版本键、AGENTS.md 版本行；验证：`grep -n "0.2.0-rc.2" -r package.json packages/*/package.json pnpm-workspace.yaml AGENTS.md` 无输出。
- [x] 1.2 根目录 `pnpm install`，重扫官方客户端包新增裸导入并补 `packageExtensions`；验证：安装成功且仓库内仅一份 `@deepseek-ai/dsh-session`（`pnpm why @deepseek-ai/dsh-session` 核对）。
- [x] 1.3 跑全仓库 `pnpm typecheck && pnpm build`；验证：两个命令均退出码 0，记录基线（升级提交独立成 commit）。
- [x] 1.4 核对 `ctx.shortcuts.register` 类型在 0.2.2-rc.1 可用（`ShortcutCommand` 的 id/label/aliases/defaults/regions/resolve）；验证：写一个最小类型探针 `test/shortcut-types.test.ts` 通过 `pnpm --filter @gif156359098/dsh-quick-phrases typecheck`（或临时 tsd 断言）编译。

## 2. 插件骨架与注册

- [x] 2.1 创建 `packages/dsh-quick-phrases`：`package.json`（name `@gif156359098/dsh-quick-phrases`、`dsh.bundle.patch`、`dsh.client.platform: web`、`icon`、`files` 含 `locale/*.json`/`lib`/`src`/`cordis.patch.yml`/`icon.svg`、devDeps 对齐）、`cordis.patch.yml`（id `dsh-quick-phrases`）；验证：`pnpm install` 后 `pnpm --filter @gif156359098/dsh-quick-phrases build` 成功。
- [x] 2.2 添加 `icon.svg`（36×36 官方品牌渐变、纯填充无描边）与 `locale/en.json`+`locale/zh.json`（`meta.title/description`），`package.json` `exports` 含 `"./locale/*.json"`；验证：构建产物含 locale 资源，插件页显示本地化标题（探针或手动核对）。
- [x] 2.3 host `src/index.ts` 导出 schemastery `Config`（defaultAction/miningEnabled/maxPhraseLength/minOccurrences/miningLimit，全部 `markVolatile`）并声明 settings namespace；验证：`pnpm --filter … typecheck` 通过，且设置页显示五项字段（`plugins-card` 探针）。
- [x] 2.4 client 注册 `conversation.input.left` 入口（id `dsh-quick-phrases`，order 约 20）与 `plugins.bundle.config` 配置卡；验证：`scripts/probes/quick-phrases.mjs` 断言两个槽位各有一个挂载点。
- [x] 2.5 在 profile 的 `dsh.profile.bundles` 加入新包并 `pnpm pack:local && pnpm install:local`（桌面 profile 用 `install:local:desktop`），刷新客户端；验证：插件页出现卡片且无 `failed to import`。

## 3. Host 存储与路由

- [x] 3.1 实现 config-store（`$DSH_HOME/plugins/dsh-quick-phrases/config.json`）：load/save、version 字段、原子写（临时文件+rename）、损坏备份后回退空库；验证：单测覆盖正常读写、损坏 JSON 备份、只读目录报错。
- [x] 3.2 实现短语模型校验：trim 非空、长度上限、id 唯一、action 枚举、order 重排；验证：单测覆盖空串/超长/重复 id/非法 action。
- [x] 3.3 注册 `GET/PUT /quick-phrases/config` 与 `POST /quick-phrases/mine`，全部包 `ctx.effect`；验证：host 单测断言 fiber 卸载后路由注销（同仓库既有 host.test 模式），再次激活不报 duplicate route。
- [x] 3.4 写盘串行队列 + 失败向客户端返回结构化错误（不吞异常）；验证：单测模拟两次并发 PUT，最终文件为后一次完整内容。
- [x] 3.5 counts 上限 2000 的淘汰逻辑（按 lastAt）；验证：单测插入 2001 条后最旧键被移除。

## 4. 工具行入口与短语面板

- [x] 4.1 工具行按钮：官方 `Button variant="toolbar"` + `IconSparkleRegular`（`size=16`，16 网格 / 1px 描边），`phase !== 'plain'` 时 disabled；验证：探针断言按钮存在、位置在“+”与权限选择器之间、忙碌态 disabled。
- [x] 4.2 `PhrasePanel` 浮层（`conversation.input.overlay`）：分组标题“我的短语”/“从历史提炼”、搜索框、行 hover/高亮、底部键位提示；卡面/阴影/宽度对齐官方 @ 面板（MenuView）；验证：探针断言面板宽=composer 宽、带 elevation 阴影、几何不超出视口/不被裁剪，截图与官方 @ 面板对齐。
- [x] 4.3 开合与焦点：按钮切换、Esc、点击外部关闭；打开时 `captureInsertion()`、关闭后焦点回到输入框且草稿/光标不变；验证：探针三步断言（打开前后 draft 相同、Esc 后 activeElement 为编辑器）。
- [x] 4.4 搜索与键盘：子串过滤（不区分大小写）、↑↓ 循环、Enter 插入、Ctrl/Cmd+Enter 发送、IME composition 不误触；验证：React 测试或探针键盘序列，覆盖 composition 场景。
- [x] 4.5 插入语义：`insertText(phrase, capturedSpan)`，draftRev 变化时失败提示且不覆盖；验证：单测 mock inputActions 断言 span 传递与 false 分支。
- [x] 4.6 发送语义：插入成功后 `submit()`；phase 非 plain 或 insert 失败不提交并 notice；验证：单测断言 submit 调用次数为 0/1。

## 5. 官方快捷键

- [x] 5.1 根上下文 `ctx.shortcuts.register` 注册 `quick-phrases.open`（defaults `{}`、regions `['editable']`、aliases）；验证：类型测试 + 探针/手动确认出现在“设置 → 通用设置 → 快捷键”且未绑定。
- [x] 5.2 `PhrasePanelBus`：overlay 挂载登记/卸载注销、focusin 更新活动会话，快捷键 `run()` 切换；验证：单测两会话切换后 toggle 命中最近聚焦者；无登记时 no-op。
- [x] 5.3 绑定自定义组合键后真机验证开合；验证：探针通过官方快捷键设置录制 Ctrl+Shift+K，按键后面板打开/再按关闭。

## 6. 管理对话框与设置表单

- [x] 6.1 面板头部齿轮打开管理 `Modal`（官方 Modal + 自实现焦点陷阱/关闭还原/busy no-op）；验证：探针断言 Esc 与遮罩关闭、焦点还原、Tab 陷阱。
- [x] 6.2 短语列表 CRUD 与排序、每行动作覆盖、删除确认、空态；验证：单测 + 探针新增/编辑/删除后 `GET /quick-phrases/config` 一致。
- [x] 6.3 设置卡片用官方 `SettingsForm` 渲染五项字段（含数字校验与错误提示）；验证：`plugins-card` 探针断言字段、保存 disabled 规则、保存失败提示。
- [x] 6.4 全局默认动作切换后，面板行主体行为随之变化（单条覆盖优先）；验证：单测两种默认值下的 pick 行为。

## 7. 历史提炼

- [x] 7.1 host 订阅 `session/event` 统计成功提交的用户短句（trim、长度上限、500ms 去抖），只存文本+计数+lastAt；验证：单测模拟事件序列，断言计数与超长忽略。
- [x] 7.2 候选计算：≥阈值、排除手动已存在、次数降序/lastAt 次序、上限截断、排除 ignored；验证：单测覆盖阈值边界/排序/上限/忽略。
- [x] 7.3 面板提炼分组展示次数徽标，关闭开关或无候选时隐藏；验证：单测 + 探针断言分组出现/消失与“×N”文案。
- [x] 7.4 “转入手动短语”“忽略/删除”“立即重新提炼”三个动作；验证：单测状态变化 + PUT 落盘内容断言。
- [x] 7.5 隐私与持久化：断网下统计与提炼正常，config.json 不含会话 id/完整消息；验证：单测扫描持久化对象键，仅允许 text/count/lastAt。

## 8. 验证、文档与打包

- [x] 8.1 `scripts/probes/quick-phrases.mjs` 覆盖：入口、面板开合、键盘、插入/发送、设置卡、管理对话框、提炼分组；验证：`node scripts/browser-probe.mjs --script scripts/probes/quick-phrases.mjs` 全绿。
- [x] 8.2 全仓库 `pnpm lint && pnpm format && pnpm typecheck && pnpm build`；验证：四条命令退出码 0（test 在普通终端串行跑）。
- [x] 8.3 更新插件 README（安装、设置项、快捷键、数据位置与隐私说明）；验证：README 中每条配置项与代码默认值一致（交叉核对）。
- [x] 8.4 `pnpm pack:local && pnpm install:local` 后在真实客户端回归（含重启恢复、损坏 config.json 恢复）；验证：按迁移计划的验收清单逐项勾选并记录截图。

## Workflow follow-up

- 实现完成并全部验证通过后，再执行 `openspec-archive-change` 归档本变更（需用户确认后）。
- 若依赖升级与插件实现分成两个 commit，归档前确认两者可按迁移计划独立回滚。

## 实施与验证记录（2026-11-06）

- 代码：host `src/{index,data,routes,config-store,save-queue,volatile-field}.ts`；client `src/client/{index,PhraseButton,PhrasePanel,ManageDialog,SettingsCard,panel-bus,run-phrase,config-api,settings,locales}.tsx/ts`。
- 质量门：`pnpm build`、`pnpm typecheck`、`pnpm lint`、`pnpm format` 全绿（4 个 workspace 包）；`pnpm --filter dsh-quick-phrases test` 10 文件 29 用例全绿。
- 入口按钮外观与官方 composer 工具行 + 按钮对齐：28×28、`border-radius: 999px`、`--dsw-alias-bg-layer-3` 背景、16px 图标；探针新增 `triggerMatchesOfficial` 几何断言（宽高/圆角/背景与官方 + 按钮一致）。
- 工具行入口顺序修复：`dsh-input-history` 的历史导航徽标即使隐藏也用 visibility 保留 60px 占位（防 CLS）；入口 `order` 20→5 排到它前面，使「访问模式」与星芒按钮之间恢复官方 12px gap（探针新增 `triggerSpacing` 断言 8–16px，实测 12px）。
- 面板按官方 @ 面板同款重做：`PhrasePanel` 改用官方 `MenuSurface + MenuGroup + MenuItemButton`（不再手绘行）；卡面补 `box-shadow: var(--dsw-elevation-prominent)` + `--dsw-elevation-stroke-color: var(--dsw-alias-border-l1)`，宽度与 composer 卡面完全一致（向上开、留 4px），搜索行无边框（Input wrapper `border-top: 0px`、透明底）、行高 35px、选中行 `--dsw-alias-state-business-primary` 14% 底 + 55% 细边、send 行尾「即发」胶囊、候选行尾纯文本 `×N`、footer 单行键位提示；齿轮移到搜索行右侧打开管理 Modal。探针新增 `panelShape`/`rowStructure` 断言（宽=composer 宽、圆角 ≥12、`box-shadow` 非 none、搜索无框、`role=menuitem` 数 = 行数、footer 含 Esc、分组含「高频前」），截图与官方 @ 面板对齐。
- 真机探针：`node scripts/browser-probe.mjs --script scripts/probes/quick-phrases.mjs --origin http://127.0.0.1:3099 --json` 全绿（插件加载、入口、面板开合、搜索、插入、管理对话框、候选徽标、立即重新提炼、设置卡、草稿清空、页面异常 []）。最终复跑核心几何：`panelShape.width=867=composerWidth`、`radius=16px`、`shadow` 非 none、`searchBorderTop=0px`、`menuitems=7=rows=7`；`settingsCard.opened=true`。
- 管理 Modal 点击回归修复（2026-11-07）：官方 Modal portal 到 body，原外部 `pointerdown` 把 Modal 内点击误判为“面板外点击”，导致面板与 Modal 一起消失；`PhrasePanel` 改为在 target 位于 `[role=dialog]` 或 DOM 中仍存在 `[data-quick-phrases-manage-dialog]` 时忽略外部关闭（不依赖 `manageOpen` 的 effect 时序）。另把面板 `.layer` 的 `z-index` 从 1100 降到 900（官方 Modal 为 1000），否则面板会盖住 Modal 底部动作区。探针新增 `dialogClickKeepsPanel` 断言：面板与 Modal 均存活、`modalOnTop`、Modal 底部动作区 `footerHit`。
- 设置 Modal UI 修复（2026-11-07）：根因是同名 `dialog.module.css` 的 CSS Modules 哈希撞车——`packages/dsh-quick-phrases` 与 `packages/dsh-turn-status` 都编译出 `_3yhptW_dialog`，后加载的 turn-status 旧式 shell（padding:20px / border:1px / gap:12px / overflow:auto）覆盖官方 Modal，导致内容整体内缩、区块贴太紧。三份 `scripts/css-modules.mjs` 的 `filename` 统一改为 `pkgId + '/' + fileId`（tagId 不变）；`dialog.module.css` 只保留 `className` 限宽 + `contentClassName` 滚动区，区块间距交给内层 `.sections`（gap 18px）。探针新增 `dialogShape`（padding 0/0/24、border 0、gap 20、overflow hidden、sectionsGap 18）与 `cssModuleCollisions`（第一方插件样式类名 0 重名）断言；同时修正 `scenarioPluginCard` 的就绪条件（等目标组合包标题出现，不再以侧栏按钮数 ≥3 提前返回），消除 `settingsCard` 偶发假失败。最终探针 `ok:true`，client.js 61119 bytes。
- 最终 client 产物 `lib/client.js` 60000 bytes（本次桌面安装实例 SHA256 `4F26B920F3A4845E27A085B23AABAA9DA50CDCF32CB5B98CD9A8BCE6807642DB`；构建产物的 CSS Module 映射键序随扫描顺序变化，SHA256 每次 build 会变，功能等价）已同步到 web 与 desktop 两个 profile，并用该安装实例复跑探针全绿。
- 快捷键真机核对：设置 → 通用设置 → 快捷键 → 编辑快捷键，可看到「打开快捷短语面板」默认「暂无快捷键」；录制 Ctrl+Shift+K 后显示「1 项已自定义」，关闭设置并在输入框按 Ctrl+Shift+K 面板打开、再按关闭；偏好已写入 localStorage 的 web:windows 配置。
- 打包安装：`pnpm pack:local dsh-quick-phrases` → `dist-tgz/gif156359098-dsh-quick-phrases-0.1.0.tgz`；`pnpm install:local:desktop dsh-quick-phrases` exit 0（desktop profile 已含依赖与 bundles 条目，**需重启桌面客户端**加载）。
- 面板入口与插件设置（2026-11-09，m04406）：`PhraseButton` 的 hover 提示 `button.title` 中英文都去掉「可配置全局快捷键 / assign a global shortcut」，只保留「快捷短语 / Quick phrases」；快捷键说明移到插件设置。`SettingsCard` 新增「短语管理」与「全局快捷键」两行：前者用 `data-quick-phrases-open-manage` 按钮打开同一 `ManageDialog`，后者 `openShortcutSettings()` 通过真实用户路径（账号菜单 → 设置 → 通用设置 → 编辑快捷键）深链官方设置页（官方无公开 API）。`plugins.bundle.config` inject 增加 `settings: ConfigForm<unknown>`。探针新增 `triggerTooltipClean`、`settingsEntries`、`settingsManageDialog`、`settingsShortcutDeepLink` 断言；最终 `ok:true`（tooltip title/aria 均为「快捷短语」、管理弹窗可开可关、快捷键速查可打开、页面异常 []）。截图 `/tmp/qp-settings-entries-scrolled.png`（1584×905，插件设置卡新增两行入口）与 `/tmp/qp-settings-shortcut.png`（1584×905，深链到官方快捷键设置）。`pnpm --filter @gif156359098/dsh-quick-phrases test` 10 文件 29 用例通过；`pnpm typecheck`、`pnpm lint`、`pnpm format` 全绿；client.js 69691 bytes，web 与 desktop profile 已同步。
- 骨架屏与 SWR 缓存（2026-11-09，m04058）：面板加载态不再显示「载入中」文本，改为 `PhrasePanel.tsx` 的 `SKELETON_WIDTHS` 7 行 shimmer 骨架（2 个 `skeletonHeading` + 4/3 个 `skeletonRow`，`data-quick-phrases-skeleton`、`aria-busy`、`role=status`，`prefers-reduced-motion` 时静态 opacity .65）；`loadConfig()` 复用模块级 `cachedPayload`/`pendingLoad`，首次打开才 `setStatus('loading')`，二次打开直接渲染缓存，消除闪烁并减少请求。`panel.module.css` 新增 skeleton 类（官方 token 派生色、400% 背景位移动画）。验证：强制延迟 `/quick-phrases/config` 的 CDP 脚本截图 `/tmp/qp-skeleton2.png`（1584×905，7 条骨架、面板 867×463、无「载入中」文字）；`pnpm --filter @gif156359098/dsh-quick-phrases typecheck/build` exit 0，client.js 64548 bytes。
