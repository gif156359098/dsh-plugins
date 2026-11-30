// @vitest-environment jsdom
// 2026-11-30 空行误触事故的端到端钉子（DOM 层）。
//
// jsdom 没有布局引擎：Range.getBoundingClientRect() 拿不到真实矩形、Element.getClientRects()
// 恒为空 —— 这正好是**真实浏览器里光标落在空行上的形态**（全 0 矩形）。所以这个文件天然
// 覆盖"几何缺失 → 结构兜底"这条修复路径，不需要任何打桩。
import { afterEach, describe, expect, it } from 'vitest'
import { arrowAllowed, resolveVisualLine } from '../src/client/visual-line.js'

function mount(html: string): HTMLElement {
  const editable = document.createElement('div')
  editable.contentEditable = 'true'
  editable.setAttribute('data-phase', 'plain')
  editable.innerHTML = html
  document.body.append(editable)
  return editable
}

function caretAt(node: Node, offset: number): void {
  const range = document.createRange()
  range.setStart(node, offset)
  range.collapse(true)
  const selection = window.getSelection()
  if (selection === null) throw new Error('no selection')
  selection.removeAllRanges()
  selection.addRange(range)
}

afterEach(() => {
  document.body.innerHTML = ''
  window.getSelection()?.removeAllRanges()
})

// 实测 DOM（DSH 0.2.2-rc.5）：draft "aaa⏎⏎bbb"
const MULTILINE = '<p><span>aaa</span><br><br><span>bbb</span></p>'

describe('resolveVisualLine：多行草稿 + 空行（事故主场景）', () => {
  it('中间空行 → middle（修复前是 only，导致 ↑ 覆盖草稿）', () => {
    const editable = mount(MULTILINE)
    const p = editable.querySelector('p') as HTMLParagraphElement
    caretAt(p, 2)
    expect(resolveVisualLine(editable)).toBe('middle')
    expect(arrowAllowed('up', resolveVisualLine(editable), 'aaa\n\nbbb')).toBe(false)
  })

  it('首行 → first（↑ 仍可翻历史）', () => {
    const editable = mount(MULTILINE)
    caretAt(editable.querySelector('span')!.firstChild as Text, 2)
    expect(resolveVisualLine(editable)).toBe('first')
    expect(arrowAllowed('up', resolveVisualLine(editable), 'aaa\n\nbbb')).toBe(true)
  })

  it('末行 → last（↓ 仍可翻历史）', () => {
    const editable = mount(MULTILINE)
    const spans = editable.querySelectorAll('span')
    caretAt(spans[1].firstChild as Text, 3)
    expect(resolveVisualLine(editable)).toBe('last')
    expect(arrowAllowed('down', resolveVisualLine(editable), 'aaa\n\nbbb')).toBe(true)
  })

  it('尾随空行（cursor 在末尾空行）→ last', () => {
    const editable = mount(
      '<p><span>aaa</span><br><br><br data-lexical-managed-linebreak="true"></p>',
    )
    const p = editable.querySelector('p') as HTMLParagraphElement
    caretAt(p, 3)
    expect(resolveVisualLine(editable)).toBe('last')
  })
})

describe('resolveVisualLine：空输入框必须保留「按 ↑ 回忆历史」', () => {
  it('空段（只有 managed 占位 <br>）→ only，空草稿时 ↑ 仍拦截', () => {
    const editable = mount('<p><br data-lexical-managed-linebreak="true"></p>')
    const p = editable.querySelector('p') as HTMLParagraphElement
    caretAt(p, 0)
    expect(resolveVisualLine(editable)).toBe('only')
    expect(arrowAllowed('up', resolveVisualLine(editable), '')).toBe(true)
  })

  it('完全空的编辑面（无子元素）→ only', () => {
    const editable = mount('')
    caretAt(editable, 0)
    expect(resolveVisualLine(editable)).toBe('only')
  })
})

describe('resolveVisualLine：保守放行的三种情况', () => {
  it('非折叠选区 → unknown（不能让插件顺手覆盖用户选中的内容）', () => {
    const editable = mount('<p>hello</p>')
    const text = editable.querySelector('p')!.firstChild as Text
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 5)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    expect(resolveVisualLine(editable)).toBe('unknown')
    expect(arrowAllowed('up', 'unknown', 'hello')).toBe(false)
  })

  it('selection 不在编辑面内 → unknown', () => {
    const editable = mount('<p>hello</p>')
    const outside = document.createElement('div')
    outside.textContent = 'other'
    document.body.append(outside)
    caretAt(outside.firstChild as Text, 1)
    expect(resolveVisualLine(editable)).toBe('unknown')
  })

  it('没有 selection → unknown', () => {
    const editable = mount('<p>hello</p>')
    window.getSelection()?.removeAllRanges()
    expect(resolveVisualLine(editable)).toBe('unknown')
  })
})

describe('resolveVisualLine：多块草稿', () => {
  it('第二段（末块）行首 → last（前面已有行，↑ 放行）', () => {
    const editable = mount('<p>a</p><p>b</p>')
    const ps = editable.querySelectorAll('p')
    caretAt(ps[1].firstChild as Text, 0)
    expect(resolveVisualLine(editable)).toBe('last')
    expect(arrowAllowed('up', resolveVisualLine(editable), 'a\nb')).toBe(false)
  })

  it('第一段行首 → first', () => {
    const editable = mount('<p>a</p><p>b</p>')
    const ps = editable.querySelectorAll('p')
    caretAt(ps[0].firstChild as Text, 0)
    expect(resolveVisualLine(editable)).toBe('first')
  })
})
