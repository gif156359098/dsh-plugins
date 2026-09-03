import { describe, expect, it } from 'vitest'
import { collectText } from '../src/sync-wiring'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'

/** 构造一个 StreamChunk 异步迭代器数组。 */
function stream(chunks: StreamChunk[]): AsyncIterable<StreamChunk> {
  return {
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c
    },
  }
}

describe('collectText', () => {
  it('正常流：拼接 text-delta', async () => {
    const text = await collectText(
      stream([
        { type: 'text-delta', index: 0, text: 'hello ' },
        { type: 'text-delta', index: 0, text: 'world' },
        { type: 'finish', reason: { kind: 'stop' } },
      ]),
    )
    expect(text).toBe('hello world')
  })

  it('error finish → 抛错（携带 provider 消息）——修复 empty model output 根因', async () => {
    await expect(
      collectText(
        stream([
          { type: 'text-delta', index: 0, text: '' },
          {
            type: 'finish',
            reason: {
              kind: 'error',
              failure: { message: 'Authentication Fails, Your api key is invalid', code: 'AUTH' },
            },
          },
        ]),
      ),
    ).rejects.toThrow(/api key is invalid/)
  })

  it('aborted finish → 抛错', async () => {
    await expect(
      collectText(
        stream([
          {
            type: 'finish',
            reason: { kind: 'aborted', failure: { message: 'user canceled', code: 'ABORTED' } },
          },
        ]),
      ),
    ).rejects.toThrow(/user canceled/)
  })

  it('max-tokens finish 不视为失败（输出可能截断但不空抛）', async () => {
    const text = await collectText(
      stream([
        { type: 'text-delta', index: 0, text: '[{"model":"a"' },
        { type: 'finish', reason: { kind: 'max-tokens' } },
      ]),
    )
    expect(text).toBe('[{"model":"a"')
  })
})
