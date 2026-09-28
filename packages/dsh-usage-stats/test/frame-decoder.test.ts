import { zstdCompressSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { decodeFrames, splitFrames } from '../src/source/frame-decoder'

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const frame = (s: string) => zstdCompressSync(Buffer.from(s, 'utf8'))

describe('splitFrames', () => {
  it('找出每个 zstd 帧的起点（多帧拼接）', () => {
    const raw = Buffer.concat([frame('a'), frame('bb'), frame('ccc')])
    expect(splitFrames(raw)).toHaveLength(3)
    expect(splitFrames(frame('x'))).toHaveLength(1)
  })
  it('无 magic 的缓冲返回空数组', () => {
    expect(splitFrames(Buffer.from('not zstd at all'))).toEqual([])
  })
})

describe('decodeFrames', () => {
  it('多帧全部解出，顺序保持', () => {
    const raw = Buffer.concat([frame('one\n'), frame('two\n'), frame('three\n')])
    const r = decodeFrames(raw)
    expect(r.frames).toBe(3)
    expect(r.badFrames).toBe(0)
    expect(r.text).toBe('one\ntwo\nthree\n')
  })

  it('单帧', () => {
    const r = decodeFrames(frame('solo'))
    expect(r.frames).toBe(1)
    expect(r.text).toBe('solo')
  })

  it('尾部截断的半帧不抛异常，计入 badFrames，前面已解出的内容保留', () => {
    const good = frame('kept\n')
    const truncated = frame('lost\n').subarray(0, 6)
    const r = decodeFrames(Buffer.concat([good, truncated]))
    expect(r.text).toBe('kept\n')
    expect(r.badFrames).toBeGreaterThan(0)
  })

  it('开头一段无效 magic 之后，后续正常帧仍要被解出（坏帧不阻断后续）', () => {
    const raw = Buffer.concat([MAGIC, frame('after\n')])
    const r = decodeFrames(raw)
    expect(r.text).toBe('after\n')
    expect(r.badFrames).toBeGreaterThan(0)
  })

  it('完全无效的缓冲返回空文本并计数，不抛', () => {
    const r = decodeFrames(Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 1, 2, 3]))
    expect(r.text).toBe('')
    expect(r.badFrames).toBeGreaterThan(0)
  })
})
