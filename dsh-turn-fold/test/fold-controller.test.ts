// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { FoldController, type FoldControllerOptions } from '../src/client/fold-controller.js'
import { createFoldDom } from '../src/client/fold-dom.js'
import { ensureFoldBarStyles } from '../src/client/fold-bar.js'
import { FoldEngine } from '../src/client/fold-engine.js'

afterEach(() => {
  document.body.innerHTML = ''
  document.head.innerHTML = ''
})

/** 用真实 FoldDom + FoldEngine + jsdom MutationObserver 做端到端集成。 */
function setup(overrides: Partial<FoldControllerOptions> = {}) {
  const t = (key: string, params?: Record<string, unknown>) => {
    const map: Record<string, string> = {
      'fold.tools': '{n} 次工具调用',
      'fold.searches': '{n} 次搜索',
      'fold.sep': ' · ',
    }
    return (map[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
  }
  ensureFoldBarStyles(document)
  const dom = createFoldDom(document, {
    t,
    makeLabel: (turn: number, expanded: boolean) => `${expanded ? 'collapse' : 'expand'}:${turn}`,
  })
  const engine = new FoldEngine(dom, {
    autoFold: () => true,
    isRememberedExpanded: () => false,
  })
  const remembered: Array<[number, boolean]> = []
  const opts: FoldControllerOptions = {
    root: document,
    dom,
    engine,
    isEnabled: () => true,
    rememberExpanded: (turn, expanded) => { remembered.push([turn, expanded]) },
    ...overrides,
  }
  const controller = new FoldController(opts)
  controller.start()
  return { controller, engine, remembered, dom }
}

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

function flowEl(): HTMLElement {
  const f = document.createElement('div')
  f.setAttribute('data-chat-flow', '')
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

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('FoldController', () => {
  it('turn-tail 挂载（异步 mutation）→ 自动折叠 + 插条', async () => {
    const flow = flowEl()
    flow.append(row('user'), toolRow('bash', 'terminal'))
    const { engine } = setup()
    flow.append(row('assistant-step'), turnTail(1))
    await settle()
    expect(engine.stateOf(1)).toBe('folded')
    const tool = flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement
    expect(tool.style.display).toBe('none')
    expect(flow.querySelector('[data-turn-fold-bar="1"]')).not.toBeNull()
  })

  it('点击折叠条 → 展开 → 再点收起；并记录记忆', async () => {
    const flow = flowEl()
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    const { remembered, engine } = setup()
    await settle()
    // 点击后 bar 会被 replaceWith 刷新（aria-expanded/label 更新），需每次点击前重新查询当前 bar。
    const bar = () => flow.querySelector('[data-turn-fold-bar="1"]') as HTMLButtonElement
    bar().click()
    await settle()
    expect(engine.stateOf(1)).toBe('expanded')
    expect(remembered).toEqual([[1, true]])
    const tool = flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement
    expect(tool.style.display).toBe('')
    bar().click()
    await settle()
    expect(engine.stateOf(1)).toBe('folded')
    expect(remembered).toEqual([[1, true], [1, false]])
  })

  it('isEnabled=false → 新回合不折叠', async () => {
    const flow = flowEl()
    const { engine } = setup({ isEnabled: () => false })
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    await settle()
    expect(engine.stateOf(1)).toBeUndefined()
  })

  it('流清空（切会话）→ 引擎重置', async () => {
    const flow = flowEl()
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    const { engine } = setup()
    await settle()
    expect(engine.stateOf(1)).toBe('folded')
    flow.innerHTML = ''
    await settle()
    expect(engine.stateOf(1)).toBeUndefined()
  })

  it('resetTurns → 状态与 seenTails 清空；同号新 tail 重新触发完成处理', async () => {
    const flow = flowEl()
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    const { controller, engine } = setup()
    await settle()
    expect(engine.stateOf(1)).toBe('folded')
    controller.resetTurns()
    expect(engine.stateOf(1)).toBeUndefined()
    // 新会话流：同号回合重新完成 → 重新折叠（seenTails 已清空，handleTurnCompleted 再次触发）
    flow.innerHTML = ''
    flow.append(row('user'), toolRow('read', 'read'), turnTail(1))
    await settle()
    expect(engine.stateOf(1)).toBe('folded')
    const tool = flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement
    expect(tool.style.display).toBe('none')
  })

  it('分页加载旧回合 → 同样折叠', async () => {
    const flow = flowEl()
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    const { engine } = setup()
    await settle()
    expect(engine.stateOf(1)).toBe('folded')
    // 模拟分页：清空后重放旧行
    flow.innerHTML = ''
    flow.append(row('user'), toolRow('read', 'read'), turnTail(1))
    await settle()
    expect(engine.stateOf(1)).toBe('folded')
    const tool = flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement
    expect(tool.style.display).toBe('none')
    expect(flow.querySelector('[data-turn-fold-bar="1"]')).not.toBeNull()
  })
})
