import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = dirname(fileURLToPath(import.meta.url))
const raw = readFileSync(join(HERE, '../src/client/theme.css'), 'utf8')
// 断言前剥掉注释：顶部说明里同时提到了 `body[data-ds-dark-theme]` 与
// `prefers-color-scheme`，不剥的话 indexOf/not.toContain 都会命中注释（实测踩到）。
const css = raw.replace(/\/\*[\s\S]*?\*\//g, '')

/** 颜色类：明暗两套都必须有（深色块的全部职责就是覆盖它们）。 */
const COLOR_KEYS = [
  '--tt-brand',
  '--tt-brand-strong',
  '--tt-brand-soft',
  '--tt-bg',
  '--tt-bg-raised',
  '--tt-bg-sunken',
  '--tt-border',
  '--tt-border-soft',
  '--tt-text',
  '--tt-text-secondary',
  '--tt-text-tertiary',
  '--tt-danger',
  '--tt-warning',
  '--tt-heat-0',
  '--tt-heat-1',
  '--tt-heat-2',
  '--tt-heat-3',
  '--tt-heat-4',
]

/** 非颜色类：只在浅色块定义一次，深色块**不该**重复（见"深色块只覆盖 token"那条）。 */
const STATIC_KEYS = [
  '--tt-text-hero',
  '--tt-text-h1',
  '--tt-text-label',
  '--tt-radius-sm',
  '--tt-radius-md',
  '--tt-radius-lg',
  '--tt-space-1',
  '--tt-space-4',
  '--tt-space-6',
]

describe('theme.css（P3 Task 1）', () => {
  it('浅色与深色两套 token 都齐全', () => {
    // 按行首锚定选择器，避免命中别处的同名片段
    const m = /(^|\n)body\[data-ds-dark-theme\]\s*\{/.exec(css)
    expect(m).not.toBeNull()
    const darkAt = m!.index
    const light = css.slice(0, darkAt)
    const dark = css.slice(darkAt)
    for (const k of [...COLOR_KEYS, ...STATIC_KEYS]) {
      expect(light, '浅色缺 ' + k).toContain(k + ':')
    }
    for (const k of COLOR_KEYS) {
      expect(dark, '深色缺 ' + k).toContain(k + ':')
    }
    for (const k of STATIC_KEYS) {
      expect(dark, '深色不该重复定义 ' + k).not.toContain(k + ':')
    }
  })

  it('深色不靠 prefers-color-scheme（DSH 主题不是媒体查询驱动）', () => {
    expect(css).not.toContain('prefers-color-scheme')
  })

  it('深色块只覆盖 token，不重复定义布局属性', () => {
    const dark = css.slice(/(^|\n)body\[data-ds-dark-theme\]\s*\{/.exec(css)!.index)
    expect(dark).not.toContain('font-size')
    expect(dark).not.toContain('border-radius')
  })
})
