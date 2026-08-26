// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  applyExpand,
  applyFold,
  barBefore,
  buildTurnWork,
  classifyRow,
  collectStats,
  createFoldDom,
  findFoldBar,
  flowAnchor,
  insertFoldBar,
  isSearchRow,
  isThinkOnlyRow,
  readToolName,
  readTurnNumber,
  removeFoldBar,
  scanFlow,
  type FoldDom,
  type FoldDomDeps,
  type TurnWork,
  type WorkRow,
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

/** 官方 DOM 契约：data-turn-tail 在 flowItem 内部的 TurnTailNodeView root 上。 */
function turnTail(n: number): HTMLElement {
  const el = row('turn-tail')
  const inner = document.createElement('div')
  inner.setAttribute('data-turn-tail', String(n))
  el.append(inner)
  return el
}

describe('readTurnNumber / readToolName / isSearchRow', () => {
  it('data-turn-tail 解析：合法数字 → 数字；缺失/非法 → null', () => {
    const root = (n: string | number): HTMLElement => {
      const el = document.createElement('div')
      el.setAttribute('data-turn-tail', String(n))
      return el
    }
    expect(readTurnNumber(root(3))).toBe(3)
    expect(readTurnNumber(document.createElement('div'))).toBe(null)
    expect(readTurnNumber(root('abc'))).toBe(null)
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

  it('think 披露内部的长文本不计为正文', () => {
    const el = row('assistant-step')
    const think = document.createElement('div')
    think.setAttribute('data-variant', 'think')
    think.textContent = '非常长的思考内容 '.repeat(100)
    el.append(think)
    expect(isThinkOnlyRow(el)).toBe(true)
  })

  it('think 披露嵌套在包装容器内 → 整棵 think 子树跳过', () => {
    const el = row('assistant-step')
    const wrapper = document.createElement('div')
    const think = document.createElement('div')
    think.setAttribute('data-variant', 'think')
    think.textContent = '思考'
    wrapper.append(think)
    el.append(wrapper)
    expect(isThinkOnlyRow(el)).toBe(true)
  })

  it('think 之外仅有空白文本 → true（等价于 clone 后 trim）', () => {
    const el = row('assistant-step')
    el.append(document.createTextNode('  \n  '))
    const think = document.createElement('div')
    think.setAttribute('data-variant', 'think')
    el.append(think)
    expect(isThinkOnlyRow(el)).toBe(true)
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

  it('官方结构 turn-tail（flowItem 内嵌 data-turn-tail root）正常提交', () => {
    const f = flow(row('user'), toolRow('bash', 'terminal'), turnTail(3))
    const works = scanFlow(f)
    expect(works).toHaveLength(1)
    expect(works[0].turn).toBe(3)
    expect(works[0].tailRow).not.toBeNull()
  })

  it('正文行内多段思考（Think1-正文-Think2）全部折叠，正文保留', () => {
    const step = row('assistant-step')
    const t1 = document.createElement('div')
    t1.setAttribute('data-variant', 'think')
    t1.textContent = '思考一'
    const t2 = document.createElement('div')
    t2.setAttribute('data-variant', 'think')
    t2.textContent = '思考二'
    step.append(t1, document.createTextNode('正文回答'), t2)
    const f = flow(row('user'), step, turnTail(1))
    const works = scanFlow(f)
    expect(works).toHaveLength(1)
    const kinds = works[0].rows.map((r: WorkRow) => r.kind)
    expect(kinds).toEqual(['think', 'think'])
    expect(works[0].rows[0].element).toBe(t1)
    expect(works[0].rows[1].element).toBe(t2)
    // 折叠条锚点提升到 flow 直接子级（flowItem 本身，而非行内 think）
    expect(works[0].firstTarget).toBe(step)
  })

  it('think-only 行：整行折叠且 firstTarget 为 flowItem 自身', () => {
    const thinkOnly = row('assistant-step')
    const think = document.createElement('div')
    think.setAttribute('data-variant', 'think')
    think.textContent = '纯思考'
    thinkOnly.append(think)
    const f = flow(row('user'), thinkOnly, turnTail(1))
    const works = scanFlow(f)
    expect(works[0].rows).toHaveLength(1)
    expect(works[0].rows[0].kind).toBe('think-only')
    expect(works[0].rows[0].element).toBe(thinkOnly)
    expect(works[0].firstTarget).toBe(thinkOnly)
  })

  it('运行中回合（无 turn-tail）不入索引', () => {
    const f = flow(row('user'), toolRow('web_search', 'search'))
    expect(scanFlow(f)).toHaveLength(0)
  })

  it('多回合按 user 边界切分', () => {
    const f = flow(
      row('user'),
      toolRow('bash', 'terminal'),
      turnTail(1),
      row('user'),
      toolRow('read', 'read'),
      turnTail(2),
    )
    const works = scanFlow(f)
    expect(works.map((w: TurnWork) => w.turn)).toEqual([1, 2])
    expect(works[1].rows).toHaveLength(1)
  })

  it('元信息行（command/compaction）不成为工作行', () => {
    const f = flow(
      row('user'),
      row('command'),
      toolRow('bash', 'terminal'),
      row('compaction'),
      turnTail(1),
    )
    const works = scanFlow(f)
    expect(works[0].rows).toHaveLength(1)
    expect(works[0].rows[0].kind).toBe('tool')
  })
})

describe('classifyRow', () => {
  it('tool-call → 整行 tool 行（含工具名与搜索标记）', () => {
    const el = toolRow('web_search', 'search')
    const rows = classifyRow(el)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({ element: el, kind: 'tool', toolName: 'web_search', isSearch: true })
  })

  it('assistant-step：think + 正文 → 仅 think 披露；纯 think → think-only 整行；无 think → 空', () => {
    const step = row('assistant-step')
    const t1 = document.createElement('div')
    t1.setAttribute('data-variant', 'think')
    step.append(t1, document.createTextNode('正文'))
    const rows = classifyRow(step)
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe('think')
    expect(rows[0].element).toBe(t1)

    const only = row('assistant-step')
    const t2 = document.createElement('div')
    t2.setAttribute('data-variant', 'think')
    t2.textContent = '纯思考'
    only.append(t2)
    const onlyRows = classifyRow(only)
    expect(onlyRows).toHaveLength(1)
    expect(onlyRows[0].kind).toBe('think-only')
    expect(onlyRows[0].element).toBe(only)

    expect(classifyRow(row('assistant-step'))).toEqual([])
  })

  it('context → context 行；user/steering/turn-tail/未知 → 空', () => {
    expect(classifyRow(row('context'))).toHaveLength(1)
    expect(classifyRow(row('user'))).toEqual([])
    expect(classifyRow(row('steering'))).toEqual([])
    expect(classifyRow(row('turn-tail'))).toEqual([])
    expect(classifyRow(row('command'))).toEqual([])
  })
})

describe('buildTurnWork', () => {
  it('tail 挂载后增量构建该回合：行范围 = 前一个 user 行之后到 tail 之前', () => {
    const user = row('user')
    const tool = toolRow('bash', 'terminal')
    const step = row('assistant-step')
    const think = document.createElement('div')
    think.setAttribute('data-variant', 'think')
    step.append(think, document.createTextNode('正文'))
    const tail = turnTail(2)
    const f = flow(user, tool, step, tail)

    const work = buildTurnWork(f, tail)
    expect(work).not.toBeNull()
    expect(work!.turn).toBe(2)
    expect(work!.tailRow).toBe(tail)
    expect(work!.firstTarget).toBe(tool)
    expect(work!.rows.map((r: WorkRow) => r.kind)).toEqual(['tool', 'think'])
  })

  it('与 scanFlow 语义一致：无工作行 / 无前导 user 行 / turn 缺失 → null', () => {
    // 无工作行：user 后只有 turn-tail
    const f1 = flow(row('user'), turnTail(1))
    expect(buildTurnWork(f1, f1.children[1] as Element)).toBeNull()
    // 无前导 user/steering（连续 tail）→ null（scanFlow 同样不提交）
    const f2 = flow(row('user'), toolRow('bash', 'terminal'), turnTail(1), turnTail(2))
    expect(buildTurnWork(f2, f2.children[3] as Element)).toBeNull()
    // turn 属性缺失
    const f3 = flow(row('user'), toolRow('bash', 'terminal'), row('turn-tail'))
    expect(buildTurnWork(f3, f3.children[2] as Element)).toBeNull()
    // tailRow 不是 flow 直接子级（行内 data-turn-tail root）→ 先提升到 flowItem 再构建
    const tailEl = document.createElement('div')
    tailEl.setAttribute('data-turn-tail', '5')
    const item = row('turn-tail')
    item.append(tailEl)
    const f4 = flow(row('user'), toolRow('read', 'read'), item)
    const lifted = flowAnchor(f4, tailEl)
    const work = buildTurnWork(f4, lifted)
    expect(work).not.toBeNull()
    expect(work!.turn).toBe(5)
  })

  it('多回合历史存在时只构建 tail 所在回合（不触碰其它回合）', () => {
    const f = flow(
      row('user'),
      toolRow('bash', 'terminal'),
      turnTail(1),
      row('user'),
      toolRow('read', 'read'),
      turnTail(2),
      row('user'),
      toolRow('web_search', 'search'),
    )
    // 第 3 回合（运行中）追加 tail → 只构建 turn 3
    const tail3 = turnTail(3)
    f.append(tail3)
    const work = buildTurnWork(f, tail3)
    expect(work).not.toBeNull()
    expect(work!.turn).toBe(3)
    expect(work!.rows).toHaveLength(1)
    expect(work!.rows[0].toolName).toBe('web_search')
  })

  it('flow 开头无前导 user 行 → 从开头收集（与 scanFlow 语义一致）', () => {
    const tool = toolRow('bash', 'terminal')
    const tail = turnTail(1)
    const f = flow(tool, tail)
    const work = buildTurnWork(f, tail)
    expect(work).not.toBeNull()
    expect(work!.rows).toHaveLength(1)
    expect(work!.rows[0].element).toBe(tool)
  })

  it('tailRow 不是 flow 直接子级（行内元素）→ null；提升后正常', () => {
    const tailEl = document.createElement('div')
    tailEl.setAttribute('data-turn-tail', '5')
    const item = row('turn-tail')
    item.append(tailEl)
    const f = flow(row('user'), toolRow('read', 'read'), item)
    expect(buildTurnWork(f, tailEl)).toBeNull()
    expect(buildTurnWork(f, item)).not.toBeNull()
  })
})

describe('barBefore', () => {
  it('firstTarget 前兄弟为 bar 且 turn 匹配 → 返回 bar；否则 null', () => {
    const tool = toolRow('bash', 'terminal')
    flow(row('user'), tool)
    const bar = document.createElement('button')
    bar.setAttribute('data-turn-fold-bar', '1')
    tool.before(bar)
    expect(barBefore(tool, 1)).toBe(bar)
    expect(barBefore(tool, 2)).toBeNull()
    // 无 bar / 前兄弟不是 bar
    const tool2 = toolRow('read', 'read')
    flow(row('user'), tool2)
    expect(barBefore(tool2, 1)).toBeNull()
  })
})

describe('collectStats', () => {
  it('统计工具与搜索数量；think/context 不计', () => {
    const rows: WorkRow[] = [
      { element: document.createElement('div'), kind: 'tool', toolName: 'bash', isSearch: false },
      {
        element: document.createElement('div'),
        kind: 'tool',
        toolName: 'web_search',
        isSearch: true,
      },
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
    const work: TurnWork = {
      turn: 1,
      rows: [{ element: tool, kind: 'tool', toolName: 'bash', isSearch: false }],
      firstTarget: tool,
      tailRow: null,
    }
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
    const work: TurnWork = {
      turn: 1,
      rows: [{ element: tool, kind: 'tool', toolName: 'bash', isSearch: false }],
      firstTarget: tool,
      tailRow: null,
    }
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

describe('createFoldDom · insertBar / barExists / removeBar', () => {
  /** 与 fold-bar 测试同款的插值 t，用于断言折叠条文本；makeLabel 带可读文案。 */
  function foldDeps(): FoldDomDeps {
    const t = (key: string, params?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'fold.tools': '{n} 次工具调用',
        'fold.searches': '{n} 次搜索',
        'fold.sep': ' · ',
      }
      const tmpl = map[key] ?? key
      return tmpl.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
    }
    return {
      t,
      makeLabel: (turn: number, expanded: boolean) =>
        `${expanded ? '展开' : '收起'}第 ${turn} 回合`,
    }
  }

  /** 构造完整回合 flow 并扫描出工作项。 */
  function fullTurn(): { dom: FoldDom; work: TurnWork } {
    const dom = createFoldDom(document, foldDeps())
    flow(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    const works = dom.scan()
    expect(works).toHaveLength(1)
    return { dom, work: works[0] }
  }

  it('insertBar：插到 firstTarget 之前，data/aria/文本 正确', () => {
    const { dom, work } = fullTurn()
    expect(work.firstTarget).not.toBeNull()
    dom.insertBar(work, false)

    const f = document.querySelector('[data-chat-flow]')!
    const bar = f.querySelector('[data-turn-fold-bar="1"]')
    expect(bar).not.toBeNull()
    expect(f.children[1]).toBe(bar) // user / bar / tool / tail
    expect(f.children[2]).toBe(work.firstTarget)
    expect(bar!.getAttribute('aria-expanded')).toBe('false')
    expect(bar!.getAttribute('aria-label')).toBe('收起第 1 回合')
    expect(bar!.querySelector('.dtf-text')?.textContent).toBe('1 次工具调用')
  })

  it('insertBar：重复插入替换旧条，flow 中始终只有一条', () => {
    const { dom, work } = fullTurn()
    dom.insertBar(work, false)
    dom.insertBar(work, true)

    const f = document.querySelector('[data-chat-flow]')!
    const bars = f.querySelectorAll('[data-turn-fold-bar="1"]')
    expect(bars).toHaveLength(1)
    expect(bars[0].getAttribute('aria-expanded')).toBe('true')
    expect(f.children[1]).toBe(bars[0])
    expect(f.children[2]).toBe(work.firstTarget)
  })

  it('insertBar 幂等：状态与文本一致时复用现有 bar，不重建节点', () => {
    const { dom, work } = fullTurn()
    dom.insertBar(work, false)
    const f = document.querySelector('[data-chat-flow]')!
    const first = f.querySelector('[data-turn-fold-bar="1"]')
    expect(first).not.toBeNull()

    // 相同状态重复插入：节点引用不变（不 replaceWith 重建）
    dom.insertBar(work, false)
    expect(f.querySelector('[data-turn-fold-bar="1"]')).toBe(first)

    // 状态翻转：原地更新属性，仍复用同一节点
    dom.insertBar(work, true)
    const updated = f.querySelector('[data-turn-fold-bar="1"]')
    expect(updated).toBe(first)
    expect(updated!.getAttribute('aria-expanded')).toBe('true')
    expect(updated!.getAttribute('aria-label')).toBe('展开第 1 回合')
  })

  it('stateMatches：折叠/展开状态与 DOM 逐项核对（bar、aria、行 display、isConnected）', () => {
    const { dom, work } = fullTurn()
    const tool = work.rows[0].element as HTMLElement
    // 初始未折叠：展开态匹配（无 bar 时展开也算匹配？不——bar 是插件管理的，展开态必须也有 bar）
    dom.insertBar(work, true)
    expect(dom.stateMatches(work, false)).toBe(true)

    // bar 被 React 清掉 → 不匹配
    const f = document.querySelector('[data-chat-flow]')!
    f.querySelector('[data-turn-fold-bar="1"]')!.remove()
    expect(dom.stateMatches(work, false)).toBe(false)

    // 折叠：bar 在 + aria=false + 行 display none → 匹配
    dom.insertBar(work, false)
    tool.style.display = 'none'
    expect(dom.stateMatches(work, true)).toBe(true)

    // 行 display 被 React 清掉 → 不匹配
    tool.style.display = ''
    expect(dom.stateMatches(work, true)).toBe(false)

    // 行被 React 替换（脱离文档）→ 不匹配
    dom.insertBar(work, false)
    tool.style.display = 'none'
    tool.remove()
    expect(dom.stateMatches(work, true)).toBe(false)
  })

  it('barExists / removeBar', () => {
    const { dom, work } = fullTurn()
    expect(dom.barExists(work)).toBe(false)
    dom.insertBar(work, false)
    expect(dom.barExists(work)).toBe(true)
    dom.removeBar(work)
    expect(dom.barExists(work)).toBe(false)
    expect(document.querySelector('[data-turn-fold-bar]')).toBeNull()
  })

  it('静默 no-op：turn<0、空 rows、无 flow、firstTarget=null 均不插入不抛错', () => {
    const { dom, work } = fullTurn()
    const f = document.querySelector('[data-chat-flow]')!

    dom.insertBar({ ...work, turn: -1 }, false)
    dom.insertBar({ ...work, rows: [], firstTarget: null }, false)
    expect(f.querySelector('[data-turn-fold-bar]')).toBeNull()

    document.body.innerHTML = ''
    dom.insertBar(work, false)
    expect(document.querySelector('[data-turn-fold-bar]')).toBeNull()

    // flow 重新出现：firstTarget=null 分支走到 insertFoldBar 内部再返回
    const noTarget: TurnWork = { turn: 1, rows: work.rows, firstTarget: null, tailRow: null }
    flow(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    dom.insertBar(noTarget, false)
    expect(document.querySelector('[data-turn-fold-bar]')).toBeNull()
  })
})
