import { describe, expect, it } from 'vitest'
import {
  activityDuration,
  deriveCatalogs,
  entryName,
  formatDuration,
  formatExactDuration,
  formatTokens,
  progressOf,
  sectionOrder,
  splitDuration,
  tokenTotal,
  type Summaries,
} from '../src/client/catalog.js'
import {
  EMPTY_MODEL_LABELS,
  effortNameOf,
  modelLineOf,
  modelNameOf,
  selectionOf,
  type ModelLabelIndex,
} from '../src/client/model-label.js'
import { zh, type Translate } from '../src/client/locales.js'

const t: Translate = (key, vars) => {
  const template = (zh as Record<string, string>)[key] ?? key
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ''))
}

/** 一份命中 `deepseek-v4` / `snapshot` 的目录快照。 */
const catalog: ModelLabelIndex = {
  status: 'ready',
  error: null,
  groups: [
    {
      id: 'deepseek',
      name: 'DeepSeek',
      models: [
        {
          id: 'deepseek-v4',
          name: 'DeepSeek V4',
          reasoning: {
            defaultEffort: 'medium',
            efforts: [
              { id: 'low', name: '低' },
              { id: 'medium', name: '中' },
              { id: 'high', name: '高' },
            ],
          },
        },
        { id: 'snapshot', name: 'DeepSeek V4 Snapshot' },
      ],
    },
  ],
} as unknown as ModelLabelIndex

describe('selectionOf', () => {
  it('优先取 next，其次 lastUsed', () => {
    const next = { provider: 'deepseek', model: 'deepseek-v4' }
    const lastUsed = { provider: 'deepseek', model: 'snapshot' }
    expect(selectionOf({ next, lastUsed })).toBe(next)
    expect(selectionOf({ next: null, lastUsed })).toBe(lastUsed)
  })

  it('空 model / 非对象都视为没有选择', () => {
    expect(selectionOf({ next: { provider: 'deepseek', model: '' } })).toBeUndefined()
    expect(selectionOf(undefined)).toBeUndefined()
    expect(selectionOf('deepseek')).toBeUndefined()
  })
})

describe('modelLineOf', () => {
  it('目录命中时拼成「模型名 · 推理等级」，等级取 efforts 的显示名', () => {
    expect(
      modelLineOf(catalog, {
        next: { provider: 'deepseek', model: 'deepseek-v4', reasoningEffort: 'high' },
      }),
    ).toBe('DeepSeek V4 · 高')
  })

  it('未指定等级时用目录的 defaultEffort', () => {
    expect(modelLineOf(catalog, { next: { provider: 'deepseek', model: 'deepseek-v4' } })).toBe(
      'DeepSeek V4 · 中',
    )
  })

  it('模型不支持推理等级时只显示模型名', () => {
    expect(modelLineOf(catalog, { next: { provider: 'deepseek', model: 'snapshot' } })).toBe(
      'DeepSeek V4 Snapshot',
    )
  })

  it('目录未加载或模型已下线时退回原始 id，不渲染成空白', () => {
    const selection = { provider: 'deepseek', model: 'removed' }
    expect(modelNameOf(EMPTY_MODEL_LABELS, selection)).toBe('removed')
    expect(modelLineOf(EMPTY_MODEL_LABELS, { next: selection })).toBe('removed')
    expect(effortNameOf(catalog, selection)).toBeUndefined()
  })

  it('没有持久化选择时整行不出现', () => {
    expect(modelLineOf(catalog, undefined)).toBeUndefined()
    expect(modelLineOf(catalog, { next: null, lastUsed: null })).toBeUndefined()
  })
})

describe('时长与 token', () => {
  it('按量级递减精度', () => {
    expect(splitDuration(3_661_000)).toMatchObject({ seconds: 1, minutes: 1, hours: 1, days: 0 })
    expect(formatDuration(42_000, t)).toBe('42秒')
    expect(formatDuration(3_661_000, t)).toBe('1小时01分01秒')
    expect(formatDuration(90_000_000, t)).toBe('1天1小时')
    expect(formatExactDuration(90_000_000, t)).toBe('1天01小时00分00秒')
  })

  it('token 计数四桶求和后压缩单位', () => {
    expect(tokenTotal(undefined)).toBeUndefined()
    expect(
      tokenTotal({
        uncachedInputTokens: 1,
        outputTokens: 2,
        cacheReadTokens: 3,
        cacheWriteTokens: 4,
      } as never),
    ).toBe(10)
    expect(formatTokens(999, t)).toBe('999')
    expect(formatTokens(1_500, t)).toBe('1.5K')
    expect(formatTokens(3_300_000, t)).toBe('3.3M')
  })
})

/** 目录快照在断言里只用到状态与每行的活动字段。 */
type CatalogShape = {
  state: string
  entries: readonly { id: string; activity: string }[]
}

describe('目录派生', () => {
  const summaries = {
    c1: {
      id: 'c1',
      title: '孩子一',
      updatedAt: 20,
      projectionValues: {
        subagentTiming: { settledMs: 5_000, lastTurnCompleted: true as const, active: undefined },
      },
    },
    c2: {
      id: 'c2',
      title: '孩子二',
      updatedAt: 10,
      projectionValues: {
        subagentTiming: { settledMs: 1_000, active: { since: 1_000, through: 2_000 } },
      },
    },
  } as unknown as Summaries

  it('把 idle 但已有投影的会话视为 ready，并按状态派生活动', () => {
    const catalogs = deriveCatalogs(
      {
        p: {
          state: 'idle',
          error: null,
          values: {
            subagentCatalog: [
              { id: 'c1', mode: 'continuable', name: 'a', label: '', createdAt: 5 },
              { id: 'c2', mode: 'one-shot', name: 'b', label: '', createdAt: 6 },
            ],
          },
        },
      } as never,
      summaries as never,
      new Map([['c2', { running: true }]]) as never,
    ) as unknown as Record<string, CatalogShape>
    expect(catalogs.p.state).toBe('ready')
    expect(catalogs.p.entries.map((entry) => entry.activity)).toEqual(['inactive', 'running'])
  })

  it('没有投影时保持 idle，不凭空造出成员', () => {
    const catalogs = deriveCatalogs(
      { p: { state: 'idle', error: null, values: {} } } as never,
      {} as never,
      new Map() as never,
    ) as unknown as Record<string, CatalogShape>
    expect(catalogs.p.state).toBe('idle')
    expect(catalogs.p.entries).toEqual([])
  })

  it('运行中的行排在前，其余按最近活动倒序', () => {
    const entries = [
      { id: 'c1', activity: 'inactive', createdAt: 5 },
      { id: 'c2', activity: 'running', createdAt: 6 },
      { id: 'c3', activity: 'inactive', createdAt: 7 },
    ] as never
    const ordered = sectionOrder(entries, {
      c1: { id: 'c1', updatedAt: 100 },
      c3: { id: 'c3', updatedAt: 50 },
    } as never)
    expect(ordered.map((entry) => entry.id)).toEqual(['c2', 'c1', 'c3'])
  })

  it('进度短语把已完成 / 运行中 / 未运行分开数', () => {
    const entries = [
      { id: 'c1', mode: 'continuable', activity: 'inactive' },
      { id: 'c2', mode: 'continuable', activity: 'running' },
      { id: 'c3', mode: 'continuable', activity: 'inactive' },
      { id: 'c4', mode: 'external', activity: 'inactive' },
    ] as never
    expect(progressOf({ entries, state: 'ready', error: null } as never, summaries, t)).toBe(
      '1 已完成\u2002·\u20021 进行中\u2002·\u20021 未运行\u2002·\u20021 外部任务',
    )
  })

  it('名字：可继续 / 外部用 name，其余用会话 id', () => {
    expect(entryName({ id: 'x', mode: 'continuable', name: '写手' } as never)).toBe('写手')
    expect(entryName({ id: 'x', mode: 'one-shot', name: '写手' } as never)).toBe('x')
  })

  it('活动时长把已结算与当前运行段相加', () => {
    const c2 = (summaries as unknown as Record<string, Parameters<typeof activityDuration>[0]>).c2
    expect(activityDuration(c2, 'inactive', 9_999)).toBe(2_000)
    expect(activityDuration(c2, 'running', 3_000)).toBe(3_000)
  })
})
