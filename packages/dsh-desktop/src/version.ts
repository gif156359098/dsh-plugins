// DSH 安装版本解析：宿主插件运行在 dsh 进程内（典型入口：
//   node .../npm/node_modules/@deepseek-ai/dsh/lib/bin.js --profile web ...），
// 从进程 argv 定位 dsh 主包根 → 读其 package.json 的 name/version
// （与官方 readVersion() 同源：lib/bin.js 读 ../package.json）；
// import.meta.resolve 兜底（插件解析树恰好可达 @deepseek-ai/dsh 时）。
// 解析逻辑纯函数化 + 可注入 fs/argv，便于单测（version.test.ts）。

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** dsh 主包名（读取 package.json 时的校验基准）。 */
export const DSH_PACKAGE_NAME = '@deepseek-ai/dsh'

/**
 * 从进程 argv 的一个条目中识别 dsh 主包入口（返回包根目录，形如），
 *   C:/.../node_modules/@deepseek-ai/dsh/lib/bin.js  → 包根
 * 要求 '@deepseek-ai/dsh' 之后跟 lib/xxx.js（官方入口形态）或包根直接 .js；
 * 不命中返回 null（精确匹配主包名，防止 @deepseek-ai/dsh-* 子包误判）。
 */
export function dshRootFromEntry(entry: string): string | null {
  if (typeof entry !== 'string' || entry.length === 0) return null
  // 剥包裹引号（argv 已剥引号，防御 npx shim 等形态）
  const raw = entry.replace(/^"+|"+$/g, '')
  // Windows 用反斜杠分隔符：@deepseek-ai\dsh 无法匹配正斜杠 marker，先归一化（1:1 长度不变）
  const normalized = raw.toLowerCase().split('\\').join('/')
  const at = normalized.indexOf(DSH_PACKAGE_NAME)
  if (at < 0) return null
  const tail = normalized.slice(at + DSH_PACKAGE_NAME.length)
  if (!isDshEntryTail(tail)) return null
  return raw.slice(0, at + DSH_PACKAGE_NAME.length)
}

/** tail（主包名之后的剩余，已归一化为 / 分隔）是否为官方 dsh 入口形态。 */
function isDshEntryTail(tail: string): boolean {
  if (!tail.startsWith('/')) return false
  const rest = tail.slice(1)
  const hasSlash = rest.indexOf('/') >= 0
  if (!hasSlash) return rest.length > 3 && rest.endsWith('.js')
  // lib/xxx.js 形态：首段必须是 lib，且其后只有文件名
  if (!rest.startsWith('lib')) return false
  const file = rest.slice(4)
  return file.length > 5 && file.endsWith('.js') && file.indexOf('/') < 0
}

/** 解析依赖注入面（便于单测：默认真实读盘）。 */
export interface DshVersionHints {
  /** 进程 argv（通常传 process.argv）。 */
  argv: readonly string[]
  /** 解析 '@deepseek-ai/dsh/package.json' → 绝对文件路径；不可达返回 null。 */
  resolve?: (specifier: string) => string | null
  /** 读 dsh package.json → version 字符串；缺失/非 dsh 包/损坏返回 null。 */
  readManifest?: (file: string) => Promise<string | null>
}

/** 默认读盘实现：JSON.parse + name/version 校验（dsh 包双保险）。 */
export async function readDshVersionFromFile(file: string): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (typeof parsed !== 'object' || parsed === null) return null
    const p = parsed as { name?: unknown; version?: unknown }
    if (p.name !== DSH_PACKAGE_NAME) return null
    if (typeof p.version !== 'string' || p.version.length === 0) return null
    return p.version
  } catch {
    return null
  }
}

/**
 * 解析 DSH 安装版本（不含 'v' 前缀，如 '0.1.3-alpha.2'）；无法确定返回 null。
 * 候选顺序：① argv 入口（官方 bin.js 路径）→ 包根 package.json；
 * ② import.meta.resolve 兜底；任一命中即返回。
 */
export async function resolveDshVersion(hints: DshVersionHints): Promise<string | null> {
  const readManifest = hints.readManifest ?? readDshVersionFromFile
  for (const entry of hints.argv ?? []) {
    const root = dshRootFromEntry(entry)
    if (root === null) continue
    const v = await readManifest(join(root, 'package.json'))
    if (v !== null) return v
  }
  if (typeof hints.resolve === 'function') {
    const file = hints.resolve('@deepseek-ai/dsh/package.json')
    if (file !== null && file !== undefined) {
      const v = await readManifest(file)
      if (v !== null) return v
    }
  }
  return null
}
