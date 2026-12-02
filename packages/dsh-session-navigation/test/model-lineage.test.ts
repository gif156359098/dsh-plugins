import { describe, expect, it } from 'vitest'
import {
  BUILTIN_TAGS,
  DEFAULT_FILTERS,
  EMPTY_STATE,
  buildFamilies,
  buildRows,
  filterFamilies,
  timelineFamilyGroups,
  type SessionLike,
} from '../src/client/model.js'

const sessions: SessionLike[] = [
  {
    id: 'root',
    title: '同名会话',
    displayTitle: '同名会话',
    running: false,
    blank: false,
    updatedAt: 2,
  },
  {
    id: 'fork',
    title: '同名会话 (1)',
    displayTitle: '同名会话 (1)',
    running: false,
    blank: false,
    updatedAt: 3,
  },
]

describe('普通 fork 行合并', () => {
  it('官方没有 parentId 时使用推断父级，并保留推断标记', () => {
    const rows = buildRows(sessions, [], [], EMPTY_STATE, BUILTIN_TAGS, undefined, {
      fork: { parentId: 'root', confidence: 'high' },
    })
    const fork = rows.find((row) => row.id === 'fork')
    expect(fork?.parentId).toBe('root')
    expect(fork?.parentInferred).toBe(true)
    expect(fork?.parentConfidence).toBe('high')
    expect(buildFamilies(rows).find((family) => family.root.id === 'root')?.children[0]?.id).toBe(
      'fork',
    )
  })

  it('官方 parentId 优先于推断值', () => {
    const rows = buildRows(
      [{ ...sessions[0], parentId: 'official' }],
      [],
      [],
      EMPTY_STATE,
      BUILTIN_TAGS,
      undefined,
      { root: { parentId: 'inferred', confidence: 'high' } },
    )
    expect(rows[0]?.parentId).toBe('official')
    expect(rows[0]?.parentInferred).toBeUndefined()
  })
})

describe('地图中的 fork 与子智能体', () => {
  const layered: SessionLike[] = [
    {
      id: 'root',
      title: '根会话',
      displayTitle: '根会话',
      running: false,
      blank: false,
      updatedAt: 10,
    },
    {
      id: 'sub-a',
      title: '子智能体 A',
      displayTitle: '子智能体 A',
      parentId: 'root',
      origin: 'subagent',
      running: false,
      blank: false,
      updatedAt: 9,
    },
    {
      id: 'sub-b',
      title: '子智能体 B',
      displayTitle: '子智能体 B',
      parentId: 'root',
      origin: 'subagent',
      running: false,
      blank: false,
      updatedAt: 8,
    },
    {
      id: 'fork',
      title: '根会话 (1)',
      displayTitle: '根会话 (1)',
      parentId: 'root',
      running: false,
      blank: false,
      updatedAt: 7,
    },
    {
      id: 'nested',
      title: '根会话 (1) (1)',
      displayTitle: '根会话 (1) (1)',
      parentId: 'fork',
      running: false,
      blank: false,
      updatedAt: 6,
    },
    {
      id: 'sub-nested',
      title: '嵌套子智能体',
      displayTitle: '嵌套子智能体',
      parentId: 'nested',
      origin: 'subagent',
      running: false,
      blank: false,
      updatedAt: 5,
    },
  ]

  it('子智能体不进入行，数量归到最近的用户会话', () => {
    const rows = buildRows(layered, [], [], EMPTY_STATE, BUILTIN_TAGS)
    expect(rows.map((row) => row.id).sort()).toEqual(['fork', 'nested', 'root'])
    expect(rows.find((row) => row.id === 'root')?.subagentCount).toBe(2)
    expect(rows.find((row) => row.id === 'fork')?.subagentCount).toBeUndefined()
    expect(rows.find((row) => row.id === 'nested')?.subagentCount).toBe(1)
  })

  it('嵌套 fork 进入 family.all，children 只保留直接子级', () => {
    const rows = buildRows(layered, [], [], EMPTY_STATE, BUILTIN_TAGS)
    const family = buildFamilies(rows).find((item) => item.root.id === 'root')
    expect(family?.children.map((row) => row.id)).toEqual(['fork'])
    expect(family?.all.map((row) => row.id)).toEqual(['root', 'fork', 'nested'])
  })
})

describe('按族过滤与时间线', () => {
  const familySessions: SessionLike[] = [
    {
      id: 'root',
      title: '父会话',
      displayTitle: '父会话',
      running: false,
      blank: false,
      updatedAt: 100,
    },
    {
      id: 'child',
      title: '被搜索的子标题',
      displayTitle: '被搜索的子标题',
      parentId: 'root',
      running: true,
      blank: false,
      updatedAt: 200,
    },
  ]
  const rows = buildRows(familySessions, [], [], EMPTY_STATE, BUILTIN_TAGS)
  const families = buildFamilies(rows)

  it('搜索命中任一子会话时保留整族，而不是让子会话变成新的根', () => {
    const result = filterFamilies(families, { ...DEFAULT_FILTERS, query: '子标题' }, BUILTIN_TAGS)
    expect(result).toHaveLength(1)
    expect(result[0]?.root.id).toBe('root')
    expect(result[0]?.all.map((row) => row.id)).toEqual(['root', 'child'])
  })

  it('状态过滤按族内是否有运行中会话判定', () => {
    const result = filterFamilies(families, { ...DEFAULT_FILTERS, status: 'running' }, BUILTIN_TAGS)
    expect(result.map((family) => family.root.id)).toEqual(['root'])
  })

  it('时间线按族的最近活动分组，父与子不会拆到两个日期桶', () => {
    const now = new Date(2026, 11, 2, 12).getTime()
    const day = 86_400_000
    const timelineRows = buildRows(
      [
        { ...familySessions[0], updatedAt: now - 2 * day },
        { ...familySessions[1], updatedAt: now - 1_000 },
        {
          id: 'old',
          title: '旧会话',
          displayTitle: '旧会话',
          running: false,
          blank: false,
          updatedAt: now - 30 * day,
        },
      ],
      [],
      [],
      EMPTY_STATE,
      BUILTIN_TAGS,
    )
    const groups = timelineFamilyGroups(buildFamilies(timelineRows), now)
    expect(groups.map((group) => group.key)).toEqual(['today', 'older'])
    expect(groups[0]?.families[0]?.all.map((row) => row.id)).toEqual(['root', 'child'])
  })
})
