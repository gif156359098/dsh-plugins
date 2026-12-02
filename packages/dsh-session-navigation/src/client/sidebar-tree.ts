/** 侧栏可见会话行的分支布局：只依据官方 parentId，不写官方状态。 */

export interface SidebarTreeRow {
  readonly id: string
  readonly parentId?: string
}

export interface SidebarTreeLink {
  /** 根行为 0；子行随父级递增。 */
  readonly depth: number
  readonly hasParent: boolean
  readonly hasChildren: boolean
  /** 同父兄弟中是否最后一个；根行恒为 true。 */
  readonly isLast: boolean
}

export interface SidebarTreeLayout {
  /** 视觉顺序：根保持原有相对次序，子分支紧随父级展开。 */
  readonly order: readonly string[]
  readonly links: ReadonlyMap<string, SidebarTreeLink>
}

/**
 * 由可见行计算侧栏分支布局。
 *
 * 官方的侧栏行是扁平列表，子会话只保留 parentId 而不缩进；这里把有可见父级的行
 * 聚到父级后面。父级被过滤/折叠掉时，子行自然降级为新的根，不画悬空树线。
 * 同一批行内出现环时按根处理，保证每行最多出现一次。
 */
export function layoutSidebarTree(rows: readonly SidebarTreeRow[]): SidebarTreeLayout {
  const indexOf = new Map<string, number>()
  const byId = new Map<string, SidebarTreeRow>()
  rows.forEach((row, index) => {
    if (byId.has(row.id)) return
    byId.set(row.id, row)
    indexOf.set(row.id, index)
  })

  const parentOf = new Map<string, string>()
  for (const row of byId.values()) {
    const parentId = row.parentId
    if (parentId === undefined || parentId === row.id || !byId.has(parentId)) continue
    // 沿着父链确认不会回到自己；环里的行不再互相挂接，避免丢失或重复渲染。
    let cursor: string | undefined = parentId
    const seen = new Set<string>([row.id])
    let cyclic = false
    while (cursor !== undefined && !seen.has(cursor)) {
      seen.add(cursor)
      cursor = byId.get(cursor)?.parentId
      if (cursor === row.id) {
        cyclic = true
        break
      }
    }
    if (!cyclic && cursor === row.id) cyclic = true
    if (!cyclic) parentOf.set(row.id, parentId)
  }

  const childrenOf = new Map<string, SidebarTreeRow[]>()
  const roots: SidebarTreeRow[] = []
  for (const row of byId.values()) {
    const parentId = parentOf.get(row.id)
    if (parentId === undefined) {
      roots.push(row)
      continue
    }
    const list = childrenOf.get(parentId) ?? []
    list.push(row)
    childrenOf.set(parentId, list)
  }
  const byIndex = (a: SidebarTreeRow, b: SidebarTreeRow): number =>
    (indexOf.get(a.id) ?? 0) - (indexOf.get(b.id) ?? 0)
  for (const list of childrenOf.values()) list.sort(byIndex)
  roots.sort(byIndex)

  const order: string[] = []
  const links = new Map<string, SidebarTreeLink>()
  const visited = new Set<string>()
  const visit = (row: SidebarTreeRow, depth: number, isLast: boolean): void => {
    if (visited.has(row.id)) return
    visited.add(row.id)
    order.push(row.id)
    const children = childrenOf.get(row.id) ?? []
    links.set(row.id, {
      depth,
      hasParent: parentOf.has(row.id),
      hasChildren: children.length > 0,
      isLast,
    })
    children.forEach((child, index) => visit(child, depth + 1, index === children.length - 1))
  }
  roots.forEach((root, index) => visit(root, 0, index === roots.length - 1))
  // 防御：即使环检测漏掉某一行，也不能让该行从布局里消失。
  for (const row of byId.values()) {
    if (visited.has(row.id)) continue
    visit(row, 0, true)
  }
  return { order, links }
}
