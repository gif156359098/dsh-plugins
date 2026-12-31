// @vitest-environment node
import { existsSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import semver from 'semver'
import { describe, expect, it } from 'vitest'

const PKG_ROOT = fileURLToPath(new URL('../', import.meta.url))
const read = (relative: string): string => readFileSync(PKG_ROOT + relative, 'utf8')

interface PackageJson {
  name: string
  description: string
  exports: Record<string, string>
  files: string[]
  icon: string
  engines: { dsh: string }
  dsh: { bundle: { patch: string }; client?: unknown }
  peerDependencies: Record<string, string>
  devDependencies: Record<string, string>
}

const pkg = JSON.parse(read('package.json')) as PackageJson

describe('package.json 元信息', () => {
  it('包名、入口与组合包 patch 正确，host-only 包同时具备 locale/docs/icon 物料', () => {
    expect(pkg.name).toBe('@sb156359098/dsh-shell-niu')
    expect(pkg.exports['.']).toBe('./lib/index.js')
    expect(pkg.exports['./package.json']).toBe('./package.json')
    expect(pkg.exports['./locale/*.json']).toBe('./locale/*.json')
    expect(pkg.dsh.bundle.patch).toBe('./cordis.patch.yml')
    expect(pkg.dsh.client).toBeUndefined()
    expect(pkg.icon).toBe('./icon.svg')
    for (const entry of [
      'locale/*.json',
      'lib',
      'docs',
      'src',
      'cordis.patch.yml',
      'icon.svg',
      'README.md',
      'README.en.md',
    ]) {
      expect(pkg.files).toContain(entry)
    }
    expect(pkg.description).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('DSH 引擎区间接受 0.4.0-rc.1/rc.2，拒绝 0.4.1-alpha.1 与 0.5.x', () => {
    expect(pkg.engines.dsh).toBe('>=0.4.0-rc.1 <0.4.1-0')
    const range = pkg.engines.dsh
    expect(semver.satisfies('0.4.0-rc.1', range, { includePrerelease: true })).toBe(true)
    expect(semver.satisfies('0.4.0-rc.2', range, { includePrerelease: true })).toBe(true)
    expect(semver.satisfies('0.4.1-alpha.1', range, { includePrerelease: true })).toBe(false)
    expect(semver.satisfies('0.5.0', range, { includePrerelease: true })).toBe(false)
  })

  it('官方 peer/dev 依赖对齐 0.4.0-rc.2，不依赖 dsh-fastsh 或 @cmx666/dsh-niu-*', () => {
    const all = { ...pkg.peerDependencies, ...pkg.devDependencies }
    for (const name of [
      '@deepseek-ai/cordis',
      '@deepseek-ai/dsh-bash-local',
      '@deepseek-ai/dsh-sandbox',
      '@deepseek-ai/dsh-sandbox-policy',
      '@deepseek-ai/dsh-shell',
      '@deepseek-ai/dsh-subprocess',
    ]) {
      expect(pkg.peerDependencies[name]).toBeDefined()
      expect(pkg.devDependencies[name]).toBe(pkg.peerDependencies[name])
    }
    expect(all['@deepseek-ai/dsh-bash-local']).toBe('0.4.0-rc.2')
    expect(all['@deepseek-ai/dsh-sandbox']).toBe('0.4.0-rc.2')
    expect(all['@deepseek-ai/dsh-sandbox-policy']).toBe('0.4.0-rc.2')
    expect(all['@deepseek-ai/dsh-shell']).toBe('0.4.0-rc.2')
    expect(all['@deepseek-ai/dsh-subprocess']).toBe('0.4.0-rc.2')
    expect(Object.keys(all).some((name) => name.startsWith('@cmx666/'))).toBe(false)
    expect(Object.keys(all).includes('@sb156359098/dsh-fastsh')).toBe(false)
  })

  it('cordis.patch.yml 插入唯一 shell-niu 行且名称为包名', () => {
    const patch = read('cordis.patch.yml')
    const ids = [...patch.matchAll(/-\s*id:\s*(\S+)/g)].map((match) => match[1])
    expect(ids).toEqual(['shell-niu'])
    expect(patch).toContain("name: '@sb156359098/dsh-shell-niu'")
  })
})

describe('locale 与详情文档', () => {
  for (const [lang, detail] of [
    ['zh', 'docs/DETAIL.zh.md'],
    ['en', 'docs/DETAIL.md'],
  ] as const) {
    it(`locale/${lang}.json 提供非空标题/描述且 detail 指向存在的纯 Markdown`, () => {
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
