# FastSH Tools

`dsh-fastsh` exposes FastSH-backed tools to DeepSeek Harness in both Native and PTC modes. Tools are registered directly through the official DSH tool API, so PTC programs can call them from `run_code` as typed `tools.*` functions.

## Tools

- Shell: `fastsh_run`, `fastsh_batch`, `fastsh_session`
- Files: `fastfs_read`, `fastfs_grep`, `fastfs_glob`, `fastfs_stat`, `fastfs_write`, `fastfs_edit`, `fastfs_patch`
- Results: `result_put`, `result_get`, `result_page`, `result_release`
- Discovery: `fastsh_discover`

## Settings

- **Keep fastsh.exe resident** (default on): reuse a long-lived `fastsh.exe` process so repeated calls share its in-memory cache and background sessions.
- When off, each call starts `fastsh.exe`, runs the operation, and shuts it down when the operation completes.
- **FastSH engine** (separate section below the settings card, applies immediately): bundles FastSH 2.0.3 and can check for updates, upgrade to the latest stable release in the compatible range (`>= 2.0.1 < 3.0.0`), roll back to the previous version, or restore the bundled binary. Releases outside the range show a notice to upgrade the plugin.
- `fastshPath` is an advanced override; when empty, resolution uses `DSH_FASTSH_PATH`, the upgraded managed version, the bundled binary, then system PATH.

## Requirements

- Windows x64
- Bundled FastSH 2.0.3; external or custom FastSH must be >= 2.0.1 < 3.0.0
