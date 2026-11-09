import { describe, expect, it } from 'vitest'
import { applyPatch } from '../src/routes.js'
import { normalizeData } from '../src/data.js'

describe('applyPatch', () => {
  const base = normalizeData({ phrases: [{ text: 'one' }] })

  it('replaces phrases when provided', () => {
    const next = applyPatch(base, { phrases: [{ text: 'two', action: 'send' }] })
    expect(next?.phrases.map((item) => item.text)).toEqual(['two'])
    expect(next?.phrases[0]?.action).toBe('send')
  })

  it('replaces mining but keeps counts only when valid', () => {
    const next = applyPatch(base, {
      mining: { counts: { hi: { count: 2, lastAt: 1 } }, ignored: [] },
    })
    expect(next?.mining.counts.hi).toEqual({ count: 2, lastAt: 1 })
    expect(next?.phrases.map((item) => item.text)).toEqual(['one'])
  })

  it('rejects malformed or empty patches', () => {
    expect(applyPatch(base, {})).toBeUndefined()
    expect(applyPatch(base, { phrases: 'no' })).toBeUndefined()
    expect(applyPatch(base, { mining: null })).toBeUndefined()
    expect(applyPatch(base, { unknown: 1 })).toBeUndefined()
  })
})
