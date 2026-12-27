import { describe, expect, it } from 'vitest'
import {
  Config,
  DEFAULT_DISCOVERY_MODE,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  readSettings,
} from '../src/config.js'

const field = <T>(value: T) => ({ get: () => value }) as never

describe('readSettings', () => {
  it('缺省值：persistent=true, discoveryMode=on-demand, timeoutMs=60000, fastshPath 空', () => {
    expect(readSettings(undefined)).toEqual({
      persistent: true,
      fastshPath: '',
      discoveryMode: DEFAULT_DISCOVERY_MODE,
      timeoutMs: DEFAULT_TIMEOUT_MS,
    })
  })

  it('persistent 关闭与字符串空白裁剪', () => {
    const settings = readSettings({
      persistent: field(false),
      fastshPath: field('  C:\\tools\\fastsh.exe  '),
      discoveryMode: field('eager'),
      timeoutMs: field(5000),
    })
    expect(settings).toEqual({
      persistent: false,
      fastshPath: 'C:\\tools\\fastsh.exe',
      discoveryMode: 'eager',
      timeoutMs: 5000,
    })
  })

  it('非法 discoveryMode 回落 on-demand，超界 timeout 被夹紧', () => {
    const settings = readSettings({
      persistent: field(undefined),
      fastshPath: field(undefined),
      discoveryMode: field('weird'),
      timeoutMs: field(10),
    })
    expect(settings.discoveryMode).toBe('on-demand')
    expect(settings.timeoutMs).toBe(MIN_TIMEOUT_MS)
    expect(
      readSettings({
        persistent: field(true),
        fastshPath: field(''),
        discoveryMode: field('eager'),
        timeoutMs: field(99999999),
      }).timeoutMs,
    ).toBe(MAX_TIMEOUT_MS)
  })

  it('Config schema 默认值包含 persistent=true', () => {
    const resolved = Config({} as never) as unknown as {
      persistent: { get(): boolean }
      timeoutMs: { get(): number }
      discoveryMode: { get(): string }
    }
    expect(resolved.persistent.get()).toBe(true)
    expect(resolved.timeoutMs.get()).toBe(DEFAULT_TIMEOUT_MS)
    expect(resolved.discoveryMode.get()).toBe('on-demand')
  })
})
