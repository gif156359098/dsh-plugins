# dsh-plugins

DSH 私有插件 monorepo（当前分支：`main`）。一个功能一个插件包，插件均为
**双面包**结构：host 侧（`src/index.ts`，node ESM，注册设置/路由/服务）+ 浏览器侧
（`src/client/`，bundle 后包装为 `window.__ModuleLoader__.load({ id, factory })`
格式，经 `/plugins/<id>/client.js` 运行时加载，client-hmr 自动热更）。
`dsh-desktop-shell/` 是配套的 Tauri 2 桌面壳（独立二进制，非插件包），
`docs/`、`scripts/` 为支持目录。

## 目录

| 包 | 说明 |
|---|---|
| `dsh-at-file/` | 输入框 `@` 快捷引用工作区文件/目录（原子 chip；目录候选 📁，发送为 `src/`） |
| `dsh-input-history/` | 键盘上下键切换当前会话历史输入记录（↑/↓ + 「历史 n/m」徽标） |
| `dsh-turn-status/` | AI 工作状态提示语替换为随机趣味短语（设置卡片自定义，保留时钟；✨ AI 生成热梗） |
| `dsh-usage-stats/` | token/花费统计：每日/每周/每月 token、费用、请求次数；DeepSeek 峰谷计价；全屏仪表盘（图表切换、侧栏成本、偏好持久化） |
| `dsh-desktop/` | 桌面客户端插件：创建桌面快捷方式，自定义标题栏 + 原生系统通知（壳为独立二进制，见下） |
| `dsh-desktop-shell/` | Tauri 2 桌面壳（独立二进制，非插件）：无边框双 WebView（标题栏+内容）、骨架页、自动拉起 dsh 服务、通知桥；经 npm 平台包发布 |

| 目录 | 说明 |
|---|---|
| `docs/superpowers/` | 各功能设计文档（`specs/`）与实现计划（`plans/`） |
| `scripts/` | 环境补丁脚本 `patch-cli-settings-allowlist.mjs` 及其测试（用途/用法见「环境补丁」节，**保留**） |

## 包骨架约定

- `package.json`：`dsh.bundle.patch` 指向 `cordis.patch.yml`（bundle 插入声明）、
  `dsh.client.platform: web`；`exports` 暴露 `.`（host）与 `./client`
- `cordis.patch.yml`：`- insert: [{ id, name }]`
- `scripts/build.mjs`：esbuild 双端构建 → `lib/index.js`（ESM）+ `lib/client.js`（loader 包装）
- `lib/`、`node_modules/` 不入库（.gitignore）；独立安装锁文件 `pnpm-lock.yaml` 入库
- 依赖版本对齐运行环境：`@deepseek-ai/*` 0.1.0-rc.6、cordis 4.0.1、schemastery 3.18.1

> `dsh-desktop-shell/` 不适用插件骨架：它是 npm 工程（`package-lock.json`），
> Rust/Tauri 源码在 `src-tauri/`，详见其 `README.md`；`dsh-desktop/` 通过
> `optionalDependencies` 按平台引用其发布的壳二进制。

## 构建与测试

```bash
# 插件包（pnpm，各自独立锁文件）
cd dsh-at-file
pnpm install
pnpm build && pnpm typecheck && pnpm test

# 桌面壳（npm + Tauri 2，依赖与命令详见 dsh-desktop-shell/README.md）
cd dsh-desktop-shell
npm install
npm run tauri dev                     # 开发（无 dev server，冒烟设 TAURI_CLI_NO_DEV_SERVER_WAIT=true）
npm run build:win                     # win32-x64 → dist/win32-x64/bin/（另有 build:mac / build:linux）
cd src-tauri && cargo test            # 壳纯逻辑单测

# 环境补丁脚本测试
node scripts/patch-cli-settings-allowlist.test.mjs
```

## 接入 profile（web）

方式一（同机 workspace）：profile 的 `pnpm-workspace.yaml` 加入 `packages/*`，然后
`dsh plugin --profile web add @gif156359098/dsh-at-file`（依赖与 `dsh.profile.bundles`
自动 reconcile）。

方式二（跨电脑/跨盘，私有期推荐）：仓库在任意位置，
`dsh plugin --profile web add link:<仓库绝对路径>/dsh-at-file`。

注意：reconcile 会把**所有**声明 `dsh.bundle` 的依赖加入 bundles；若某依赖的 bundle
层加载失败（如 @linxin666/dsh-web-ui-all 的 dsh-pet chunk 缺失），从 profile
`package.json` 的 `dsh.profile.bundles` 移除即可（依赖本身可保留）。

host 改动 → 重启 `dsh web`；client 改动 → `pnpm build` 自动热更。

## 跨电脑私有使用

```bash
git clone <仓库> F:\workspace\dsh-plugins
cd <profile 目录>   # 如 C:\Users\<用户>\.dsh\profiles\web
dsh plugin --profile web add link:F:\workspace\dsh-plugins\dsh-at-file
dsh web --port 3080
```

## 环境补丁（scripts/）

Web 设置页只显示 `dsh-host-apiproxy` 的 `WEB_SETTINGS_NAMESPACES` 白名单内的
settings namespace；不在名单里的 namespace（即使插件已注册）会回答
`settings-not-exposed`。`scripts/patch-cli-settings-allowlist.mjs` 把
`at-file`、`turn-status` 两个 namespace 写入**已安装的 dsh CLI**
（`@deepseek-ai/dsh-host-apiproxy/lib/index.js`，仓库外），幂等、带形状校验
（遇到无法识别的数组格式直接中止，绝不改写）。

- **重跑时机**：每次升级/修复 dsh CLI 之后（补丁只改安装目录文件，升级会覆盖），
  重跑后需重启 `dsh web`
- **适用范围**：仅 at-file / turn-status；usage-stats 走自有 config 路由、
  desktop 走 `config.json`，均不涉及设置白名单
- **保留原因**：删除脚本不影响已打过的补丁，但会丢失升级后重打的能力；
  建议保留（无依赖，成本极低）

## 开源计划

改发 npm：插件包加 `prepare` 脚本（构建），发布到 npm 后 `dsh plugin add` 直接装；
npm 未发布前保持 link 方式。桌面壳已按 npm 平台包发布
（`@gif156359098/dsh-desktop-shell-<platform>`，win32-x64 已就绪）。
> **环境补丁（必需）**：见上文「环境补丁（scripts/）」——at-file / turn-status
> 依赖该脚本打入已安装 CLI，升级 dsh 后需重跑并重启 dsh web。
