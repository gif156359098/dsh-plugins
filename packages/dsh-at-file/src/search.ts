// src/search.ts
import { opendir } from 'node:fs/promises'
import { join, posix, relative, resolve, sep, isAbsolute } from 'node:path'
import type { Dir, Dirent } from 'node:fs'

export interface FileEntry {
  rel: string
  name: string
  kind: 'file' | 'dir'
}

export const DEFAULT_EXCLUDE: readonly string[] = [
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.venv',
  '__pycache__',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  '.idea',
  '.vscode',
  'target',
  'bin',
  'obj',
  'vendor',
  '.DS_Store',
]

export function fullyQualified(path: string, platform: string = process.platform): boolean {
  if (platform === 'win32') {
    return isAbsolute(path) && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/]+[^\\/]+)/.test(path)
  }
  return path.startsWith('/')
}

function globToRegExp(pattern: string): RegExp | null {
  if (pattern.includes('/') || pattern.includes('\\')) return null
  let out = ''
  for (const ch of pattern) {
    if (ch === '*') out += '.*'
    else if (ch === '?') out += '.'
    else out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp('^' + out + '$', 'i')
}

export function segmentMatches(patterns: readonly string[], name: string): boolean {
  for (const pattern of patterns) {
    const re = globToRegExp(pattern)
    if (re !== null && re.test(name)) return true
  }
  return false
}

function rank(entry: FileEntry, query: string): number {
  const q = query.toLowerCase()
  const rel = entry.rel.toLowerCase()
  const name = entry.name.toLowerCase()
  if (name.startsWith(q)) return 0
  if (rel.startsWith(q)) return 1
  if (name.includes(q)) return 2
  return 3
}

export async function searchFiles(
  root: string,
  query: string,
  options: {
    exclude: readonly string[]
    includeDirs?: boolean
    maxEntries?: number
    maxResults?: number
  },
): Promise<FileEntry[]> {
  const rootAbs = resolve(root)
  const q = query.trim().toLowerCase()
  const entries: FileEntry[] = []
  let budget = options.maxEntries ?? 20000
  const maxResults = options.maxResults ?? 50
  const exclude = options.exclude
  const includeDirs = options.includeDirs ?? true

  async function walk(dir: string): Promise<void> {
    if (budget <= 0 || (q === '' && entries.length >= maxResults)) return
    let handle: Dir | undefined
    try {
      handle = await opendir(dir)
    } catch {
      return // 单目录失败降级为跳过
    }
    const dirents: Dirent[] = []
    try {
      for await (const dirent of handle) dirents.push(dirent)
    } catch {
      return
    } finally {
      await handle.close().catch(() => {})
    }
    dirents.sort((a, b) => {
      const ak = a.isDirectory() ? 0 : 1
      const bk = b.isDirectory() ? 0 : 1
      return ak - bk || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    })
    for (const dirent of dirents) {
      if (budget <= 0 || (q === '' && entries.length >= maxResults)) return
      budget -= 1
      const name = dirent.name
      if (name.startsWith('.')) continue
      if (dirent.isSymbolicLink()) continue // 不跟随符号链接（防环）
      const abs = join(dir, name)
      const rel = posix.normalize(relative(rootAbs, abs).split(sep).join('/'))
      if (dirent.isDirectory()) {
        if (segmentMatches(exclude, name)) continue // 整棵剪枝
        if (includeDirs) {
          const entry: FileEntry = { rel, name, kind: 'dir' }
          if (q === '' || rel.toLowerCase().includes(q) || name.toLowerCase().includes(q)) {
            entries.push(entry)
          }
        }
        await walk(abs)
        continue
      }
      if (segmentMatches(exclude, name)) continue
      const entry: FileEntry = { rel, name, kind: 'file' }
      if (q === '' || rel.toLowerCase().includes(q) || name.toLowerCase().includes(q)) {
        entries.push(entry)
      }
    }
  }

  await walk(rootAbs)
  if (q === '') return entries
  return entries
    .sort(
      (a, b) =>
        rank(a, q) - rank(b, q) ||
        (a.kind === b.kind ? a.rel.localeCompare(b.rel) : a.kind === 'dir' ? -1 : 1),
    )
    .slice(0, maxResults)
}
