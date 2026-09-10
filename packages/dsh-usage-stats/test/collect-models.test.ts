import { describe, expect, it } from 'vitest'
import { collectModelNames } from '../src/collect-models'

describe('collectModelNames', () => {
  it('模型库优先：未使用过的模型库模型也进清单', async () => {
    const names = await collectModelNames({
      library: {
        listProviders: () => [{ id: 'deepseek-official' }, { id: 'uino' }],
        listModels: async (provider) =>
          provider === 'deepseek-official'
            ? [{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }]
            : [{ id: 'qwen-max' }, { id: 'gpt-5.6-terra' }],
      },
      ledgerModels: async () => ['deepseek-v4-flash', 'gpt-5.6-terra'],
      priceModels: () => ['deepseek-v4-flash'],
    })
    // 模型库 → 账本 → 价格表，去重保序
    expect(names).toEqual([
      'deepseek-flash',
      'deepseek-v4-pro',
      'qwen-max',
      'gpt-5.6-terra',
      'deepseek-v4-flash',
    ])
  })
  it('模型库缺席时回退账本 + 价格表', async () => {
    const names = await collectModelNames({
      ledgerModels: async () => ['deepseek-v4-flash'],
      priceModels: () => ['gpt-5.6-terra'],
    })
    expect(names).toEqual(['deepseek-v4-flash', 'gpt-5.6-terra'])
  })
  it('单个 provider 查询失败不拖垮其余来源', async () => {
    const names = await collectModelNames({
      library: {
        listProviders: () => [{ id: 'uino' }, { id: 'broken' }],
        listModels: async (provider) => {
          if (provider === 'broken') throw new Error('provider offline')
          return [{ id: 'qwen-plus' }]
        },
      },
      ledgerModels: async () => ['deepseek-v4-flash'],
    })
    expect(names).toEqual(['qwen-plus', 'deepseek-v4-flash'])
  })
  it('模型库整体不可用（服务抛错）时静默降级', async () => {
    const names = await collectModelNames({
      library: {
        listProviders: () => {
          throw new Error('llm service unavailable')
        },
        listModels: async () => [],
      },
      ledgerModels: async () => ['deepseek-v4-flash'],
      priceModels: () => [],
    })
    expect(names).toEqual(['deepseek-v4-flash'])
  })
  it('账本读取失败不影响模型库来源', async () => {
    const names = await collectModelNames({
      library: {
        listProviders: () => [{ id: 'uino' }],
        listModels: async () => [{ id: 'qwen-max' }],
      },
      ledgerModels: async () => {
        throw new Error('ledger unreadable')
      },
      priceModels: () => ['deepseek-v4-pro'],
    })
    expect(names).toEqual(['qwen-max', 'deepseek-v4-pro'])
  })
  it('丢弃空名并遵守上限', async () => {
    const names = await collectModelNames({
      library: {
        listProviders: () => [{ id: 'uino' }],
        listModels: async () => [{ id: '  ' }, { id: '' }, { id: 'a' }, { id: 'b' }],
      },
      limit: 2,
    })
    expect(names).toEqual(['a', 'b'])
  })
})
