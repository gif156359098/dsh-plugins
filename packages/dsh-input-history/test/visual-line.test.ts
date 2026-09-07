import { describe, expect, it } from 'vitest'
import { arrowAllowed, lineFromBlocks, lineFromRects } from '../src/client/visual-line.js'

// 行高 20；单行块：top=100, bottom=120；两行块（wrap）：top=100, bottom=140
const SINGLE = { firstTop: 100, firstBottom: 120, lastTop: 100, lastBottom: 120 }
const MIXED = { firstTop: 100, firstBottom: 140, lastTop: 160, lastBottom: 180 }

describe('arrowAllowed', () => {
  it('↑ 仅 first/only 拦截；↓ 仅 last/only 拦截；middle 均放行', () => {
    expect(arrowAllowed('up', 'first')).toBe(true)
    expect(arrowAllowed('up', 'only')).toBe(true)
    expect(arrowAllowed('up', 'last')).toBe(false)
    expect(arrowAllowed('up', 'middle')).toBe(false)
    expect(arrowAllowed('down', 'last')).toBe(true)
    expect(arrowAllowed('down', 'only')).toBe(true)
    expect(arrowAllowed('down', 'first')).toBe(false)
    expect(arrowAllowed('down', 'middle')).toBe(false)
  })
})

describe('lineFromRects（Claude Code 视觉行语义）', () => {
  it('单行块：光标在行内（任一位置）→ only（↑↓ 均拦截）', () => {
    const lh = 20
    expect(
      lineFromRects(
        102,
        112,
        SINGLE.firstTop,
        SINGLE.firstBottom,
        SINGLE.lastTop,
        SINGLE.lastBottom,
        lh,
      ),
    ).toBe('only')
  })
  it('单行块：caret 行高容差内（非块边界带）仍判为首末重合（只有一视觉行）', () => {
    // blocks 单行时 first/last 同一矩形；caret 在块内任意视觉高度 → only（↑↓ 均拦截）
    expect(
      lineFromRects(
        104,
        118,
        SINGLE.firstTop,
        SINGLE.firstBottom,
        SINGLE.lastTop,
        SINGLE.lastBottom,
        20,
      ),
    ).toBe('only')
  })
  it('三行场景中间行（第二行空）→ middle：不拦截 ↑', () => {
    // 块1 top=100 bottom=120；块2(空行) top=120 bottom=140；块3 top=140 bottom=160
    // 光标在空行内 y=130 → 非首行列（130 > 100+12）且非末行（130 < 160-12）→ middle
    expect(lineFromRects(128, 136, 100, 120, 140, 160, 20)).toBe('middle')
    // 且 ↑ 放行（移动光标到第一行而非触发历史）
    expect(arrowAllowed('up', lineFromRects(128, 136, 100, 120, 140, 160, 20))).toBe(false)
  })
  it('首行（多块）→ first：↑ 拦截', () => {
    expect(lineFromRects(104, 112, 100, 140, 160, 180, 20)).toBe('first')
  })
  it('末行（多块）→ last：↓ 拦截', () => {
    expect(lineFromRects(164, 172, 100, 140, 160, 180, 20)).toBe('last')
  })
  it('首块 wrap 的第二视觉行 → middle（↑ 放行，光标先上移）', () => {
    // 首块两行（100-140），caret 在 120-130（第二视觉行）→ 非首行 band（>112）→ middle
    expect(
      lineFromRects(
        120,
        130,
        MIXED.firstTop,
        MIXED.firstBottom,
        MIXED.lastTop,
        MIXED.lastBottom,
        20,
      ),
    ).toBe('middle')
  })
})
describe('lineFromBlocks（官方 composer：Lexical 单块 <p> 内 <br> 多行）', () => {
  // 单块三行：top=474 bottom=546（h=72, lh=24）
  const BLOCK = [{ top: 474, bottom: 546 }]
  const lh = 24
  it('空表面（无块）→ only（↑↓ 均拦截——空输入框单行）', () => {
    expect(lineFromBlocks({ top: 0, bottom: 0, width: 0, height: 0 }, [], lh)).toBe('only')
  })
  it('单块三行：首行光标 → first（↑ 拦截）', () => {
    // 首行 caretTop≈478（block top + 4）
    expect(lineFromBlocks({ top: 478, bottom: 497, width: 0, height: 19 }, BLOCK, lh)).toBe('first')
  })
  it('单块三行：中间行（第二行）→ middle（↑ 放行移动光标，不触发历史）', () => {
    // 第二行 caretTop≈499（block top + 25）
    expect(lineFromBlocks({ top: 499, bottom: 518, width: 0, height: 19 }, BLOCK, lh)).toBe(
      'middle',
    )
  })
  it('单块三行：末行 → last（↓ 拦截）', () => {
    // 第三行 caretTop≈524（block top + 50）
    expect(lineFromBlocks({ top: 524, bottom: 543, width: 0, height: 19 }, BLOCK, lh)).toBe('last')
  })
  it('单行块：行内任何位置 → only', () => {
    const LINE = [{ top: 474, bottom: 498 }]
    expect(lineFromBlocks({ top: 480, bottom: 490, width: 0, height: 10 }, LINE, lh)).toBe('only')
  })
  it('三行场景空行（第 2 行空）：光标在空行 → middle', () => {
    // 三行块（含空行）：行高 24，空行 caretTop≈499 → middle
    expect(lineFromBlocks({ top: 499, bottom: 518, width: 0, height: 19 }, BLOCK, lh)).toBe(
      'middle',
    )
  })
  it('caret 无几何（全 0）但有块 → only（未渲染光标兜底）', () => {
    expect(lineFromBlocks({ top: 0, bottom: 0, width: 0, height: 0 }, BLOCK, lh)).toBe('only')
  })
})
