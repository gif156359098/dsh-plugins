// @vitest-environment jsdom
// 2026-11-30 空行误触事故的钉子：几何缺失时按 DOM 结构数硬换行。
//
// 现场：多行草稿里光标落在空行上 → Range.getBoundingClientRect() 全 0
// → 旧实现把「无几何」当成单行（only）→ ↑ 被劫持、整段草稿被换成历史条目。
// 这里锁住结构计数：<br>（排除 Lexical 的 managed 占位）、文本换行符、块边界。
import { afterEach, describe, expect, it } from 'vitest'
import { structuralBreaks } from '../src/client/hard-line.js'

/** 造官方 composer 形态的编辑面：contenteditable + data-phase。 */
function mount(html: string): HTMLElement {
  const editable = document.createElement('div')
  editable.contentEditable = 'true'
  editable.setAttribute('data-phase', 'plain')
  editable.innerHTML = html
  document.body.append(editable)
  return editable
}

/** 把折叠光标放到 (node, offset)，返回对应的 Range。 */
function caretAt(node: Node, offset: number): Range {
  const range = document.createRange()
  range.setStart(node, offset)
  range.collapse(true)
  const selection = window.getSelection()
  if (selection === null) throw new Error('no selection')
  selection.removeAllRanges()
  selection.addRange(range)
  return range
}

afterEach(() => {
  document.body.innerHTML = ''
  window.getSelection()?.removeAllRanges()
})

describe('structuralBreaks：单块多行（Lexical <p> 内 <br>）', () => {
  // 实测 DOM：draft "aaa⏎⏎bbb" → <p><span>aaa</span><br><br><span>bbb</span></p>
  const html = '<p><span>aaa</span><br><br><span>bbb</span></p>'

  it('中间空行（元素偏移 P#2）→ 前 1 后 1（不判首行，也不判末行）', () => {
    const editable = mount(html)
    const p = editable.querySelector('p') as HTMLParagraphElement
    const range = caretAt(p, 2)
    expect(structuralBreaks(editable, range)).toEqual({ before: 1, after: 1 })
  })

  it('首行行首 → 前 0 后 2（↑ 可拦截）', () => {
    const editable = mount(html)
    const text = editable.querySelector('span')!.firstChild as Text
    const range = caretAt(text, 0)
    expect(structuralBreaks(editable, range)).toEqual({ before: 0, after: 2 })
  })

  it('末行行末 → 前 2 后 0（↓ 可拦截）', () => {
    const editable = mount(html)
    const spans = editable.querySelectorAll('span')
    const text = spans[1].firstChild as Text
    const range = caretAt(text, 3)
    expect(structuralBreaks(editable, range)).toEqual({ before: 2, after: 0 })
  })

  it('末行行首 → 前 2 后 0（光标已不在首行，↑ 必须放行）', () => {
    const editable = mount(html)
    const spans = editable.querySelectorAll('span')
    const text = spans[1].firstChild as Text
    const range = caretAt(text, 0)
    expect(structuralBreaks(editable, range)).toEqual({ before: 2, after: 0 })
  })
})

describe('structuralBreaks：Lexical 的 managed 换行不算用户换行', () => {
  it('空输入框 <p><br managed></p> 光标在段首 → 前后皆 0（only，↑ 仍可翻历史）', () => {
    const editable = mount('<p><br data-lexical-managed-linebreak="true"></p>')
    const p = editable.querySelector('p') as HTMLParagraphElement
    const range = caretAt(p, 0)
    expect(structuralBreaks(editable, range)).toEqual({ before: 0, after: 0 })
  })

  it('尾随空行 aaa⏎⏎ 光标在末尾空行 → 前 2 后 0（不把 managed 占位当成"后面还有行"）', () => {
    // 实测 DOM：draft "aaa⏎⏎" → <p><span>aaa</span><br><br><br managed></p>，光标在 P#3
    const editable = mount(
      '<p><span>aaa</span><br><br><br data-lexical-managed-linebreak="true"></p>',
    )
    const p = editable.querySelector('p') as HTMLParagraphElement
    const range = caretAt(p, 3)
    expect(structuralBreaks(editable, range)).toEqual({ before: 2, after: 0 })
  })
})

describe('structuralBreaks：粘贴多行文本（pre-wrap 的文本换行符）', () => {
  it('光标落在文本内部的换行符边界 → 按换行符计数', () => {
    // 实测 DOM：粘贴 "aaa⏎⏎bbb⏎⏎ccc" 是一个文本节点，靠 white-space: pre-wrap 换行
    const editable = mount('<p><span>aaa\n\nbbb\n\nccc</span></p>')
    const text = editable.querySelector('span')!.firstChild as Text
    // 偏移 9 = "aaa\n\nbbb\n" 之后（第 4 行行首）
    const range = caretAt(text, 9)
    expect(structuralBreaks(editable, range)).toEqual({ before: 3, after: 1 })
  })
})

describe('structuralBreaks：多块（跨 <p>）', () => {
  const html = '<p>a</p><p>b</p>'

  it('第二块行首 → 前 1（块边界算一次换行）后 0', () => {
    const editable = mount(html)
    const ps = editable.querySelectorAll('p')
    const range = caretAt(ps[1].firstChild as Text, 0)
    expect(structuralBreaks(editable, range)).toEqual({ before: 1, after: 0 })
  })

  it('第一块行首 → 前 0 后 1', () => {
    const editable = mount(html)
    const ps = editable.querySelectorAll('p')
    const range = caretAt(ps[0].firstChild as Text, 0)
    expect(structuralBreaks(editable, range)).toEqual({ before: 0, after: 1 })
  })
})

describe('structuralBreaks：判不出来时的保守返回值', () => {
  it('非折叠选区 → null（调用方按"未知"放行）', () => {
    const editable = mount('<p>hello</p>')
    const text = editable.querySelector('p')!.firstChild as Text
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 5)
    expect(structuralBreaks(editable, range)).toBeNull()
  })

  it('Range 边界不在 editable 内 → null', () => {
    const editable = mount('<p>hello</p>')
    const outside = document.createElement('div')
    outside.textContent = 'other'
    document.body.append(outside)
    const range = document.createRange()
    range.setStart(outside.firstChild as Text, 0)
    range.collapse(true)
    expect(structuralBreaks(editable, range)).toBeNull()
  })
})
