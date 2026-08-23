import { describe, expect, it } from 'vitest'
import { decide, hashFiles, sha256 } from '../src/sync-engine.js'
import type { FileMap } from '../src/model.js'

const f = (entries: [string, string | null][]): FileMap => Object.fromEntries(entries)

describe('sha256 / hashFiles', () => {
  it('sha256 稳定且区分内容', () => {
    expect(sha256('a')).toBe(sha256('a'))
    expect(sha256('a')).not.toBe(sha256('b'))
  })
  it('hashFiles 跳过 null（缺失文件不入基线/meta）', () => {
    expect(
      hashFiles(
        f([
          ['a', 'x'],
          ['b', null],
        ]),
      ),
    ).toEqual({ a: sha256('x') })
  })
})

describe('decide 决策矩阵', () => {
  const base = { a: sha256('x') }
  it('本地=基线 且 云端=基线 → no-change', () => {
    expect(decide(f([['a', 'x']]), f([['a', 'x']]), base)).toEqual({ kind: 'no-change' })
  })
  it('本地≠基线 且 云端=基线 → push', () => {
    expect(decide(f([['a', 'y']]), f([['a', 'x']]), base)).toEqual({ kind: 'push' })
  })
  it('本地=基线 且 云端≠基线 → pull', () => {
    expect(decide(f([['a', 'x']]), f([['a', 'z']]), base)).toEqual({ kind: 'pull' })
  })
  it('本地≠基线 且 云端≠基线 → conflict', () => {
    expect(decide(f([['a', 'y']]), f([['a', 'z']]), base)).toEqual({ kind: 'conflict' })
  })
  it('基线 null（从未同步）且双方一致 → push（首次推送）', () => {
    expect(decide(f([['a', 'x']]), f([['a', 'x']]), null)).toEqual({ kind: 'push' })
  })
  it('基线 null 且双方不一致 → conflict（不静默覆盖）', () => {
    expect(decide(f([['a', 'x']]), f([['a', 'z']]), null)).toEqual({ kind: 'conflict' })
  })
  it('文件删除可检测：本地删（null）≠ 基线 → push', () => {
    expect(decide(f([['a', null]]), f([['a', 'x']]), base)).toEqual({ kind: 'push' })
  })
  it('文件新增可检测：云端新增文件 → pull', () => {
    expect(
      decide(
        f([['a', 'x']]),
        f([
          ['a', 'x'],
          ['b', 'new'],
        ]),
        base,
      ),
    ).toEqual({ kind: 'pull' })
  })
  it('防循环：应用云端后本地=云端 → 相对新基线 no-change', () => {
    const after = f([['a', 'z']])
    expect(decide(after, after, hashFiles(after))).toEqual({ kind: 'no-change' })
  })
})
