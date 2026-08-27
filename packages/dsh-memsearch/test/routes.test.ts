import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listSkillCandidates, resolveProjectDir, safeJoinWithin } from '../src/routes.js'

const tmpDirs: string[] = []
function makeTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memsearch-routes-'))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('safeJoinWithin', () => {
  it('正常相对路径解析在 root 内', () => {
    const root = 'C:/proj/.memsearch'
    // 期望值用 join 计算以兼容 Windows 分隔符（POSIX 上仍为 'C:/proj/.memsearch/memory/2026-08-01.md'）
    expect(safeJoinWithin(root, 'memory/2026-08-01.md')).toBe(join(root, 'memory/2026-08-01.md'))
  })
  it('穿越路径被拒绝', () => {
    const root = 'C:/proj/.memsearch'
    expect(safeJoinWithin(root, '../secret.txt')).toBeNull()
    expect(safeJoinWithin(root, 'a/../../secret.txt')).toBeNull()
  })
})

describe('resolveProjectDir', () => {
  const agentWithCwd = (cwd: string): unknown => ({
    get: () => ({ session: { header: { cwd } } }),
  })
  it('显式 dir 参数优先于会话 cwd', () => {
    expect(resolveProjectDir(agentWithCwd('C:/session') as never, 's1', 'C:/explicit')).toBe(
      'C:/explicit',
    )
  })
  it('无 dir 参数时回退会话 cwd', () => {
    expect(resolveProjectDir(agentWithCwd('C:/session') as never, 's1', '')).toBe('C:/session')
  })
  it('会话不可用时回退进程 cwd', () => {
    expect(resolveProjectDir(undefined, 's1', '')).toBe(process.cwd())
  })
})

describe('listSkillCandidates', () => {
  it('candidate 优先于 installed，同状态按名称排序；坏 meta 跳过', () => {
    const root = makeTmp()
    const dir = join(root, 'skill-candidates')
    mkdirSync(join(dir, 'zeta'), { recursive: true })
    writeFileSync(
      join(dir, 'zeta', 'meta.json'),
      JSON.stringify({ name: 'zeta', status: 'candidate', occurrences: 1 }),
    )
    mkdirSync(join(dir, 'alpha'), { recursive: true })
    writeFileSync(
      join(dir, 'alpha', 'meta.json'),
      JSON.stringify({ name: 'alpha', status: 'installed', installed_paths: ['/x'] }),
    )
    mkdirSync(join(dir, 'broken'), { recursive: true })
    writeFileSync(join(dir, 'broken', 'meta.json'), 'not json')
    const list = listSkillCandidates(root)
    expect(list.map((c) => c.name)).toEqual(['zeta', 'alpha'])
    expect(list[1].installedPaths).toEqual(['/x'])
  })
})
