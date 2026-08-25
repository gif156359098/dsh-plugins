import { describe, expect, it } from 'vitest'
import { en, zh, type TurnFoldLocaleKey } from '../src/client/locales.js'

describe('locales', () => {
  it('en 覆盖 zh 的全部 key（zh 为 key 源）', () => {
    const zhKeys = Object.keys(zh) as TurnFoldLocaleKey[]
    for (const key of zhKeys) {
      expect(en, `missing en key: ${key}`).toHaveProperty(key)
    }
  })

  it('插值占位符一致（{n}/{turn}）', () => {
    expect(zh['fold.tools']).toContain('{n}')
    expect(en['fold.tools']).toContain('{n}')
    expect(zh['fold.expandAria']).toContain('{turn}')
    expect(en['fold.expandAria']).toContain('{turn}')
  })
})
