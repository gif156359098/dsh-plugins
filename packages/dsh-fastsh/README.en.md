# @sb156359098/dsh-fastsh

DSH tools plugin powered by [FastSH](https://github.com/QwinkleTee/fastsh), registered through the official DSH tool API for both Native and PTC modes.

## Features

- Shell: `fastsh_run`, `fastsh_batch` (parallel + DAG), `fastsh_session`
- Files: read-only `fastfs_read` / `fastfs_grep` / `fastfs_glob` / `fastfs_stat`, write `fastfs_write` / `fastfs_edit` / `fastfs_patch`
- Results: `result_put` / `result_get` / `result_page` / `result_release` (per-session isolation)
- Discovery: `fastsh_discover` (core tools always loaded; others loaded on demand)

## Settings

Plugin settings live on the `@sb156359098/dsh-fastsh` bundle page in the Plugins sidebar:

- `persistent` (default on): keep a resident `fastsh.exe` process; when off, each call starts `fastsh.exe` and shuts it down after the call completes.
- `fastshPath`: advanced override forcing a specific `fastsh.exe` (leave empty to use the bundled/upgraded FastSH).

## Bundled FastSH and standalone upgrades

- The package bundles FastSH 2.0.3 (downloaded and SHA-256 verified at build time from a pinned release; binaries are not committed). Resolution order: `fastshPath` → `DSH_FASTSH_PATH` → upgraded managed version → bundled version → system PATH fallback.
- Below the dsh-fastsh settings card on the Plugins page, the "FastSH engine" section can check GitHub for updates, upgrade to the latest stable release within the compatible range (`>= 2.0.1 < 3.0.0`), roll back to the previous version, or restore the bundled binary. All actions apply immediately without upgrading the plugin.
- Releases outside the range (such as 3.x) show a notice that the plugin must be upgraded first. Downloaded binaries are verified by SHA-256, `--version`, tool schema, and smoke checks before an atomic switch; failures keep the previous version.
- Managed versions live in `$DSH_HOME/data/dsh-fastsh/` (default `~/.dsh/data/dsh-fastsh/`), keeping at most the active and previous versions for rollback.

## Requirements

- Windows x64, Node.js >= 22.12
- Bundled FastSH 2.0.3; external/custom FastSH must be >= 2.0.1 < 3.0.0

[中文](./README.md)
