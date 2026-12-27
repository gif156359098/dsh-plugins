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

## 内置 FastSH 与独立升级

- 插件包内置 FastSH 2.0.3（构建时按 pin 版本 + SHA-256 下载并校验，二进制不入 git）；解析优先级：`fastshPath` → `DSH_FASTSH_PATH` → 已升级托管版本 → 内置版本 → 系统 PATH 兜底。
- 侧栏「插件」页的 dsh-fastsh 配置卡片下方有「FastSH 引擎」分区：可检查 GitHub 更新、升级兼容范围内的最新稳定版（`>= 2.0.1 < 3.0.0`）、回退上一版或恢复内置版本，全部立即生效，无需升级插件。
- 3.x 等超出兼容范围的版本会提示需要先升级插件。升级下载的二进制经 SHA-256 校验与 `--version`/工具 schema/冒烟自检后才原子切换，失败保留原版本。
- 托管版本存放在 `$DSH_HOME/data/dsh-fastsh/`（默认 `~/.dsh/data/dsh-fastsh/`），最多保留当前版与上一版用于回退。

## 要求

- Windows x64、Node.js >= 22.12
- 内置 FastSH 2.0.3；外部/自定义 FastSH 需 >= 2.0.1 < 3.0.0

[English](./README.en.md)
