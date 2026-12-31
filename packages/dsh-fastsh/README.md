# @sb156359098/dsh-fastsh

基于 [FastSH](https://github.com/QwinkleTee/fastsh) 的 DSH 工具插件，直接通过 DSH 官方工具 API 注册，支持 Native 与 PTC 双模式。

## 功能

- Shell：`fastsh_run`、`fastsh_batch`（并行 + DAG）、`fastsh_session`
- 文件：只读 `fastfs_read` / `fastfs_grep` / `fastfs_glob` / `fastfs_stat`，写入 `fastfs_write` / `fastfs_edit` / `fastfs_patch`
- 结果：`result_put` / `result_get` / `result_page` / `result_release`（按会话隔离）
- 发现：`fastsh_discover`（默认 15 个工具全部注册；可切换为按需模式，仅常驻 5 个核心工具）

## 配置

插件配置位于侧栏「插件」页的 `@sb156359098/dsh-fastsh` 组合包页面：

- `persistent`（默认开启）：常驻 `fastsh.exe` 进程；关闭时每次调用启动 `fastsh.exe`，执行完成后自动关闭。
- `fastshPath`：高级覆盖，强制使用指定 `fastsh.exe`（留空时使用内置/已升级的 FastSH）。
- `discoveryMode`：`eager`（默认，启动时注册全部 15 个工具）或 `on-demand`（仅常驻 5 个核心工具，其余通过 `fastsh_discover` 按需加载）。
- `timeoutMs`：单次调用默认超时（毫秒）。
- `replaceOfficialTools`（默认关闭）：开启后在 FastSH 健康且处于 PTC 模式时，按 agent 隐藏已被完整替代的 8 个官方同类工具（`pwsh`、`bash`、`read`、`write`、`edit`、`apply_patch`、`grep`、`glob`），并在内存中改写官方工具引导语为优先使用 FastSH 工具；`read_image`、`web_*`、`subagent`、`todo_write`、`skill` 等其它官方与第三方工具全部保留。关闭开关、FastSH 不可用、native 模式或插件卸载/禁用时自动恢复官方工具与原文，无需修改官方预设或文件。
- `preserveOfficialBash`（默认关闭）：仅在开启 `replaceOfficialTools` 时生效；保留官方 `bash` 工具且不改写其提示词，其余同类工具仍按 FastSH 替换。适用于 `bash` 由 [Niubash](https://github.com/unixwin/niubash) 等带操作系统沙箱的执行器提供、需要与 `fastsh_run` 共存的场景；Windows 上请按 [`@sb156359098/dsh-shell-niu`](../dsh-shell-niu/README.md) 的说明替换 `ctx.shell` Provider，`dsh-fastsh` 自身不注册 `ctx.shell`。

## 安全边界（不是 OS 沙箱）

- `fastsh.exe` 只接受 `--root <root>`（`danger-full-access` 时省略）；它不通过 DSH 的 `ctx.sandbox` 启动，`pool.ts` / `worker.ts` 也无法把 `mode` 或 `additionalWritableRoots` 传给二进制。因此 `dsh-fastsh` 的隔离是**应用层护栏**，不是操作系统 ACL 沙箱。
- `read-only`：`fastsh_run` / `fastsh_batch` / `fastsh_session` 拒绝任何不能被静态证明只读的命令（只读白名单 + 风险分类器；写重定向、`$VAR`/`$(...)` 展开、变量或进程替换一律不信任）；高危命令直接拒绝，审批不能绕过 `read-only`。`fastfs_*` 写工具由 `path-guard.ts` 拒绝。
- `workspace-write`：文件工具限制在 `workspaceRoot` 与 `additionalWritableRoots` 内；shell 命令仍由应用层风险分类与审批保护，无法在内核层阻止写入工作区之外。
- `sandboxPolicy` 服务缺失或返回非法/空策略时，运行时 **fail-closed 回退为 `read-only`** 并按会话去重告警。
- 需要真正的 OS 级隔离（如向工作区外写入被系统拒绝、后台任务受 `ctx.jobs` 管理）时，请使用由 `ctx.shell` + `ctx.sandbox` 支撑的官方 `bash` / `pwsh` 工具。

## 内置 FastSH 与独立升级

- 插件包内置 FastSH 2.0.3（构建时按 pin 版本 + SHA-256 下载并校验，二进制不入 git）；解析优先级：`fastshPath` → `DSH_FASTSH_PATH` → 已升级托管版本 → 内置版本 → 系统 PATH 兜底。
- 侧栏「插件」页的 dsh-fastsh 配置卡片下方有「FastSH 引擎」分区：可检查 GitHub 更新、升级兼容范围内的最新稳定版（`>= 2.0.1 < 3.0.0`）、回退上一版或恢复内置版本，全部立即生效，无需升级插件。
- 3.x 等超出兼容范围的版本会提示需要先升级插件。升级下载的二进制经 SHA-256 校验与 `--version`/工具 schema/冒烟自检后才原子切换，失败保留原版本。
- 托管版本存放在 `$DSH_HOME/data/dsh-fastsh/`（默认 `~/.dsh/data/dsh-fastsh/`），最多保留当前版与上一版用于回退。

## 要求

- Windows x64、Node.js >= 22.12
- 内置 FastSH 2.0.3；外部/自定义 FastSH 需 >= 2.0.1 < 3.0.0
- DSH 0.4.0-rc.1 ～ 0.4.0-rc.2（`engines.dsh`: `>=0.4.0-rc.1 <0.4.1-0`）

[English](./README.en.md)
