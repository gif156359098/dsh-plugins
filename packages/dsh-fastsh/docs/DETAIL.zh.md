# FastSH 工具

`dsh-fastsh` 通过 DSH 官方工具 API 直接注册 FastSH 能力，同时支持 Native 与 PTC 双模式；PTC 程序中可在 `run_code` 内以强类型 `tools.*` 函数调用。

## 工具

- Shell：`fastsh_run`、`fastsh_batch`、`fastsh_session`
- 文件：`fastfs_read`、`fastfs_grep`、`fastfs_glob`、`fastfs_stat`、`fastfs_write`、`fastfs_edit`、`fastfs_patch`
- 结果：`result_put`、`result_get`、`result_page`、`result_release`
- 发现：`fastsh_discover`

## 设置

- **发现模式**（默认 `eager`）：启动时注册全部 15 个工具；切换为 `on-demand` 后仅常驻 5 个核心工具，其余通过 `fastsh_discover` 按需加载。
- **替换官方同类工具**（默认关闭）：在 PTC 模式且 FastSH 健康时，按 agent 隐藏已被完整替代的 8 个官方工具（`pwsh`、`bash`、`read`、`write`、`edit`、`apply_patch`、`grep`、`glob`），并在内存中改写官方引导语；`read_image`、web、subagent、todo、skill 与第三方工具全部保留。关闭开关、FastSH 不可用、native 模式或插件卸载时自动恢复，无需修改官方预设或文件。
- **常驻 fastsh.exe**（默认开启）：复用一个常驻 `fastsh.exe` 进程，多次调用共享其内存缓存与后台会话。
- 关闭后：每次调用启动 `fastsh.exe`，执行完成后自动关闭进程。
- **FastSH 引擎**（配置卡片下方独立分区，立即生效）：内置 FastSH 2.0.3；可检查更新并升级到兼容范围内（`>= 2.0.1 < 3.0.0`）的最新稳定版、回退上一版或恢复内置版本。超出范围的版本会提示升级插件。
- `fastshPath` 为高级覆盖；留空时依次使用 `DSH_FASTSH_PATH`、已升级的托管版本、内置版本、系统 PATH。

## 运行要求

- Windows x64
- 内置 FastSH 2.0.3；外部或自定义 FastSH 需 >= 2.0.1 < 3.0.0
