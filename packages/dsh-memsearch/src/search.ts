import { execFile, execFileSync, type ExecFileOptions } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { INJECT_SNIPPET_CHARS, MEMSEARCH_MARKER, SEARCH_TOP_K, SEARCH_TIMEOUT_MS } from './model.js'

/** Shell-escape 一段字符串，供安全放入单引号内。 */
export function shellEscape(s: string): string {
  return String(s).replace(/'/g, "'\\''")
}

/** `--milvus-uri '<uri>'` CLI flag；uri 为空时返回空串（memsearch 用自己的配置）。 */
export function milvusUriFlag(milvusUri: string): string {
  return milvusUri ? `--milvus-uri '${shellEscape(milvusUri)}' ` : ''
}

/** 检测 memsearch CLI：PATH 二进制 → uvx fallback → 裸命令兜底。 */
export function detectMemsearchCmd(): string {
  const home = process.env.HOME || ''
  const onPath = (cmd: string): boolean => {
    try {
      execFileSync('bash', ['-c', `command -v ${cmd} >/dev/null 2>&1`], { stdio: 'pipe' })
      return true
    } catch {
      return false
    }
  }
  if (onPath('memsearch')) return 'memsearch'
  const uvxPath = join(home, '.local', 'bin', 'uvx')
  const uvxBin = existsSync(uvxPath) ? uvxPath : onPath('uvx') ? 'uvx' : ''
  if (uvxBin) return `${uvxBin} --from 'memsearch[onnx]' memsearch`
  return 'memsearch'
}

/** 经共享脚本派生项目专属 collection 名（`ms_<sanitized>_<hash>`）。 */
export function deriveCollection(
  pluginDir: string,
  projectDir: string,
  override?: string,
): string | undefined {
  if (override) return override
  const script = join(pluginDir, 'scripts', 'derive-collection.sh')
  try {
    const result = execFileSync('bash', [script, projectDir], {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return result.trim() || undefined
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
  try {
    const result = execFileSync('bash', ['-c', `${memsearchCmd} config get '${key}'`], {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return { ok: true, value: result.trim() || null }
  } catch {
    return { ok: false, value: null }
  }
}

/** 一次有界 memsearch 搜索；失败返回 null（调用方视为无相关记忆）。 */
export interface SearchChunk {
  content: string
  source?: string
}

export function runSearch(opts: {
  memsearchCmd: string
  query: string
  collection: string
  projectDir: string
  milvusUri: string
  timeoutMs?: number
}): Promise<SearchChunk[] | null> {
  return new Promise((resolve) => {
    const command =
      `${opts.memsearchCmd} search '${shellEscape(opts.query)}' ` +
      `--top-k ${SEARCH_TOP_K} --json-output ` +
      `${milvusUriFlag(opts.milvusUri)}` +
      `--collection '${shellEscape(opts.collection)}'`
    execFile(
      'bash',
      ['-c', command],
      {
        cwd: opts.projectDir,
        timeout: opts.timeoutMs ?? SEARCH_TIMEOUT_MS,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout) => {
        if (error) return resolve(null)
        try {
          const chunks = JSON.parse(stdout) as
            { content?: unknown; source?: unknown; scope?: unknown }[] | null
          if (!Array.isArray(chunks)) return resolve(null)
          // 归一化 source 标记：multi-scope CLI（PR #525 起）输出 scope 字段（如 project/personal），
          // 旧版本只有 source（文件路径）；两者都映射到 SearchChunk.source 供注入块展示。
          resolve(
            chunks
              .map((c) => ({
                content: typeof c.content === 'string' ? c.content : '',
                source:
                  (typeof c.scope === 'string' && c.scope) ||
                  (typeof c.source === 'string' ? c.source : ''),
              }))
              .filter((c) => c.content.length > 0),
          )
        } catch {
          resolve(null)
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
  const command =
    `${opts.memsearchCmd} index '${shellEscape(opts.memoryDir)}' ` +
    `${milvusUriFlag(opts.milvusUri)}` +
    `--collection '${shellEscape(opts.collection)}'`
  const child = execFile(
    'bash',
    ['-c', command],
    {
      cwd: opts.projectDir,
      timeout: 120000,
      maxBuffer: 4 * 1024 * 1024,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, MEMSEARCH_NO_WATCH: '1' },
      // detached 运行时经 execFile → spawn 透传生效，但不在 ExecFileOptions 类型中，故显式断言
    } as ExecFileOptions,
    () => {
      /* 后台索引失败静默（indexMemory 无 ctx 可用，失败由 memsearch 自身日志呈现） */
    },
  )
  child.unref()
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
