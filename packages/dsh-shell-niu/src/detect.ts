import { statSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { niuNotFoundMessage } from './diagnostics.js'

export type NiuSource = 'config' | 'path' | 'common'

export interface DetectedNiu {
  /** 已确认存在的 niu 可执行文件绝对路径。 */
  path: string
  /** 命中来源，用于日志/测试。 */
  source: NiuSource
  /** 需要加入子进程 PATH 的伴随目录（含可执行文件所在目录）。 */
  companionDirs: string[]
}

export interface DetectNiuOptions {
  niuPath?: string
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  cwd?: string
  isFile?: (path: string) => boolean
  isDir?: (path: string) => boolean
}

export class NiuNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NiuNotFoundError'
  }
}

function pathApi(platform: NodeJS.Platform) {
  return platform === 'win32' ? win32 : posix
}

function defaultIsFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function defaultIsDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** 大小写不敏感读取环境变量（Windows 的 PATH 常以 Path 出现）。 */
export function readEnvValue(env: NodeJS.ProcessEnv | undefined, name: string): string | undefined {
  if (env === undefined) return undefined
  const key = Object.keys(env).find((entry) => entry.toUpperCase() === name.toUpperCase())
  return key === undefined ? undefined : env[key]
}

function pathDelimiter(platform: NodeJS.Platform): string {
  return platform === 'win32' ? ';' : ':'
}

/** 按平台分隔符拆分 PATH，Windows 下去掉常见的包裹双引号。 */
export function splitPathList(value: string, platform: NodeJS.Platform): string[] {
  if (value.length === 0) return []
  const entries: string[] = []
  for (const raw of value.split(pathDelimiter(platform))) {
    let entry = raw.trim()
    if (platform === 'win32' && entry.length >= 2 && entry.startsWith('"') && entry.endsWith('"')) {
      entry = entry.slice(1, -1)
    }
    if (entry.length > 0) entries.push(entry)
  }
  return entries
}

function hasPathSeparator(value: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' ? /[\\/]/.test(value) : value.includes('/')
}

function expandHome(value: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  if (value !== '~' && !value.startsWith('~/') && !value.startsWith('~\\')) return value
  const home = readEnvValue(env, platform === 'win32' ? 'USERPROFILE' : 'HOME')
  if (home === undefined || home.length === 0) return value
  const rest = value === '~' ? '' : value.slice(2)
  return rest.length === 0 ? home : pathApi(platform).join(home, rest)
}

function normalizeKey(path: string, platform: NodeJS.Platform): string {
  let key = platform === 'win32' ? path.replace(/\//g, '\\').toLowerCase() : path
  if (key.length > 1) key = key.replace(/[\\/]+$/, '')
  return key
}

function addUnique(
  list: string[],
  seen: Set<string>,
  value: string,
  platform: NodeJS.Platform,
): void {
  const key = normalizeKey(value, platform)
  if (key.length === 0 || seen.has(key)) return
  seen.add(key)
  list.push(value)
}

/**
 * 计算 Niubash 运行所需的伴随 PATH 目录：可执行文件目录、WinuxCmd 的 bin 目录与 niu-git 目录。
 * 只收录实际存在的目录；可执行文件目录本身总是收录。
 */
export function companionDirsFor(
  executable: string,
  platform: NodeJS.Platform = process.platform,
  isDir: (path: string) => boolean = defaultIsDir,
): string[] {
  const api = pathApi(platform)
  const dirs: string[] = []
  const seen = new Set<string>()
  const dir = api.dirname(executable)
  addUnique(dirs, seen, dir, platform)
  const addIfDir = (candidate: string): void => {
    if (isDir(candidate)) addUnique(dirs, seen, candidate, platform)
  }
  for (const rel of [
    ['winuxcmd', 'bin'],
    ['winuxcmd', 'usr', 'bin'],
    ['winuxcmd', 'usr', 'local', 'bin'],
    ['niu-git', 'bin'],
  ]) {
    addIfDir(api.join(dir, ...rel))
  }
  // 安装形态也可能是 <app>/bin/niu.exe，伴随目录位于 <app>/winuxcmd/bin。
  const parent = api.dirname(dir)
  if (parent !== dir) {
    addIfDir(api.join(parent, 'winuxcmd', 'bin'))
    addIfDir(api.join(parent, 'niu-git', 'bin'))
  }
  return dirs
}

/**
 * 解析 niu 可执行文件。优先级：显式 niuPath > PATH > 常见安装路径。
 * 不下载、不安装任何软件。
 */
export function detectNiu(options: DetectNiuOptions = {}): DetectedNiu {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const cwd = options.cwd ?? process.cwd()
  const isFile = options.isFile ?? defaultIsFile
  const isDir = options.isDir ?? defaultIsDir
  const api = pathApi(platform)
  const searched: string[] = []
  const seenSearched = new Set<string>()
  const record = (candidate: string): string => {
    const key = normalizeKey(candidate, platform)
    if (!seenSearched.has(key)) {
      seenSearched.add(key)
      searched.push(candidate)
    }
    return candidate
  }
  const found = (path: string, source: NiuSource): DetectedNiu => ({
    path,
    source,
    companionDirs: companionDirsFor(path, platform, isDir),
  })
  const configured = options.niuPath?.trim() ?? ''
  if (configured.length > 0) {
    const expanded = expandHome(configured, env, platform)
    if (api.isAbsolute(expanded) || hasPathSeparator(expanded, platform)) {
      const candidate = api.isAbsolute(expanded) ? expanded : api.resolve(cwd, expanded)
      record(candidate)
      if (isFile(candidate)) return found(candidate, 'config')
      throw new NiuNotFoundError(niuNotFoundMessage(searched, configured))
    }
    // 仅给文件名（如 niu.exe / niu）时按该名字在 PATH 中查找。
    const names =
      platform === 'win32' && !/\.exe$/i.test(expanded) ? [expanded, expanded + '.exe'] : [expanded]
    for (const dir of splitPathList(readEnvValue(env, 'PATH') ?? '', platform)) {
      for (const name of names) {
        const candidate = record(api.join(dir, name))
        if (isFile(candidate)) return found(candidate, 'config')
      }
    }
    throw new NiuNotFoundError(niuNotFoundMessage(searched, configured))
  }
  const names = platform === 'win32' ? ['niu.exe', 'niu'] : ['niu']
  for (const dir of splitPathList(readEnvValue(env, 'PATH') ?? '', platform)) {
    for (const name of names) {
      const candidate = record(api.join(dir, name))
      if (isFile(candidate)) return found(candidate, 'path')
    }
  }
  const common: string[] = []
  if (platform === 'win32') {
    const local = readEnvValue(env, 'LOCALAPPDATA')
    const programFiles = readEnvValue(env, 'ProgramFiles')
    const programFilesX86 = readEnvValue(env, 'ProgramFiles(x86)')
    const userProfile = readEnvValue(env, 'USERPROFILE')
    const scoop = readEnvValue(env, 'SCOOP')
    if (local) common.push(api.join(local, 'Programs', 'Niubash', 'niu.exe'))
    if (programFiles) common.push(api.join(programFiles, 'Niubash', 'niu.exe'))
    if (programFilesX86) common.push(api.join(programFilesX86, 'Niubash', 'niu.exe'))
    if (local) common.push(api.join(local, 'Microsoft', 'WinGet', 'Links', 'niu.exe'))
    if (userProfile) common.push(api.join(userProfile, 'scoop', 'shims', 'niu.exe'))
    if (scoop) common.push(api.join(scoop, 'shims', 'niu.exe'))
  } else {
    common.push('/usr/local/bin/niu', '/opt/homebrew/bin/niu', '/usr/bin/niu', '/opt/local/bin/niu')
    const home = readEnvValue(env, 'HOME')
    if (home) common.push(api.join(home, '.local', 'bin', 'niu'))
  }
  const seenCommon = new Set<string>()
  for (const candidate of common) {
    const key = normalizeKey(candidate, platform)
    if (seenCommon.has(key)) continue
    seenCommon.add(key)
    record(candidate)
    if (isFile(candidate)) return found(candidate, 'common')
  }
  throw new NiuNotFoundError(niuNotFoundMessage(searched))
}

export interface ChildPathOptions {
  executable: string
  companionDirs?: readonly string[]
  extraEntries?: readonly string[]
  basePath?: string
  platform?: NodeJS.Platform
}

/** 组装子进程 PATH：显式额外目录 > 可执行文件与伴随目录 > 调用方/系统 PATH。 */
export function buildChildPath(options: ChildPathOptions): string {
  const platform = options.platform ?? process.platform
  const api = pathApi(platform)
  const dirs: string[] = []
  const seen = new Set<string>()
  const add = (raw: string | undefined): void => {
    if (raw === undefined) return
    let entry = raw.trim()
    if (entry.length === 0) return
    if (platform === 'win32' && entry.length >= 2 && entry.startsWith('"') && entry.endsWith('"')) {
      entry = entry.slice(1, -1)
    }
    addUnique(dirs, seen, entry, platform)
  }
  for (const entry of options.extraEntries ?? []) add(entry)
  add(api.dirname(options.executable))
  for (const entry of options.companionDirs ?? []) add(entry)
  for (const entry of splitPathList(options.basePath ?? '', platform)) add(entry)
  return dirs.join(pathDelimiter(platform))
}

/** 把 PATH 写入显式子进程环境，保留已有的 PATH 键大小写并去掉重复的大小写变体。 */
export function withPath(
  env: NodeJS.ProcessEnv | undefined,
  pathValue: string,
  platform: NodeJS.Platform = process.platform,
  ambientEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(env ?? {})) {
    if (typeof value === 'string') next[key] = value
  }
  const existingKeys = Object.keys(next).filter((key) => key.toUpperCase() === 'PATH')
  const ambientKey = Object.keys(ambientEnv).find((key) => key.toUpperCase() === 'PATH')
  const key = existingKeys[0] ?? ambientKey ?? (platform === 'win32' ? 'Path' : 'PATH')
  for (const existing of existingKeys) delete next[existing]
  next[key] = pathValue
  return next
}
