import { describe, expect, it } from 'vitest'
import { createSerialQueue } from '../src/save-queue.js'

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

describe('createSerialQueue', () => {
  it('runs tasks one at a time in submission order', async () => {
    const run = createSerialQueue()
    const order: string[] = []
    const first = run(async () => {
      order.push('a-start')
      await delay(20)
      order.push('a-end')
      return 'a'
    })
    const second = run(async () => {
      order.push('b-start')
      return 'b'
    })
    expect(await first).toBe('a')
    expect(await second).toBe('b')
    expect(order).toEqual(['a-start', 'a-end', 'b-start'])
  })

  it('keeps running later tasks after a failure', async () => {
    const run = createSerialQueue()
    let calls = 0
    const failed = run(async () => {
      calls += 1
      throw new Error('boom')
    })
    const next = run(async () => {
      calls += 1
      return calls
    })
    await expect(failed).rejects.toThrow('boom')
    expect(await next).toBe(2)
  })
})
