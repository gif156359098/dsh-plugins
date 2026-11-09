/**
 * 钉子：SETTINGS_NAMESPACE 必须等于本包 cordis.patch.yml 的行 id。
 * 写错的表现是插件配置卡恒显示「不可配置」（status: 'unavailable'），静默且 typecheck 不报。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SETTINGS_NAMESPACE } from '../src/client/settings.js'

describe('SETTINGS_NAMESPACE', () => {
  it('等于 cordis.patch.yml 的行 id', () => {
    const yml = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
    const ids = [...yml.matchAll(/^\s*-?\s*id:\s*(\S+)\s*$/gm)].map((m) => m[1])
    expect(ids).toContain(SETTINGS_NAMESPACE)
  })
})
