import { describe, expect, it } from 'vitest'
import { nextDir, pageCount, pageOf, sortRows } from '../src/client/tabs/sort'

const rows = [
  { id: 'c', v: 2 },
  { id: 'a', v: 2 },
  { id: 'b', v: 9 },
]

describe('sortRows（P4 Task 1）', () => {
  it('降序按值，值相等时按 id 兜底（不依赖原始顺序）', () => {
    expect(sortRows(rows, (r) => r.v, 'desc').map((r) => r.id)).toEqual(['b', 'a', 'c'])
  })
  it('升序同理', () => {
    expect(sortRows(rows, (r) => r.v, 'asc').map((r) => r.id)).toEqual(['a', 'c', 'b'])
  })
  it('不修改入参（返回新数组）', () => {
    const input = [...rows]
    sortRows(input, (r) => r.v, 'desc')
    expect(input.map((r) => r.id)).toEqual(['c', 'a', 'b'])
  })
  it('值是 NaN 时不让排序整段失效（回落到 id 比较）', () => {
    const bad = [
      { id: 'y', v: Number.NaN },
      { id: 'x', v: 1 },
    ]
    expect(sortRows(bad, (r) => r.v, 'desc').map((r) => r.id)).toEqual(['x', 'y'])
  })
  it('空数组', () => {
    expect(sortRows([], (r: { id: string; v: number }) => r.v, 'desc')).toEqual([])
  })
})

describe('nextDir / pageOf / pageCount', () => {
  it('换列重置为降序，同列来回切', () => {
    expect(nextDir('desc', false)).toBe('desc')
    expect(nextDir('desc', true)).toBe('asc')
    expect(nextDir('asc', true)).toBe('desc')
  })
  it('分页切片与页数', () => {
    const all = Array.from({ length: 25 }, (_, i) => ({ id: String(i) }))
    expect(pageOf(all, 0, 20).length).toBe(20)
    expect(pageOf(all, 1, 20).length).toBe(5)
    expect(pageCount(25, 20)).toBe(2)
    expect(pageCount(0, 20)).toBe(1)
  })
  it('页码越界夹回最后一页（不是空白页）', () => {
    const all = Array.from({ length: 25 }, (_, i) => ({ id: String(i) }))
    expect(pageOf(all, 99, 20).map((r) => r.id)).toEqual(['20', '21', '22', '23', '24'])
  })
  it('size<=0 时不抛，返回空与 1 页', () => {
    expect(pageOf([{ id: 'a' }], 0, 0)).toEqual([])
    expect(pageCount(5, 0)).toBe(1)
  })
})
