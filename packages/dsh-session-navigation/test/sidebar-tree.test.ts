import { describe, expect, it } from 'vitest'
import { layoutSidebarTree } from '../src/client/sidebar-tree.js'

const rows = (...items: Array<[string, string?]>) =>
  items.map(([id, parentId]) => (parentId === undefined ? { id } : { id, parentId }))

describe('layoutSidebarTree', () => {
  it('没有分支时保持原顺序，也不产生树线', () => {
    const layout = layoutSidebarTree(rows(['a'], ['b'], ['c']))
    expect(layout.order).toEqual(['a', 'b', 'c'])
    expect([...layout.links.values()].every((link) => !link.hasParent && !link.hasChildren)).toBe(
      true,
    )
  })

  it('把子会话聚到父级后面，并保留其他根的顺序', () => {
    const layout = layoutSidebarTree(rows(['a'], ['x'], ['b', 'a'], ['y']))
    expect(layout.order).toEqual(['a', 'b', 'x', 'y'])
    expect(layout.links.get('a')).toMatchObject({ hasChildren: true, hasParent: false, depth: 0 })
    expect(layout.links.get('b')).toMatchObject({ hasParent: true, hasChildren: false, depth: 1 })
    expect(layout.links.get('b')?.isLast).toBe(true)
  })

  it('父级排在子级后面时也把父级提到家族最前', () => {
    const layout = layoutSidebarTree(rows(['child', 'parent'], ['parent'], ['other']))
    expect(layout.order).toEqual(['parent', 'child', 'other'])
  })

  it('多级分支按前序展开，兄弟保持可见顺序', () => {
    const layout = layoutSidebarTree(
      rows(['root'], ['c1', 'root'], ['x'], ['c2', 'root'], ['g1', 'c1'], ['g2', 'c1'], ['tail']),
    )
    expect(layout.order).toEqual(['root', 'c1', 'g1', 'g2', 'c2', 'x', 'tail'])
    expect(layout.links.get('c1')).toMatchObject({ depth: 1, hasChildren: true, isLast: false })
    expect(layout.links.get('g2')).toMatchObject({ depth: 2, hasParent: true, isLast: true })
  })

  it('父级不可见时子行降级为根，不画悬空线', () => {
    const layout = layoutSidebarTree(rows(['child', 'missing'], ['other']))
    expect(layout.order).toEqual(['child', 'other'])
    expect(layout.links.get('child')).toMatchObject({ hasParent: false, hasChildren: false })
  })

  it('自引用和环不会丢行，也不会无限递归', () => {
    const layout = layoutSidebarTree(rows(['self', 'self'], ['a', 'b'], ['b', 'a']))
    expect([...layout.order].sort()).toEqual(['a', 'b', 'self'])
    expect(layout.links.size).toBe(3)
  })
})
