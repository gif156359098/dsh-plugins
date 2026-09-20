import { describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.js'

describe('locales', () => {
  it('en 覆盖 zh 的全部 key（zh 为 key 源）且无空值', () => {
    for (const [key, value] of Object.entries(zh)) {
      expect(en, `missing en key: ${key}`).toHaveProperty(key)
      expect(value.length, `empty zh value: ${key}`).toBeGreaterThan(0)
      expect(en[key as keyof typeof en].length, `empty en value: ${key}`).toBeGreaterThan(0)
    }
  })

  it('没有多余的 en key', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
})
