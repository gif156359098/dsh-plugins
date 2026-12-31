# @sb156359098/dsh-shell-niu

A DSH `ctx.shell` provider backed by [Niubash](https://github.com/unixwin/niubash) (`niu.exe` / `niu`). It connects the official `bash` tool to Niubash and runs commands through DSH's `ctx.sandbox` and `ctx.subprocess` confinement.

This is a **host-only** executor provider: it registers no tools, does not depend on `@sb156359098/dsh-fastsh`, and never downloads or installs Niubash. The tool surface comes from the official `@deepseek-ai/dsh-tool-bash`.

## What it provides

- **Standard POSIX shell / Git / pipelines** executed through Niubash's Bash/WinuxCmd toolchain.
- **OS-level sandboxing** via `ctx.sandbox.confine` (including the Windows ACL restricted-token runner) for `read-only` and `workspace-write`.
- **Official ecosystem reuse**: `dsh-tool-bash`, `dsh-permission-presets`, `dsh-jobs`, and `dsh-shell-env` work unchanged. `sandboxMode` is always defined, satisfying the permission-presets precondition.
- **Clean separation from dsh-fastsh**: `dsh-fastsh` keeps `fastfs_*` atomic file tools, `fastsh_batch` DAG orchestration, `fastsh_session`, and `result_*`. Use this provider's official `bash` for POSIX shell semantics, complex pipelines, background jobs, and OS-enforced sandboxing.

## Requirements

- DSH `0.4.0-rc.1` – `0.4.0-rc.2` (`engines.dsh`: `>=0.4.0-rc.1 <0.4.1-0`)
- Node.js >= 22.12 (as required by DSH)
- User-installed Niubash (1.5.x recommended; the default command transport uses Niubash's officially recommended `--ec` channel)
- `ctx.subprocess`, `ctx.sandbox`, and `ctx.sandboxPolicy` services in the runtime (provided by the default `dsh-base`)

## Install Niubash

This plugin does not download Niubash. Install it with one of the official methods, then retry:

```powershell
winget install -e Unixwin.Niubash
# or
scoop bucket add unixwin https://github.com/unixwin/scoop-unixwin
scoop install niubash
```

Prebuilt installers are also available from [Niubash Releases](https://github.com/unixwin/niubash/releases). Typical locations:

- Windows per-user: `%LOCALAPPDATA%\Programs\Niubash\niu.exe`
- Windows all-users: `%ProgramFiles%\Niubash\niu.exe`
- Scoop shim: `%USERPROFILE%\scoop\shims\niu.exe` (or `%SCOOP%\shims\niu.exe`)
- `PATH` / WinGet Links

Detection order: `niuPath` config > `PATH` (Windows tries `niu.exe` then `niu`) > common install locations above. If nothing is found, activation fails with a message containing `winget` / `scoop` and `niuPath` guidance.

## Install the plugin into a profile

Add `@sb156359098/dsh-shell-niu` to the profile's `dependencies` and `dsh.profile.bundles`. (This repository's `pnpm pack:local && pnpm install:local:desktop` reconciles `dsh.bundle` packages into `bundles`; the desktop profile is owned by the desktop app, so do not run plain `pnpm install` in it.) Manual example:

```jsonc
// ~/.dsh/profiles/desktop/package.json (excerpt)
{
  "dependencies": {
    "@sb156359098/dsh-shell-niu": "<version or local tarball>",
    "@sb156359098/dsh-fastsh": "<version or local tarball>",
  },
  "dsh": {
    "profile": {
      "bundles": [
        "// …keep existing base / web-app / desktop-host bundles…",
        "@sb156359098/dsh-shell-niu",
        "@sb156359098/dsh-fastsh",
      ],
    },
  },
}
```

The package's `cordis.patch.yml` inserts a row with id `shell-niu` and name `@sb156359098/dsh-shell-niu`.

## Windows profile integration (replace the default pwsh stack)

A context can have only one `ctx.shell` provider. On Windows, `dsh-base` enables `pwsh-sandbox` (the PowerShell `ctx.shell` implementation) and `tool-pwsh`, while `bash-sandbox` and `tool-bash` are disabled. To use Niubash, disable the pwsh stack and enable the official `tool-bash` in the profile's `cordis.patch.yml`:

```yaml
# ~/.dsh/profiles/desktop/cordis.patch.yml (append; merge with existing rows)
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
    # Empty means detect via PATH / common install locations; or set an explicit path:
    # niuPath: 'C:\\Users\\you\\AppData\\Local\\Programs\\Niubash\\niu.exe'
    niuPath: ''
    extraPathEntries: []
    encodedCommand: true

- id: dsh-fastsh
  name: '@sb156359098/dsh-fastsh'
  config:
    # If replaceOfficialTools was on, also enable preserveOfficialBash to keep official bash and its guidance
    replaceOfficialTools: true
    preserveOfficialBash: true
```

Notes:

- Later profile patch layers override rows by id and **replace the whole `config`** (no deep merge). Omitted fields get schema defaults; restate any non-default keys you want to keep. Include the `name` when overriding base rows to be explicit.
- Do not enable `pwsh-sandbox` together with `shell-niu`, and do not enable `bash-sandbox` (disabled on Windows by default; keep it disabled).
- On POSIX (Linux/macOS) with Niubash: `tool-bash` is already enabled; disable `bash-sandbox` (`name: '@deepseek-ai/dsh-bash-sandbox'`) in the profile patch and keep the `shell-niu` row. `pwsh-*` rows are disabled on POSIX by default.
- Restart the DSH client after changing profile dependencies or bundles. Config-only changes apply through DSH's normal plugin reload when the profile is already loaded; do not edit the live desktop profile behind the running client.
- With `dsh-fastsh`'s `replaceOfficialTools: false` (default), official `bash` and FastSH tools already coexist. `preserveOfficialBash` only matters when `replaceOfficialTools: true`.

## Configuration

| Key                | Default     | Description                                                                                                                                                                                                                  |
| ------------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `niuPath`          | `''`        | Explicit path to `niu.exe` / `niu`; empty searches `PATH` and common install locations. A bare name (for example `niu.exe`) is searched by that name in `PATH`. Reload the plugin after changing it.                         |
| `extraPathEntries` | `[]`        | Extra directories prepended to the child `PATH` (highest priority), to resolve companion tools such as WinuxCmd and niu-git reliably.                                                                                        |
| `encodedCommand`   | `true`      | Pass commands through Niubash `--ec` with a UTF-8 base64 payload (the official recommendation for agent hosts; avoids host-side quoting/newline corruption). Set to `false` to fall back to `-c` for older Niubash versions. |
| `cwd`              | process cwd | Default working directory (official `LocalBashExecutor` semantics).                                                                                                                                                          |
| `timeoutMs`        | `120000`    | Default timeout per command (ms).                                                                                                                                                                                            |
| `maxTimeoutMs`     | `600000`    | Upper bound for per-call `timeoutMs`.                                                                                                                                                                                        |
| `maxOutputBytes`   | `64000`     | In-memory cap per output stream; overflow spills to a file.                                                                                                                                                                  |
| `maxSpillBytes`    | `67108864`  | Per-stream spill-file cap.                                                                                                                                                                                                   |
| `graceMs`          | `3000`      | SIGTERM→SIGKILL grace and inherited-pipe drain time.                                                                                                                                                                         |

All fields are schemastery `.volatile()` fields. The `niuPath` detection result is fixed when the plugin activates; reload the plugin to re-detect after changing it.

## Execution semantics and boundaries

- **Sandbox mode**: `sandboxMode` comes from `ctx.sandboxPolicy.defaultMode` and is never `undefined`, satisfying `dsh-permission-presets`. Each `resolve()` stamps `request.sandboxPolicy ?? ctx.sandboxPolicy.resolve()`.
- **Confined execution**: except for `danger-full-access`, `execute()` calls `ctx.sandbox.confine([<niu path>, ...command args], policy, signal)` and then starts the wrapped argv through `ctx.subprocess.spawn`. `danger-full-access` runs through `ctx.subprocess` directly and reports `sandbox: { mode, denied: false }`.
- **Result facts**: `result.sandbox` / `execution.sandbox` report `mode`, `denied`, `enforcement`, and `runnerFailed: true` when the runner fails. Runner failures throw `SandboxUnavailableError` (`SANDBOX_UNAVAILABLE`).
- **Timeout / cancellation / background**: timeouts, AbortSignal, `kill()`, and process-tree cleanup reuse the official `LocalBashExecutor` + `ctx.subprocess` machinery. Job promotion and `ctx.jobs` belong to `dsh-tool-bash`; this provider implements only the `ShellExecutor` contract.
- **Environment**: child `PATH` is composed in order: `extraPathEntries`, executable directory, existing companion directories (`winuxcmd\bin`, `winuxcmd\usr\bin`, etc.), caller/system `PATH`. `NO_COLOR=1`, `TERM=dumb`, `PAGER=cat`, `GIT_PAGER=cat` follow official LocalBashExecutor overrides; `DSH_*` facts arrive through `dshEnv`.
- **UTF-8**: commands are UTF-8 encoded into the `--ec` payload; child output is collected as UTF-8 by DSH subprocess. Use the official Niubash distribution for its companion toolchain.
- **Long commands**: the Windows command-line limit is about 32K characters and `--ec` base64 expands the payload. Write very long scripts to a file first (for example with `dsh-fastsh`'s `fastfs_write`), then execute the file.

## Startup health check and troubleshooting

On initialization the plugin runs `niu --version` through the confined path (5 second cap) to record the version and surface early problems. A failed probe only logs a warning; it does not block activation or later commands. A missing `niu.exe` fails during construction with install guidance and does not leave a half-registered `ctx.shell`.

**`0xC0000142` (`STATUS_DLL_INIT_FAILED`) under the Windows ACL sandbox**:

When the exit code or runner diagnostics match `0xC0000142` / `STATUS_DLL_INIT_FAILED` / `-1073741502` / `3221225794`, the error or `stderr` includes troubleshooting guidance:

1. Ensure the Niubash install directory and `winuxcmd\bin` are readable and executable by the DSH sandbox restricted token and its keep-alive groups.
2. Do not use console isolation (`CREATE_NO_WINDOW` / `CREATE_NEW_CONSOLE`) on the confined launch path; it makes DLL initialization fail with `0xC0000142`.
3. Run `niu --version` in a normal terminal first. If that works, inspect DSH's Windows ACL diagnostics (see the `@deepseek-ai/dsh-sandbox-windows-acl` README and the local `diagnose-windows-sandbox-acl` tool).

These hints are diagnostic only. The real Windows + Niubash combination still needs verification on a host with `niu.exe` installed, following the checklist below.

## Verification status (honest)

- Passed in this repository: TypeScript typecheck and 36 unit tests for `dsh-shell-niu` (detection priority/missing error, PATH composition, `ctx.shell` registration and `sandboxMode`, confine argv and cancellation signal, timeout, kill, runner failure, 0xC0000142 diagnostics, health check, and more).
- **Not yet exercised (BLOCKED_BY_ENV)**: this Windows development machine does not have `niu.exe` installed, so `niu.exe` has not been run inside a real DSH profile and Windows ACL sandbox. The host/user still needs to verify after installing Niubash:
  1. Load `shell-niu` + `tool-bash` + `dsh-permission-presets` + `dsh-fastsh` together in a real DSH profile with no `ctx.shell` conflict and no `phase=no-fiber`;
  2. Run POSIX pipelines such as `git status | head -n 5`, `awk`/`sed`, and confirm UTF-8 output;
  3. Confirm writes succeed inside the workspace and fail outside it under `workspace-write`, and fail under `read-only`;
  4. Check whether `0xC0000142` occurs and whether `fastfs_read` / `fastsh_batch` / `result_*` coexist with `bash` without leaks;
  5. Run `pnpm --filter @sb156359098/dsh-shell-niu verify:niu` for a normal-process Niubash probe and `--ec` smoke check (the script prints which DSH-sandbox checks still require the host).

## DSH 0.4.1 migration boundary

This package is anchored to DSH `0.4.0-rc.x` (`LocalBashExecutor`, `SandboxUnavailableError`, and related APIs). `engines.dsh` explicitly excludes the `0.4.1` prerelease line (`<0.4.1-0`); do not upgrade only one package. DSH `0.4.1` introduces the shared `@deepseek-ai/dsh-shell-local` (`LocalShellExecutor`). Migrate the execution adapter in `executor.ts` after upgrading the whole repository; `detect.ts`, `diagnostics.ts`, and the config layer are decoupled and can be reused.

## Working with dsh-fastsh

See the [`@sb156359098/dsh-fastsh` README](../dsh-fastsh/README.en.md). Key split:

- File read/write/search/atomic patches: prefer `fastfs_*`;
- Multi-step DAGs, persistent sessions, large-result pagination: prefer `fastsh_batch` / `fastsh_session` / `result_*`;
- POSIX shell, complex pipelines (`awk`/`sed`/`git`), background jobs, and OS-sandboxed commands: prefer official `bash` (backed by this provider + `ctx.sandbox` + `ctx.jobs`);
- `fastsh_run` for lightweight commands. Under `read-only` it fails closed for commands that cannot be statically proven read-only, and approval cannot bypass read-only.

[中文](./README.md)
