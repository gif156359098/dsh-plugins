// @vitest-environment node
/**
 * 样式与文案守卫：CSS Modules 的类名、design token、边框宽度与文案键都不会被
 * typecheck 抓到（删类后引用会渲染成 className="undefined"），所以在这里做双向校验。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { addSavedView, normalizeState, type SavedView } from '../src/data.js'
import { en, zh } from '../src/client/locales.js'

const CLIENT = fileURLToPath(new URL('../src/client/', import.meta.url))
const read = (file: string): string => readFileSync(CLIENT + file, 'utf8')

/** 组件文件 ↔ 样式模块；TagChip 与 RowBadges 共用 badges.module.css。 */
const PAIRS: readonly (readonly [string, string])[] = [
  ['MapPage.tsx', 'map.module.css'],
  ['Palette.tsx', 'palette.module.css'],
  ['RowBadges.tsx', 'badges.module.css'],
  ['TagChip.tsx', 'badges.module.css'],
  ['tag-tooltip.ts', 'tag-tooltip.module.css'],
  ['ConfigCard.tsx', 'config.module.css'],
  ['KeybindingField.tsx', 'config.module.css'],
  ['TagManager.tsx', 'config.module.css'],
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
          // 官方：dashed 虚线记号与状态色/彩色描边保留 1px；中性实线必须是 0.5px。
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

  it('快捷键框与官方输入同高 36px，恢复默认是 12px 文本链接', () => {
    const css = read('config.module.css')
    const keyField = css.match(/\.keyField\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(keyField).toContain('height: 36px')
    expect(keyField).toContain('box-sizing: border-box')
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

describe('保存视图状态', () => {
  const view = (id: string): SavedView => ({
    id,
    name: `view-${id}`,
    filters: {
      status: 'running',
      tagId: 'dev',
      workspaceId: null,
      query: 'abc',
      showArchived: false,
    },
    createdAt: 1,
  })

  it('规范化时保留合法视图并丢掉坏项', () => {
    const state = normalizeState({
      tags: {},
      customTags: [],
      views: [
        view('a'),
        { id: '', name: 'bad', filters: {} },
        { id: 'b', name: '', filters: {} },
        { id: 'a', name: 'duplicate', filters: {} },
        { id: 'c', name: 'bad filters', filters: { status: 'waiting', tagId: 5 } },
      ],
    })
    expect(state.views.map((item) => item.id)).toEqual(['a', 'c'])
    expect(state.views[1].filters.status).toBe('all')
    expect(state.views[1].filters.tagId).toBeNull()
  })

  it('新增视图放在最前，且最多保留 24 个', () => {
    let state = normalizeState({})
    for (let index = 0; index < 30; index += 1) {
      state = addSavedView(state, view(String(index)))
    }
    expect(state.views).toHaveLength(24)
    expect(state.views[0].id).toBe('29')
  })
})
