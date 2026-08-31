# dsh-turn-fold

> [!WARNING]
> **已退役（since 0.1.2-alpha.2）**：官方 0.1.2 起默认折叠过程内容与 System prompt，默认场景不再需要。

DSH web 插件：回合完成后自动把该回合的工具调用、思考、上下文注入收进一条统计折叠条（Zcode 式），
只突出 AI 回复；点击折叠条可展开恢复官方原样；正在处理的回合保持官方实时状态不变。

## 功能

- 回合完成（官方挂载 turn-tail 节点）→ 自动折叠工作行，插入折叠条：「⚙️ 6 次工具调用 · 2 次搜索」
- 点击折叠条展开/收起；展开后为官方各行原样（可再逐个展开卡片）
- 手动展开过的回合按会话记忆（localStorage），刷新后仍展开
- 设置卡片：总开关 `enabled` + 自动折叠开关 `autoFold`

## 安装（跨电脑/私有期推荐 link 方式）

```bash
git clone <仓库> F:\workspace\dsh-plugins
cd <profile 目录>
dsh plugin --profile web add link:F:\workspace\dsh-plugins\packages\dsh-turn-fold
```

> **环境补丁（旧版 dsh 必需）**：旧版 dsh 的 Web 设置页只显示 dsh-host-apiproxy
> 白名单（WEB_SETTINGS_NAMESPACES）内的 namespace，需重跑
> `scripts/patch-cli-settings-allowlist.mjs` 加入 `turn-fold` 并重启 `dsh web`。
> 当前安装的 dsh（rev 2ef2e38a08dc 起）已移除该白名单：namespace 注册即暴露，
> 无需补丁（`settings.describe` 可直接查到 `turn-fold`）。

## 开发

```bash
cd packages/dsh-turn-fold
pnpm install
pnpm build && pnpm typecheck && pnpm test
```

host 改动 → 重启 `dsh web`；client 改动 → `pnpm build` 自动热更。
