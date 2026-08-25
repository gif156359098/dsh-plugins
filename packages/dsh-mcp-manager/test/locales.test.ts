import { describe, expect, it } from 'vitest'
import { zh, en } from '../src/client/locales.js'

describe('locales', () => {
  it('en 键集合与 zh 完全一致', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
  it('无空值文案', () => {
    for (const [k, v] of Object.entries(zh)) {
      expect(v, k).toBeTruthy()
    }
    for (const [k, v] of Object.entries(en)) {
      expect(v, k).toBeTruthy()
    }
  })
})
