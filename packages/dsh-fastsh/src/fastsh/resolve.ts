import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { ToolError, errorMessage } from '../types.js'

export const MIN_FASTSH_VERSION = '2.0.1'

/** 解析 fastsh.exe：显式配置 → DSH_FASTSH_PATH → PATH → %LOCALAPPDATA%\\fastsh\\fastsh.exe。 */
export function resolveFastshExecutable(
  configured: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const candidates: string[] = []
  const push = (value: string | undefined): void => {
    if (value !== undefined && value.trim() !== '') candidates.push(value.trim())
  }
  push(configured)
  push(env.DSH_FASTSH_PATH)
  const pathVar = env.PATH ?? env.Path ?? ''
  for (const dir of pathVar.split(path.delimiter)) {
    const trimmed = dir.trim().replace(/^"|"$/g, '')
    if (trimmed === '') continue
    candidates.push(path.join(trimmed, 'fastsh.exe'))
    candidates.push(path.join(trimmed, 'fastsh'))
  }
  const localAppData = env.LOCALAPPDATA
  if (localAppData !== undefined && localAppData !== '') {
    candidates.push(path.join(localAppData, 'fastsh', 'fastsh.exe'))
  }
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) return path.resolve(candidate)
    } catch {
      // 跳过不可访问的候选
    }
  }
  return undefined
}

export function parseFastshVersion(output: string): [number, number, number] | undefined {
  const match = /fastsh\s+v?(\d+)\.(\d+)\.(\d+)/i.exec(output)
  if (match === null) return undefined
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** 校验 FastSH 版本满足 >= 2.0.1 < 3.0.0。 */
export function checkFastshVersion(output: string): { ok: true } | { ok: false; message: string } {
  const version = parseFastshVersion(output)
  if (version === undefined) {
    return {
      ok: false,
      message: `unrecognized fastsh version output: ${output.trim().slice(0, 120)}`,
    }
  }
  const [major, minor, patch] = version
  const supported = major === 2 && (minor > 0 || patch >= 1)
  if (!supported) {
    return {
      ok: false,
      message: `fastsh ${major}.${minor}.${patch} is not supported; require >= ${MIN_FASTSH_VERSION} < 3.0.0`,
    }
  }
  return { ok: true }
}

export function probeFastshVersion(exePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      exePath,
      ['--version'],
      { timeout: 5000, windowsHide: true },
      (error, stdout, stderr) => {
        if (error !== null) {
          reject(
            new ToolError(
              'E_WORKER_UNAVAILABLE',
              `failed to run fastsh --version: ${errorMessage(error)}`,
              {
                retryable: true,
              },
            ),
          )
          return
        }
        resolve(String(stdout) || String(stderr))
      },
    )
  })
}
