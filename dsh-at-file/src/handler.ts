import { fullyQualified } from './search.js'

export interface AtFileConfig {
  enabled: boolean
  includeDirs: boolean
  exclude: string[]
}

export interface FileEntryLike {
  rel: string
  name: string
  kind: 'file' | 'dir'
}
export interface SearchDeps {
  getConfig(): AtFileConfig
  search(
    root: string,
    query: string,
    options: { exclude: string[]; includeDirs: boolean; maxResults: number; maxEntries?: number },
  ): Promise<FileEntryLike[]>
}

interface ReqLike {
  method?: string
  url?: string
}
interface ResLike {
  writeHead(status: number, headers?: Record<string, string>): unknown
  end(body?: string): unknown
}

const LIMIT_DEFAULT = 50
const LIMIT_MAX = 100
/** 索引模式：全量条目上限与遍历预算（spec §3.2）。 */
export const INDEX_CAP = 50000
export const INDEX_BUDGET = 200000

export function createSearchHandler(deps: SearchDeps) {
  return async (req: ReqLike, res: ResLike): Promise<void> => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405)
      res.end()
      return
    }
    const url = new URL(req.url ?? '/', 'http://localhost')
    const cwd = url.searchParams.get('cwd')
    if (cwd === null || !fullyQualified(cwd)) {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({ error: { code: 'bad-cwd', message: 'cwd must be an absolute path' } }),
      )
      return
    }
    let limit = LIMIT_DEFAULT
    const limitParam = url.searchParams.get('limit')
    if (limitParam !== null) {
      const n = Number(limitParam)
      if (Number.isFinite(n) && n > 0) limit = Math.min(Math.floor(n), LIMIT_MAX)
    }
    const indexMode = url.searchParams.get('index') === '1'
    const config = deps.getConfig()
    if (!config.enabled) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(indexMode ? { entries: [], truncated: false } : { items: [] }))
      return
    }
    if (indexMode) {
      try {
        const entries = await deps.search(cwd, '', {
          exclude: config.exclude,
          includeDirs: config.includeDirs,
          maxResults: INDEX_CAP,
          maxEntries: INDEX_BUDGET,
        })
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ entries, truncated: entries.length >= INDEX_CAP }))
      } catch (error) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            error: {
              code: 'search-failed',
              message: error instanceof Error ? error.message : String(error),
            },
          }),
        )
      }
      return
    }
    const q = url.searchParams.get('q') ?? ''
    try {
      const items = await deps.search(cwd, q, {
        exclude: config.exclude,
        includeDirs: config.includeDirs,
        maxResults: limit,
      })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ items }))
    } catch (error) {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            code: 'search-failed',
            message: error instanceof Error ? error.message : String(error),
          },
        }),
      )
    }
  }
}
