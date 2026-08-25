# dsh-plugins

DSH 私有插件 monorepo（当前分支：`main`）。一个功能一个插件包，插件均为
**双面包**结构：host 侧（`src/index.ts`，node ESM，注册设置/路由/服务）+ 浏览器侧
（`src/client/`，bundle 后包装为 `window.__ModuleLoader__.load({ id, factory })`
格式，经 `/plugins/<id>/client.js` 运行时加载，client-hmr 自动热更）。
`packages/dsh-desktop-shell/` 是配套的 Tauri 2 桌面壳（独立二进制，非插件包），
`docs/`、`scripts/` 为支持目录。

## 目录

| 包                            | 说明                                                                                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/dsh-at-file/`       | 输入框 `@` 快捷引用工作区文件/目录（rc.8 非胶囊引用渲染，完整路径显示；目录逐级补全；快速索引过滤）                                                                     |
| `packages/dsh-input-history/` | 键盘上下键切换当前会话历史输入记录（↑/↓ + 「历史 n/m」徽标）                                                                                                            |
| `packages/dsh-turn-status/`   | AI 工作状态提示语替换为随机趣味短语（设置卡片自定义，保留时钟；✨ AI 生成热梗）                                                                                         |
| `packages/dsh-usage-stats/`   | token/花费统计：每日/每周/每月 token、费用、请求次数；DeepSeek 峰谷计价；全屏仪表盘（图表切换、侧栏成本、偏好持久化）；设置卡片（设置 → 插件/插件配置 页 + 仪表盘内嵌） |
| `packages/dsh-mcp-manager/`   | MCP 服务器管理设置卡片：增删改查/启停/测试连接/工具查看/密钥掩码/导出；托管 `~/.dsh/cordis.patch.yml` managed 区块（保留块外内容 + 自动备份 + 坏文件只读保护）          |
| `packages/dsh-desktop/`       | 桌面客户端插件：创建桌面快捷方式，自定义标题栏 + 原生系统通知（壳为独立二进制，见下）                                                                                   |
| `packages/dsh-desktop-shell/` | Tauri 2 桌面壳（独立二进制，非插件）：无边框双 WebView（标题栏+内容）、骨架页、自动拉起 dsh 服务、通知桥；经 npm 平台包发布                                             |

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
- 依赖版本对齐运行环境：`@deepseek-ai/*` 0.1.1-rc.2、cordis 4.0.1、schemastery 3.18.1
- 槽位契约：`settings.plugin.item` 为 **keyed** 槽位，client 注册用 `key`
  （= settings namespace，如 `at-file`），不再用 `id`；host 侧经
  `installSettingsSection` 注册的 namespace 自动被 settings.describe serve
  （rc.7 起已移除 `WEB_SETTINGS_NAMESPACES` 白名单，补丁脚本对 rc.7 无操作）

> `packages/dsh-desktop-shell/` 不适用插件骨架（Rust/Tauri 源码在 `src-tauri/`，详见其
> `README.md`），但已纳入根 workspace 统一 pnpm 管理；`packages/dsh-desktop/` 通过
> `optionalDependencies` 按平台引用其发布的壳二进制。

## 构建与测试（根目录统一，pnpm workspace）

```bash
pnpm install / pnpm run install:pnpm                          # 一次性安装全部插件依赖（prepare 自动构建各插件 lib/）
pnpm build && pnpm typecheck          # 全部插件构建 + 类型检查（自动排除 dsh-desktop-shell）
pnpm lint && pnpm format             # ESLint 检查 + Prettier 格式检查（全仓库）
pnpm lint:fix / pnpm format:write    # 自动修复/格式化
pnpm test                             # 全部插件测试（vitest）

# 桌面壳（Tauri 2；构建较重，单独命令；无 dev server，冒烟设 TAURI_CLI_NO_DEV_SERVER_WAIT=true）
pnpm run build:shell                  # tauri build → src-tauri/target/release/bundle/
pnpm run dev:shell                    # tauri dev
cd packages/dsh-desktop-shell/src-tauri && cargo test   # 壳纯逻辑单测

# 单个插件：pnpm --filter @gif156359098/dsh-xxx build|typecheck|test
# 环境补丁脚本测试
node scripts/patch-cli-settings-allowlist.test.mjs
```

## 接入 profile（web）

方式一（同机 workspace）：profile 的 `pnpm-workspace.yaml` 加入 `packages/*`，然后
`dsh plugin --profile web add @gif156359098/dsh-at-file`（依赖与 `dsh.profile.bundles`
自动 reconcile）。

方式二（跨电脑/跨盘，私有期推荐）：仓库在任意位置，
`dsh plugin --profile web add link:<仓库绝对路径>/packages/dsh-at-file`。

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
node scripts/publish-git.mjs dsh-at-file     # 只发布一个包
node scripts/publish-git.mjs --tag           # 额外打 <pkg>@<version> 标签（固定版本用）
```

安装（目标机器；spec 含 `#`，PowerShell 中请用单引号包裹）：

```bash
dsh plugin --profile web add 'github:gif156359098/dsh-plugins#release/dsh-at-file'
# 固定版本：dsh plugin --profile web add 'github:gif156359098/dsh-plugins#dsh-at-file@0.1.0'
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

- **更新**：重新发布后 `dsh plugin --profile web remove @gif156359098/dsh-at-file`
  再 add（最稳）；`pnpm update` 对 git 分支依赖可能不会重新解析
- **认证**：GitHub 私有仓库——本机 Git Credential Manager 缓存可直接用；新机器配
  fine-grained PAT（contents: read）或 SSH key
- 装完仍需按「环境补丁」节跑 `patch-cli-settings-allowlist.mjs`（每台机器一次）

### 兜底：link 直连（跨电脑/跨盘）

仓库在任意位置，`dsh plugin --profile web add link:<仓库绝对路径>/packages/dsh-at-file`，
然后 `dsh web --port 3080`。

## 本地模拟 npm 发布/安装（scripts/publish-local.mjs）

插件未上 npm 前，用 `scripts/publish-local.mjs` 在本地完整模拟
「打包 → 发布 → 下载 → 安装」流程。原理：`dsh plugin add` 是 pnpm 转发器
（profile 目录跑 pnpm add + reconcile bundles），只要把 pnpm 的下载来源指向
本地 registry，就能以与 npm 完全相同的路径验证发布内容（files 白名单、
exports 解析、bundle patch 声明）与安装行为（HTTP 拉取、integrity 校验、
版本解析）——这些是 link/git 方式永远测不到的。

```bash
# 路线 A：只打包（npm pack 会自动跑 prepare 构建），本地 tarball 安装
node scripts/publish-local.mjs --pack-only   # 插件 + dsh-desktop-shell 平台包
node scripts/install-local.mjs               # 一键安装 dist-tgz/ 下全部插件
# 等价手写命令（逐个）：
dsh plugin --profile web add "C:\...\dsh-plugins\dist-tgz\gif156359098-dsh-at-file-0.1.0.tgz"

# 路线 C：完整模拟（需先装并启动 verdaccio，见脚本头注释）
npm install -g verdaccio && verdaccio      # http://localhost:4873
npm adduser --registry http://localhost:4873   # 任意账号密码（首次）
node scripts/publish-local.mjs              # pack + publish + 写 profile .npmrc + 打印命令
dsh plugin --profile web add @gif156359098/dsh-at-file

# 演练：bump 版本 → 重跑脚本 → dsh plugin --profile web add <pkg>@<version>
# 回退：删除 profile .npmrc 中 @gif156359098:registry= 一行即恢复走 npmjs
```

说明：tarball 统一输出到仓库根 `dist-tgz/`（已 gitignore）；脚本只增改 profile
.npmrc 中 `<scope>:registry=` 这一行，不动其他配置；registry 安装**不需要**
allowBuilds 批准（prepare 只在 git 依赖安装时触发）。

**dsh-desktop 的壳**：`optionalDependencies` 保持 npm 上架形态（版本号 spec，
如 `"@gif156359098/dsh-desktop-shell-win32-x64": "0.1.0"`）。`publish-local.mjs`
把 `packages/dsh-desktop-shell/dist/<platform>/pkg` 打成平台包 tarball（并校验与
dsh-desktop 声明的版本一致）；`install-local.mjs` 在 profile 的
`pnpm-workspace.yaml` 写入 overrides 把该 spec 重定向到本地壳 tarball——本地与
npm 同为一条 `dsh plugin add <dsh-desktop>` 命令，壳自动随依赖解析装入
（`node_modules/@gif156359098/dsh-desktop-shell-<platform>/bin/`，运行时
`resolveShellBinary` 上溯 scope 命中）。`--no-shell` 可跳过壳打包。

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
  usage-stats / desktop 配置走自有 config 路由，namespace 仅用于设置页派发卡片
- **保留原因**：删除脚本不影响已打过的补丁，但会丢失升级后重打的能力；
  建议保留（无依赖，成本极低）

## 开源计划

改发 npm：插件包加 `prepare` 脚本（构建），发布到 npm 后 `dsh plugin add` 直接装；
npm 未发布前保持 link 方式。桌面壳已按 npm 平台包发布
（`@gif156359098/dsh-desktop-shell-<platform>`，win32-x64 已就绪）。

> **环境补丁**：rc.7 起无需（白名单已移除），见上文「环境补丁（scripts/）」。
