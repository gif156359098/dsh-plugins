import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PACKAGE_NAME = '@sb156359098/dsh-fastsh'

/** 解析 DSH 数据根：$DSH_HOME 优先，否则 ~/.dsh（与官方 dsh-home-paths 一致）。 */
export function resolveDshHome(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.DSH_HOME?.trim()
  if (configured !== undefined && configured !== '') return resolve(configured)
  return join(os.homedir(), '.dsh')
}

/** 托管数据目录：$DSH_HOME/data/dsh-fastsh（丢失会失去已安装版本的数据归入 data）。 */
export function engineDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(resolveDshHome(env), 'data', 'dsh-fastsh')
}

/** 从当前模块向上查找本包根目录（src/engine 与打包后的 lib/ 深度不同，不能写死相对层级）。 */
export function findPackageRoot(startFile: string = fileURLToPath(import.meta.url)): string {
  let dir = dirname(startFile)
  for (let depth = 0; depth < 8; depth += 1) {
    const manifest = join(dir, 'package.json')
    try {
      if (existsSync(manifest)) {
        const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }
        if (parsed.name === PACKAGE_NAME) return dir
      }
    } catch {
      // 继续向上
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return dirname(dirname(startFile))
}

export interface BundledFastshInfo {
  version: string
  sha256: string
  size?: number
  source?: string
  exePath: string
}

export interface BundledVersionManifest {
  version?: unknown
  sha256?: unknown
  size?: unknown
  source?: unknown
}

/** 读取包内内置版本元数据；exe 或 VERSION.json 缺失时返回 undefined。 */
export function bundledFastshInfo(
  packageRoot: string = findPackageRoot(),
): BundledFastshInfo | undefined {
  const dir = join(packageRoot, 'vendor', 'fastsh', 'win32-x64')
  const exePath = join(dir, 'fastsh.exe')
  const manifestPath = join(dir, 'VERSION.json')
  if (!existsSync(exePath) || !existsSync(manifestPath)) return undefined
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as BundledVersionManifest
    if (typeof manifest.version !== 'string' || typeof manifest.sha256 !== 'string')
      return undefined
    return {
      version: manifest.version,
      sha256: manifest.sha256,
      exePath,
      ...(typeof manifest.size === 'number' ? { size: manifest.size } : {}),
      ...(typeof manifest.source === 'string' ? { source: manifest.source } : {}),
    }
  } catch {
    return undefined
  }
}
