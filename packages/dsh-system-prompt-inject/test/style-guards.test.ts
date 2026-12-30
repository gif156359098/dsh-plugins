// @vitest-environment node
/** 样式与文案守卫：CSS Modules 类名、design token、边框宽度与文案键都不会被 typecheck 抓到。 */
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.js'

const CLIENT = fileURLToPath(new URL('../src/client/', import.meta.url))
const read = (file: string): string => readFileSync(CLIENT + file, 'utf8')

const PAIRS: readonly (readonly [string, string])[] = [['SystemPromptCard.tsx', 'card.module.css']]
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

  it('字重不超过 500', () => {
    for (const match of allCss.matchAll(/font-weight:\s*(\d+)/g)) {
      expect(Number(match[1])).toBeLessThanOrEqual(500)
    }
  })
})

describe('locales', () => {
  it('中英文键集合完全一致', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  })

  it('tsx 里用到的文案键都有定义', () => {
    const used = new Set(
      PAIRS.flatMap(([tsx]) =>
        [...read(tsx).matchAll(/(?<![A-Za-z])t\('([a-zA-Z.]+)'/g)].map((match) => match[1]),
      ),
    )
    expect(used.size).toBeGreaterThan(0)
    expect([...used].filter((key) => !(key in zh))).toEqual([])
  })

  it('文案占位符两边一致', () => {
    const placeholders = (text: string): string[] =>
      [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
    for (const key of Object.keys(zh) as (keyof typeof zh)[]) {
      expect(placeholders(zh[key]), key).toEqual(placeholders(en[key]))
    }
  })

  it('界面文案不出现底层技术术语（普通用户可读）', () => {
    const forbidden = ['complete', 'section', 'order', 'global', 'interpolate', 'scopeMode']
    for (const [key, value] of [...Object.entries(zh), ...Object.entries(en)]) {
      const lower = value.toLowerCase()
      for (const word of forbidden) {
        expect(lower.includes(word), `${key} contains ${word}`).toBe(false)
      }
    }
  })
})
