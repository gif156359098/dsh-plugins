import { describe, expect, it } from 'vitest'
import {
  MAX_MINING_COUNTS,
  normalizeData,
  recordMining,
  type QuickPhrasesData,
} from '../src/data.js'

function empty(): QuickPhrasesData {
  return normalizeData(undefined)
}

describe('recordMining', () => {
  it('counts trimmed text and keeps the latest timestamp', () => {
    const data = empty()
    expect(recordMining(data, '  hello  ', 20)).toBe(true)
    expect(recordMining(data, 'hello', 20)).toBe(true)
    expect(data.mining.counts.hello?.count).toBe(2)
    expect(data.mining.counts.hello?.lastAt).toBeGreaterThan(0)
  })

  it('ignores empty, whitespace-only, and over-long input', () => {
    const data = empty()
    expect(recordMining(data, '   ', 20)).toBe(false)
    expect(recordMining(data, 'abcdef', 3)).toBe(false)
    expect(Object.keys(data.mining.counts)).toHaveLength(0)
  })

  it('evicts the oldest entry when the count table overflows', () => {
    const data = empty()
    for (let index = 0; index < MAX_MINING_COUNTS; index += 1) {
      data.mining.counts[`k${index}`] = { count: 1, lastAt: index }
    }
    expect(recordMining(data, 'fresh', 20)).toBe(true)
    expect(Object.keys(data.mining.counts)).toHaveLength(MAX_MINING_COUNTS)
    expect(data.mining.counts.k0).toBeUndefined()
    expect(data.mining.counts.fresh).toBeDefined()
  })
})
