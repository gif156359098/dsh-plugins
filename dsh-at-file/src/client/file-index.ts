// src/client/file-index.ts
export interface FileIndexEntry {
  rel: string;
  name: string;
}

export type FileIndexStatus = 'idle' | 'loading' | 'ready';

export interface FileIndex {
  readonly status: FileIndexStatus;
  /** 命中判据与搜索内核一致：rel/name 小写 includes；空 query 恒 true。 */
  hasMatch(query: string): boolean;
  merge(entries: readonly FileIndexEntry[]): void;
  prune(query: string): void;
  replace(entries: readonly FileIndexEntry[]): void;
  size(): number;
}

/** 每 (会话, cwd) 一个的内存索引；仅存小写 rel/name，查询小写 includes。 */
export function createFileIndex(): FileIndex {
  let status: FileIndexStatus = 'idle';
  let rels: string[] = [];
  let names: string[] = [];

  return {
    get status() { return status; },
    hasMatch(query) {
      if (query === '') return true;
      const q = query.toLowerCase();
      return rels.some((rel) => rel.includes(q)) || names.some((name) => name.includes(q));
    },
    merge(entries) {
      if (entries.length === 0) return;
      for (const e of entries) {
        rels.push(e.rel.toLowerCase());
        names.push(e.name.toLowerCase());
      }
      status = 'ready';
    },
    prune(query) {
      const q = query.toLowerCase();
      rels = rels.filter((rel) => !rel.includes(q));
      names = names.filter((name) => !name.includes(q));
    },
    replace(entries) {
      rels = entries.map((e) => e.rel.toLowerCase());
      names = entries.map((e) => e.name.toLowerCase());
      status = 'ready';
    },
    size() { return rels.length; },
  };
}
