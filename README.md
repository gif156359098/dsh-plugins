# dsh-plugins

DSH 私有插件 monorepo（当前分支：`main`）。一个功能一个插件包，插件均为**双面包**结构：
host 侧（`src/index.ts`，node ESM，注册设置/路由/服务）+ 浏览器侧（`src/client/`，bundle 后包装为
`window.__ModuleLoader__.load({ id, factory })` 格式，经 `/plugins/<id>/client.js` 运行时加载，
client-hmr 自动热更）。`docs/`、`scripts/` 为支持目录。废弃插件（官方已覆盖或已迁移替代方案）移入
`packages-archived/`，不参与 workspace 构建与发布流程（见下方「废弃插件」）。

依赖对齐运行环境：`@deepseek-ai/*` **0.2.2-rc.5**、cordis 4.1.0、schemastery 3.19.0。

## 目录

### 活跃插件（packages/）

| 包                                 | 说明                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `packages/dsh-input-history/`      | 键盘上下键切换当前会话历史输入记录（↑/↓ + 「历史 n/m」徽标）                                                 |
| `packages/dsh-turn-status/`        | AI 工作状态提示语替换为随机趣味短语（设置卡片自定义，保留时钟；✨ AI 生成热梗）                              |
| `packages/dsh-model-seat/`         | 模型工具行：模型、推理等级、团队协作三控件常驻输入框工具行；两级模型菜单、常用置顶、控件顺序可自定义         |
| `packages/dsh-quick-phrases/`      | 快捷短语：一键插入或发送常用回复，也可从最近输入里提炼候选短语                                               |
| `packages/dsh-session-navigation/` | 会话导航：官方会话行叠加标签与分支徽标，并提供会话地图与命令面板                                             |
| `packages/dsh-subagent-info/`      | 子智能体信息：右侧环境面板列表、顶部切换浮窗与只读底栏显示每个子智能体的模型与推理等级                       |
| `packages/dsh-subagent-models/`    | 子代理模型：让旧会话的子代理模型列表跟上最新配置（条件图标 + `/subagent-models` 命令）                       |
| `packages/dsh-search-lib/`         | 插件共享搜索库（非插件）：MCP 直连（exa/通用搜索类）+ 算法预选（`cordis.patch.yml` 解析/工具识别/评分/缓存） |

### 废弃插件（packages-archived/）

> 官方功能已覆盖或已迁移替代方案的插件移入本目录：默认不参与任何构建/安装/发布流程
> （不纳入 pnpm workspace，且 `dsh.retired` 标记令打包/发布脚本自动跳过）；
> 恢复维护时把目录移回 `packages/` 并 `pnpm install` 即可。

| 包                                     | 说明                                                                                                                                                                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages-archived/dsh-at-file/`       | ~~输入框 `@` 快捷引用工作区文件/目录~~（**已退役**：官方 ui-reference 已覆盖 @ 文件/目录/会话引用，含下钻）                                                                                                                |
| `packages-archived/dsh-chat-timeline/` | ~~DeepSeek 官网式对话时间线导航栏（ScrollNav 复刻）~~（**已退役**：官方 0.1.2 起已内置对话时间线导航）                                                                                                                     |
| `packages-archived/dsh-memsearch/`     | ~~持久跨 agent 记忆（capture/inject/recall + 记忆中心 UI）~~（**已废弃**：官方已提供第三方记忆 MCP 服务方案，见 [连接第三方记忆 MCP 服务](https://deepseek-harness.github.io/deepseek-harness/guide/mcp-memory#启用一个)） |
| `packages-archived/dsh-desktop/`       | ~~桌面客户端插件：桌面快捷方式、自定义标题栏 + 原生系统通知~~（**已退役**：改用官方 Electron 桌面客户端，配套自建壳一并退役）                                                                                              |
| `packages-archived/dsh-desktop-shell/` | ~~Tauri 2 桌面壳：无边框双 WebView、骨架页、自动拉起 dsh 服务、通知桥~~（**已退役**：同上，官方桌面客户端已覆盖）                                                                                                          |
| `packages-archived/dsh-mcp-manager/`   | ~~MCP 服务器管理设置卡片（增删改查/启停/测试连接/工具查看/密钥掩码/导出）~~（**已退役**：MCP 管理已由 magpie 统一提供）                                                                                                    |
| `packages-archived/dsh-session-tools/` | ~~会话三点菜单 AI 重命名 + 工作区批量清空会话~~（**已退役**：会话管理已由 magpie 提供）                                                                                                                                    |
| `packages-archived/dsh-settings-sync/` | ~~通过 GitHub Gist 同步设置（类 VSCode 设置同步）~~（**已退役**：设置同步已由 magpie 提供）                                                                                                                                |
| `packages-archived/dsh-usage-stats/`   | ~~token/花费统计与全屏仪表盘（DeepSeek 峰谷计价）~~（**已退役**：用量统计已由 magpie 提供）                                                                                                                                |
| `packages-archived/dsh-turn-fold/`     | ~~长会话窗口策略（自动续页 + 空闲回收）~~（**已退役**：官方 0.1.7-alpha.1 重构会话渲染后由官方接管）                                                                                                                       |

### 文档与支持目录

| 路径                                           | 说明                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------ |
| `docs/lessons-index.md`                        | 80 条「症状 → 根因 → 规则」速查（不进指令上下文，按需 grep）             |
| `docs/lessons-history.md`                      | 教训完整现场：命令、日志、验证基线与被推翻的旧结论                       |
| `docs/superpowers/`                            | 各功能设计文档（`specs/`）、实现计划（`plans/`）与补丁说明（`patches/`） |
| `docs/research/`                               | 专项调研（如方向键历史触发行为）                                         |
| `docs/dsh-local-perf-patches.md`               | 长会话卡死（Chromium UI 线程忙循环）的根因与本地性能补丁说明             |
| `docs/session-memory-analysis.md` 等           | 会话内存、通知可行性、渲染器交接等专项分析                               |
| `aoci.txt` + `aoci.code.txt` / `aoci.meta.txt` | AOCI 仓库认知索引（读取与维护规则见 `AGENTS.md`）                        |
| `scripts/`                                     | 打包、安装、发布、浏览器探针与本地补丁脚本，见「脚本清单」               |

## 包骨架约定

- `package.json`：`dsh.bundle.patch` 指向 `cordis.patch.yml`（bundle 插入声明）、
  `dsh.client.platform: web`；`exports` 暴露 `.`（host）、`./client`、`./locale/*.json`；
  顶层 `icon` 指向包内 `.svg`，`files` 含 `lib`、`locale/*.json`、`icon.svg`
- `cordis.patch.yml`：`- insert: [{ id, name }]`
- `scripts/build.mjs`（包内）：esbuild 双端构建 → `lib/index.js`（ESM）+ `lib/client.js`（loader 包装）
- `scripts/css-modules.mjs`（包内）：lightningcss 编译 `.module.css`，哈希类名以包为命名空间
- `locale/en.json` + `locale/zh.json`：插件页标题/描述（`meta.title` / `meta.description`）
- `lib/`、`node_modules/` 不入库（.gitignore）；依赖统一由根目录 `pnpm-lock.yaml`
  管理（pnpm workspace，子目录无锁文件）

槽位落点：插件配置注册到侧栏「插件」页的 **`plugins.bundle.config`**（0.1.6-alpha.2 起；key = 组合包名），
旧的 `settings.plugin.item` 已不再使用。host 侧用 `ctx.settings.installSection` 注册 settings namespace
（rc.7 起白名单已移除，`settings.describe` 自动 serve 全部已注册 namespace）。

## 构建与测试（根目录统一，pnpm workspace）

```bash
pnpm install                     # 一次性安装全部依赖（prepare 自动构建各插件 lib/）
pnpm build && pnpm typecheck     # 全部插件构建 + 类型检查
pnpm lint && pnpm format         # ESLint + Prettier 检查（全仓库）
pnpm lint:fix / pnpm format:write
pnpm test                        # 全部插件测试（vitest）

# 单个插件：pnpm --filter @gif156359098/dsh-xxx build|typecheck|test
```

- `pnpm test` 在 DSH 沙箱内因 fork/exec EPERM 跑不了，需在普通终端执行；根 `pnpm test`
  并行偶发假失败（本机资源竞争），先串行复跑再判定。
- 提交前 `pnpm build && pnpm typecheck`、`pnpm lint && pnpm format` 必须通过。

## 接入运行环境（profile）

插件装在 profile 里（`$DSH_HOME/profiles/<name>`，`$DSH_HOME` 默认 `~/.dsh`）：

| 场景                         | 做法                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 开发期日常（tarball，推荐）  | `pnpm pack:local` → 拷 `dist-tgz/` → `pnpm install:local`（浏览器版）或 `pnpm install:local:desktop`（桌面客户端） |
| 跨电脑、网络可用（git 直装） | 见「跨电脑私有使用 → git 直装」                                                                                    |
| 同机调试（link 直连）        | `dsh plugin --profile web add link:<仓库绝对路径>/packages/dsh-turn-status`                                        |

- **`desktop` profile 被 Electron 应用独占**：官方 CLI 硬编码拒绝 `dsh plugin --profile desktop …`，
  官方插件 GUI 又只收 npm registry 规格（拒绝 `file:` / `link:` / `git+`）⇒ 本地 tarball 只能走
  `install:local:desktop` 的**直接模式**（自写 profile 的 `dependencies` + `dsh.profile.bundles`，
  再在 profile 目录里跑一次 `pnpm install`），**装完刷新客户端页面**（仍未生效再重启客户端）。
- **host 改动 → 重启 `dsh web`**（路由注册在进程内存里）；**client 改动 → `pnpm build` 自动热更**。
- reconcile 会把**所有**声明 `dsh.bundle` 的依赖加入 bundles；若某依赖的 bundle 层加载失败，
  从 profile `package.json` 的 `dsh.profile.bundles` 移除即可（依赖本身可保留）。

## 脚本清单（scripts/）

| 脚本                               | 用途                                                                                    |
| ---------------------------------- | --------------------------------------------------------------------------------------- |
| `pack-local.mjs`                   | 打包活跃插件 → `dist-tgz/`（git-ignored）；`pnpm pack:local`                            |
| `install-local.mjs`                | 从 `dist-tgz/` 安装并强制重装同版本；`--profile <name>`（默认 `web`），`--dry-run` 预览 |
| `publish-git.mjs`                  | `git subtree split` 生成 `release/<pkg>` 发布分支并推送（不可用时回退纯 git 快照）      |
| `browser-probe.mjs` + `probes/`    | 无头 Chrome + CDP 浏览器端断言工装（场景与铁律见 `AGENTS.md`）                          |
| `verify-dsh-local-patches.mjs`     | 校验本地性能补丁是否真的被服务端发给浏览器                                              |
| `dsh-local-patches.mjs`            | 官方包本地性能补丁：`--version` / `--apply` / `--revert`（升级后重放）                  |
| `patch-cli-settings-allowlist.mjs` | **历史**：rc.6 及更早的 settings 白名单补丁；rc.7 起空转，仅留作旧版本机器重打          |
| `lib/package-discovery.mjs`        | 包发现（`dsh.retired` 跳过、目录布局解析），打包/安装/发布共用                          |

## 浏览器端自动验证

客户端行为用自己的无头 Chrome + CDP 工装断言，不要靠手工点开页面复现：

```bash
node scripts/browser-probe.mjs --check-auth                    # 自检认证（不打印密钥）
node scripts/browser-probe.mjs --scenario conversation         # 会话视口指标
node scripts/browser-probe.mjs --scenario plugins-card --bundle dsh-turn-status   # 配置表单
node scripts/browser-probe.mjs --script scripts/probes/model-seat.mjs
```

命令行选项、稳定 DOM 契约、已知限制与铁律见 `AGENTS.md`「浏览器端自动验证」。**绝不重启、也绝不
结束用户的 `dsh web` 与浏览器**；对正在使用的窗口只能用 `--no-navigate`。

## 跨电脑私有使用

### git 直装（私有仓库 + 分支发布）

pnpm 的 git 依赖不支持 monorepo 子目录（pnpm/pnpm#7483），因此用 `git subtree split`
把每个插件包生成一条「包内容位于分支根」的发布分支（`release/<pkg>`，与代码同仓、
无需公开）。`scripts/publish-git.mjs` 一键完成全部包的 split + 推送（subtree 不可用时
自动回退纯 git 管道快照分支，产物等价）。

发布（在 monorepo 根目录，改完代码并 commit 后）：

```bash
node scripts/publish-git.mjs                 # 全部插件包 → release/<pkg> 并推送
node scripts/publish-git.mjs dsh-turn-status # 只发布一个包
node scripts/publish-git.mjs --tag           # 额外打 <pkg>@<version> 标签（固定版本用）
```

安装（目标机器；spec 含 `#`，PowerShell 中请用单引号包裹）：

```bash
dsh plugin --profile web add 'github:gif156359098/dsh-plugins#release/dsh-turn-status'
# 固定版本：dsh plugin --profile web add 'github:gif156359098/dsh-plugins#dsh-turn-status@0.1.0'
```

- **首次安装** pnpm 会拦截 git 依赖的 prepare 构建脚本（`dsh` 会自动提示写法）：把
  报错打印的 key 加进 profile 的 `pnpm-workspace.yaml` 后重跑 add 即可：

  ```yaml
  allowBuilds:
    <pnpm 打印的 key>: true
  ```

  注意：pnpm ≥ 11 的 allowBuilds 对 git 包**必须带精确 commit hash**（包名/分支名都不匹配，
  见 pnpm/pnpm#12367），所以**每次发布新版本（新 commit）都要换成报错里新打印的 key**；
  若报错还提到其他包的构建脚本（如 esbuild 的 postinstall），一并 `: true`。

- **更新**：重新发布后 `dsh plugin --profile web remove <包名>` 再 add（最稳）；`pnpm update`
  对 git 分支依赖可能不会重新解析。
- **认证**：GitHub 私有仓库——本机 Git Credential Manager 缓存可直接用；新机器配
  fine-grained PAT（contents: read）或 SSH key。
- 桌面客户端不接受 `github:` 规格，只能走 tarball（见下）。

### 本地打包搬运（tarball，开发期频繁同步）

```bash
pnpm pack:local              # 打包全部活跃插件 → dist-tgz/（git-ignored）
# 拷贝 dist-tgz/ 到目标电脑（U盘/网盘/聊天工具均可）
pnpm install:local           # 目标电脑：一键安装 dist-tgz/ 下全部插件
pnpm install:local:desktop   # 或装进桌面客户端的 desktop profile
```

- 单包：`node scripts/pack-local.mjs dsh-turn-status` / `node scripts/install-local.mjs dsh-input-history`
- **更新**：脚本强制重装同版本（add 前删 profile node_modules 下旧包目录），版本号不变
  改动也生效——开发期频繁迭代的核心。
- `--profile <name>` 指定目标 profile（默认 `web`）；`--dry-run` 预览全部命令。
- **dsh 找不到时**：脚本按 `DSH_BIN` → PATH → pnpm 全局 bin 目录 → npm/pnpm 全局安装位置
  依次解析，每次运行打印实际用的哪一条（`[dsh] PATH: …`）；装在非标准位置时用
  `DSH_BIN=<dsh.cmd 或 lib/bin.js 绝对路径>` 覆盖。
- **profile 位置**：脚本按 dsh 的 `$DSH_HOME`（默认 `~/.dsh`）定位 profile，与 `dsh plugin`
  完全一致（每次运行打印 `[profile] …`）；指向全新 home 时脚本会先让 dsh 初始化再安装。
- **桌面客户端（`desktop` profile）**：`pnpm install:local:desktop`（= `--profile desktop`），
  走直接模式；**装完刷新/重启客户端**（bundles 层在启动时组树，host 路由在进程内存里）。
- 与 git 直装二选一：tarball 适合快速迭代；git 直装适合有网络时保持多机一致。

### link 直连（同机/备选）

仓库在任意位置：`dsh plugin --profile web add link:<仓库绝对路径>/packages/dsh-turn-status`，
然后 `dsh web --port 3080`。修改源码后仍要 `pnpm build`；host 改动需重启 `dsh web`。

## 本地性能补丁（官方包直改，非本仓库代码）

DSH 会话区没有窗口化渲染，超大会话的 DOM 规模会让 Chromium UI 线程进入自维持忙循环
（整窗冻结 30–140 秒）。`scripts/dsh-local-patches.mjs` 直接修改 pnpm 全局 store 里的官方包：

```bash
node scripts/dsh-local-patches.mjs --version        # 查看各补丁状态
node scripts/dsh-local-patches.mjs --apply          # 应用全部补丁（--page 20 指定可见窗口）
node scripts/dsh-local-patches.mjs --revert         # 还原官方原样
node scripts/verify-dsh-local-patches.mjs           # 校验服务端确实发出补丁后的 bundle
```

DSH 升级 / `pnpm install` 会覆盖这些文件，重跑 `--apply` 即可；每个被改文件备份在
`~/.dsh/patches/dsh-local-patches/<hash>.bak`。根因与上游报告见 `docs/dsh-local-perf-patches.md`。

## 环境补丁（历史）

> **rc.7 起已不需要**。0.1.0-rc.6 及更早的 Web 设置页只显示
> `dsh-host-apiproxy` 的 `WEB_SETTINGS_NAMESPACES` 白名单内的 namespace，不在名单里的
> 插件会回答 `settings-not-exposed`。`scripts/patch-cli-settings-allowlist.mjs` 当时把
> `at-file`、`turn-status` 写入已安装 dsh CLI 的该数组（幂等、带形状校验）。rc.7 移除了
> 白名单，脚本在 0.2.2-rc.5 下不做任何修改，仅保留给仍在使用 rc.6 及更早版本的机器重打。

## 发布计划

插件**从未发布 npm**（无任何发布脚本；本地曾用于模拟发布的 `publish-local` 已删除）。
当前分发方式只有 git 直装（`release/<pkg>` 分支）、本地 tarball 与 link 直连，见上。

计划：待插件稳定、且 DSH 官方出正式稳定版后，再按 npm 上架（届时重建发布脚本，
`dsh plugin add` 直接安装）。

## 待办（TODO）

- **插件管理 GUI**（前置：官方正式版 + 插件上 npm，见「发布计划」）。
  官方 Electron 桌面端自带插件管理 GUI（`apps/desktop/renderer/plugin-manager.*`，约 8KB
  原生 JS），价值主体在其背后的包事务机制（`apps/desktop/src/project-manager.ts`，26.5KB）：
  停后端 → 内置 pnpm 改 profile → 重链共享包 → 重启，并带进程单实例锁 + 包事务锁。
  初步评估：**GUI 层可搬，事务层需改造** —— 官方只接受 npm registry 规格
  （明确拒绝 `file:` / `link:` / `git+`，registry 写死 `registry.npmjs.org`，依赖须精确
  semver），且整套模型绑定「桌面端独占 profile + 内置 Node/pnpm」；我们目前是 tarball/git
  安装，浏览器版用 `web` profile、桌面端用 Electron 独占的 `desktop` profile。
  开工前必须先定：**GUI 管哪个 profile**（继续 `web`，还是像官方那样只管 `desktop`，
  或两个 profile 都要管）。
  可复用的官方资产：`@deepseek-ai/dsh-app-boot` 的 `initProfile` / `readProfileManifest` /
  `writeProfileManifest` / `resolveProfileDir` / `resolveBundleDir`；CLI 的 bundle
  reconcile 逻辑仅约 40 行（`apps/cli/src/plugin.ts`）。

## 文档维护

- README 只做「仓库地图 + 上手路径」；开发规则、UI 一致性、探针铁律一律以 `AGENTS.md` 为准。
- 新增/退役插件、依赖大版本、profile 安装方式变化时，同步更新本文件与 `AGENTS.md`。
- 新教训：先改 `AGENTS.md` 规则小节，再往 `docs/lessons-index.md` 追加一行，细节归档到
  `docs/lessons-history.md`。
