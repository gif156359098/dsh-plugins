## 功能

- 以 [Niubash](https://github.com/unixwin/niubash)（`niu.exe` / `niu`）实现 DSH 的 `ctx.shell`，为官方 `bash` 工具提供标准 POSIX Shell 与 Windows 工具链。
- 命令先经 `ctx.sandbox.confine`（Windows ACL restricted token 等）约束，再通过 `ctx.subprocess` 启动；`dsh-tool-bash`、`dsh-permission-presets`、`dsh-jobs` 可直接复用。
- 与 `@sb156359098/dsh-fastsh` 互补：FastSH 负责常驻批量、DAG、文件工具与结果分页，本插件负责 POSIX 管道、复杂命令与 OS 级沙箱执行。

## 依赖与安装

1. 自行安装 Niubash（`winget install -e Unixwin.Niubash` 或 `scoop install niubash`），本插件不下载二进制。
2. 将 `@sb156359098/dsh-shell-niu` 加入 Profile 的 `dependencies` 与 `dsh.profile.bundles`。
3. 在 Profile 的 `cordis.patch.yml` 中禁用 `pwsh-sandbox` / `tool-pwsh`、启用 `tool-bash`（POSIX 上则禁用 `bash-sandbox`），并配置 `shell-niu` 的 `niuPath`（留空则自动探测 PATH 与常见安装位置）。

## 配置

- `niuPath`：`niu.exe` 显式路径；留空按 PATH 与常见安装路径探测。
- `extraPathEntries`：追加到子进程 PATH 的额外目录，用于 WinuxCmd / niu-git 等伴随工具。
- `encodedCommand`：默认 `true`，使用 Niubash 官方推荐的 `--ec` + UTF-8 base64 传递命令；设为 `false` 退回 `-c`。
- `cwd`、`timeoutMs`、`maxTimeoutMs`、`maxOutputBytes`、`maxSpillBytes`、`graceMs`：沿用官方 `LocalBashExecutor` 语义。

## 安全与诊断

- `sandboxMode` 始终取 `ctx.sandboxPolicy.defaultMode`，不会为 `undefined`；除 `danger-full-access` 外所有命令都经 `ctx.sandbox.confine`。
- 启动时通过受限路径执行一次 `niu --version` 做健康检查（失败只告警，不阻断激活）；找不到 `niu.exe` 时构造阶段给出安装指引。
- 命中 `0xC0000142` / `STATUS_DLL_INIT_FAILED` 时在错误或 stderr 追加 Windows ACL 排查提示。
- 真实 Windows ACL 与后台 job 行为请在安装 Niubash 的宿主上按 README 清单实测；可用 `pnpm --filter @sb156359098/dsh-shell-niu verify:niu` 做普通进程冒烟。
