## What it does

- Implements DSH `ctx.shell` with [Niubash](https://github.com/unixwin/niubash) (`niu.exe` / `niu`) for the official `bash` tool.
- Every confined command goes through `ctx.sandbox.confine` (including the Windows ACL restricted-token runner) and `ctx.subprocess`; `dsh-tool-bash`, `dsh-permission-presets`, and `dsh-jobs` work unchanged.
- Complements `@sb156359098/dsh-fastsh`: FastSH owns resident batching, DAGs, atomic file tools, and paginated results; this provider owns POSIX pipelines, complex commands, and OS-enforced sandbox execution.

## Requirements and setup

1. Install Niubash separately (`winget install -e Unixwin.Niubash` or `scoop install niubash`); this plugin never downloads it.
2. Add `@sb156359098/dsh-shell-niu` to the profile's `dependencies` and `dsh.profile.bundles`.
3. In the profile's `cordis.patch.yml`, disable `pwsh-sandbox` and `tool-pwsh`, enable `tool-bash` (disable `bash-sandbox` on POSIX), and configure `shell-niu`'s `niuPath` (empty auto-detects PATH and common install locations).

## Configuration

- `niuPath`: explicit path to `niu.exe`; empty searches PATH and common install locations.
- `extraPathEntries`: extra child-PATH directories for companion tools such as WinuxCmd and niu-git.
- `encodedCommand`: defaults to `true`, using Niubash's recommended `--ec` UTF-8 base64 transport; set to `false` for `-c`.
- `cwd`, `timeoutMs`, `maxTimeoutMs`, `maxOutputBytes`, `maxSpillBytes`, `graceMs`: official `LocalBashExecutor` semantics.

## Safety and diagnostics

- `sandboxMode` is always `ctx.sandboxPolicy.defaultMode` (never `undefined`); every non-`danger-full-access` command is confined through `ctx.sandbox.confine`.
- A startup health check runs `niu --version` through the confined path (warnings only, never blocks activation); a missing `niu.exe` fails construction with install guidance.
- `0xC0000142` / `STATUS_DLL_INIT_FAILED` adds Windows ACL troubleshooting hints to the error or stderr.
- Verify real Windows ACL and background-job behavior on a host with Niubash installed; `pnpm --filter @sb156359098/dsh-shell-niu verify:niu` provides a normal-process smoke check.
