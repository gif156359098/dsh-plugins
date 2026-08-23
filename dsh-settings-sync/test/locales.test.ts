import { describe, expect, it } from 'vitest'
import { NS, en, zh } from '../src/client/locales.js'

describe('locales', () => {
  it('NS 与 host namespace 一致', () => {
    expect(NS).toBe('settings-sync')
  })
  it('中英键集合一致', () => {
    const flat = (o: Record<string, unknown>, prefix = ''): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === 'object' && v !== null
          ? flat(v as Record<string, unknown>, `${prefix}${k}.`)
          : [`${prefix}${k}`],
      )
    expect(flat(en).sort()).toEqual(flat(zh).sort())
  })
})
