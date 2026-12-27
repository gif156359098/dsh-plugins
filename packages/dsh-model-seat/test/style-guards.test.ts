// @vitest-environment node
/**
 * 样式与文案守卫：CSS Modules 的类名、design token、边框宽度、硬编码色与
 * 文案键都不会被 typecheck 抓到（引用不存在的类名会渲染成 className="undefined"），
 * 所以在这里做双向校验。
 *
 * 本包在 2026-11-29 拆成「容器 + 三个控件」，故按
 * `<组件>.tsx` ↔ `<样式>.module.css` 的配对表逐对校验（哈希命名空间已按文件区分，
 * 但跨文件的死类/未定义类照样要抓）。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.js'

const CLIENT = fileURLToPath(new URL('../src/client/', import.meta.url))

/** 组件文件 ↔ 它的样式模块。 */
const PAIRS: readonly (readonly [string, string])[] = [
  ['ModelSeat.tsx', 'seat.module.css'],
  ['ModelMenu.tsx', 'menu.module.css'],
  ['EffortSlider.tsx', 'effort.module.css'],
  ['TeamSwitch.tsx', 'team.module.css'],
  ['SeatCard.tsx', 'seat-card.module.css'],
]

const read = (file: string): string => readFileSync(CLIENT + file, 'utf8')
const cssFiles = PAIRS.map(([, css]) => css)
const tsxFiles = PAIRS.map(([tsx]) => tsx)
const allCss = cssFiles.map(read).join('\n')
const allTsx = tsxFiles.map(read).join('\n')

/** CSS 里定义的全部类名。 */
function definedClasses(source: string): string[] {
  return [...source.matchAll(/\.([a-zA-Z][A-Za-z0-9_-]*)/g)].map((match) => match[1])
}

/** tsx 里通过 css.X 引用的类名。 */
function usedClasses(source: string): string[] {
  return [...source.matchAll(/\bcss\.([A-Za-z][A-Za-z0-9]*)/g)].map((match) => match[1])
}

describe('CSS Modules 配对', () => {
  it('每个组件都有样式模块，且文件都在', () => {
    const present = new Set(readdirSync(CLIENT))
    for (const [tsx, css] of PAIRS) {
      expect(present.has(tsx), tsx).toBe(true)
      expect(present.has(css), css).toBe(true)
    }
  })

  for (const [tsx, css] of PAIRS) {
    it(`${tsx} 与 ${css} 类名双向一致（没有死类，也没有未定义类）`, () => {
      const defined = definedClasses(read(css))
      const used = new Set(usedClasses(read(tsx)))
      expect([...new Set(defined)].filter((name) => !used.has(name))).toEqual([])
      expect([...used].filter((name) => !defined.includes(name))).toEqual([])
    })
  }
})

describe('design token 与几何', () => {
  it('边框只允许 0.5px（官方 hairline）', () => {
    const widths = [...allCss.matchAll(/border(?:-(?:top|right|bottom|left))?:\s*([\d.]+)px/g)].map(
      (match) => match[1],
    )
    expect(widths.length).toBeGreaterThan(0)
    expect(widths.every((width) => width === '0.5')).toBe(true)
  })

  it('只使用现行 --dsw-* token，不出现旧 token', () => {
    const tokens = [...allCss.matchAll(/--dsw-[a-z0-9-]+/g)].map((match) => match[0])
    expect(tokens.length).toBeGreaterThan(0)
    for (const forbidden of [
      '--dsw-alias-border-l1',
      '--dsw-alias-bg-card',
      '--dsw-alias-accent-solid',
      '--dsw-alias-badge-bg',
      '--dsw-font-',
    ]) {
      expect(allCss.includes(forbidden)).toBe(false)
    }
    expect(
      tokens.every(
        (token) =>
          token.startsWith('--dsw-alias-') ||
          token.startsWith('--dsw-radius') ||
          token.startsWith('--dsw-focus') ||
          token.startsWith('--dsw-elevation'),
      ),
    ).toBe(true)
  })

  it('硬编码色只允许推理等级渐变那 4 个色标（且只出现在 effort.module.css）', () => {
    const hexes = [
      ...new Set([...allCss.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase())),
    ]
    expect(hexes.sort()).toEqual(['#3fbf72', '#b7a83e', '#e09a45', '#ef6357'])
    const hand = cssFiles.filter((file) => /#[0-9a-fA-F]{3,8}\b/.test(read(file)))
    expect(hand).toEqual(['effort.module.css'])
  })

  it('顺序列表用分组内容档位 R16', () => {
    const rows = read('seat-card.module.css').match(/\.rows\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(rows).toContain('border-radius: var(--dsw-radius-lg)')
  })

  it('浮层（toast / 失败提示）显式取内容宽度，不被开关的窄包含块压扁', () => {
    // 绝对定位盒的包含块是开关自身（~58px）；只设 right 时宽度按「可用宽度」收缩，
    // 文案会被压成每行 2~3 字（2026-11-30 真机现场：4 行 / 58×86）。
    const match = read('team.module.css').match(/\.toast,\s*\.error\s*\{([\s\S]*?)\n\}/)
    const block = match === null ? '' : match[1]
    expect(block).toContain('width: max-content')
  })

  it('渐变只在已选段上使用（轨道底色仍是官方 token）', () => {
    const gradientUses = [...allCss.matchAll(/linear-gradient\(/g)]
    expect(gradientUses).toHaveLength(1)
    const effortCss = read('effort.module.css')
    const fillIndex = effortCss.indexOf('linear-gradient(')
    const selectorStart = effortCss.lastIndexOf('}', fillIndex) + 1
    const selector = effortCss.slice(selectorStart, effortCss.indexOf('{', selectorStart))
    // 已选段规则必须带 fill/progress 语义类名，不能是轨道底色本体。
    expect(selector).toMatch(/fill|progress|chosen|selected/i)
  })
})

describe('locales', () => {
  it('中英文键集合完全一致', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  })

  it('tsx 里用到的文案键都有定义', () => {
    const used = new Set([...allTsx.matchAll(/t\('([a-zA-Z.]+)'/g)].map((match) => match[1]))
    const missing = [...used].filter((key) => !(key in zh))
    expect(missing).toEqual([])
  })

  it('文案占位符两边一致', () => {
    for (const key of Object.keys(zh) as (keyof typeof zh)[]) {
      const placeholders = (text: string) =>
        [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
      expect(placeholders(zh[key])).toEqual(placeholders(en[key]))
    }
  })
})
