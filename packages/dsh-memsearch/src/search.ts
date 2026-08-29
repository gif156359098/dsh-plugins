import { createHash } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { runMemsearch, runMemsearchSync, spawnMemsearchDetached } from './cli.js'
import {
  DAILY_FILE_RE,
  INJECT_MIN_SCORE,
  INJECT_SNIPPET_CHARS,
  MEMSEARCH_MARKER,
  SEARCH_TOP_K,
  SEARCH_TIMEOUT_MS,
} from './model.js'

/** `--milvus-uri <uri>` 参数段；uri 为空时返回空数组（memsearch 用自己的配置）。 */
function milvusUriArgs(milvusUri: string): string[] {
  return milvusUri ? ['--milvus-uri', milvusUri] : []
}

/**
 * 派生项目专属 collection 名（`ms_<sanitized>_<hash>`）。
 * 与 scripts/derive-collection.sh 同算法（Node 原生实现，无 bash/脚本依赖）：
 * 绝对路径 basename 小写化 + 非字母数字转下划线 + 折叠 + 去首尾 + 截 40 位，
 * sha256(绝对路径) 前 8 位。realpath -m 为纯词法规范化，与 path.resolve 等价。
 */
export function deriveCollection(projectDir: string, override?: string): string | undefined {
  if (override) return override
  try {
    const abs = resolve(projectDir)
    const sanitized = basename(abs)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40)
    const hash = createHash('sha256').update(abs).digest('hex').slice(0, 8)
    return `ms_${sanitized}_${hash}`
  } catch {
    return undefined
  }
}

/**
 * 读取 memsearch config 的 dotted key（如 `plugins.dsh.summarize.provider`）。
 * 失败返回 `{ ok: false }`，与「成功读到空值」区分。
 */
export function readMemsearchConfigValue(
  memsearchCmd: string,
  key: string,
): { ok: boolean; value: string | null } {
  const result = runMemsearchSync(memsearchCmd, ['config', 'get', key])
  if (!result.ok) return { ok: false, value: null }
  const value = result.stdout.trim()
  return { ok: true, value: value || null }
}

/** 一次有界 memsearch 搜索；失败返回 null（调用方视为无相关记忆）。 */
export interface SearchChunk {
  content: string
  source?: string
  score?: number
  chunkHash?: string
}

/**
 * 注入块内容过滤：低分剔除、chunk_hash/内容去重，并限制在 SEARCH_TOP_K 内。
 * 旧版 CLI 无 score/chunk_hash 字段时退化为「空白内容剔除」。
 */
export function filterChunks(chunks: SearchChunk[]): SearchChunk[] {
  const seen = new Set<string>()
  const filtered: SearchChunk[] = []
  for (const chunk of chunks) {
    const content = (chunk.content || '').trim()
    if (!content) continue
    if (typeof chunk.score === 'number' && chunk.score < INJECT_MIN_SCORE) continue
    const key =
      chunk.chunkHash || createHash('sha256').update(content.replace(/\s+/g, ' ')).digest('hex')
    if (seen.has(key)) continue
    seen.add(key)
    filtered.push(chunk)
    if (filtered.length >= SEARCH_TOP_K) break
  }
  return filtered
}

/** 记忆目录里当日 markdown 文件的最新 mtime；无文件/不可读返回 null。 */
export function latestMemoryFileMtime(memoryDir: string): number | null {
  try {
    let latest: number | null = null
    for (const file of readdirSync(memoryDir)) {
      if (!DAILY_FILE_RE.test(file)) continue
      const mtime = statSync(join(memoryDir, file)).mtimeMs
      if (latest === null || mtime > latest) latest = mtime
    }
    return latest
  } catch {
    return null
  }
}

export function runSearch(opts: {
  memsearchCmd: string
  query: string
  collection: string
  projectDir: string
  milvusUri: string
  timeoutMs?: number
}): Promise<SearchChunk[] | null> {
  return new Promise((resolvePromise) => {
    const args = [
      'search',
      opts.query,
      '--top-k',
      String(SEARCH_TOP_K),
      '--json-output',
      ...milvusUriArgs(opts.milvusUri),
      '--collection',
      opts.collection,
    ]
    runMemsearch(
      opts.memsearchCmd,
      args,
      {
        cwd: opts.projectDir,
        timeoutMs: opts.timeoutMs ?? SEARCH_TIMEOUT_MS,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout) => {
        if (error) return resolvePromise(null)
        try {
          const raw = JSON.parse(stdout) as
            | {
                content?: unknown
                source?: unknown
                scope?: unknown
                score?: unknown
                chunk_hash?: unknown
              }[]
            | null
          if (!Array.isArray(raw)) return resolvePromise(null)
          // 归一化 source 标记：multi-scope CLI（PR #525 起）输出 scope 字段（如 project/personal），
          // 旧版本只有 source（文件路径）；两者都映射到 SearchChunk.source 供注入块展示。
          const chunks = raw
            .map((c) => ({
              content: typeof c.content === 'string' ? c.content : '',
              source:
                (typeof c.scope === 'string' && c.scope) ||
                (typeof c.source === 'string' ? c.source : ''),
              score: typeof c.score === 'number' ? c.score : undefined,
              chunkHash:
                typeof c.chunk_hash === 'string' && c.chunk_hash ? c.chunk_hash : undefined,
            }))
            .filter((c) => c.content.length > 0)
          resolvePromise(filterChunks(chunks))
        } catch {
          resolvePromise(null)
        }
      },
    )
  })
}

/** Fire-and-forget `memsearch index` 刷新（detached + unref，索引可存活到进程退出后）。 */
export function indexMemory(opts: {
  pluginDir: string
  memsearchCmd: string
  memoryDir: string
  collection: string
  projectDir: string
  milvusUri: string
}): void {
  if (!existsSync(opts.memoryDir)) return
  spawnMemsearchDetached(
    opts.memsearchCmd,
    ['index', opts.memoryDir, ...milvusUriArgs(opts.milvusUri), '--collection', opts.collection],
    {
      cwd: opts.projectDir,
      timeoutMs: 120000,
      env: { ...process.env, MEMSEARCH_NO_WATCH: '1' },
    },
  )
}

/** 压缩为可注入的 memory block 文本。 */
export function renderMemoryBlock(chunks: SearchChunk[]): string {
  const lines = chunks.map((chunk, index) => {
    const source = chunk.source || 'memory'
    const snippet = (chunk.content || '').trim().replace(/\s+/g, ' ').slice(0, INJECT_SNIPPET_CHARS)
    return `${index + 1}. [${source}] ${snippet}`
  })
  return `${MEMSEARCH_MARKER}\n\nRelevant memories from past sessions:\n${lines.join('\n')}`
}

/** 项目记忆目录：MEMSEARCH_DIR env（显式 → 全局）优先，否则 <project>/.memsearch。 */
export function memsearchDirFor(projectDir: string): string {
  return process.env.MEMSEARCH_DIR || join(projectDir, '.memsearch')
}

/** 记忆目录里是否存在至少一个当日 markdown 文件。 */
export function hasMemoryFiles(memoryDir: string): boolean {
  try {
    return readdirSync(memoryDir).some((file) => /^\d{4}-\d{2}-\d{2}\.md$/.test(file))
  } catch {
    return false
  }
}
