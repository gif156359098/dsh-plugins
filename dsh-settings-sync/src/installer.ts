import { spawn } from 'node:child_process'
import { LOCAL_SOURCE_PREFIXES } from './model.js'

export const CORE_BUNDLES = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']

/** spec 是否为本地源（file:/link:/workspace:）：指向开发者本机路径/workspace，跨机不可达。 */
function isLocalSource(spec: string): boolean {
  return LOCAL_SOURCE_PREFIXES.some((p) => spec.startsWith(p))
}

/** 还原用安装命令列表：排除官方 core 与本地源；deps 提供原始 spec。 */
export function buildInstallCommands(bundles: string[], deps: Record<string, string>): string[] {
  const out: string[] = []
  for (const pkg of bundles) {
    if (CORE_BUNDLES.includes(pkg)) continue
    const spec = deps[pkg]
    if (spec !== undefined && isLocalSource(spec)) continue
    // 无 spec → 裸包名（由 npm 解析）
    out.push(spec ?? pkg)
  }
  return out
}

export interface InstallOutcome {
  spec: string
  ok: boolean
  error?: string
}

export type RunCommand = (
  cmd: string,
  args: string[],
  timeoutMs: number,
) => Promise<{ ok: boolean; error?: string }>

function defaultRun(
  cmd: string,
  args: string[],
  timeoutMs: number,
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'ignore', windowsHide: true })
    const timer = setTimeout(() => {
      child.kill()
      resolve({ ok: false, error: `timed out after ${timeoutMs}ms` })
    }, timeoutMs)
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, error: err.message })
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve(code === 0 ? { ok: true } : { ok: false, error: `exit code ${code}` })
    })
  })
}

/** 还原后自动安装：`dsh plugin --profile web add <spec>` 串行执行，失败不阻塞。 */
export function createInstaller(
  opts: {
    run?: RunCommand
    profile?: string
  } = {},
) {
  const run = opts.run ?? defaultRun
  const profile = opts.profile ?? 'web'
  return {
    async installAll(
      bundles: string[],
      deps: Record<string, string>,
    ): Promise<{ attempted: InstallOutcome[] }> {
      const attempted: InstallOutcome[] = []
      for (const spec of buildInstallCommands(bundles, deps)) {
        const r = await run('dsh', ['plugin', '--profile', profile, 'add', spec], 120_000)
        attempted.push({ spec, ok: r.ok, error: r.ok ? undefined : (r.error ?? 'install failed') })
      }
      return { attempted }
    },
  }
}
