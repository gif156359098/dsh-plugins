// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ORDER,
  SETTINGS_NAMESPACE,
  isSeatItem,
  moveOrder,
  moveToOrder,
  normalizeOrder,
  orderKey,
  sameOrder,
  type SeatItem,
} from '../src/client/order.js'

describe('normalizeOrder', () => {
  it('合法排列原样返回', () => {
    expect(normalizeOrder(['team', 'model', 'effort'])).toEqual(['team', 'model', 'effort'])
  })

  it('缺失字段 / 非数组 → 默认顺序', () => {
    expect(normalizeOrder(undefined)).toEqual(DEFAULT_ORDER)
    expect(normalizeOrder(null)).toEqual(DEFAULT_ORDER)
    expect(normalizeOrder('model,team,effort')).toEqual(DEFAULT_ORDER)
    expect(normalizeOrder(42)).toEqual(DEFAULT_ORDER)
  })

  it('缺项按默认顺序补齐（补在尾部，保持已给出的相对次序）', () => {
    expect(normalizeOrder(['team'])).toEqual(['team', 'model', 'effort'])
    expect(normalizeOrder(['effort', 'team'])).toEqual(['effort', 'team', 'model'])
  })

  it('重复项只保留首次出现', () => {
    expect(normalizeOrder(['team', 'team', 'model', 'team'])).toEqual(['team', 'model', 'effort'])
  })

  it('未知项丢弃（旧版本残留 / 手写坏值）', () => {
    expect(normalizeOrder(['nope', 'effort', 'model', 'team'])).toEqual(['effort', 'model', 'team'])
    expect(normalizeOrder([1, true, null, 'team'])).toEqual(['team', 'model', 'effort'])
  })

  it('空数组 → 默认顺序', () => {
    expect(normalizeOrder([])).toEqual(DEFAULT_ORDER)
  })

  it('返回值是副本，改它不影响 DEFAULT_ORDER', () => {
    const order = normalizeOrder(undefined) as SeatItem[]
    order.reverse()
    expect(DEFAULT_ORDER).toEqual(['model', 'effort', 'team'])
  })
})

describe('moveOrder', () => {
  const base = ['model', 'effort', 'team'] as const

  it('上移 / 下移交换相邻项', () => {
    expect(moveOrder(base, 2, -1)).toEqual(['model', 'team', 'effort'])
    expect(moveOrder(base, 0, 1)).toEqual(['effort', 'model', 'team'])
  })

  it('首行上移与末行下移是 no-op', () => {
    expect(moveOrder(base, 0, -1)).toBe(base)
    expect(moveOrder(base, 2, 1)).toBe(base)
    expect(moveOrder(base, 9, 1)).toBe(base)
  })
})

describe('moveToOrder（拖拽落位）', () => {
  const base = ['model', 'effort', 'team'] as const

  it('跨多项移动：首项拖到末位 / 末项拖到首位', () => {
    expect(moveToOrder(base, 0, 2)).toEqual(['effort', 'team', 'model'])
    expect(moveToOrder(base, 2, 0)).toEqual(['team', 'model', 'effort'])
  })

  it('相邻移动与 moveOrder 等价', () => {
    expect(moveToOrder(base, 0, 1)).toEqual(moveOrder(base, 0, 1))
    expect(moveToOrder(base, 2, 1)).toEqual(moveOrder(base, 2, -1))
  })

  it('原地不动 / 越界 → 原样返回（同一个引用，不制造无谓的脏标记）', () => {
    expect(moveToOrder(base, 1, 1)).toBe(base)
    expect(moveToOrder(base, -1, 1)).toBe(base)
    expect(moveToOrder(base, 3, 0)).toBe(base)
    expect(moveToOrder(base, 0, 3)).toBe(base)
  })

  it('不丢项、不重复项（任意 from/to 组合都仍是三个 id 的排列）', () => {
    for (let from = 0; from < base.length; from += 1) {
      for (let to = 0; to < base.length; to += 1) {
        const next = moveToOrder(base, from, to)
        expect([...next].sort()).toEqual(['effort', 'model', 'team'])
        expect(next).toHaveLength(base.length)
      }
    }
  })
})

describe('orderKey / sameOrder / isSeatItem', () => {
  it('orderKey 用逗号拼', () => {
    expect(orderKey(['team', 'model', 'effort'])).toBe('team,model,effort')
  })

  it('sameOrder 逐项比较', () => {
    expect(sameOrder(['model', 'effort', 'team'], DEFAULT_ORDER)).toBe(true)
    expect(sameOrder(['team', 'effort', 'model'], DEFAULT_ORDER)).toBe(false)
    expect(sameOrder(['model'], DEFAULT_ORDER)).toBe(false)
  })

  it('isSeatItem 只认三个 id', () => {
    expect(isSeatItem('model')).toBe(true)
    expect(isSeatItem('Model')).toBe(false)
    expect(isSeatItem(undefined)).toBe(false)
  })
})

/**
 * 接线守卫：设置 namespace 与配置槽位 key 是**两个不同来源**的字符串，
 * 都不是包名——写错时 typecheck 不报、运行时只是「配置页空着」或「保存不上」，
 * 所以在这里钉死它们与 profile 侧事实（patch 行 id / 组合包名）一致。
 */
describe('设置接线', () => {
  const root = fileURLToPath(new URL('../', import.meta.url))

  it('SETTINGS_NAMESPACE 等于 cordis.patch.yml 的行 id', () => {
    const patch = readFileSync(root + 'cordis.patch.yml', 'utf8')
    const ids = [...patch.matchAll(/^\s*-\s*id:\s*(\S+)\s*$/gm)].map((match) => match[1])
    expect(ids).toContain(SETTINGS_NAMESPACE)
  })

  it('配置槽位 key 等于组合包名（package.json name）', () => {
    const manifest = JSON.parse(readFileSync(root + 'package.json', 'utf8')) as { name: string }
    const source = readFileSync(root + 'src/client/index.ts', 'utf8')
    const key = /key:\s*'([^']+)'/.exec(source)?.[1]
    expect(key).toBe(manifest.name)
  })
})
