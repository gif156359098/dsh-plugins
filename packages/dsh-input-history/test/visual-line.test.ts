import { describe, expect, it } from 'vitest'
import {
  arrowAllowed,
  lineFromBlocks,
  lineFromRects,
  visualLineFromBreaks,
} from '../src/client/visual-line.js'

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

  // 2026-11-30 事故：unknown（判不出行号）时默认必须「不动作」——拦截会覆盖草稿。
  it('unknown：非空草稿一律放行（↑/↓ 都不拦）', () => {
    expect(arrowAllowed('up', 'unknown', 'multi\nline draft')).toBe(false)
    expect(arrowAllowed('down', 'unknown', 'multi\nline draft')).toBe(false)
  })

  it('unknown：空草稿仍拦截（空输入框按 ↑ 翻历史是本插件主用例）', () => {
    expect(arrowAllowed('up', 'unknown', '')).toBe(true)
    expect(arrowAllowed('down', 'unknown', '')).toBe(true)
    // 视觉为空但 DOM innerText 是 "\n" 的编辑面：归一后等同于空草稿
    expect(arrowAllowed('up', 'unknown', '\n\n  ')).toBe(true)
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
    expect(lineFromRects(128, 136, 100, 120, 140, 160, 20)).toBe('middle')
    expect(arrowAllowed('up', lineFromRects(128, 136, 100, 120, 140, 160, 20))).toBe(false)
  })
  it('首行（多块）→ first：↑ 拦截', () => {
    expect(lineFromRects(104, 112, 100, 140, 160, 180, 20)).toBe('first')
  })
  it('末行（多块）→ last：↓ 拦截', () => {
    expect(lineFromRects(164, 172, 100, 140, 160, 180, 20)).toBe('last')
  })
  it('首块 wrap 的第二视觉行 → middle（↑ 放行，光标先上移）', () => {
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
  it('单块三行：首行光标 → first（↑ 拦截）', () => {
    expect(lineFromBlocks({ top: 478, bottom: 497, width: 0, height: 19 }, BLOCK, lh)).toBe('first')
  })
  it('单块三行：中间行（第二行）→ middle（↑ 放行移动光标，不触发历史）', () => {
    expect(lineFromBlocks({ top: 499, bottom: 518, width: 0, height: 19 }, BLOCK, lh)).toBe(
      'middle',
    )
  })
  it('单块三行：末行 → last（↓ 拦截）', () => {
    expect(lineFromBlocks({ top: 524, bottom: 543, width: 0, height: 19 }, BLOCK, lh)).toBe('last')
  })
  it('单行块：行内任何位置 → only', () => {
    const LINE = [{ top: 474, bottom: 498 }]
    expect(lineFromBlocks({ top: 480, bottom: 490, width: 0, height: 10 }, LINE, lh)).toBe('only')
  })
  // 2026-11-30 修复：全 0 矩形不是「未渲染光标」，而是空行/元素边界上的正常光标。
  // 以前返回 'only'（= 光标在首行）是本次误触的根因；现在必须交回调用方走结构兜底。
  it('caret 无几何（全 0）：无论有无块矩都返回 unknown（以前错判成 only）', () => {
    expect(lineFromBlocks({ top: 0, bottom: 0, width: 0, height: 0 }, BLOCK, lh)).toBe('unknown')
    expect(lineFromBlocks({ top: 0, bottom: 0, width: 0, height: 0 }, [], lh)).toBe('unknown')
  })
  it('无块矩（结构未知）：返回 unknown，而不是伪装成单行', () => {
    expect(lineFromBlocks({ top: 480, bottom: 490, width: 0, height: 10 }, [], lh)).toBe('unknown')
  })
})

describe('visualLineFromBreaks（结构兜底：光标前后硬换行数 → 视觉行）', () => {
  it('前后都没有换行 → only', () => {
    expect(visualLineFromBreaks(0, 0)).toBe('only')
  })
  it('前面没有换行、后面有 → first', () => {
    expect(visualLineFromBreaks(0, 2)).toBe('first')
  })
  it('前面有换行、后面没有 → last', () => {
    expect(visualLineFromBreaks(2, 0)).toBe('last')
  })
  it('前后都有换行（中间行/空行）→ middle', () => {
    expect(visualLineFromBreaks(1, 1)).toBe('middle')
    expect(visualLineFromBreaks(2, 3)).toBe('middle')
  })
})
