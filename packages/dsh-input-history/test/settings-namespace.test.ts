/**
 * 钉子：SETTINGS_NAMESPACE 必须等于本包 cordis.patch.yml 的行 id。
 *
 * 0.1.7-alpha.1 起官方 settings 的 namespace = profile 插件条目 id，客户端
 * `ctx.configForms.get(id)` 与 host schema 的收集都按它对齐；写错的表现是
 * 设置卡片恒显示「不可配置」（status: 'unavailable'），静默、无异常、typecheck 也
 * 抓不到 —— 故用这条测试把两个来源钉在一起。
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
