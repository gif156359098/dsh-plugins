// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  applyExpand, applyFold, collectStats, createFoldDom, findFoldBar, insertFoldBar,
  isSearchRow, isThinkOnlyRow, readToolName, readTurnNumber, removeFoldBar, scanFlow,
  type TurnWork, type WorkRow,
} from '../src/client/fold-dom.js'

afterEach(() => {
  document.body.innerHTML = ''
})

/** 构造一行：kind 由 data-chat-flow-kind 决定。 */
function row(kind: string, attrs: Record<string, string> = {}): HTMLElement {
  const el = document.createElement('div')
  el.setAttribute('data-chat-anchor-key', `k:${Math.random()}`)
  el.setAttribute('data-chat-flow-kind', kind)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  return el
}

function toolRow(toolName: string, variant: string): HTMLElement {
  const el = row('tool-call')
  const inner = document.createElement('div')
  inner.setAttribute('data-tool', toolName)
  inner.setAttribute('data-variant', variant)
  el.append(inner)
  return el
}

function flow(...rows: HTMLElement[]): HTMLElement {
  const f = document.createElement('div')
  f.setAttribute('data-chat-flow', '')
  f.append(...rows)
  document.body.append(f)
  return f
}

function turnTail(n: number): HTMLElement {
  return row('turn-tail', { 'data-turn-tail': String(n) })
}

describe('readTurnNumber / readToolName / isSearchRow', () => {
  it('data-turn-tail 解析：合法数字 → 数字；缺失/非法 → null', () => {
    expect(readTurnNumber(turnTail(3))).toBe(3)
    expect(readTurnNumber(row('turn-tail'))).toBe(null)
    expect(readTurnNumber(row('turn-tail', { 'data-turn-tail': 'abc' }))).toBe(null)
  })

  it('data-tool 读取；缺失 → null', () => {
    expect(readToolName(toolRow('web_search', 'search'))).toBe('web_search')
    expect(readToolName(row('tool-call'))).toBe(null)
  })

  it('搜索识别：variant=search 或工具名含 search', () => {
    expect(isSearchRow(toolRow('web_search', 'generic'), 'web_search')).toBe(true)
    expect(isSearchRow(toolRow('bash', 'terminal'), 'bash')).toBe(false)
    expect(isSearchRow(toolRow('read', 'search'), 'read')).toBe(true)
  })
})

describe('isThinkOnlyRow', () => {
  function thinkEl(): HTMLElement {
    const el = document.createElement('div')
    el.setAttribute('data-variant', 'think')
    return el
  }

  it('仅 think 披露无正文 → true', () => {
    const el = row('assistant-step')
    el.append(thinkEl())
    expect(isThinkOnlyRow(el)).toBe(true)
  })

  it('think + 正文 → false', () => {
    const el = row('assistant-step')
    el.append(thinkEl())
    el.append(document.createTextNode('回答正文'))
    expect(isThinkOnlyRow(el)).toBe(false)
  })

  it('无 think 披露 → false', () => {
    expect(isThinkOnlyRow(row('assistant-step'))).toBe(false)
  })
})

describe('scanFlow', () => {
  it('完整回合：tool-call/context 整行、assistant-step 的 think 披露、think-only 整行', () => {
    const user = row('user')
    const tool = toolRow('bash', 'terminal')
    const ctx = row('context')
    const step = row('assistant-step')
    const think = document.createElement('div')
    think.setAttribute('data-variant', 'think')
    step.append(think, document.createTextNode('正文'))
    const thinkOnly = row('assistant-step')
    const thinkOnlyEl = document.createElement('div')
    thinkOnlyEl.setAttribute('data-variant', 'think')
    thinkOnly.append(thinkOnlyEl)
    const f = flow(user, tool, ctx, step, thinkOnly, turnTail(1))

    const works = scanFlow(f)
    expect(works).toHaveLength(1)
    const w = works[0]
    expect(w.turn).toBe(1)
    expect(w.tailRow).not.toBeNull()
    expect(w.firstTarget).toBe(tool)
    const kinds = w.rows.map((r: WorkRow) => r.kind)
    expect(kinds).toEqual(['tool', 'context', 'think', 'think-only'])
    expect(w.rows[0].toolName).toBe('bash')
    expect(w.rows[0].isSearch).toBe(false)
  })

  it('运行中回合（无 turn-tail）不入索引', () => {
    const f = flow(row('user'), toolRow('web_search', 'search'))
    expect(scanFlow(f)).toHaveLength(0)
  })

  it('多回合按 user 边界切分', () => {
    const f = flow(row('user'), toolRow('bash', 'terminal'), turnTail(1), row('user'), toolRow('read', 'read'), turnTail(2))
    const works = scanFlow(f)
    expect(works.map((w: TurnWork) => w.turn)).toEqual([1, 2])
    expect(works[1].rows).toHaveLength(1)
  })

  it('元信息行（command/compaction）不成为工作行', () => {
    const f = flow(row('user'), row('command'), toolRow('bash', 'terminal'), row('compaction'), turnTail(1))
    const works = scanFlow(f)
    expect(works[0].rows).toHaveLength(1)
    expect(works[0].rows[0].kind).toBe('tool')
  })
})

describe('collectStats', () => {
  it('统计工具与搜索数量；think/context 不计', () => {
    const rows: WorkRow[] = [
      { element: document.createElement('div'), kind: 'tool', toolName: 'bash', isSearch: false },
      { element: document.createElement('div'), kind: 'tool', toolName: 'web_search', isSearch: true },
      { element: document.createElement('div'), kind: 'context', toolName: null, isSearch: false },
    ]
    expect(collectStats(rows)).toEqual({ tools: 2, searches: 1 })
  })

  it('无工具 → 全零', () => {
    expect(collectStats([])).toEqual({ tools: 0, searches: 0 })
  })
})

describe('applyFold / applyExpand', () => {
  it('折叠隐藏工作行，展开恢复', () => {
    const tool = toolRow('bash', 'terminal')
    const work: TurnWork = { turn: 1, rows: [{ element: tool, kind: 'tool', toolName: 'bash', isSearch: false }], firstTarget: tool, tailRow: null }
    applyFold(work)
    expect(tool.style.display).toBe('none')
    applyExpand(work)
    expect(tool.style.display).toBe('')
  })
})

describe('findFoldBar / insertFoldBar / removeFoldBar', () => {
  it('插入到 firstTarget 之前；重复插入替换旧条；remove 移除', () => {
    const user = row('user')
    const tool = toolRow('bash', 'terminal')
    const f = flow(user, tool)
    const work: TurnWork = { turn: 1, rows: [{ element: tool, kind: 'tool', toolName: 'bash', isSearch: false }], firstTarget: tool, tailRow: null }
    const bar = document.createElement('button')
    bar.setAttribute('data-turn-fold-bar', '1')
    insertFoldBar(f, work, bar)
    expect(f.children[1]).toBe(bar)
    expect(findFoldBar(f, 1)).toBe(bar)

    const bar2 = document.createElement('button')
    bar2.setAttribute('data-turn-fold-bar', '1')
    insertFoldBar(f, work, bar2)
    expect(f.children[1]).toBe(bar2)
    expect(f.children[2]).toBe(tool)

    removeFoldBar(f, 1)
    expect(findFoldBar(f, 1)).toBeNull()
  })
})

describe('createFoldDom', () => {
  it('scan 从 root 找 flow；无 flow → []', () => {
    const dom = createFoldDom(document, {
      t: (key: string) => key,
      makeLabel: (turn: number, expanded: boolean) => `${expanded}:${turn}`,
    })
    expect(dom.scan()).toEqual([])
    flow(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    expect(dom.scan()).toHaveLength(1)
  })
})
