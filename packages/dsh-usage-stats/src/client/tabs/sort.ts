// 三个 tab 共用的排序：纯函数、稳定序（比较相等时按 id/day 兜底，保证翻页内容不跳）。
export type SortDir = 'asc' | 'desc'

export interface Sortable {
  id: string
}

/**
 * 稳定排序。**必须**带兜底比较：`Array.prototype.sort` 在 V8 上虽已稳定，
 * 但相等元素保持原序会让"分页 + 排序"看起来像随机跳（同一页在不同次渲染里换人）。
 */
export function sortRows<T extends Sortable>(
  rows: readonly T[],
  value: (row: T) => number,
  dir: SortDir,
): T[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const d = value(a) - value(b)
    if (d !== 0 && Number.isFinite(d)) return d * sign
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

/** 点同一列切换方向，点新列重置为降序（数值列默认"大的在前"更符合直觉）。 */
export function nextDir(current: SortDir, sameColumn: boolean): SortDir {
  if (!sameColumn) return 'desc'
  return current === 'desc' ? 'asc' : 'desc'
}

/** 切片分页；页码越界时夹回最后一页（删除/筛选后不至于空白）。 */
export function pageOf<T>(rows: readonly T[], page: number, size: number): T[] {
  if (size <= 0) return []
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const p = Math.min(Math.max(0, page), pages - 1)
  return rows.slice(p * size, p * size + size)
}

export function pageCount(total: number, size: number): number {
  return size <= 0 ? 1 : Math.max(1, Math.ceil(total / size))
}
