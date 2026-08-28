// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// token 红线断言直接读 .module.css 源文件：构建期 lightningcss 只做哈希
// scoping 与压缩，不改变声明内容；注入幂等由 scripts/css-modules.mjs 的
// compileCssModule 保证（试点插件已有单测覆盖），此处不再断言注入 DOM。
const readCss = (name: string): string =>
  readFileSync(new URL('../src/client/' + name, import.meta.url), 'utf8')

const allCss = () =>
  ['usage-card', 'trigger', 'dashboard', 'charts'].map((n) => readCss(n + '.module.css')).join('\n')

describe('样式 token 红线（.module.css 源文件）', () => {
  it('使用官方 label-error token，绝不使用废弃的 state-error token', () => {
    const text = allCss()
    expect(text).toContain('var(--dsw-alias-label-error)')
    expect(text).not.toContain('var(--dsw-alias-state-error-primary)')
  })
  it('卡片 hover/open 态保持在官方边框/底色 token 上', () => {
    const css = readCss('usage-card.module.css')
    expect(css).toContain('.card:hover')
    expect(css).toContain('border-color: var(--dsw-alias-label-dimmed)')
    expect(css).toContain('.cardOpen')
    expect(css).toContain('background: var(--dsw-alias-bg-layer-2)')
  })
  it('峰/闲胶囊保留图表蓝色系（有意硬编码 65,118,230）', () => {
    const css = readCss('dashboard.module.css')
    // 兼容逗号/空格两种 rgb 语法；守护意图：胶囊必须保持图表蓝色系，禁止误改绿色
    expect(css).toMatch(/65[,\s]+118[,\s]+230/)
    expect(css).not.toContain('46, 158, 91')
    expect(css).not.toContain('46 158 91')
  })
})
