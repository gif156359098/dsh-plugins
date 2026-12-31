// @vitest-environment node
/**
 * 包元信息与 settings 命名空间钉子：
 * - cordis.patch.yml 的行 id 必须等于 client 的 SETTINGS_NAMESPACE；
 * - 槽位键必须等于组合包名；
 * - locale / icon / exports / files 的硬约束缺了会静默失败。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { NS } from '../src/client/locales.js'
import { SETTINGS_NAMESPACE, SLOT_KEY } from '../src/client/settings.js'

const PKG_ROOT = fileURLToPath(new URL('../', import.meta.url))
const read = (relative: string): string => readFileSync(PKG_ROOT + relative, 'utf8')

interface PackageJson {
  name: string
  description: string
  exports: Record<string, string>
  files: string[]
  icon: string
  engines: { dsh: string }
  dsh: { bundle: { patch: string }; client: { platform: string } }
}

const pkg = JSON.parse(read('package.json')) as PackageJson

describe('settings namespace 与槽位键', () => {
  it('cordis.patch.yml 的行 id 等于 SETTINGS_NAMESPACE', () => {
    const patch = read('cordis.patch.yml')
    const match = /-\s*id:\s*(\S+)/.exec(patch)
    expect(match?.[1]).toBe(SETTINGS_NAMESPACE)
    expect(SETTINGS_NAMESPACE).toBe('dsh-fastsh')
  })

  it('patch 里的插件名等于包名，槽位键等于组合包名', () => {
    const patch = read('cordis.patch.yml')
    const match = /name:\s*['"]?([^'"\s]+)/.exec(patch)
    expect(match?.[1]).toBe(pkg.name)
    expect(SLOT_KEY).toBe(pkg.name)
    expect(SLOT_KEY).toBe('@sb156359098/dsh-fastsh')
  })

  it('字典命名空间与 patch 行 id 相互独立且非空', () => {
    expect(NS).toBe('fastsh')
    expect(NS).not.toBe(SETTINGS_NAMESPACE)
  })
})

describe('package.json 元信息', () => {
  it('exports 含 locale 通配与 client 入口', () => {
    expect(pkg.exports['./locale/*.json']).toBe('./locale/*.json')
    expect(pkg.exports['.']).toBe('./lib/index.js')
    expect(pkg.exports['./client']).toBe('./lib/client.js')
    expect(pkg.exports['./package.json']).toBe('./package.json')
  })

  it('files 收录 locale、docs、icon 并排除 .css-src 中间产物', () => {
    for (const entry of [
      'locale/*.json',
      'lib',
      '!lib/.css-src',
      'docs',
      'src',
      'vendor/fastsh',
      'cordis.patch.yml',
      'icon.svg',
    ]) {
      expect(pkg.files).toContain(entry)
    }
  })

  it('description 只写英文；engines / dsh 元数据正确', () => {
    expect(pkg.description).not.toMatch(/[\u4e00-\u9fff]/)
    expect(pkg.description.length).toBeGreaterThan(10)
    expect(pkg.engines.dsh).toBe('>=0.4.0-rc.1 <0.4.1-0')
    expect(pkg.dsh.bundle.patch).toBe('./cordis.patch.yml')
    expect(pkg.dsh.client.platform).toBe('web')
    expect(pkg.icon).toBe('./icon.svg')
  })
})

describe('locale 与 docs', () => {
  for (const [lang, detail] of [
    ['zh', 'docs/DETAIL.zh.md'],
    ['en', 'docs/DETAIL.md'],
  ] as const) {
    it(`locale/${lang}.json 形状正确且 detail 指向存在的纯 Markdown`, () => {
      const locale = JSON.parse(read(`locale/${lang}.json`)) as {
        meta?: { title?: unknown; description?: unknown; detail?: unknown }
      }
      expect(locale.meta).toBeDefined()
      expect(typeof locale.meta?.title).toBe('string')
      expect((locale.meta?.title as string).trim().length).toBeGreaterThan(0)
      expect(typeof locale.meta?.description).toBe('string')
      expect((locale.meta?.description as string).trim().length).toBeGreaterThan(0)
      expect(locale.meta?.detail).toBe(detail)
      expect(existsSync(PKG_ROOT + detail)).toBe(true)
      const markdown = read(detail)
      expect(markdown.trim().length).toBeGreaterThan(50)
      expect(markdown.trimStart().startsWith('#')).toBe(true)
    })
  }
})

describe('icon.svg', () => {
  it('36×36 画布、纯填充无描边、体积不超过 256KiB', () => {
    const svg = read('icon.svg')
    expect(svg).toContain('viewBox="0 0 36 36"')
    expect(svg).toContain('width="36"')
    expect(svg).toContain('height="36"')
    expect(svg).not.toMatch(/\sstroke=/)
    expect(svg).not.toContain('<image')
    expect(statSync(PKG_ROOT + 'icon.svg').size).toBeLessThanOrEqual(256 * 1024)
  })
})
