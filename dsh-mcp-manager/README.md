# dsh-mcp-manager

DSH web：MCP 服务器管理设置卡片（管理 MCP 服务器配置，设置 → 插件 → 插件配置）。

## 接入 profile（web）

方式一（同机 workspace）：profile 的 `pnpm-workspace.yaml` 加入 `packages/*`，然后
`dsh plugin --profile web add @gif156359098/dsh-mcp-manager`（依赖与 `dsh.profile.bundles`
自动 reconcile）。

方式二（跨电脑/跨盘）：仓库在任意位置，
`dsh plugin --profile web add link:<仓库绝对路径>/dsh-mcp-manager`。

host 改动 → 重启 `dsh web`；client 改动 → `pnpm build` 自动热更。

## 构建与测试

```bash
pnpm install
pnpm build && pnpm typecheck && pnpm test
```
