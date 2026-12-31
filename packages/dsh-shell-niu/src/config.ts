import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Config as LocalConfig } from '@deepseek-ai/dsh-bash-local'

/** 配置：沿用官方 bash-local 的执行预算，并增加 Niubash 探测与命令传输选项。 */
export interface NiuConfig extends LocalConfig {
  /** niu.exe / niu 的显式路径；留空时按 PATH、常见安装路径探测。 */
  niuPath: Volatile<string>
  /** 额外加入子进程 PATH 的目录（优先于伴随目录与系统 PATH）。 */
  extraPathEntries: Volatile<string[]>
  /** 默认用 Niubash 官方推荐的 --ec base64 通道传递命令；关闭后改用 -c。 */
  encodedCommand: Volatile<boolean>
}

export const NiuConfigSchema = z.object({
  cwd: z.string().volatile(),
  timeoutMs: z.number().default(120_000).volatile(),
  maxTimeoutMs: z.number().default(600_000).volatile(),
  maxOutputBytes: z.number().default(64_000).volatile(),
  maxSpillBytes: z
    .number()
    .default(64 * 1024 * 1024)
    .volatile(),
  graceMs: z.number().default(3_000).volatile(),
  niuPath: z
    .string()
    .default('')
    .description(
      'Path to niu.exe (Windows) or niu (POSIX). Leave empty to search PATH and common Niubash install locations.',
    )
    .volatile(),
  extraPathEntries: z
    .array(z.string())
    .default([])
    .description(
      'Extra directories prepended to the child PATH so Niubash companion tools (WinuxCmd, niu-git) resolve reliably.',
    )
    .volatile(),
  encodedCommand: z
    .boolean()
    .default(true)
    .description(
      'Pass commands through Niubash --ec (UTF-8 base64) instead of -c; avoids host shell quoting and newline corruption.',
    )
    .volatile(),
})
