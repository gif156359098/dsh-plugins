import { describe, expect, it } from 'vitest'
import { parseTimelineSettings } from '../src/client/settings.js'

describe('parseTimelineSettings', () => {
  it('空值回退默认：enabled=true、side=right', () => {
    expect(parseTimelineSettings(undefined)).toEqual({ enabled: true, side: 'right' })
    expect(parseTimelineSettings(null)).toEqual({ enabled: true, side: 'right' })
    expect(parseTimelineSettings({})).toEqual({ enabled: true, side: 'right' })
  })

  it('读取合法值', () => {
    expect(parseTimelineSettings({ enabled: false, side: 'left' })).toEqual({
      enabled: false,
      side: 'left',
    })
  })

  it('非法字段回退默认', () => {
    expect(parseTimelineSettings({ enabled: 'yes', side: 'top' })).toEqual({
      enabled: true,
      side: 'right',
    })
    expect(parseTimelineSettings({ side: 'left' })).toEqual({ enabled: true, side: 'left' })
  })
})
