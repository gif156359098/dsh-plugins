// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { buildFoldBar, ensureFoldBarStyles, foldBarText } from '../src/client/fold-bar.js'

afterEach(() => {
  document.head.innerHTML = ''
})

describe('foldBarText', () => {
  const t = (key: string, params?: Record<string, unknown>) => {
    const map: Record<string, string> = {
      'fold.tools': '{n} 次工具调用',
      'fold.searches': '{n} 次搜索',
      'fold.sep': ' · ',
    }
    const tmpl = map[key] ?? key
    return tmpl.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
  }

  it('工具+搜索 → 拼接摘要', () => {
    expect(foldBarText({ tools: 6, searches: 2 }, t)).toBe('6 次工具调用 · 2 次搜索')
  })

  it('无搜索 → 省略搜索段', () => {
    expect(foldBarText({ tools: 3, searches: 0 }, t)).toBe('3 次工具调用')
  })

  it('无工具 → 空字符串', () => {
    expect(foldBarText({ tools: 0, searches: 0 }, t)).toBe('')
  })
})

describe('buildFoldBar', () => {
  it('结构：button + data 属性 + aria', () => {
    const bar = buildFoldBar({
      turn: 2,
      text: '6 次工具调用',
      expanded: false,
      label: '展开第 2 回合的工作过程',
    })
    expect(bar.tagName).toBe('BUTTON')
    expect(bar.type).toBe('button')
    expect(bar.getAttribute('data-turn-fold-bar')).toBe('2')
    expect(bar.getAttribute('aria-expanded')).toBe('false')
    expect(bar.getAttribute('aria-label')).toBe('展开第 2 回合的工作过程')
    expect(bar.querySelector('.dtf-text')?.textContent).toBe('6 次工具调用')
    // leading 用官方 IconApiOutline14 同款内联 glyph（>_ 方框，3 path）
    const leading = bar.querySelector('.dtf-leading svg')
    expect(leading).not.toBeNull()
    expect(leading!.querySelectorAll('path')).toHaveLength(3)
  })

  it('展开态 → aria-expanded=true', () => {
    const bar = buildFoldBar({ turn: 1, text: '', expanded: true, label: 'x' })
    expect(bar.getAttribute('aria-expanded')).toBe('true')
  })

  it('文本转义：<>& 不注入 HTML', () => {
    const bar = buildFoldBar({ turn: 1, text: '<img src=x>', expanded: false, label: 'x' })
    expect(bar.querySelector('img')).toBeNull()
    expect(bar.querySelector('.dtf-text')?.textContent).toBe('<img src=x>')
  })
})

describe('ensureFoldBarStyles', () => {
  it('幂等注入 style[data-plugin-css="dsh-turn-fold/fold-bar"]', () => {
    ensureFoldBarStyles(document)
    ensureFoldBarStyles(document)
    const tags = document.head.querySelectorAll('style[data-plugin-css="dsh-turn-fold/fold-bar"]')
    expect(tags).toHaveLength(1)
  })
})
