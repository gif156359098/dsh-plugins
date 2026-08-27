// src/client/file-index.ts
export interface FileIndexEntry {
  rel: string
  name: string
}

export type FileIndexStatus = 'idle' | 'loading' | 'ready'

export interface FileIndex {
  readonly status: FileIndexStatus
  /** 命中判据与搜索内核一致：rel/name 小写 includes；空 query 恒 true。 */
  hasMatch(query: string): boolean
  /**
   * 段级判定（R3）：`seg` 是否作为路径前缀存在于索引中
   * （rel === seg 或 rel.startsWith(seg + '/')，小写比较）。真实相对路径
   * `a/b` 的首段必然是工作区存在的目录/文件；`@scope/pkg` 的 `scope` 不在
   * 工作区时返回 false。空段（query 以 / 开头）恒 false——rel 无前导 `/`。
   */
  hasPathPrefix(seg: string): boolean
  merge(entries: readonly FileIndexEntry[]): void
  prune(query: string): void
  replace(entries: readonly FileIndexEntry[]): void
  size(): number
}

/** 每 (会话, cwd) 一个的内存索引；仅存小写 rel/name，查询小写 includes。 */
export function createFileIndex(): FileIndex {
  let status: FileIndexStatus = 'idle'
  let rels: string[] = []
  let names: string[] = []

  return {
    get status() {
      return status
    },
    hasMatch(query) {
      if (query === '') return true
      const q = query.toLowerCase()
      return rels.some((rel) => rel.includes(q)) || names.some((name) => name.includes(q))
    },
    hasPathPrefix(seg) {
      if (seg === '') return false
      const s = seg.toLowerCase()
      return rels.some((rel) => rel === s || rel.startsWith(s + '/'))
    },
    merge(entries) {
      if (entries.length === 0) return
      for (const e of entries) {
        rels.push(e.rel.toLowerCase())
        names.push(e.name.toLowerCase())
      }
      status = 'ready'
    },
    prune(query) {
      const q = query.toLowerCase()
      rels = rels.filter((rel) => !rel.includes(q))
      names = names.filter((name) => !name.includes(q))
    },
    replace(entries) {
      rels = entries.map((e) => e.rel.toLowerCase())
      names = entries.map((e) => e.name.toLowerCase())
      status = 'ready'
    },
    size() {
      return rels.length
    },
  }
}
