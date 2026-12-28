// @vitest-environment node
/** 样式与文案守卫：CSS Modules 类名、design token、边框宽度与文案键都不会被 typecheck 抓到。 */
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BACKEND_KINDS } from '../src/shared.js'
import { en, zh } from '../src/client/locales.js'

const CLIENT = fileURLToPath(new URL('../src/client/', import.meta.url))
const read = (file: string): string => readFileSync(CLIENT + file, 'utf8')

const PAIRS: readonly (readonly [string, string])[] = [['WebSearchCard.tsx', 'card.module.css']]
const cssFiles = [...new Set(PAIRS.map(([, css]) => css))]
const allCss = cssFiles.map(read).join('\n')

function definedClasses(source: string): string[] {
  return [...source.matchAll(/\.([a-zA-Z][A-Za-z0-9_-]*)/g)].map((match) => match[1])
}

function usedClasses(source: string): string[] {
  return [...source.matchAll(/\bstyles\.([A-Za-z][A-Za-z0-9]*)/g)].map((match) => match[1])
}

describe('CSS Modules 配对', () => {
  it('每个组件都有样式模块，且文件都在', () => {
    const present = new Set(readdirSync(CLIENT))
    for (const [tsx, css] of PAIRS) {
      expect(present.has(tsx), tsx).toBe(true)
      expect(present.has(css), css).toBe(true)
    }
  })

  for (const css of cssFiles) {
    it(`${css} 的类名与引用双向一致`, () => {
      const used = new Set(
        PAIRS.filter(([, file]) => file === css).flatMap(([tsx]) => usedClasses(read(tsx))),
      )
      const defined = new Set(definedClasses(read(css)))
      expect([...defined].filter((name) => !used.has(name))).toEqual([])
      expect([...used].filter((name) => !defined.has(name))).toEqual([])
    })
  }
})

describe('design token 与几何', () => {
  it('边框只允许 0.5px', () => {
    const violations: string[] = []
    for (const file of cssFiles) {
      const source = read(file)
      for (const rule of source.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        const selector = rule[1].trim()
        const body = rule[2]
        for (const match of body.matchAll(/border(?:-(?:top|right|bottom|left))?:\s*([\d.]+)px/g)) {
          if (match[1] !== '0.5') violations.push(`${file} ${selector}: ${match[1]}px`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('不出现旧 token，也不硬编码颜色', () => {
    for (const forbidden of [
      '--dsw-alias-border-l1',
      '--dsw-alias-bg-card',
      '--dsw-alias-accent-solid',
      '--dsw-alias-badge-bg',
      '--dsw-font-',
      '--dsw-alias-bg-layer-4',
      '--dsw-alias-label-error',
    ]) {
      expect(allCss.includes(forbidden)).toBe(false)
    }
    expect(allCss.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull()
  })

  it(':hover 规则都包在 @media (hover: hover) 内', () => {
    const css = read('card.module.css')
    const hoverOutside = [...css.matchAll(/:hover/g)].filter((match) => {
      const before = css.slice(0, match.index ?? 0)
      const open = before.lastIndexOf('@media (hover: hover)')
      if (open < 0) return true
      const block = before.slice(open)
      return (block.match(/\{/g) ?? []).length <= (block.match(/\}/g) ?? []).length
    })
    expect(hoverOutside).toEqual([])
  })

  it('恢复默认是 12px 文本链接', () => {
    const css = read('card.module.css')
    const reset = css.match(/\.reset\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(reset).toContain('font-size: 12px')
    expect(reset).toContain('line-height: 1.5')
  })

  it('后端卡片使用官方设置卡片材质与折叠头几何', () => {
    const css = read('card.module.css')
    const card = css.match(/\.backendCard\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(card).toContain('border: 0.5px solid var(--dsw-alias-settings-card-stroke)')
    expect(card).toContain('border-radius: var(--dsw-radius-xl)')
    expect(card).toContain('background: var(--dsw-alias-settings-card-fill)')
    const summary = css.match(/\.backendSummary\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(summary).toContain('min-height: 64px')
    expect(summary).toContain('padding: 12px 16px 12px 48px')
    expect(css).toContain(".backendSummary[aria-expanded='true']")
    expect(css).toContain('background: var(--dsw-alias-bg-module-platform)')
  })

  it('外链使用官方链接 token、图标与点状下划线', () => {
    const css = read('card.module.css')
    const link = css.match(/\.tipLink\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(link).toContain('color: var(--dsw-alias-link)')
    expect(link).toContain('text-decoration: none')
    expect(css).toContain('text-decoration: underline dotted')
    expect(css).toContain('text-underline-offset: 3px')
    expect(read('WebSearchCard.tsx')).toContain('LinkIconMedium')
  })

  it('折叠箭头遵循 prefers-reduced-motion', () => {
    const css = read('card.module.css')
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.chevron[\s\S]*?transition: none/,
    )
  })
})

describe('locales', () => {
  it('中英文键集合完全一致', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  })

  it('tsx 里用到的文案键都有定义，且六家免费提示齐全', () => {
    const used = new Set(
      PAIRS.flatMap(([tsx]) =>
        [...read(tsx).matchAll(/(?<![A-Za-z])t\('([a-zA-Z.]+)'/g)].map((match) => match[1]),
      ),
    )
    expect(used.size).toBeGreaterThan(0)
    expect([...used].filter((key) => !(key in zh))).toEqual([])
    for (const kind of BACKEND_KINDS) {
      expect(`tips.free.${kind}` in zh).toBe(true)
      expect(`tips.free.${kind}` in en).toBe(true)
    }
  })

  it('文案占位符两边一致', () => {
    const placeholders = (text: string): string[] =>
      [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
    for (const key of Object.keys(zh) as (keyof typeof zh)[]) {
      expect(placeholders(zh[key]), key).toEqual(placeholders(en[key]))
    }
  })
})
