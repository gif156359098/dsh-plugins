import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, parseFoldSettings } from '../src/client/settings.js'

describe('parseFoldSettings', () => {
  it('undefined / 空对象 → 默认值', () => {
    expect(parseFoldSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    expect(parseFoldSettings({})).toEqual(DEFAULT_SETTINGS)
  })

  it('显式 false 生效（开关语义：只有严格 false 才关闭）', () => {
    const parsed = parseFoldSettings({ enabled: false, autoLoadOlder: 0, recycle: 0 })
    expect(parsed.enabled).toBe(false)
    expect(parsed.autoLoadOlder).toBe(true)
    expect(parsed.recycle).toBe(true)
  })

  it('数值字段做边界钳制：越界/非数字回退默认值', () => {
    expect(parseFoldSettings({ loadTriggerScreens: 5 }).loadTriggerScreens).toBe(5)
    expect(parseFoldSettings({ loadTriggerScreens: 0 }).loadTriggerScreens).toBe(
      DEFAULT_SETTINGS.loadTriggerScreens,
    )
    expect(parseFoldSettings({ loadTriggerScreens: 99 }).loadTriggerScreens).toBe(20)
    expect(parseFoldSettings({ loadTriggerScreens: 'x' }).loadTriggerScreens).toBe(
      DEFAULT_SETTINGS.loadTriggerScreens,
    )
    expect(parseFoldSettings({ recycleDelaySeconds: 9 }).recycleDelaySeconds).toBe(
      DEFAULT_SETTINGS.recycleDelaySeconds,
    )
    expect(parseFoldSettings({ recycleDelaySeconds: 99999 }).recycleDelaySeconds).toBe(3600)
    expect(parseFoldSettings({ recycleDelaySeconds: Number.NaN }).recycleDelaySeconds).toBe(
      DEFAULT_SETTINGS.recycleDelaySeconds,
    )
  })
})
