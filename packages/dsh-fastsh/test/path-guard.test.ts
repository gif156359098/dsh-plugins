import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { guardCwd, guardPath, isInside } from '../src/path-guard.js'
import { ToolError } from '../src/types.js'
import { makeTempDir } from './helpers/mock-runtime.js'

function expectError(fn: () => unknown, code: string): void {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe(code)
    return
  }
  throw new Error(`expected ToolError ${code}`)
}

describe('guardPath', () => {
  const root = makeTempDir('dsh-fastsh-guard-')
  const outside = makeTempDir('dsh-fastsh-outside-')
  writeFileSync(path.join(root, 'a.txt'), 'a')
  writeFileSync(path.join(outside, 'b.txt'), 'b')
  const policy = { mode: 'workspace-write' as const, workspaceRoot: root }

  it('工作区内相对路径解析为绝对路径', () => {
    const guarded = guardPath('a.txt', root, policy, 'read')
    expect(guarded.absolute.toLowerCase()).toBe(path.join(root, 'a.txt').toLowerCase())
  })

  it('工作区外路径被拒绝', () => {
    expectError(
      () => guardPath(path.join(outside, 'b.txt'), root, policy, 'read'),
      'E_PATH_OUTSIDE_WORKSPACE',
    )
    expectError(() => guardPath('../x.txt', root, policy, 'write'), 'E_PATH_OUTSIDE_WORKSPACE')
  })

  it('read-only 模式拒绝写入', () => {
    const ro = { mode: 'read-only' as const, workspaceRoot: root }
    expectError(() => guardPath('a.txt', root, ro, 'write'), 'E_SANDBOX_READ_ONLY')
    expect(guardPath('a.txt', root, ro, 'read').absolute).toBeTruthy()
  })

  it('danger-full-access 允许工作区外路径', () => {
    const full = { mode: 'danger-full-access' as const, workspaceRoot: root }
    expect(guardPath(path.join(outside, 'b.txt'), root, full, 'write').absolute).toBe(
      path.join(outside, 'b.txt'),
    )
  })

  it('拒绝 UNC、保留名与尾部点空格', () => {
    expectError(
      () => guardPath('\\\\server\\share\\a.txt', root, policy, 'read'),
      'E_PATH_OUTSIDE_WORKSPACE',
    )
    if (process.platform === 'win32') {
      expectError(() => guardPath('CON.txt', root, policy, 'read'), 'E_INVALID_ARGS')
      expectError(() => guardPath('bad./a.txt', root, policy, 'read'), 'E_INVALID_ARGS')
      expectError(() => guardPath('bad /a.txt', root, policy, 'read'), 'E_INVALID_ARGS')
    }
  })

  it('additionalWritableRoots 允许额外可写根', () => {
    const extra = {
      mode: 'workspace-write' as const,
      workspaceRoot: root,
      additionalWritableRoots: [outside],
    }
    expect(guardPath(path.join(outside, 'c.txt'), root, extra, 'write').absolute).toBe(
      path.join(outside, 'c.txt'),
    )
  })

  it('符号链接逃逸被拒绝（平台支持时）', () => {
    const link = path.join(root, 'link-out')
    try {
      symlinkSync(outside, link, 'junction')
    } catch {
      return
    }
    expectError(() => guardPath('link-out/b.txt', root, policy, 'read'), 'E_SYMLINK_ESCAPE')
    expectError(() => guardPath('link-out/new.txt', root, policy, 'write'), 'E_SYMLINK_ESCAPE')
  })

  it('guardCwd 拒绝工作区外与不存在的目录', () => {
    mkdirSync(path.join(root, 'sub'), { recursive: true })
    expect(guardCwd('sub', root, policy).toLowerCase()).toBe(path.join(root, 'sub').toLowerCase())
    expectError(() => guardCwd('..', root, policy), 'E_PATH_OUTSIDE_WORKSPACE')
    expectError(() => guardCwd('missing', root, policy), 'E_NOT_FOUND')
    expectError(() => guardCwd('a.txt', root, policy), 'E_INVALID_ARGS')
  })

  it('isInside 边界', () => {
    expect(isInside(root, path.join(root, 'x', 'y'))).toBe(true)
    expect(isInside(root, root + '-other')).toBe(false)
    expect(isInside(root, outside)).toBe(false)
  })
})
