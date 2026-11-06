# dsh-plugins

DSH 私有插件 monorepo（当前分支：`main`）。一个功能一个插件包，插件均为
**双面包**结构：host 侧（`src/index.ts`，node ESM，注册设置/路由/服务）+ 浏览器侧
（`src/client/`，bundle 后包装为 `window.__ModuleLoader__.load({ id, factory })`
格式，经 `/plugins/<id>/client.js` 运行时加载，client-hmr 自动热更）。
`docs/`、`scripts/` 为支持目录。废弃插件（官方已覆盖或已迁移替代方案）移入
`packages-archived/`，不参与 workspace 构建与发布流程（见下方「废弃插件」）。

## 目录

### 活跃插件（packages/）

| 包                            | 说明                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| `packages/dsh-input-history/` | 键盘上下键切换当前会话历史输入记录（↑/↓ + 「历史 n/m」徽标）                                         |
| `packages/dsh-turn-status/`   | AI 工作状态提示语替换为随机趣味短语（设置卡片自定义，保留时钟；✨ AI 生成热梗）                      |
| `packages/dsh-search-lib/`    | DSH 插件共享搜索库：MCP 直连（exa/通用搜索类）+ 算法预选（cordis.patch.yml 解析/工具识别/评分/缓存） |

### 废弃插件（packages-archived/）

> 官方功能已覆盖或已迁移替代方案的插件移入本目录：默认不参与任何构建/安装/发布流程
> （不纳入 pnpm workspace，且 `dsh.retired` 标记令打包/发布脚本自动跳过）；
> 恢复维护时把目录移回 `packages/` 并 `pnpm install` 即可。

| 包                                     | 说明                                                                                                                                                                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages-archived/dsh-at-file/`       | ~~输入框 `@` 快捷引用工作区文件/目录~~（**已退役**：官方 ui-reference 已覆盖 @ 文件/目录/会话引用，含下钻）                                                                                                                           |
| `packages-archived/dsh-chat-timeline/` | ~~DeepSeek 官网式对话时间线导航栏（ScrollNav 复刻）~~（**已退役**：官方 0.1.2 起已内置对话时间线导航（ScrollNav），不再推荐使用）                                                                                                     |
| `packages-archived/dsh-memsearch/`     | ~~持久跨 agent 记忆（capture/inject/recall + 记忆中心 UI）~~（**已废弃**：官方已提供第三方记忆 MCP 服务方案（Memorix），见 [连接第三方记忆 MCP 服务](https://deepseek-harness.github.io/deepseek-harness/guide/mcp-memory#启用一个)） |
| `packages-archived/dsh-desktop/`       | ~~桌面客户端插件：桌面快捷方式、自定义标题栏 + 原生系统通知~~（**已退役**：改用官方 Electron 桌面客户端（随 DSH 源码分发、可本地编译），配套自建壳一并退役）                                                                          |
| `packages-archived/dsh-desktop-shell/` | ~~Tauri 2 桌面壳：无边框双 WebView、骨架页、自动拉起 dsh 服务、通知桥~~（**已退役**：同上，官方桌面客户端已覆盖）                                                                                                                     |
| `packages-archived/dsh-mcp-manager/`   | ~~MCP 服务器管理设置卡片（增删改查/启停/测试连接/工具查看/密钥掩码/导出）~~（**已退役**：MCP 管理已由 magpie 统一提供，本插件功能被替代）                                                                                             |
| `packages-archived/dsh-session-tools/` | ~~会话三点菜单 AI 重命名 + 工作区批量清空会话~~（**已退役**：会话管理已由 magpie 提供，本插件功能被替代）                                                                                                                             |
| `packages-archived/dsh-settings-sync/` | ~~通过 GitHub Gist 同步设置（类 VSCode 设置同步）~~（**已退役**：设置同步已由 magpie 提供，本插件功能被替代）                                                                                                                         |
| `packages-archived/dsh-usage-stats/`   | ~~token/花费统计与全屏仪表盘（DeepSeek 峰谷计价）~~（**已退役**：用量统计已由 magpie 提供，本插件功能被替代）                                                                                                                         |
| `packages-archived/dsh-turn-fold/`     | ~~长会话窗口策略（自动续页 + 空闲回收）~~（**已退役**：官方 0.1.7-alpha.1 重构会话渲染后由官方接管，本插件已无必要）                                                                                                                  |

### 其他目录

| 目录                | 说明                                                                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/superpowers/` | 各功能设计文档（`specs/`）与实现计划（`plans/`）                                                                                                            |
| `scripts/`          | 环境补丁脚本 `patch-cli-settings-allowlist.mjs` 及其测试（用途/用法见「环境补丁」节，**保留**）；git 直装发布脚本 `publish-git.mjs`（见「跨电脑私有使用」） |

## 包骨架约定

- `package.json`：`dsh.bundle.patch` 指向 `cordis.patch.yml`（bundle 插入声明）、
  `dsh.client.platform: web`；`exports` 暴露 `.`（host）与 `./client`
- `cordis.patch.yml`：`- insert: [{ id, name }]`
- `scripts/build.mjs`：esbuild 双端构建 → `lib/index.js`（ESM）+ `lib/client.js`（loader 包装）
- `lib/`、`node_modules/` 不入库（.gitignore）；依赖统一由根目录 `pnpm-lock.yaml`
  管理（pnpm workspace，子目录无锁文件）
- 依赖版本对齐运行环境：`@deepseek-ai/*` 0.1.2-alpha.2、cordis 4.0.1、schemastery 3.18.1
- 槽位契约：`settings.plugin.item` 为 **keyed** 槽位，client 注册用 `key`
  （= settings namespace，如 `at-file`），不再用 `id`；host 侧经
  `ctx.settings.installSection`（0.1.2-alpha.2 起；旧自由函数 `installSettingsSection`
  已从 npm 包移除）注册的 namespace 自动被 settings.describe serve
  （rc.7 起已移除 `WEB_SETTINGS_NAMESPACES` 白名单，补丁脚本对 rc.7 无操作）

## 构建与测试（根目录统一，pnpm workspace）

```bash
pnpm install / pnpm run install:pnpm                          # 一次性安装全部插件依赖（prepare 自动构建各插件 lib/）
pnpm build && pnpm typecheck          # 全部插件构建 + 类型检查
pnpm lint && pnpm format             # ESLint 检查 + Prettier 格式检查（全仓库）
pnpm lint:fix / pnpm format:write    # 自动修复/格式化
pnpm test                             # 全部插件测试（vitest）

# 单个插件：pnpm --filter @gif156359098/dsh-xxx build|typecheck|test
# 环境补丁脚本测试
node scripts/patch-cli-settings-allowlist.test.mjs
```

## 接入 profile（web）

方式一（同机 workspace）：profile 的 `pnpm-workspace.yaml` 加入 `packages/*`，然后
`dsh plugin --profile web add @gif156359098/dsh-turn-status`（依赖与 `dsh.profile.bundles`
自动 reconcile）。

方式二（跨电脑/跨盘，私有期推荐）：仓库在任意位置，
`dsh plugin --profile web add link:<仓库绝对路径>/packages/dsh-turn-status`。

注意：reconcile 会把**所有**声明 `dsh.bundle` 的依赖加入 bundles；若某依赖的 bundle
层加载失败（如 @linxin666/dsh-web-ui-all 的 dsh-pet chunk 缺失），从 profile
`package.json` 的 `dsh.profile.bundles` 移除即可（依赖本身可保留）。

host 改动 → 重启 `dsh web`；client 改动 → `pnpm build` 自动热更。

## 跨电脑私有使用

### git 直装（推荐，私有仓库 + 分支发布）

pnpm 的 git 依赖不支持 monorepo 子目录（pnpm/pnpm#7483），因此用 `git subtree split`
把每个插件包生成一条「包内容位于分支根」的发布分支（`release/<pkg>`，与代码同仓、
无需公开）。`scripts/publish-git.mjs` 一键完成全部包的 split + 推送（subtree 不可用时
自动回退纯 git 管道快照分支，产物等价）。

发布（在 monorepo 根目录，改完代码并 commit 后）：

```bash
node scripts/publish-git.mjs                 # 全部插件包 → release/<pkg> 并推送
node scripts/publish-git.mjs dsh-turn-status     # 只发布一个包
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

  ⚠️ pnpm ≥ 11 的 allowBuilds 对 git 包**必须带精确 commit hash**（包名/分支名都不匹配，
  见 pnpm/pnpm#12367），所以**每次发布新版本（新 commit）都要换成报错里新打印的 key**
  （删旧粘新即可，`dsh` 每次失败都会打印完整写法）。若报错还提到其他包的构建脚本
  （如 esbuild 的 postinstall），一并 `: true`。

- **更新**：重新发布后 `dsh plugin --profile web remove @gif156359098/dsh-turn-status`
  再 add（最稳）；`pnpm update` 对 git 分支依赖可能不会重新解析
- **认证**：GitHub 私有仓库——本机 Git Credential Manager 缓存可直接用；新机器配
  fine-grained PAT（contents: read）或 SSH key
- 装完仍需按「环境补丁」节跑 `patch-cli-settings-allowlist.mjs`（每台机器一次）

### 兜底：link 直连（跨电脑/跨盘）

仓库在任意位置，`dsh plugin --profile web add link:<仓库绝对路径>/packages/dsh-turn-status`，
然后 `dsh web --port 3080`。

### 本地打包搬运（tarball，开发期频繁同步）

开发期改完代码想同步到另一台电脑（家/公司），不 push 分支、不依赖网络：

```bash
pnpm pack:local              # 打包全部活跃插件 → dist-tgz/（git-ignored）
# 拷贝 dist-tgz/ 到目标电脑（U盘/网盘/聊天工具均可）
pnpm install:local           # 目标电脑：一键安装 dist-tgz/ 下全部插件
```

- 单包：`node scripts/pack-local.mjs dsh-turn-status` / `node scripts/install-local.mjs dsh-at-file`
- **更新**：脚本强制重装同版本（add 前删 profile node_modules 下旧包目录），
  版本号不变改动也生效——开发期频繁迭代的核心
- 目标 profile 默认 `web`，可 `--profile <name>` 指定；`--dry-run` 预览全部命令
- **dsh 找不到时**：脚本按 `DSH_BIN` → PATH → pnpm 全局 bin 目录 → npm/pnpm 全局安装位置
  依次解析 dsh（dsh 换成 pnpm 全局安装后 PATH 里可能没有它），每次运行都会打印实际用的是
  哪一条（`[dsh] PATH: …`）；装在非标准位置时用 `DSH_BIN=<dsh.cmd 或 lib/bin.js 绝对路径>` 覆盖
- **profile 位置**：脚本按 dsh 的 `$DSH_HOME`（默认 `~/.dsh`）定位 profile，与 `dsh plugin`
  完全一致（每次运行打印 `[profile] …`）；指向全新 home（profile 未初始化）时脚本会先让
  dsh 初始化再安装
- **官方桌面客户端（`desktop` profile）**：`pnpm install:local:desktop`（= `--profile desktop`）。
  该 profile 由 Electron 应用独占——`dsh plugin --profile desktop …` 被官方 CLI **硬编码拒绝**
  （`error: profile "desktop" is managed exclusively by the Electron application`，
  见 `@deepseek-ai/dsh` 的 `rejectElectronProfile`），官方插件 GUI 又只收 npm registry 规格
  （明确拒绝 `file:` / `link:` / `git+`），故本地 tarball 只能走脚本的**直接模式**：自己写
  profile 的 `dependencies` + `dsh.profile.bundles`，再在 profile 目录里跑一次 `pnpm install`。
  **装完必须重启客户端**（bundles 层在启动时组树，host 半的路由注册在进程内存里）。
- 与 git 直装二选一：tarball 适合快速迭代；git 直装适合有网络时保持多机一致

## 环境补丁（scripts/）

> **rc.7 起已不需要**：`WEB_SETTINGS_NAMESPACES` 白名单在 0.1.0-rc.7 中被移除，
> settings.describe 直接 serve 所有 host 侧注册的 namespace；本补丁脚本对 rc.7
> CLI 安全无操作（找不到常量即中止）。以下说明适用于 rc.6 及更早版本：

Web 设置页只显示 `dsh-host-apiproxy` 的 `WEB_SETTINGS_NAMESPACES` 白名单内的
settings namespace；不在名单里的 namespace（即使插件已注册）会回答
`settings-not-exposed`。`scripts/patch-cli-settings-allowlist.mjs` 把
`at-file`、`turn-status` 两个 namespace 写入**已安装的 dsh CLI**
（`@deepseek-ai/dsh-host-apiproxy/lib/index.js`，仓库外），幂等、带形状校验
（遇到无法识别的数组格式直接中止，绝不改写）。

- **重跑时机**：每次升级/修复 dsh CLI 之后（补丁只改安装目录文件，升级会覆盖），
  重跑后需重启 `dsh web`
- **适用范围**：仅 at-file / turn-status（rc.7 起白名单已移除，全部插件无需补丁）；
  usage-stats 配置走自有 config 路由，namespace 仅用于设置页派发卡片
- **保留原因**：删除脚本不影响已打过的补丁，但会丢失升级后重打的能力；
  建议保留（无依赖，成本极低）

## 发布计划

插件**从未发布 npm**（无任何发布脚本；本地曾用于模拟发布的 `publish-local` 已删除）。
当前分发方式只有 git 直装（`release/<pkg>` 分支）与 link 直连两种，见「跨电脑私有使用」。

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
  安装、插件装在 `web` profile 并与 CLI 共用（浏览器版与官方桌面端共用同一 profile）。
  开工前必须先定：**GUI 管哪个 profile**（继续 `web`，还是像官方那样给桌面端开专属
  profile——后者会让浏览器版与桌面端的插件集合分家）。
  可复用的官方资产：`@deepseek-ai/dsh-app-boot` 的 `initProfile` / `readProfileManifest` /
  `writeProfileManifest` / `resolveProfileDir` / `resolveBundleDir`；CLI 的 bundle
  reconcile 逻辑仅约 40 行（`apps/cli/src/plugin.ts`）。

> **环境补丁**：rc.7 起无需（白名单已移除），见上文「环境补丁（scripts/）」。
