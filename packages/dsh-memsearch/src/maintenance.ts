import { execFile, type ExecFileOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { shellEscape } from './search.js'

export interface MaintenanceOptions {
  pluginDir: string
  projectDir: string
  memsearchDir: string
  logger?: { warn?: (msg: string) => void }
}

/**
 * 运行共享维护 runner（PROJECT.md / USER.md 维护 + memory-to-skill 蒸馏）。
 * 任务为 due-state 机器（每任务 ≥ min_interval_hours 一次，memsearch config 开关），
 * detached + unref 使维护可存活到进程退出后。
 */
export function runMaintenance(opts: MaintenanceOptions): void {
  const runner = join(opts.pluginDir, 'scripts', 'maintenance-runner.py')
  if (!existsSync(runner)) return
  const command =
    `MEMSEARCH_NO_WATCH=1 python3 '${shellEscape(runner)}' ` +
    `--platform dsh ` +
    `--project-dir '${shellEscape(opts.projectDir)}' ` +
    `--memsearch-dir '${shellEscape(opts.memsearchDir)}'`
  const child = execFile(
    'bash',
    ['-c', command],
    {
      cwd: opts.projectDir,
      timeout: 180000,
      maxBuffer: 4 * 1024 * 1024,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, MEMSEARCH_NO_WATCH: '1' },
      // detached 运行时经 execFile → spawn 透传生效，但不在 ExecFileOptions 类型中，故显式断言
    } as ExecFileOptions,
    (error) => {
      if (error) opts.logger?.warn?.(`[memsearch] maintenance run failed: ${error.message}`)
    },
  )
  child.unref()
}
