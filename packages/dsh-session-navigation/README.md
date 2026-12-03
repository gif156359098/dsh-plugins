# dsh-session-navigation

DSH 会话导航：在**官方会话数据之上**叠加标签、行色条与侧栏分支树线，并提供全屏会话地图与命令面板。不改写任何 `session.jsonl`；官方排序数据保持原样，只在可见行上做视觉聚合。普通 fork 没有官方 `parentId`，插件用**继承前缀指纹**在 host 侧推断谱系，不解析正文。

## 功能

### A · 官方侧栏行内增强

- 会话行左侧 3px 标签色条；标签名不再占用行尾，悬停行首色条与 leading 状态位（32px 热区，不进标题）或键盘聚焦会话行时，在行框外侧显示 tooltip（名称 / 来源 / 置信度）。读屏仍能读到标签名。分支计数默认关闭，可在配置里打开。
- 标签由规则自动推断（标题关键词 + 目录提示），手动标签优先且不会被自动分类覆盖。
- 行尾时间 / 置顶 / `…` 菜单保持官方默认布局；`…` 可在插件配置里隐藏，标签 tooltip 不参与行尾排版，避免窄侧栏里标题和行尾操作互相挤压。
- 侧栏列表顶部的工作集筛选：**全部 / 进行中 / 今天**，只隐藏不匹配的官方行，不移动、不删除官方 DOM；计数已排除归档与子代理会话。筛选时如果分组内还有会话被隐藏，官方「展开其余 N 个会话」入口一起收起，避免展开后露出被筛掉的行；切回「全部」恢复。折叠工作区里有命中会话时，筛选会临时展开该工作区；切回「全部」或命中消失后还原原折叠状态。
- 有父子关系的可见会话行会在行首 loading 槽位背景画树线（父级与子级都有向右横臂；父级竖线只从拐点向下，不再向拐点上方溢出；线条用更浅的 `border-l3`），并用 CSS `order` 把子分支排在父级下面（不改官方会话顺序数据）；拖拽时树线自动收起，让官方落位线可见。子代理的 `parentId` 与普通 fork 的推断关系走同一套画线逻辑。
- 官方会话右键菜单新增：**设置标签**（子菜单）、**清除标签**、**在会话地图中查看**。
- 顶部全局面板列表新增「会话地图」入口，与官方插件/自动化任务等面板并列。

### B · 会话地图

顶部面板列表的「会话地图」打开主面板 `session-map`：

- 顶部 AI 覆盖率条：已打标签 / 全部会话、覆盖百分比，以及「待确认」入口（置信度低于 0.8 的自动标签）。
- 左栏工作集：今天 / 待确认 / 分支族；分面：全部 / 进行中 / 空闲、标签、工作区、归档开关。
- 顶栏「新建视图」主按钮，和左栏「保存当前视图」共用同一套筛选快照与 24 条上限。
- 中栏三种视图：
  - **会话树**（设计稿原称“分支森林”，取“一族分支”的隐喻）：按父会话聚成分支族；卡片显示工作区 / 最近活动 / 分类命中的摘要与自动标签置信度。子树只放用户会话 / fork：子智能体（`origin=subagent`）不占子行，只归到最近的用户父会话并显示 `N 子智能体`；fork 子行带 `fork` 徽标，嵌套 fork 按层级缩进，子会话超过 3 条可展开；
  - **看板**：进行中 / 空闲 / 已归档三列；
  - **时间线**：今天 / 昨天 / 近 7 天 / 更早。
- 三种视图都按「首屏 60 条 + 滚动接近底部自动追加」渐进挂载：打开只渲染可视区附近的一批，切视图或改筛选回到一批；避免上千张卡片一次进入 DOM 造成开合掉帧。
- 右栏检查器：状态、标签置信度与候选、手动改标签（含「+ 新建标签」：名称 + 官方色板，上限 24 个）、自动标签「确认标签」（转为手动并移出「待确认」）、最近活动、详情（工作区 / 目录 / 最后活动 / 子智能体）、分支路径、打开会话。最近活动只使用插件侧可观测数据（标签变更时间、直接 fork 分支时间），不是官方事件历史；无可展示记录时显示明确空态。
  - 自定义标签定义随状态持久化；在「插件」→「会话导航」配置页的「自定义标签」区可改名、换色、删除。删除后使用它的会话回到未打标签，保存视图里的标签筛选一并清空；内置 6 个标签不可改名 / 删除。
  - 普通 fork 在卡片上以 `fork` 徽标标注；官方 `parentId` 与前缀推断的 fork 都显示 `fork`，来源差异放在 tooltip（官方未记录 fork 来源时才写“推断”）。当组内存在唯一的非 seeded 原会话时置信度为 high，只有 seeded 候选时按创建时间降级为 medium，无法确定时不连边。
- 左栏顶部「保存的视图」：保存当前筛选（状态 / 标签 / 工作区 / 关键词 / 归档）为一个具名视图，一键应用或删除；新建表单可用「取消」或 `Esc` 关闭，不写草稿，空名称时保存按钮禁用；视图随状态写入 host，host 路由不可用时退回浏览器本地保存。
- 底部归档条显示归档总数，可按需显示 / 隐藏。
- 亮色与暗色主题均使用官方 design token；窄窗口自动隐藏检查器（<1180px）与左栏（<900px）。

### C · 命令面板

- 默认快捷键 `Ctrl+Shift+K`（macOS 为 `⌘⇧K`），也可在 DSH 快捷键设置里改键。
- 打开后自动聚焦搜索框，顶部提供快速视图 chips：**全部 / 今天 / 进行中 / 分支**，以及工作区范围 chips；默认选中第一条会话。选中「分支」时结果按分支族聚合，父会话在前、子会话紧随，并用缩进和树线连接。
- 右侧预览显示标签来源与置信度、判断依据、分支路径、最近活动和目录。
- `↑↓` 移动、`Enter` 打开、`Esc` 关闭；面板打开期间键盘事件在 document 捕获阶段接管，不依赖焦点始终停在输入框。搜索结果标题中与关键词命中的片段会高亮。
- 搜索范围：会话标题、工作区、目录、标签；命令「打开会话地图」「新建会话」以及已保存视图的「应用并打开地图」排在会话结果之后。
- 设计稿里的 `⌘↵ 新面板` 暂不实现：当前 DSH 客户端没有分屏 / 新面板 API，面板底部不展示一个没有行为的快捷键。

## 数据与隐私

- 私有状态库：`$DSH_HOME/plugins/dsh-session-navigation/navigation.db`（SQLite，默认 `~/.dsh/plugins/...`），旁边会有 WAL 的 `-wal` / `-shm` 文件。
- **谱系推断只读字节，不读正文**：host 扫描 `$DSH_HOME/sessions` 下每个会话的 header 与最多 32 KiB 前缀，按 1/2/4/8/16/32 KiB 分层做 SHA-256 指纹；普通 fork 以第一个 `session/end-seed` 之前的继承字节参与匹配，避免把 fork 之后的新事件算进去。结果只在内存里缓存 30 秒，返回给客户端的只有 `sessionId → { parentId, confidence }`，不保存、不外发正文。
- **官方会话数据只读**：插件不写 `session.jsonl`、不改官方会话索引；所有自定义数据都在插件自己的数据库里，按唯一 `sessionId` 索引。
- 只保存：会话 id → 标签 / 置信度 / 来源 / 候选 / 判断依据、自定义标签定义，以及保存的视图（名称 + 筛选条件）。
- 使用 Node 内置 `node:sqlite`（官方 DSH 的 SQLite 会话存储与 FTS5 搜索也用它），不引入需要重编译的原生模块；`journal_mode=WAL`、`synchronous=NORMAL`、`busy_timeout=5000`。
- 保存时按上一状态 diff，只 upsert / 删除变化的标签，视图与自定义标签仅在顺序变化时重建；写入在 `BEGIN IMMEDIATE` 事务内完成。
- 旧版本首次启动会读取 `state.json` 并导入，成功后把旧文件改名为 `state.json.migrated` 保留，不删除用户数据。只有在宿主缺少 `node:sqlite` 时才回退到 `state.json`。
- host 路由：
  - `GET /session-navigation/state`
  - `GET /session-navigation/lineage`
  - `POST /session-navigation/tag`
  - `POST /session-navigation/classify`
  - `POST /session-navigation/reset`
  - `POST /session-navigation/views`（`action=save|delete`）
  - `POST /session-navigation/tags`（`action=save|delete`，含新建、改名、换色、删除）
- host 不可用时，客户端退回 `localStorage['dsh.session-navigation.state']`；标签与地图仍可用，保存视图落在本地并在下次加载时保留，检查器提示离线状态。

## 配置

「插件」页 →「会话导航」：

| 字段           | 默认   | 说明                                                        |
| -------------- | ------ | ----------------------------------------------------------- |
| `autoClassify` | `true` | 按标题与目录自动推断标签；关闭后只保留手动标签              |
| `showTags`     | `true` | 侧栏显示标签色条与 tooltip；关闭后不显示标签提示            |
| `showRowMenu`  | `true` | 显示会话行尾 `…` 更多菜单；关闭后仅隐藏按钮，右键菜单仍可用 |

配置命名空间是 profile 插件条目 id `dsh-session-navigation`，不是包名；改表单时不要从包名推导。

同一页下方的「自定义标签」区列出当前定义（`n/24`）：可改名（1–12 字）、从 8 个官方品牌色里换色、二次确认后删除。新建入口只在会话地图检查器里，配置页只负责管理已有标签。

「命令面板快捷键」在字段行右侧：点击后按下新的组合键立即生效（`Esc` 取消），与系统或其他命令冲突时当场拒绝并点名冲突的命令；改过之后右侧出现「恢复默认」。键位写的是官方 `@deepseek-ai/dsh-client-shortcuts` 偏好（web 存 `localStorage`，桌面端写 Electron 的 `keybindings.json`），不落插件自己的配置。

## 开发

```bash
pnpm install
pnpm --filter dsh-session-navigation typecheck
pnpm --filter dsh-session-navigation build
```

本机安装（桌面客户端使用 `desktop` profile）：

```bash
pnpm pack:local dsh-session-navigation
pnpm install:local:desktop dsh-session-navigation
```

host 改动需重启 DSH；client 改动在打包安装后刷新页面即可。类型依赖必须与仓库其他插件保持一致（当前 `@deepseek-ai/* 0.2.2-rc.5`）。

## 验证

```bash
node scripts/browser-probe.mjs --origin http://127.0.0.1:58623 \
  --script scripts/probes/session-navigation.mjs --assert-no-errors
node scripts/browser-probe.mjs --origin http://127.0.0.1:58623 \
  --script scripts/probes/sidebar-ui.mjs --assert-no-errors
node scripts/browser-probe.mjs --origin http://127.0.0.1:58623 \
  --script scripts/probes/map-performance.mjs --assert-no-errors
node scripts/browser-probe.mjs --origin http://127.0.0.1:58623 \
  --script scripts/probes/map-fork-tree.mjs --assert-no-errors
node scripts/browser-probe.mjs --origin http://127.0.0.1:58623 \
  --script scripts/probes/custom-tags.mjs --assert-no-errors
```

覆盖：client 半加载、顶部面板地图入口、地图挂载、AI 覆盖率条、新建视图按钮、新建视图表单（自动聚焦、空名称禁用保存、输入后可用、`Esc` / 取消关闭且不保存、地图不退出）、内置工作集、三视图、检查器关闭后保持收起 / 选择会话后恢复、地图关闭、命令面板快捷键、快速视图 chips、工作区范围 chips、输入框自动聚焦、Tab 焦点陷阱、会话优先选中、真实字符搜索过滤、Esc 关闭。探针不打开会话、不写标签，可在日常窗口重复跑。

`sidebar-ui.mjs` 另覆盖：顶部面板地图入口不在底部、默认不显示行尾标签徽标、标题 hover 不显示标签、悬停左侧色条显示标签 tooltip、tooltip 在会话行框外并与行框相距 6px、扩展热区覆盖 leading 状态占位、官方 hover 浮窗出现后仍可见、键盘聚焦会话行显示 tooltip、不渲染分支计数、色条在圆角行内、父级树线同时有竖线与横臂、筛选隐藏空工作区分组、折叠工作区命中时临时展开、切回全部还原折叠状态。

`map-performance.mjs` 另覆盖：地图首屏只挂载 60 张家族卡且 DOM 有界、会话树 / 看板 / 时间线滚动后按批追加、切回会话树回到顶部并重新从一批开始、地图可关闭。

`map-fork-tree.mjs` 另覆盖：搜索定位分支族后，子行数量等于 fork 数、所有子行带 `fork` 徽标、子智能体提示词标题不进入子行、子智能体以计数保留且与 fork 数分离；看板 / 时间线同样保留 `fork` 标记。

`custom-tags.mjs` 另覆盖：地图检查器新建标签（8 个官方色板）、创建后自动选中会话、配置页标签管理区出现、改名写回 host、删除需二次确认、删除后会话分配与保存视图筛选被清空、服务端不再保留定义。探针结束会清理测试标签。

另有本包单测：

```bash
pnpm --filter dsh-session-navigation test
```

覆盖样式守卫（CSS Modules 类名双向、token / 0.5px 边框、中英文案键一致性）、保存视图路由（保存 / 删除 / 校验 / 405）、SQLite 状态库（旧 JSON 导入、重开持久化、标签 / 视图增删）、谱系扫描（高置信匹配 / 不误连 / seeded 降级）、行合并，以及地图 fork / 子智能体分层（子智能体不进行、计数归最近的用户会话、嵌套 fork 进入 `family.all`）。

## 已知边界

- 地图里的“分支 / fork”与“会话内子智能体”是两个概念：fork 是从父会话复制出的会话，进入分支族子树；`origin=subagent` 是会话内派发的子智能体，不占子行、不计入 fork 数，只沿 `parentId` 父链归到最近的用户会话计数。地图的会话计数因此与侧栏工作集筛选一致（都排除子智能体）。
- 子代理（subagent）与 side 子会话依赖官方 `parentId`；普通 fork 没有官方 source 关系（`isSeeded` 只表示复制过历史，`parentSession` 只用于 subagent），插件按继承前缀指纹推断。前缀不匹配、组内出现多个非 seeded 候选、或父级已不在会话目录时不会强行连线。
- 推断关系有 high / medium 两档；medium 只用于「组内全是 seeded、按创建时间取更早的一条」。地图子行统一显示 `fork`，来源是官方 `parentId` 还是前缀推断放在 tooltip；指纹扫描是只读的，官方会话数据与排序数据都不改写。
- 侧栏树线只连接**官方当前已渲染**的父子行：父级不在当前工作区/最近列表里时，子行仍按顶层行显示（没有可连接的父行，不画悬空线）。
- AI 覆盖率是「已有标签 / 全部会话」的覆盖率，不是语义模型覆盖率；分类器未命中时会归入「其他」并给较低置信度，可在检查器里手动纠正。
- Web 端 Linux 的快捷键默认值受官方白名单限制，未声明默认键；用户仍可在快捷键设置中自行录制。
- 标签是本地规则推断，不是语义模型；判断依据与置信度可在检查器里纠正。
- 自定义标签上限 24 个、名称 1–12 字（tooltip 显示完整名称）；内置 6 个标签不可改名 / 删除。新建入口只在会话地图检查器，配置页只管理已有标签。
- 删除自定义标签是不可逆操作：使用它的会话会回到未打标签，保存视图的 `filters.tagId` 会被置空；不会删除会话本身。
- 归档会话默认不进入地图结果，需打开「显示已归档」。
- `POST /session-navigation/views` 与 `POST /session-navigation/tags` 属于 host 半；装包后需要重启桌面客户端（host 路由在进程内存里）。未重启时保存视图会退回浏览器本地，标签新建 / 改名 / 删除会提示离线；已打开的客户端可在「插件」页关闭再启用一次「会话导航」让新 host 半加载。
