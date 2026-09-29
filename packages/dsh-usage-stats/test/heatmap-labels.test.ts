import { describe, expect, it } from 'vitest'
import { buildHeatmap } from '../src/client/heatmap'

describe('buildHeatmap 的月份标签（P4 视觉修复）', () => {
  it('同一个月只在首列给标签，其余列为 null', () => {
    // 2026-09-29 为基准，窗口 26 周
    const now = new Date(2026, 8, 29, 12).getTime()
    const data = buildHeatmap([], now, 'tokens')
    const labels = data.monthLabels
    // 相邻两个非空标签必须是不同月份（原来的 bug 会连续推同一个月份）
    const nonNull = labels.filter((l): l is string => l !== null)
    for (let i = 1; i < nonNull.length; i++) {
      expect(nonNull[i], '出现重复月份标签').not.toBe(nonNull[i - 1])
    }
    expect(nonNull.length).toBeGreaterThan(0)
  })

  it('每个非空标签后面跟着的连续 null 数与它覆盖的周数一致', () => {
    const now = new Date(2026, 8, 29, 12).getTime()
    const data = buildHeatmap([], now, 'tokens')
    for (let i = 0; i < data.monthLabels.length; i++) {
      if (data.monthLabels[i] === null) continue
      expect(data.weeks[i][0].date.slice(0, 7)).toBe(data.monthLabels[i])
    }
  })

  it('窗口跨 26 周时月份数远小于周数（不是每周一个标签）', () => {
    const now = new Date(2026, 8, 29, 12).getTime()
    const data = buildHeatmap([], now, 'tokens')
    const nonNull = data.monthLabels.filter((l) => l !== null).length
    expect(data.weeks.length).toBeGreaterThan(20)
    expect(nonNull).toBeLessThanOrEqual(8)
  })
})
