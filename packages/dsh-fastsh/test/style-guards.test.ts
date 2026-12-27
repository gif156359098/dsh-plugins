// @vitest-environment node
/**
 * 样式与文案守卫：CSS Modules 的类名、design token、边框宽度与文案键都不会被
 * typecheck 抓到（删类后引用会渲染成 className="undefined"），所以在这里做双向校验。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.js'

const CLIENT = fileURLToPath(new URL('../src/client/', import.meta.url))
const read = (file: string): string => readFileSync(CLIENT + file, 'utf8')

/** 组件文件 ↔ 样式模块。 */
const PAIRS: readonly (readonly [string, string])[] = [
  ['ConfigCard.tsx', 'config.module.css'],
  ['EngineSection.tsx', 'config.module.css'],
]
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
  it('边框只允许 0.5px（控件边框允许 1px，装饰环允许 1.5px）', () => {
    const violations: string[] = []
    for (const file of cssFiles) {
      const source = read(file)
      for (const rule of source.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        const selector = rule[1].trim()
        const body = rule[2]
        for (const match of body.matchAll(/border(?:-(?:top|right|bottom|left))?:\s*([\d.]+)px/g)) {
          const width = match[1]
          const declaration = body.slice(match.index).split(/[;\n}]/)[0]
          if (width === '0.5') continue
          if (
            width === '1' &&
            (declaration.includes('dashed') || /button|save|primary|dot|ring/i.test(selector))
          )
            continue
          if (width === '1.5' && /dot|ring/i.test(selector)) continue
          violations.push(`${file} ${selector}: ${width}px`)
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
    const css = read('config.module.css')
    const hoverOutside = [...css.matchAll(/:hover/g)].filter((match) => {
      const before = css.slice(0, match.index ?? 0)
      const open = before.lastIndexOf('@media (hover: hover)')
      if (open < 0) return true
      // 该 @media 块必须仍处于打开状态（其后的 { 比 } 多）
      const block = before.slice(open)
      return (block.match(/\{/g) ?? []).length <= (block.match(/\}/g) ?? []).length
    })
    expect(hoverOutside).toEqual([])
  })

  it('恢复默认是 12px 文本链接', () => {
    const css = read('config.module.css')
    const reset = css.match(/\.reset\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(reset).toContain('font-size: 12px')
    expect(reset).toContain('line-height: 1.5')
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
      expect(placeholders(zh[key])).toEqual(placeholders(en[key]))
    }
  })
})
