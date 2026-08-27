import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PROJECTS_STORE_MAX,
  loadKnownProjects,
  persistKnownProjects,
  rememberProject,
} from '../src/projects.js'

const tmpDirs: string[] = []
function makeTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memsearch-projects-'))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('rememberProject', () => {
  it('新项目插到头部', () => {
    expect(rememberProject(['A', 'B'], 'C')).toEqual(['C', 'A', 'B'])
  })
  it('已存在项目移到头部（去重）', () => {
    expect(rememberProject(['A', 'B', 'C'], 'B')).toEqual(['B', 'A', 'C'])
  })
  it('超过上限时截断', () => {
    const many = Array.from({ length: PROJECTS_STORE_MAX }, (_, i) => `P${i}`)
    const next = rememberProject(many, 'NEW')
    expect(next[0]).toBe('NEW')
    expect(next.length).toBe(PROJECTS_STORE_MAX)
  })
})

describe('persist/loadKnownProjects', () => {
  it('持久化后读回一致', () => {
    const store = join(makeTmp(), 'dsh-projects.json')
    persistKnownProjects(['C:/proj/a', 'C:/proj/b'], store)
    expect(loadKnownProjects(store)).toEqual(['C:/proj/a', 'C:/proj/b'])
  })
  it('缺失/损坏时返回空数组', () => {
    const dir = makeTmp()
    expect(loadKnownProjects(join(dir, 'missing.json'))).toEqual([])
    const broken = join(dir, 'broken.json')
    writeFileSync(broken, '{not json', 'utf-8')
    expect(loadKnownProjects(broken)).toEqual([])
  })
  it('过滤非字符串条目', () => {
    const store = join(makeTmp(), 'dsh-projects.json')
    writeFileSync(store, JSON.stringify({ projects: ['ok', 42, null, ''] }), 'utf-8')
    expect(loadKnownProjects(store)).toEqual(['ok'])
  })
  it('持久化文件内容结构正确', () => {
    const store = join(makeTmp(), 'dsh-projects.json')
    persistKnownProjects(['C:/proj'], store)
    expect(JSON.parse(readFileSync(store, 'utf-8'))).toEqual({ projects: ['C:/proj'] })
  })
})
