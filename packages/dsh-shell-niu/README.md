# @sb156359098/dsh-shell-niu

基于 [Niubash](https://github.com/unixwin/niubash)（`niu.exe` / `niu`）的 DSH `ctx.shell` Provider：把标准 `bash` 工具接到 Niubash，并让命令经 DSH 的 `ctx.sandbox` 与 `ctx.subprocess` 受限执行。

本包是 **host-only** 的底层执行器 Provider：不注册工具、不依赖 `@sb156359098/dsh-fastsh`、不下载或安装 Niubash。工具面由官方 `@deepseek-ai/dsh-tool-bash` 提供。

## 它解决什么

- **标准 POSIX Shell / Git / 管道**：由 Niubash 的 Bash/WinuxCmd 工具链执行 `bash` 工具命令。
- **OS 级沙箱**：`read-only` / `workspace-write` 下经 `ctx.sandbox.confine`（Windows ACL restricted token 等）拉起。
- **官方生态复用**：`dsh-tool-bash`、`dsh-permission-presets`、`dsh-jobs`、`dsh-shell-env` 无需改动；Provider 始终暴露非 `undefined` 的 `sandboxMode`，满足权限预设的前置检查。
- **与 dsh-fastsh 分工**：`dsh-fastsh` 继续负责 `fastfs_*` 原子文件工具、`fastsh_batch` DAG、`fastsh_session` 与 `result_*`；需要 POSIX Shell 语义、复杂管道或真正 OS 沙箱的命令交给这里的官方 `bash`。

## 要求

- DSH `0.4.0-rc.1` ～ `0.4.0-rc.2`（`engines.dsh`: `>=0.4.0-rc.1 <0.4.1-0`）
- Node.js >= 22.12（跟随 DSH 要求）
- 用户自行安装的 Niubash（建议 1.5.x；默认使用其官方面向 Agent 推荐的 `--ec` 命令通道）
- 运行环境中已有 DSH 的 `ctx.subprocess`、`ctx.sandbox`、`ctx.sandboxPolicy` 服务（`dsh-base` 默认提供）

## 安装 Niubash

本插件不实现下载器，只负责探测与调用。任选一种官方安装方式后重试：

```powershell
winget install --id Unixwin.Niubash --source winget
# 或
scoop bucket add unixwin https://github.com/unixwin/scoop-unixwin
scoop install niubash
```

也可从 [Niubash Releases](https://github.com/unixwin/niubash/releases) 下载安装包。典型安装位置：

- Windows 当前用户：`%LOCALAPPDATA%\Programs\Niubash\niu.exe`
- Windows 所有用户：`%ProgramFiles%\Niubash\niu.exe`
- Scoop shim：`%USERPROFILE%\scoop\shims\niu.exe`（或 `%SCOOP%\shims\niu.exe`）
- PATH / WinGet Links

探测优先级：`niuPath` 配置 > `PATH`（Windows 先找 `niu.exe`，再找 `niu`）> 上述常见安装路径。仍找不到时，插件加载失败并输出包含 `winget` / `scoop` 与 `niuPath` 指引的错误。

## 安装本插件到 Profile

把 `@sb156359098/dsh-shell-niu` 加入 Profile 的 `dependencies` 与 `dsh.profile.bundles`（本仓库的 `pnpm pack:local && pnpm install:local:desktop` 会按各包 `dsh.bundle` 自动补 bundles；桌面客户端独占 `desktop` profile，不要直接对它执行普通 `pnpm install`）。也可在自己的 Profile 中手工加入：

```jsonc
// ~/.dsh/profiles/desktop/package.json（片段）
{
  "dependencies": {
    "@sb156359098/dsh-shell-niu": "<版本或本地 tarball>",
    "@sb156359098/dsh-fastsh": "<版本或本地 tarball>",
  },
  "dsh": {
    "profile": {
      "bundles": [
        "// …保留原有的 base / web-app / desktop-host 等 bundles…",
        "@sb156359098/dsh-shell-niu",
        "@sb156359098/dsh-fastsh",
      ],
    },
  },
}
```

本包自带的 `cordis.patch.yml` 会插入一行 id 为 `shell-niu`、name 为 `@sb156359098/dsh-shell-niu` 的插件行。

## Windows Profile 集成（替换默认 pwsh 栈）

同一个 Context 中只能存在一个 `ctx.shell` Provider。Windows 上 `dsh-base` 默认启用 `pwsh-sandbox`（`ctx.shell` 的 PowerShell 实现）与 `tool-pwsh`，且 `bash-sandbox` / `tool-bash` 默认禁用。启用 Niubash 时，在 Profile 的 `cordis.patch.yml` 中显式禁用 pwsh 栈并启用官方 `tool-bash`：

```yaml
# ~/.dsh/profiles/desktop/cordis.patch.yml（追加到末尾；与已有行合并）
- id: pwsh-sandbox
  name: '@deepseek-ai/dsh-pwsh-sandbox'
  disabled: true

- id: tool-pwsh
  name: '@deepseek-ai/dsh-tool-pwsh'
  disabled: true

- id: tool-bash
  name: '@deepseek-ai/dsh-tool-bash'
  disabled: false

- id: shell-niu
  name: '@sb156359098/dsh-shell-niu'
  config:
    # 留空则按 PATH / 常见安装路径探测；也可显式指定完整路径
    # niuPath: 'C:\\Users\\you\\AppData\\Local\\Programs\\Niubash\\niu.exe'
    niuPath: ''
    extraPathEntries: []
    encodedCommand: true

- id: dsh-fastsh
  name: '@sb156359098/dsh-fastsh'
  config:
    # 若原来启用了 replaceOfficialTools，同时打开 preserveOfficialBash 以保留官方 bash 及其提示词
    replaceOfficialTools: true
    preserveOfficialBash: true
```

说明：

- `cordis.patch.yml` 的 profile 层按行 id 覆盖，**config 整块替换**（不深合并）。只写想改的字段时，未写字段由插件 schema 默认值补齐；若目标行原本依赖旧 config，请把想保留的键重述。
- 不要同时启用 `pwsh-sandbox` 与 `shell-niu`，也不要启用 `bash-sandbox`（Windows 默认禁用；不要改成启用）。
- POSIX（Linux/macOS）使用 Niubash 时：`tool-bash` 默认已启用，只需在 Profile patch 禁用 `bash-sandbox`（`name: '@deepseek-ai/dsh-bash-sandbox'`），保留 `shell-niu` 行即可；`pwsh-*` 在 POSIX 默认禁用。
- 修改 profile 的依赖或 bundles 后需重启 DSH 客户端；只改 `config` 且 profile 已加载时按 DSH 的插件重载机制生效。不要在运行中的桌面客户端之外直接改它正在使用的文件。
- 若 `dsh-fastsh` 保持 `replaceOfficialTools: false`，官方 `bash` 与 FastSH 工具本就会同时存在；`preserveOfficialBash` 仅在 `replaceOfficialTools: true` 时生效。

## 配置项

| 键                 | 默认         | 说明                                                                                                                                   |
| ------------------ | ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `niuPath`          | `''`         | `niu.exe` / `niu` 显式路径；空则按 PATH 与常见安装路径探测。仅给文件名（如 `niu.exe`）时按该名字在 PATH 中搜索。修改后需重新加载插件。 |
| `extraPathEntries` | `[]`         | 额外加入子进程 `PATH` 的目录，优先级最高，用于让 `WinuxCmd` / `niu-git` 等伴随工具稳定解析。                                           |
| `encodedCommand`   | `true`       | 用 Niubash `--ec` + UTF-8 base64 传递命令（官方对 Agent 宿主的推荐，避免宿主侧引号/换行损坏）；设为 `false` 退回 `-c` 以兼容旧版。     |
| `cwd`              | 进程当前目录 | 默认工作目录（沿用官方 `LocalBashExecutor` 语义）。                                                                                    |
| `timeoutMs`        | `120000`     | 单次命令默认超时（毫秒）。                                                                                                             |
| `maxTimeoutMs`     | `600000`     | 每次调用 `timeoutMs` 的上限。                                                                                                          |
| `maxOutputBytes`   | `64000`      | 每路输出的内存上限，超出落盘到 spill 文件。                                                                                            |
| `maxSpillBytes`    | `67108864`   | 每路 spill 文件上限。                                                                                                                  |
| `graceMs`          | `3000`       | SIGTERM→SIGKILL 宽限，以及退出后排空管道的时间。                                                                                       |

所有字段都是 schemastery `.volatile()` 字段。启动时的 `niuPath` 探测结果在插件激活时固定；修改后重新加载插件即可重新探测。

## 执行语义与边界

- **沙箱模式**：`sandboxMode` 取 `ctx.sandboxPolicy.defaultMode`（始终非 `undefined`），满足 `dsh-permission-presets` 的前置检查。每次 `resolve()` 会盖上 `request.sandboxPolicy ?? ctx.sandboxPolicy.resolve()`。
- **受限执行**：除 `danger-full-access` 外，`execute()` 先调用 `ctx.sandbox.confine([<niu路径>, ...命令参数], policy, signal)`，再经 `ctx.subprocess.spawn` 拉起；`danger-full-access` 直接经 `ctx.subprocess` 执行并标注 `sandbox: { mode, denied: false }`。
- **结果事实**：`result.sandbox` / `execution.sandbox` 会带 `mode`、`denied`、`enforcement`，runner 失败时带 `runnerFailed: true`；runner 失败会以 `SandboxUnavailableError` 抛出（`SANDBOX_UNAVAILABLE`）。
- **超时/取消/后台**：超时、AbortSignal、`kill()` 与进程树清理复用官方 `LocalBashExecutor` + `ctx.subprocess` 机制；`dsh-tool-bash` 的后台 job 晋升与 `ctx.jobs` 由官方工具层负责，本 Provider 只实现 `ShellExecutor` 契约。
- **环境变量**：子进程 `PATH` 由 `extraPathEntries`、可执行文件目录、已存在的 `winuxcmd\bin` / `winuxcmd\usr\bin` 等伴随目录、调用方/系统 PATH 依次组成；`NO_COLOR=1`、`TERM=dumb`、`PAGER=cat`、`GIT_PAGER=cat` 沿用官方 LocalBashExecutor 的覆盖，`DSH_*` 事实经 `dshEnv` 注入。
- **UTF-8**：命令以 UTF-8 编码进 `--ec` payload；子进程输出由 DSH subprocess 按 UTF-8 收集。Niubash 本身的多组件工具链请使用官方安装包提供的版本。
- **长命令**：Windows 命令行总长度上限约 32K 字符，`--ec` 的 base64 会膨胀；超长脚本请先写入文件再用 `bash` 执行，或使用 `dsh-fastsh` 的 `fastfs_write` 后执行。

## 启动健康检查与故障排查

插件初始化时会在受限路径上执行一次 `niu --version`（上限 5 秒）以记录版本并暴露早期问题；该检查失败只记录 warning，不会阻断插件激活或后续命令。找不到 `niu.exe` 时则在构造阶段直接失败并给出安装指引，不会留下半注册的 `ctx.shell`。

**Windows ACL 沙箱下的 `0xC0000142`（`STATUS_DLL_INIT_FAILED`）**：

当退出码或 runner 诊断命中 `0xC0000142` / `STATUS_DLL_INIT_FAILED` / `-1073741502` / `3221225794` 时，错误或 `stderr` 会附加排查提示：

1. 确认 Niubash 安装目录与 `winuxcmd\bin` 对 DSH 沙箱受限令牌及其 keep-alive 组可读、可执行；
2. 不要在受限启动路径上使用 console isolation（`CREATE_NO_WINDOW` / `CREATE_NEW_CONSOLE`），该方式会令子进程在 DLL 初始化阶段以 `0xC0000142` 失败；
3. 先在普通终端执行 `niu --version`，若正常，再检查 DSH 的 Windows ACL 诊断（参见 `@deepseek-ai/dsh-sandbox-windows-acl` 的 README 与本机 `diagnose-windows-sandbox-acl` 工具）。

上述提示是诊断建议；实际 Windows + Niubash 组合仍需在装有 `niu.exe` 的宿主上按下方清单实测。

## 验证状态（如实标注）

- 已在本仓库通过：`dsh-shell-niu` 的 TypeScript 类型检查与 36 个单元测试（探测优先级/缺失报错、PATH 组装、`ctx.shell` 注册与 `sandboxMode`、confine 参数与取消信号、超时、kill、runner 失败、0xC0000142 诊断、健康检查等）。
- **未实测（BLOCKED_BY_ENV）**：当前开发机 Windows 环境没有安装 `niu.exe`，因此尚未在真实 DSH Profile + Windows ACL 沙箱中执行 `niu.exe`。需要宿主/用户在安装 Niubash 后验证：
  1. 在真实 DSH Profile 中同时加载 `shell-niu` + `tool-bash` + `dsh-permission-presets` + `dsh-fastsh`，无 `ctx.shell` 冲突、无 `phase=no-fiber`；
  2. `bash` 工具能执行 `git status | head -n 5`、`awk`/`sed` 等 POSIX 管道并返回 UTF-8 输出；
  3. `workspace-write` 下能写工作区、不能写工作区外；`read-only` 下不能写工作区；
  4. 确认是否触发 `0xC0000142`，以及 `fastfs_read` / `fastsh_batch` / `result_*` 与 `bash` 共存无资源泄漏；
  5. 可运行 `pnpm --filter @sb156359098/dsh-shell-niu verify:niu` 做普通进程下的 Niubash 探测与 `--ec` 冒烟（脚本会在输出中标注仍需在 DSH 沙箱内验证的项）。

## 与 DSH 0.4.1 的演进边界

本包当前锚定 DSH `0.4.0-rc.x` 的 `LocalBashExecutor` / `SandboxUnavailableError` 等接口，`engines.dsh` 显式排除 `0.4.1` 预发布线（`<0.4.1-0`），不要只升单个包。DSH `0.4.1` 引入共享的 `@deepseek-ai/dsh-shell-local`（`LocalShellExecutor`），届时先按官方新基类迁移 `executor.ts` 中的执行适配，再升级整仓依赖；`detect.ts`、`diagnostics.ts` 与配置层已与执行器解耦，可原样复用。

## 与 dsh-fastsh 的协同

见 [`@sb156359098/dsh-fastsh` 的说明](../dsh-fastsh/README.md)。要点：

- 文件读写/检索/原子补丁：优先 `fastfs_*`；
- 多步 DAG、持久会话、大结果分页：优先 `fastsh_batch` / `fastsh_session` / `result_*`；
- 标准 POSIX Shell、复杂管道（`awk`/`sed`/`git`）、后台任务与需要 OS 沙箱隔离的命令：优先官方 `bash`（由本包 + `ctx.sandbox` + `ctx.jobs` 支撑）；
- `fastsh_run` 用于轻量命令；在 `read-only` 下它会对不可证明只读的命令 fail-closed，且审批不绕过只读限制。

[English](./README.en.md)
