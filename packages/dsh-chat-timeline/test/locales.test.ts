import { describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.js'

describe('locales', () => {
  it('en 覆盖 zh 的全部键', () => {
    for (const key of Object.keys(zh)) {
      expect(en, `missing en key: ${key}`).toHaveProperty(key)
    }
  })

  it('核心文案存在', () => {
    expect(zh['card.title']).toBeTruthy()
    expect(zh['rail.aria']).toBeTruthy()
    expect(zh['rail.previewTitle']).toBeTruthy()
  })
})
