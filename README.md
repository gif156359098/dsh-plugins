# dsh-plugins

DSH 私有插件 monorepo（当前分支：`main`）。一个功能一个插件包，全部为
**双面包**结构：host 侧（`src/index.ts`，node ESM，注册设置/路由/服务）+ 浏览器侧
（`src/client/`，bundle 后包装为 `window.__ModuleLoader__.load({ id, factory })`
格式，经 `/plugins/<id>/client.js` 运行时加载，client-hmr 自动热更）。

## 目录

| 包 | 说明 |
|---|---|
| `dsh-at-file/` | 输入框 `@` 快捷引用工作区文件（原子 chip） |
| `dsh-input-history/` | 键盘上下键切换当前会话历史输入记录（↑/↓ + 「历史 n/m」徽标） |
| `dsh-turn-status/` | AI 工作状态提示语替换为随机趣味短语（设置卡片自定义，保留时钟） |

## 包骨架约定

- `package.json`：`dsh.bundle.patch` 指向 `cordis.patch.yml`（bundle 插入声明）、
  `dsh.client.platform: web`；`exports` 暴露 `.`（host）与 `./client`
- `cordis.patch.yml`：`- insert: [{ id, name }]`
- `scripts/build.mjs`：esbuild 双端构建 → `lib/index.js`（ESM）+ `lib/client.js`（loader 包装）
- `lib/`、`node_modules/` 不入库（.gitignore）；独立安装锁文件 `pnpm-lock.yaml` 入库
- 依赖版本对齐运行环境：`@deepseek-ai/*` 0.1.0-rc.6、cordis 4.0.1、schemastery 3.18.1

## 构建与测试

```bash
cd dsh-at-file
pnpm install
pnpm build && pnpm typecheck && pnpm test
```

## 接入 profile（web）

方式一（同机 workspace）：profile 的 `pnpm-workspace.yaml` 加入 `packages/*`，然后
`dsh plugin --profile web add @dsh-plugins/dsh-at-file`（依赖与 `dsh.profile.bundles`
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

## 开源计划

改发 npm：包加 `prepare` 脚本（构建），发布到 npm 后 `dsh plugin add` 直接装；
npm 未发布前保持 link 方式。
> **环境补丁（必需）**：Web 设置页只显示 dsh-host-apiproxy 白名单内的 namespace。
> at-file / turn-status 已通过 scripts/patch-cli-settings-allowlist.mjs 打入已安装 CLI；
> 升级 dsh 后重跑该脚本并重启 dsh web。