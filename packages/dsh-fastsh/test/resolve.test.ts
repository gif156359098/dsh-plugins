// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MIN_FASTSH_VERSION,
  checkFastshVersion,
  parseFastshVersion,
  resolveFastshExecutable,
} from '../src/fastsh/resolve.js'

function tempDir(prefix: string): string {
  return mkdtempSync(path.join(os.tmpdir(), prefix))
}

function touch(file: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, 'stub')
}

describe('resolveFastshExecutable', () => {
  it('优先显式配置，其次 DSH_FASTSH_PATH、PATH、LOCALAPPDATA', () => {
    const root = tempDir('dsh-fastsh-resolve-')
    try {
      const configured = path.join(root, 'configured', 'fastsh.exe')
      const fromEnv = path.join(root, 'env', 'fastsh.exe')
      const onPath = path.join(root, 'pathdir', 'fastsh.exe')
      const local = path.join(root, 'local')
      const localExe = path.join(local, 'fastsh', 'fastsh.exe')
      touch(configured)
      touch(fromEnv)
      touch(onPath)
      touch(localExe)

      expect(
        resolveFastshExecutable(configured, {
          DSH_FASTSH_PATH: fromEnv,
          PATH: path.dirname(onPath),
          LOCALAPPDATA: local,
        }),
      ).toBe(path.resolve(configured))
      // 显式路径不存在时回落到 DSH_FASTSH_PATH
      expect(
        resolveFastshExecutable(path.join(root, 'missing.exe'), {
          DSH_FASTSH_PATH: fromEnv,
          PATH: path.dirname(onPath),
          LOCALAPPDATA: local,
        }),
      ).toBe(path.resolve(fromEnv))
      // 无配置无 env 时走 PATH
      expect(resolveFastshExecutable('', { PATH: path.dirname(onPath), LOCALAPPDATA: local })).toBe(
        path.resolve(onPath),
      )
      // PATH 里找不到时回落 LOCALAPPDATA\fastsh\fastsh.exe
      expect(
        resolveFastshExecutable('', { PATH: path.join(root, 'empty'), LOCALAPPDATA: local }),
      ).toBe(path.resolve(localExe))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('都找不到时返回 undefined', () => {
    const root = tempDir('dsh-fastsh-resolve-')
    try {
      expect(resolveFastshExecutable('', { PATH: root, LOCALAPPDATA: root })).toBeUndefined()
      expect(resolveFastshExecutable('   ', { PATH: '', Path: '' })).toBeUndefined()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('配置值两侧空白会被裁剪', () => {
    const root = tempDir('dsh-fastsh-resolve-')
    try {
      const configured = path.join(root, 'fastsh.exe')
      touch(configured)
      expect(resolveFastshExecutable(`  ${configured}  `, {})).toBe(path.resolve(configured))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('版本校验', () => {
  it('parseFastshVersion 解析 fastsh 输出', () => {
    expect(parseFastshVersion('fastsh 2.0.1')).toEqual([2, 0, 1])
    expect(parseFastshVersion('FastSH v2.3.4\n')).toEqual([2, 3, 4])
    expect(parseFastshVersion('fastsh 2.10.0 (build abc)')).toEqual([2, 10, 0])
    expect(parseFastshVersion('something else')).toBeUndefined()
  })

  it('checkFastshVersion 接受 >= 2.0.1 < 3.0.0', () => {
    expect(MIN_FASTSH_VERSION).toBe('2.0.1')
    expect(checkFastshVersion('fastsh 2.0.1')).toEqual({ ok: true })
    expect(checkFastshVersion('fastsh 2.1.0')).toEqual({ ok: true })
    expect(checkFastshVersion('fastsh 2.9.9')).toEqual({ ok: true })
    for (const output of [
      'fastsh 2.0.0',
      'fastsh 1.9.9',
      'fastsh 3.0.0',
      'fastsh 3.1.0',
      'garbage',
    ]) {
      const result = checkFastshVersion(output)
      expect(result.ok, output).toBe(false)
    }
    const unsupported = checkFastshVersion('fastsh 3.0.0')
    if (!unsupported.ok) expect(unsupported.message).toContain('2.0.1')
  })
})
