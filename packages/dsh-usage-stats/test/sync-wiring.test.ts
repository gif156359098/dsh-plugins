import { describe, expect, it } from 'vitest'
import { createSyncPriceRoutes } from '../src/sync-wiring'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'

describe('createSyncPriceRoutes', () => {
  /** fake：llm.stream 记录 GenerateOptions；返回 JSON 文本流。 */
  function makeLlm() {
    let seenOptions: Record<string, unknown> | null = null
    const llm = {
      stream: async function* (options: Record<string, unknown>) {
        seenOptions = options
        const text = JSON.stringify([
          { model: 'glm-4.5', days: 'daily', hours: '', hit: 5, miss: 2, out: 20 },
        ])
        for (const piece of text.match(/.{1,20}/g) ?? []) {
          yield { type: 'text-delta', index: 0, text: piece } as StreamChunk
        }
        yield { type: 'finish', reason: { kind: 'stop' } } as StreamChunk
      },
    }
    return { llm, seen: () => seenOptions }
  }

  it('生成端用默认模型 + reasoningEffort=off（禁用思考，不改全局）', async () => {
    const { llm, seen } = makeLlm()
    const routes = createSyncPriceRoutes(
      (name: string) =>
        name === 'llm'
          ? llm
          : name === 'agentDefaultModel'
            ? {
                currentSelection: () => ({
                  provider: 'deepseek-official',
                  model: 'deepseek-v4-flash-vision-exp',
                  reasoningEffort: 'max',
                }),
              }
            : undefined,
      async () => [],
      {
        searchSourceOverride: {
          kind: 'mcp-direct',
          serverName: 'exa',
          url: 'https://mcp.exa.ai/mcp',
          headers: {},
          toolName: 'web_search_exa',
          score: 50,
        },
      },
    )
    const outcome = await routes.syncPrices({ models: ['glm-4.5'] })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.syncFallback).toBe(true)
    expect(outcome.value.prices[0].model).toBe('glm-4.5')
    const opts = seen()
    expect(opts?.model).toBe('deepseek-v4-flash-vision-exp')
    expect(opts?.reasoningEffort).toBe('off')
    expect(opts?.provider).toBe('deepseek-official')
  })

  it('搜索源缺失 → 走 web 视图 + 官方默认 route（flash）', async () => {
    const web = {
      search: async () => ({
        sources: [{ url: 'https://example.com/a', title: 'T', snippet: 'DeepSeek 定价' }],
      }),
    }
    let seenOptions: { model?: string } = {}
    const llm = {
      stream: async function* (options: { model?: string }) {
        seenOptions = options
        yield {
          type: 'text-delta',
          index: 0,
          text: JSON.stringify([
            { model: 'm1', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
          ]),
        } as StreamChunk
        yield { type: 'finish', reason: { kind: 'stop' } } as StreamChunk
      },
    }
    const routes = createSyncPriceRoutes(
      (name: string) => (name === 'web' ? web : name === 'llm' ? llm : undefined),
      async () => [],
      // null = 显式禁用探测（避免测试读到真实 patch.yml）
      { searchSourceOverride: null },
    )
    const outcome = await routes.syncPrices({ models: [] })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.syncFallback).toBeUndefined()
    expect(seenOptions.model).toBe('deepseek-v4-flash')
  })
})
