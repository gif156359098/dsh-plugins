import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DATA,
  MAX_MINING_COUNTS,
  candidatesOf,
  evictCounts,
  normalizeData,
  normalizeMining,
  normalizePhrases,
  type MiningLimits,
} from '../src/data.js'

const limits: MiningLimits = {
  miningEnabled: true,
  maxPhraseLength: 20,
  minOccurrences: 3,
  miningLimit: 20,
}

describe('normalizePhrases', () => {
  it('trims text, drops empty/overlong entries, dedupes and reorders', () => {
    const phrases = normalizePhrases([
      { id: 'a', text: '  hello  ', order: 9, action: 'send' },
      { id: 'b', text: '   ', order: 1 },
      { id: 'c', text: 'x'.repeat(201) },
      { id: 'd', text: 'hello', action: 'bogus' },
      { id: 'e', text: 'world', action: 'insert' },
    ])
    expect(phrases.map((item) => item.text)).toEqual(['hello', 'world'])
    expect(phrases.map((item) => item.order)).toEqual([0, 1])
    expect(phrases[0]).toMatchObject({ id: 'a', action: 'send' })
    expect(phrases[1]?.action).toBe('insert')
  })

  it('generates ids when missing', () => {
    const phrases = normalizePhrases([{ text: 'hi' }])
    expect(phrases).toHaveLength(1)
    expect(phrases[0]?.id).toMatch(/^p_/)
  })
})

describe('normalizeMining / evictCounts', () => {
  it('keeps only positive integer counts', () => {
    const mining = normalizeMining({
      counts: { a: { count: 2, lastAt: 10 }, b: { count: 0, lastAt: 1 }, c: 'nope' },
      ignored: ['a', 'a'],
    })
    expect(mining.counts).toEqual({ a: { count: 2, lastAt: 10 } })
    expect(mining.ignored).toEqual(['a'])
  })

  it('evicts the oldest entries beyond the cap', () => {
    const counts: Record<string, { count: number; lastAt: number }> = {}
    for (let index = 0; index < MAX_MINING_COUNTS + 1; index += 1) {
      counts['k' + index] = { count: 1, lastAt: index }
    }
    evictCounts(counts)
    expect(Object.keys(counts)).toHaveLength(MAX_MINING_COUNTS)
    expect(counts['k0']).toBeUndefined()
    expect(counts['k1']).toBeDefined()
  })
})

describe('candidatesOf', () => {
  it('applies threshold, length, existing, ignored and sort/limit', () => {
    const data = normalizeData({
      phrases: [{ text: 'already' }],
      mining: {
        counts: {
          already: { count: 9, lastAt: 1 },
          ignored: { count: 9, lastAt: 1 },
          longlonglonglonglonglong: { count: 9, lastAt: 1 },
          b: { count: 3, lastAt: 5 },
          a: { count: 4, lastAt: 4 },
          c: { count: 4, lastAt: 6 },
          tooFew: { count: 2, lastAt: 9 },
        },
        ignored: ['ignored'],
      },
    })
    expect(candidatesOf(data, limits).map((item) => item.text)).toEqual(['c', 'a', 'b'])
    expect(candidatesOf(data, { ...limits, miningEnabled: false })).toEqual([])
    expect(candidatesOf(data, { ...limits, miningLimit: 1 }).map((item) => item.text)).toEqual([
      'c',
    ])
  })
})

describe('normalizeData', () => {
  it('always returns version 1 and empty defaults', () => {
    expect(normalizeData(undefined)).toEqual(DEFAULT_DATA)
    expect(normalizeData({ phrases: 'no', mining: 1 }).phrases).toEqual([])
  })
})
