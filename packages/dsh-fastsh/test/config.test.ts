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
  it('缺省值：persistent=true, discoveryMode=eager, replaceOfficialTools=false, preserveOfficialBash=false, timeoutMs=60000, fastshPath 空', () => {
    expect(readSettings(undefined)).toEqual({
      persistent: true,
      fastshPath: '',
      discoveryMode: DEFAULT_DISCOVERY_MODE,
      replaceOfficialTools: false,
      preserveOfficialBash: false,
      timeoutMs: DEFAULT_TIMEOUT_MS,
    })
    expect(DEFAULT_DISCOVERY_MODE).toBe('eager')
  })

  it('persistent 关闭与字符串空白裁剪', () => {
    const settings = readSettings({
      persistent: field(false),
      fastshPath: field('  C:\\tools\\fastsh.exe  '),
      discoveryMode: field('on-demand'),
      replaceOfficialTools: field(true),
      preserveOfficialBash: field(true),
      timeoutMs: field(5000),
    })
    expect(settings).toEqual({
      persistent: false,
      fastshPath: 'C:\\tools\\fastsh.exe',
      discoveryMode: 'on-demand',
      replaceOfficialTools: true,
      preserveOfficialBash: true,
      timeoutMs: 5000,
    })
  })

  it('非法 discoveryMode 回落默认 eager，超界 timeout 被夹紧', () => {
    const settings = readSettings({
      persistent: field(undefined),
      fastshPath: field(undefined),
      discoveryMode: field('weird'),
      replaceOfficialTools: field(undefined),
      preserveOfficialBash: field(undefined),
      timeoutMs: field(10),
    })
    expect(settings.discoveryMode).toBe('eager')
    expect(settings.timeoutMs).toBe(MIN_TIMEOUT_MS)
    expect(
      readSettings({
        persistent: field(true),
        fastshPath: field(''),
        discoveryMode: field('eager'),
        replaceOfficialTools: field(undefined),
        preserveOfficialBash: field(undefined),
        timeoutMs: field(99999999),
      }).timeoutMs,
    ).toBe(MAX_TIMEOUT_MS)
  })

  it('Config schema 默认值包含 persistent=true', () => {
    const resolved = Config({} as never) as unknown as {
      persistent: { get(): boolean }
      timeoutMs: { get(): number }
      discoveryMode: { get(): string }
      replaceOfficialTools: { get(): boolean }
      preserveOfficialBash: { get(): boolean }
    }
    expect(resolved.persistent.get()).toBe(true)
    expect(resolved.timeoutMs.get()).toBe(DEFAULT_TIMEOUT_MS)
    expect(resolved.discoveryMode.get()).toBe('eager')
    expect(resolved.replaceOfficialTools.get()).toBe(false)
    expect(resolved.preserveOfficialBash.get()).toBe(false)
  })
})
