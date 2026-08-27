import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** 最近项目存储的最大条数。 */
export const PROJECTS_STORE_MAX = 20

/** 全局项目记录文件（与 memsearch CLI 全局配置同目录：~/.memsearch/）。 */
export function projectsStorePath(): string {
  return join(homedir(), '.memsearch', 'dsh-projects.json')
}

/** 读取最近项目列表（缺失/损坏返回空数组）。 */
export function loadKnownProjects(storePath = projectsStorePath()): string[] {
  try {
    const raw = JSON.parse(readFileSync(storePath, 'utf-8')) as { projects?: unknown }
    if (Array.isArray(raw.projects)) {
      return raw.projects.filter((p): p is string => typeof p === 'string' && p.length > 0)
    }
  } catch {
    /* 存储缺失或损坏 → 空列表 */
  }
  return []
}

/** 纯函数：把项目移到列表头部（去重 + 截断到上限）。 */
export function rememberProject(projects: string[], projectDir: string): string[] {
  const next = projects.filter((p) => p !== projectDir)
  next.unshift(projectDir)
  if (next.length > PROJECTS_STORE_MAX) next.length = PROJECTS_STORE_MAX
  return next
}

/** 持久化最近项目列表（失败静默，不影响捕获流程）。 */
export function persistKnownProjects(projects: string[], storePath = projectsStorePath()): void {
  try {
    mkdirSync(dirname(storePath), { recursive: true })
    writeFileSync(storePath, JSON.stringify({ projects }), 'utf-8')
  } catch {
    /* 持久化失败不致命 */
  }
}
