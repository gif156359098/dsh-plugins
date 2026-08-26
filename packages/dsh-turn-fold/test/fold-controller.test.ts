// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { FoldController, type FoldControllerOptions } from '../src/client/fold-controller.js'
import { createFoldDom } from '../src/client/fold-dom.js'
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
    return (map[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) =>
      String(params?.[name] ?? ''),
    )
  }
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
    rememberExpanded: (turn, expanded) => {
      remembered.push([turn, expanded])
    },
    // 测试用 microtask 确定性调度：settle() 的 setTimeout 是 macrotask，
    // microtask 先于它执行，保证 flush 在断言前完成（生产默认 rAF）。
    scheduleFlush: (fn) => queueMicrotask(fn),
    ...overrides,
  }
  const controller = new FoldController(opts)
  controller.start()
  return { controller, engine, remembered, dom }
}

/** 统计 scan 调用次数的 setup（性能断言用）。 */
function setupWithScanSpy(overrides: Partial<FoldControllerOptions> = {}) {
  const dom = createFoldDom(document, {
    t: (key: string) => key,
    makeLabel: (turn: number, expanded: boolean) => (expanded ? 'c:' : 'e:') + turn,
  })
  const origScan = dom.scan.bind(dom)
  let scans = 0
  dom.scan = () => {
    scans += 1
    return origScan()
  }
  const engine = new FoldEngine(dom, {
    autoFold: () => true,
    isRememberedExpanded: () => false,
  })
  const controller = new FoldController({
    root: document,
    dom,
    engine,
    isEnabled: () => true,
    rememberExpanded: () => {},
    scheduleFlush: (fn) => queueMicrotask(fn),
    ...overrides,
  })
  controller.start()
  return { controller, engine, dom, scans: () => scans }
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
    expect(remembered).toEqual([
      [1, true],
      [1, false],
    ])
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

  it('性能：flow 外部的 DOM 变更（其它 UI）不触发任何扫描', async () => {
    const flow = flowEl()
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    let scans = 0
    const dom = createFoldDom(document, {
      t: (key: string) => key,
      makeLabel: (turn: number, expanded: boolean) => (expanded ? 'c:' : 'e:') + turn,
    })
    const origScan = dom.scan.bind(dom)
    dom.scan = () => {
      scans += 1
      return origScan()
    }
    const controller = new FoldController({
      root: document,
      dom,
      engine: new FoldEngine(dom, {
        autoFold: () => true,
        isRememberedExpanded: () => false,
      }),
      isEnabled: () => true,
      rememberExpanded: () => {},
      scheduleFlush: (fn) => queueMicrotask(fn),
    })
    controller.start()
    // start 时对已存在 flow 做一次全量重放
    expect(scans).toBe(1)
    scans = 0

    // 侧边栏/设置等无关区域持续增删节点：不得触发折叠插件的扫描
    const sidebar = document.createElement('aside')
    document.body.append(sidebar)
    for (let i = 0; i < 20; i++) {
      const item = document.createElement('div')
      item.setAttribute('data-chat-anchor-key', 'sidebar:' + i)
      sidebar.append(item)
    }
    await settle()
    expect(scans).toBe(0)

    // flow 内新增回合仍正常折叠（增量路径：行先挂载，回合完成时仅 tail 到达）
    flow.append(row('user'), toolRow('read', 'read'))
    await settle()
    flow.append(turnTail(2))
    await settle()
    expect(flow.querySelector('[data-turn-fold-bar="2"]')).not.toBeNull()
    expect(scans).toBe(0)
    controller.dispose()
  })

  it('性能：长会话下追加新回合只做增量构建，不重扫历史回合', async () => {
    const flow = flowEl()
    // 预填 10 个已完成回合（含 think 披露，scan 成本集中在历史行上）
    for (let t = 1; t <= 10; t++) {
      const step = row('assistant-step')
      const think = document.createElement('div')
      think.setAttribute('data-variant', 'think')
      think.textContent = '思考 ' + t
      step.append(think, document.createTextNode('正文 ' + t))
      flow.append(row('user'), toolRow('bash', 'terminal'), step, turnTail(t))
    }
    const { engine, scans, controller } = setupWithScanSpy()
    expect(engine.stateOf(1)).toBe('folded')
    expect(engine.stateOf(10)).toBe('folded')
    expect(scans()).toBe(1)

    // 流式追加第 11 回合：只增量处理新 tail，历史 10 回合不重扫
    flow.append(row('user'), toolRow('read', 'read'))
    await settle()
    flow.append(turnTail(11))
    await settle()
    expect(engine.stateOf(11)).toBe('folded')
    expect(scans()).toBe(1) // 追加未触发新的全量扫描
    controller.dispose()
  })

  it('性能：回合完成一次性挂载 ≥3 行（tool+step+tail）不再触发全量重放', async () => {
    const flow = flowEl()
    flow.append(row('user'))
    const { engine, scans, controller } = setupWithScanSpy()
    expect(scans()).toBe(1) // start 初始定位一次

    // 回合完成：同一批挂载 tool-call + assistant-step + turn-tail（3 个 flow 行）
    flow.append(toolRow('bash', 'terminal'), row('assistant-step'), turnTail(1))
    await settle()
    expect(engine.stateOf(1)).toBe('folded')
    expect(flow.querySelector('[data-turn-fold-bar="1"]')).not.toBeNull()
    // 新增行不触发全量重放（旧实现 flowItems≥3 → fullSync，每回合完成都全量扫）
    expect(scans()).toBe(1)
    controller.dispose()
  })

  it('移除 flow 行（React 替换/重建）→ 全量重放重建引用', async () => {
    const flow = flowEl()
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    const { engine, scans, controller } = setupWithScanSpy()
    await settle()
    expect(engine.stateOf(1)).toBe('folded')
    expect(scans()).toBe(1)

    // React 用新元素替换某行：移除 1 个 flow 行 → 旧引用失效 → 全量重扫
    const tool = flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement
    tool.replaceWith(toolRow('read', 'read'))
    await settle()
    expect(scans()).toBe(2)
    controller.dispose()
  })

  it('自愈：React 清掉 bar/样式后，后续 flow 内 mutation 只修复损坏回合', async () => {
    const flow = flowEl()
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    const { engine, controller } = setup({ fullCheckIntervalMs: 0 })
    await settle()
    const tool = flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement
    expect(tool.style.display).toBe('none')

    // React 清掉 bar 与行内样式
    flow.querySelector('[data-turn-fold-bar="1"]')!.remove()
    tool.style.display = ''

    // 任意 flow 内 mutation → 轻量自愈（不触发全量 scan，只重放损坏回合）
    flow.append(document.createElement('span'))
    await settle()
    expect(flow.querySelector('[data-turn-fold-bar="1"]')).not.toBeNull()
    expect(tool.style.display).toBe('none')
    expect(engine.stateOf(1)).toBe('folded')
    controller.dispose()
  })

  it('自愈：清掉 bar 但行样式完好 → 只补 bar，不重写行', async () => {
    const flow = flowEl()
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    const { controller } = setup({ fullCheckIntervalMs: 0 })
    await settle()
    flow.querySelector('[data-turn-fold-bar="1"]')!.remove()
    flow.append(document.createElement('span'))
    await settle()
    const bar = flow.querySelector('[data-turn-fold-bar="1"]') as HTMLButtonElement
    expect(bar).not.toBeNull()
    expect(bar.getAttribute('aria-expanded')).toBe('false')
    controller.dispose()
  })

  it('调度合并：同步多批 mutation 只排一次 flush', async () => {
    const flow = flowEl()
    flow.append(row('user'))
    let flushes = 0
    let flushFn: (() => void) | null = null
    const dom = createFoldDom(document, {
      t: (key: string) => key,
      makeLabel: (turn: number, expanded: boolean) => (expanded ? 'c:' : 'e:') + turn,
    })
    const engine = new FoldEngine(dom, {
      autoFold: () => true,
      isRememberedExpanded: () => false,
    })
    const controller = new FoldController({
      root: document,
      dom,
      engine,
      isEnabled: () => true,
      rememberExpanded: () => {},
      scheduleFlush: (fn) => {
        flushes += 1
        flushFn = fn
      },
    })
    controller.start()
    // 同步追加 3 批：无论 MO 回调分几批到达，只允许排一次 flush
    flow.append(toolRow('bash', 'terminal'))
    flow.append(row('assistant-step'))
    flow.append(turnTail(1))
    await Promise.resolve()
    await Promise.resolve()
    expect(flushes).toBe(1)
    expect(flushFn).not.toBeNull()
    flushFn!()
    await settle()
    expect(engine.stateOf(1)).toBe('folded')
    controller.dispose()
  })
})
