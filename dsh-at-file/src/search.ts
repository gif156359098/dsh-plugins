// src/search.ts
import { opendir, stat } from 'node:fs/promises'
import { join, posix, relative, resolve, sep, isAbsolute } from 'node:path'

export interface FileEntry {
  rel: string;
  name: string;
}

export const DEFAULT_EXCLUDE: readonly string[] = [
  'node_modules', '.git', 'dist', 'build', 'out', '.venv', '__pycache__', 'coverage',
  '.next', '.nuxt', '.cache', '.idea', '.vscode', 'target', 'bin', 'obj', 'vendor', '.DS_Store',
];

export function fullyQualified(path: string, platform: string = process.platform): boolean {
  if (platform === "win32") {
    return isAbsolute(path) && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/]+[^\\/]+)/.test(path);
  }
  return path.startsWith("/");
}

function globToRegExp(pattern: string): RegExp | null {
  if (pattern.includes("/") || pattern.includes("\\")) return null;
  let out = "";
  for (const ch of pattern) {
    if (ch === "*") out += ".*";
    else if (ch === "?") out += ".";
    else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + out + "$", "i");
}

export function segmentMatches(patterns: readonly string[], name: string): boolean {
  for (const pattern of patterns) {
    const re = globToRegExp(pattern);
    if (re !== null && re.test(name)) return true;
  }
  return false;
}

function rank(entry: FileEntry, query: string): number {
  const q = query.toLowerCase();
  const rel = entry.rel.toLowerCase();
  const name = entry.name.toLowerCase();
  if (name.startsWith(q)) return 0;
  if (rel.startsWith(q)) return 1;
  if (name.includes(q)) return 2;
  return 3;
}

export async function searchFiles(
  root: string,
  query: string,
  options: { exclude: readonly string[]; maxEntries?: number; maxResults?: number },
): Promise<FileEntry[]> {
  const rootAbs = resolve(root);
  const q = query.trim();
  const entries: FileEntry[] = [];
  let budget = options.maxEntries ?? 20000;
  const maxResults = options.maxResults ?? 50;
  const exclude = options.exclude;

  async function walk(dir: string): Promise<void> {
    if (budget <= 0 || (q === "" && entries.length >= maxResults)) return;
    let handle;
    try {
      handle = await opendir(dir);
    } catch {
      return; // 单目录失败降级为跳过
    }
    const names: string[] = [];
    try {
      for await (const dirent of handle) names.push(dirent.name);
    } catch {
      return;
    } finally {
      await handle.close().catch(() => {});
    }
    names.sort();
    for (const name of names) {
      if (budget <= 0 || (q === "" && entries.length >= maxResults)) return;
      budget -= 1;
      if (name.startsWith(".")) continue;
      const abs = join(dir, name);
      const rel = posix.normalize(relative(rootAbs, abs).split(sep).join("/"));
      let isDir = false;
      let isSymlink = false;
      try {
        const st = await stat(abs);
        isDir = st.isDirectory();
        isSymlink = st.isSymbolicLink();
      } catch {
        continue;
      }
      if (isSymlink) continue; // 不跟随符号链接（防环）
      if (isDir) {
        if (segmentMatches(exclude, name)) continue; // 整棵剪枝
        await walk(abs);
        continue;
      }
      if (segmentMatches(exclude, name)) continue;
      const entry: FileEntry = { rel, name };
      if (q === "" || rel.toLowerCase().includes(q) || name.toLowerCase().includes(q)) {
        entries.push(entry);
      }
    }
  }

  await walk(rootAbs);
  if (q === "") return entries;
  return entries
    .sort((a, b) => rank(a, q) - rank(b, q) || a.rel.localeCompare(b.rel))
    .slice(0, maxResults);
}
