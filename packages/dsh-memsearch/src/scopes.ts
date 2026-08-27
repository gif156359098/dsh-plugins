import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 一个全局记忆 scope（来自 ~/.memsearch/config.toml 的 [[scopes]]，官方 multi-scope 机制）。 */
export interface GlobalScope {
  name: string
  /** paths 展开 ~ 后的绝对目录；只读 scope（无 paths）不含目录。 */
  paths: string[]
}

/** 全局配置文件路径（与 memsearch CLI 一致：~/.memsearch/config.toml）。 */
export function memsearchConfigPath(): string {
  return join(homedir(), '.memsearch', 'config.toml')
}

/** 提取 TOML 双引号字符串数组字面量（如 `paths = ["~/a", "b"]`）。 */
export function parseTomlStringArray(raw: string): string[] {
  const out: string[] = []
  const re = /"((?:[^"\\]|\\.)*)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    out.push(m[1].replace(/\\(["\\])/g, '$1'))
  }
  return out
}

/**
 * 解析全局 config.toml 的 [[scopes]] 段（容错：缺失/损坏返回空）。
 * 仅收集 name 与 paths（quota/uri/token 等与本插件无关，忽略）。
 */
export function readGlobalScopes(configPath = memsearchConfigPath()): GlobalScope[] {
  let text: string
  try {
    text = readFileSync(configPath, 'utf-8')
  } catch {
    return []
  }
  const scopes: GlobalScope[] = []
  let current: GlobalScope | null = null
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '[[scopes]]') {
      current = { name: '', paths: [] }
      scopes.push(current)
      continue
    }
    if (current === null) continue
    const nameMatch = /^name\s*=\s*"([^"]*)"/.exec(trimmed)
    if (nameMatch) {
      current.name = nameMatch[1]
      continue
    }
    if (!trimmed.startsWith('paths')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 0) continue
    let arrText = trimmed.slice(eq + 1).trim()
    // 多行数组：继续拼接后续行直到出现闭合括号
    if (arrText.startsWith('[') && !arrText.includes(']')) {
      for (let j = i + 1; j < lines.length; j++) {
        arrText += lines[j]
        if (lines[j].includes(']')) {
          i = j
          break
        }
      }
    }
    current.paths = parseTomlStringArray(arrText)
  }
  // 展开 ~；scope 无 paths（只读订阅）时保留名字但目录为空
  const home = homedir()
  for (const scope of scopes) {
    scope.paths = scope.paths
      .map((p) => (p === '~' || p.startsWith('~/') ? join(home, p.slice(1)) : p))
      .filter((p) => p.length > 0)
  }
  return scopes
}
