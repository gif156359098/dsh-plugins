import { describe, expect, it, vi } from 'vitest'
import { createPollLoop } from '../src/poll-loop.js'

describe('createPollLoop', () => {
  it('按间隔调用 fn', async () => {
    vi.useFakeTimers()
    try {
      const fn = vi.fn(async () => {})
      const loop = createPollLoop(fn, 1000)
      loop.start()
      await vi.advanceTimersByTimeAsync(1000)
      expect(fn).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(3000)
      expect(fn).toHaveBeenCalledTimes(4)
      loop.stop()
    } finally {
      vi.useRealTimers()
    }
  })
  it('fn 抛错不中断后续轮询', async () => {
    vi.useFakeTimers()
    try {
      const fn = vi
        .fn<() => Promise<void>>()
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined)
      const loop = createPollLoop(fn, 1000)
      loop.start()
      await vi.advanceTimersByTimeAsync(1000) // 第一轮抛错（被吞掉）
      await vi.advanceTimersByTimeAsync(2000) // 后续轮照常
      expect(fn).toHaveBeenCalledTimes(3)
      loop.stop()
    } finally {
      vi.useRealTimers()
    }
  })
  it('stop 后不再调用', async () => {
    vi.useFakeTimers()
    try {
      const fn = vi.fn(async () => {})
      const loop = createPollLoop(fn, 1000)
      loop.start()
      await vi.advanceTimersByTimeAsync(1000)
      loop.stop()
      const callsAfterStop = fn.mock.calls.length
      await vi.advanceTimersByTimeAsync(10000)
      expect(fn.mock.calls.length).toBe(callsAfterStop)
    } finally {
      vi.useRealTimers()
    }
  })
  it('fn 运行中（pending promise）→ 跳过重叠轮', async () => {
    vi.useFakeTimers()
    try {
      let release: () => void = () => {}
      const calls: number[] = []
      const fn = vi.fn(async () => {
        calls.push(calls.length + 1)
        await new Promise<void>((resolve) => {
          release = resolve
        })
      })
      const loop = createPollLoop(fn, 1000)
      loop.start()
      await vi.advanceTimersByTimeAsync(1000) // 第一轮触发，pending
      expect(calls.length).toBe(1)
      await vi.advanceTimersByTimeAsync(5000) // 重叠轮被跳过
      expect(calls.length).toBe(1)
      release() // 完成第一轮
      await vi.advanceTimersByTimeAsync(1000) // 下一轮
      expect(calls.length).toBe(2)
      loop.stop()
    } finally {
      vi.useRealTimers()
    }
  })
})
