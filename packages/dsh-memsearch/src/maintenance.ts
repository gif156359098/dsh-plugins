import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pythonCmd, spawnMemsearchDetached } from './cli.js'

export interface MaintenanceOptions {
  pluginDir: string
  projectDir: string
  memsearchDir: string
  logger?: { warn?: (msg: string) => void }
}

/**
 * 运行共享维护 runner（PROJECT.md / USER.md 维护 + memory-to-skill 蒸馏）。
 * 任务为 due-state 机器（每任务 ≥ min_interval_hours 一次，memsearch config 开关），
 * detached + unref 使维护可存活到进程退出后。原生 argv 执行（无 bash 依赖），
 * MEMSEARCH_NO_WATCH 经 env 传入（Windows 上无 shell 前缀语法）。
 */
export function runMaintenance(opts: MaintenanceOptions): void {
  const runner = join(opts.pluginDir, 'scripts', 'maintenance-runner.py')
  if (!existsSync(runner)) return
  spawnMemsearchDetached(
    pythonCmd(),
    [
      runner,
      '--platform',
      'dsh',
      '--project-dir',
      opts.projectDir,
      '--memsearch-dir',
      opts.memsearchDir,
    ],
    {
      cwd: opts.projectDir,
      timeoutMs: 180000,
      env: { ...process.env, MEMSEARCH_NO_WATCH: '1' },
    },
    (error) => {
      if (error) opts.logger?.warn?.(`[memsearch] maintenance run failed: ${error.message}`)
    },
  )
}
