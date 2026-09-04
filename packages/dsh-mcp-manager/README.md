# dsh-mcp-manager

DSH web：MCP 服务器管理设置卡片（管理 MCP 服务器配置，设置 → 插件 → 插件配置）。

## 功能

- **服务器增删改查**：卡片内新增/编辑/删除 MCP 服务器；支持 `stdio` 与 `streamable-http`
  两种 transport，编辑表单字段联动（stdio 需 command、streamable-http 需 url）、
  serverName 格式校验、id/serverName 冲突拒绝；保存后立即生效
- **启用/禁用**：禁用条目在配置文件中保留（写入 `disabled: true` 行），对应 MCP 工具
  从模型工具列表移除；重新启用即恢复
- **测试连接**：独立 SDK 建连（`@modelcontextprotocol/sdk`，stdio / streamable-http），
  15s 超时，成功后列出服务器 `tools/list` 返回的工具名
- **状态展示**：online / offline / invalid / unknown 四态；订阅 host 工具注册表
  的 `tools/change` 事件，卡片每 5s 轮询刷新；测试连接成功时列出工具名与数量
- **密钥掩码**：env / headers 值默认以密码框掩码显示，可切换明文（显示/隐藏）
- **导出**：一键复制当前条目格式化 JSON（`JSON.stringify(entry, null, 2)`）到剪贴板

## 统一管理模型

插件直接管理 `~/.dsh/cordis.patch.yml`（dsh 官方 home 层配置）中的**全部** MCP 服务器
条目——无论条目是插件新建的、还是用户手写/官方配置的（insert 子项或独立顶层条目），
卡片里统一展示、统一编辑/删除/禁用，**没有「托管内/托管外」之分**。

- **编辑/新增/禁用**：目标条目写入文件末尾的**托管区块**（managed block，两个标记行
  界定）；若该条目原本手写在区块外，其原位置（insert 子项 / 独立条目 / disabled 标记行）
  会被**物理移除**——文件里同一 id 永远只有一份，dsh 启动不会出现
  `duplicate loader entry id`
- **删除**：条目从文件任何位置彻底移除（区块内重渲染 + 区块外物理移除）
- **区块外内容保留**：非 MCP 内容（手写注释、其他插件条目、`ui-reference` 禁用行等）
  逐字节保留；空行收敛为至多 1 个（原子写：先写 `.tmp` 再 rename）
- **备份**：首次写入前把文件原文备份为 `~/.dsh/cordis.patch.yml.dsh-mcp-manager.bak`
  （只创建一次，不覆盖已有备份）；文件不存在或内容为空时不创建备份
- **坏文件保护**：文件无法解析时卡片顶部显示红色警告条并整体只读，拒绝一切写入，
  插件不崩溃；恢复文件后刷新即恢复
- ⚠️ 早期版本（v0.1.x）曾按「托管区块复制条目 + 区块外 `disabled: true` 压制」设计，
  在 home patch 层无效且有害（两个 insert 的同 id 子项同时提升 → 启动报
  `duplicate loader entry id`）；新版本读取旧文件后首次保存即自动清理自愈

## 构建与测试

```bash
pnpm install
pnpm build && pnpm typecheck && pnpm test
```

## 接入 profile（web）

方式一（同机 workspace）：profile 的 `pnpm-workspace.yaml` 加入 `packages/*`，然后
`dsh plugin --profile web add @gif156359098/dsh-mcp-manager`（依赖与 `dsh.profile.bundles`
自动 reconcile）。

方式二（跨电脑/跨盘，私有期推荐）：仓库在任意位置，
`dsh plugin --profile web add link:<仓库绝对路径>/packages/dsh-mcp-manager`。

注意：reconcile 会把**所有**声明 `dsh.bundle` 的依赖加入 bundles；若某依赖的 bundle
层加载失败，从 profile `package.json` 的 `dsh.profile.bundles` 移除即可（依赖本身可保留）。

host 改动 → 重启 `dsh web`；client 改动 → `pnpm build` 自动热更。

## 发布

```bash
node scripts/publish-git.mjs dsh-mcp-manager        # 只发布本包 → release/dsh-mcp-manager
node scripts/publish-git.mjs dsh-mcp-manager --tag  # 额外打 <pkg>@<version> 标签（固定版本用）
```

安装（目标机器；spec 含 `#`，PowerShell 中请用单引号包裹）：

```bash
dsh plugin --profile web add 'github:gif156359098/dsh-plugins#release/dsh-mcp-manager'
```
