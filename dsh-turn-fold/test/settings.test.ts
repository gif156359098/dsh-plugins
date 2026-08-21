import { describe, expect, it } from 'vitest'
import { parseFoldSettings } from '../src/client/settings.js'

describe('parseFoldSettings', () => {
  it('undefined/空对象 → 全默认 true', () => {
    expect(parseFoldSettings(undefined)).toEqual({ enabled: true, autoFold: true })
    expect(parseFoldSettings({})).toEqual({ enabled: true, autoFold: true })
  })

  it('显式 false 生效', () => {
    expect(parseFoldSettings({ enabled: false, autoFold: false })).toEqual({
      enabled: false,
      autoFold: false,
    })
  })

  it('非法类型（字符串/数字）→ 回落默认 true，不抛错', () => {
    expect(parseFoldSettings({ enabled: 'yes', autoFold: 0 })).toEqual({
      enabled: true,
      autoFold: true,
    })
  })

  it('null 值 → 默认 true', () => {
    expect(parseFoldSettings({ enabled: null })).toEqual({ enabled: true, autoFold: true })
  })
})
