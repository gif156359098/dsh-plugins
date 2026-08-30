import { execFile, execFileSync, type ExecFileOptions, type StdioOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * memsearch CLI 探测与执行封装（平台原生，无 bash 依赖）。
 *
 * memsearchCmd 保持 shell 命令字符串形态（需嵌入 SKILL.md 供 agent 侧执行），
 * 插件内部执行一律经 memsearchArgv 转 argv 后原生 execFile/spawn——
 * Windows 上不再经 bash（System32\bash.exe 为 WSL launcher，无发行版时不可用，
 * 且 Linux 侧 PATH 也看不到 Windows 安装的 memsearch.exe）。
 */

/** 用户主目录（Windows Node 进程通常无 HOME，用 USERPROFILE 兜底）。 */
export function homeDir(): string {
  return process.env.HOME || process.env.USERPROFILE || ''
}

/** Python 解释器：Windows 用 python（python3 通常不存在），POSIX 用 python3。 */
export function pythonCmd(): string {
  return process.platform === 'win32' ? 'python' : 'python3'
}

/** shell 命令字符串 → argv（uvx fallback 形态含多个词，拼接时不含引号以便干净切分）。 */
export function memsearchArgv(cmd: string): string[] {
  return cmd.split(/\s+/).filter(Boolean)
}

/** 试错跑一次 `cmd --version`（Windows 上 execFileSync 按 PATH+PATHEXT 解析 .exe）。 */
function tryVersion(argv: string[]): boolean {
  try {
    execFileSync(argv[0], [...argv.slice(1), '--version'], { timeout: 5000, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

let cachedMemsearchCmd: string | null = null

/**
 * 检测 memsearch CLI：uv tool bin 目录直查（官方安装方式，零开销）→ PATH 试错
 * → uvx fallback（tool 目录 → PATH）→ 裸命令兜底。结果进程内缓存。
 * PATH 试错（`--version`）会同步冷启动 Python（Windows 实测 ~1.2s），放在直查之后，
 * 避免插件 apply 时阻塞主进程。
 */
export function detectMemsearchCmd(): string {
  if (cachedMemsearchCmd !== null) return cachedMemsearchCmd
  // 1. uv tool 默认 bin 目录直查（~/.local/bin，Windows 为 %USERPROFILE%\.local\bin）：
  //    存在即用（uv tool install 为官方推荐安装方式），不跑 --version 验证。
  const uvBin = join(homeDir(), '.local', 'bin')
  const exe = process.platform === 'win32' ? '.exe' : ''
  const uvMemsearch = join(uvBin, `memsearch${exe}`)
  if (existsSync(uvMemsearch)) {
    cachedMemsearchCmd = uvMemsearch
    return cachedMemsearchCmd
  }
  // 2. PATH 二进制
  if (tryVersion(['memsearch'])) {
    cachedMemsearchCmd = 'memsearch'
    return cachedMemsearchCmd
  }
  // 3. uvx fallback（tool 目录 → PATH）
  const uvx = join(uvBin, `uvx${exe}`)
  if (existsSync(uvx)) {
    cachedMemsearchCmd = `${uvx} --from memsearch[onnx] memsearch`
    return cachedMemsearchCmd
  }
  if (tryVersion(['uvx', '--from', 'memsearch[onnx]', 'memsearch'])) {
    cachedMemsearchCmd = 'uvx --from memsearch[onnx] memsearch'
    return cachedMemsearchCmd
  }
  cachedMemsearchCmd = 'memsearch'
  return cachedMemsearchCmd
}

export interface MemsearchRunOpts {
  cwd?: string
  timeoutMs?: number
  maxBuffer?: number
  detached?: boolean
  stdio?: StdioOptions
  env?: NodeJS.ProcessEnv
}

/** sync 执行（探测 / config get）；失败返回 ok:false，不抛。 */
export function runMemsearchSync(
  cmd: string,
  args: string[],
  opts: MemsearchRunOpts = {},
): { ok: boolean; stdout: string } {
  const argv = memsearchArgv(cmd)
  try {
    const stdout = execFileSync(argv[0], [...argv.slice(1), ...args], {
      encoding: 'utf-8',
      cwd: opts.cwd,
      timeout: opts.timeoutMs ?? 5000,
      stdio: opts.stdio ?? ['ignore', 'pipe', 'ignore'],
      env: opts.env,
    })
    return { ok: true, stdout }
  } catch {
    return { ok: false, stdout: '' }
  }
}

/** async 执行（搜索）；回调 (error, stdout)。 */
export function runMemsearch(
  cmd: string,
  args: string[],
  opts: MemsearchRunOpts,
  cb: (error: Error | null, stdout: string) => void,
): ReturnType<typeof execFile> {
  const argv = memsearchArgv(cmd)
  return execFile(
    argv[0],
    [...argv.slice(1), ...args],
    {
      cwd: opts.cwd,
      timeout: opts.timeoutMs,
      maxBuffer: opts.maxBuffer,
      detached: opts.detached,
      stdio: opts.stdio,
      env: opts.env,
    } as ExecFileOptions,
    (error, stdout) => cb(error, String(stdout)),
  )
}

/** detached + unref 后台执行（index / skills install / maintenance）。 */
export function spawnMemsearchDetached(
  cmd: string,
  args: string[],
  opts: MemsearchRunOpts,
  cb?: (error: Error | null) => void,
): ReturnType<typeof execFile> {
  const child = runMemsearch(
    cmd,
    args,
    {
      ...opts,
      detached: true,
      stdio: 'ignore',
    },
    (error) => cb?.(error),
  )
  child.unref()
  return child
}
