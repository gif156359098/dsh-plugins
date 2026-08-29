// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createTimelineWiring,
  type SnapshotLike,
  type TimelineWiringDeps,
} from '../src/client/wiring.js'
import { MOUNT_ATTR, SCROLLPORT_SELECTOR } from '../src/client/timeline-dom.js'
import styles from '../src/client/rail.module.css'
import type { ConversationNodeLike } from '../src/client/timeline-model.js'

function node(kind: string, seq: number): ConversationNodeLike {
  return { kind, seq, time: seq * 1000, content: [{ kind: 'text', text: `m${seq}` }] }
}

/** 从节点列表构建 chat 锚点映射（key = k<seq>），与 buildDom 的 data-chat-flow-key 对应。 */
function chatOf(list: readonly ConversationNodeLike[]): {
  nodes: Map<string, { anchorSeq: number }>
} {
  const m = new Map<string, { anchorSeq: number }>()
  for (const n of list) m.set(`k${n.seq}`, { anchorSeq: n.seq })
  return { nodes: m }
}

/** 行视口坐标桩：rect.top = seq * 300（jsdom 默认全 0）。 */
function stubRowRect(el: HTMLElement, top: number): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    value: () => ({ top, bottom: top, left: 0, right: 0, width: 0, height: 0 }),
    configurable: true,
  })
}

/** 滚动容器视口坐标桩：模拟真实布局（jsdom 默认全 0，measureRect 会跳过）。 */
function stubScrollportRect(
  scrollport: HTMLElement,
  rect: { top: number; bottom: number; left: number; right: number; width: number; height: number },
): void {
  Object.defineProperty(scrollport, 'getBoundingClientRect', {
    value: () => rect,
    configurable: true,
  })
}

function buildDom(
  rows: [string, number][] = [
    ['user', 1],
    ['user', 2],
  ],
) {
  const root = document.createElement('div')
  root.style.position = 'relative'
  const scrollport = document.createElement('div')
  const flow = document.createElement('div')
  flow.setAttribute('data-chat-flow', '')
  for (const [kind, seq] of rows) {
    const el = document.createElement('div')
    el.setAttribute('data-chat-flow-kind', kind)
    el.setAttribute('data-chat-flow-key', `k${seq}`)
    stubRowRect(el, seq * 300)
    flow.appendChild(el)
  }
  scrollport.appendChild(flow)
  root.appendChild(scrollport)
  document.body.appendChild(root)
  return { root, scrollport, flow }
}

/** column-host 模式：outer(data-conversation-scroll) > root > scroll > flow。 */
function buildColumnHostDom() {
  const outer = document.createElement('div')
  outer.setAttribute(SCROLLPORT_SELECTOR.slice(1, -1), '')
  const root = document.createElement('div')
  root.style.position = 'relative'
  const scroll = document.createElement('div')
  const flow = document.createElement('div')
  flow.setAttribute('data-chat-flow', '')
  for (const [kind, seq] of [
    ['user', 1],
    ['user', 2],
  ] as [string, number][]) {
    const el = document.createElement('div')
    el.setAttribute('data-chat-flow-kind', kind)
    el.setAttribute('data-chat-flow-key', `k${seq}`)
    stubRowRect(el, seq * 300)
    flow.appendChild(el)
  }
  scroll.appendChild(flow)
  root.appendChild(scroll)
  outer.appendChild(root)
  document.body.appendChild(outer)
  return { outer, root, scroll, flow }
}

function fakeDeps(overrides: Partial<TimelineWiringDeps> = {}): TimelineWiringDeps {
  const settingsListeners = new Set<() => void>()
  const sessionListeners = new Set<() => void>()
  const snapshotListeners = new Set<() => void>()
  const deps: TimelineWiringDeps = {
    root: document,
    settingsScope: {
      getSnapshot: () => ({ value: { enabled: true, side: 'right' as const } }),
      subscribe: (l) => {
        settingsListeners.add(l)
        return () => settingsListeners.delete(l)
      },
    },
    t: (k) => k,
    sessionId: () => 's1',
    subscribeSessions: (l) => {
      sessionListeners.add(l)
      return () => sessionListeners.delete(l)
    },
    snapshot: () => ({
      nodes: [node('user', 1), node('user', 2)],
      chat: chatOf([node('user', 1), node('user', 2)]),
    }),
    subscribeSnapshot: (l) => {
      snapshotListeners.add(l)
      return () => snapshotListeners.delete(l)
    },
    loadOlder: vi.fn(async () => {}),
    ...overrides,
  }
  return deps
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('createTimelineWiring', () => {
  it('start 后挂载 rail（挂到对话输出容器 flow 内）并渲染指示线', async () => {
    const { flow } = buildDom()
    const wiring = createTimelineWiring(fakeDeps())
    wiring.start()
    await vi.waitFor(() => {
      const mount = document.querySelector('[' + MOUNT_ATTR + ']')
      expect(mount).toBeTruthy()
      expect(mount!.parentElement).toBe(flow)
      expect(mount!.querySelector('[role="navigation"]')).toBeTruthy()
    })
    wiring.dispose()
  })

  it('column-host 模式：挂载点同样挂到 flow 内（fixed 定位与 body 挂载等价）', async () => {
    const { outer, scroll, flow } = buildColumnHostDom()
    const wiring = createTimelineWiring(fakeDeps())
    wiring.start()
    await vi.waitFor(() => {
      const mount = document.querySelector('[' + MOUNT_ATTR + ']')
      expect(mount).toBeTruthy()
      expect(mount!.parentElement).toBe(flow)
      expect(mount!.querySelector('[role="navigation"]')).toBeTruthy()
      // 挂载点不挂在滚动容器/外层容器上，只挂在 flow 内
      expect(scroll.querySelector('[' + MOUNT_ATTR + ']')).not.toBeNull()
      expect(outer.querySelector('[' + MOUNT_ATTR + ']')).not.toBeNull()
      // 挂载点在文档内（flow 是 body 的后代），但不直接挂在 body 下
      expect(document.body.querySelector('[' + MOUNT_ATTR + ']')).not.toBeNull()
    })
    wiring.dispose()
  })

  it('挂载不触碰官方 DOM（不注入 scrollport 样式，fixed 由 CSS 类保证）', async () => {
    const { scrollport } = buildDom()
    const wiring = createTimelineWiring(fakeDeps())
    expect(scrollport.style.position).toBe('')
    wiring.start()
    await vi.waitFor(() => {
      const mount = document.querySelector('[' + MOUNT_ATTR + ']')
      expect(mount).toBeTruthy()
      // jsdom 不算样式：fixed 定位在 rail.module.css 的 :global 规则里，
      // 内联样式仅承载测量结果（top/height/left/right）
      expect((mount as HTMLElement).style.position).toBe('')
    })
    expect(scrollport.style.position).toBe('')
    wiring.dispose()
    expect(scrollport.style.position).toBe('')
  })

  it('rail 位置按滚动容器 rect 计算（官网 300px 轨高、垂直居中 + 右侧贴合）', async () => {
    const { scrollport } = buildDom()
    // 模拟聊天区：视口 y=100..700、x=50..650（jsdom window.innerWidth = 1024）
    stubScrollportRect(scrollport, {
      top: 100,
      bottom: 700,
      left: 50,
      right: 650,
      width: 600,
      height: 600,
    })
    const wiring = createTimelineWiring(fakeDeps())
    wiring.start()
    await vi.waitFor(() => {
      const mount = document.querySelector('[' + MOUNT_ATTR + ']') as HTMLElement
      expect(mount.style.top).toBe('250px') // 100 + (600 − 300) / 2
      expect(mount.style.height).toBe('300px') // min(300, 600)
      expect(mount.style.right).toBe('386px') // max(8, 1024 − 650 + 12) → 右缘在 rect.right 内侧 12px
      expect(mount.style.left).toBe('')
    })
    wiring.dispose()
  })

  it('side=left 时 rail 定位在聊天区左缘内侧（不跑到侧边栏）', async () => {
    const { scrollport } = buildDom()
    stubScrollportRect(scrollport, {
      top: 100,
      bottom: 700,
      left: 50,
      right: 650,
      width: 600,
      height: 600,
    })
    let settings: { enabled: boolean; side: 'left' | 'right' } = {
      enabled: true,
      side: 'left',
    }
    const settingsListeners: (() => void)[] = []
    const wiring = createTimelineWiring(
      fakeDeps({
        settingsScope: {
          getSnapshot: () => ({ value: settings }),
          subscribe: (l) => {
            settingsListeners.push(l)
            return () => {}
          },
        },
      }),
    )
    wiring.start()
    await vi.waitFor(() => {
      const mount = document.querySelector('[' + MOUNT_ATTR + ']') as HTMLElement
      expect(mount.style.left).toBe('62px') // max(8, 50 + 12) → 左缘在 rect.left 内侧 12px
      expect(mount.style.right).toBe('')
    })
    // 切回 right：挂载点实时换边（无重挂载）
    settings = { enabled: true, side: 'right' }
    settingsListeners.forEach((l) => l())
    await vi.waitFor(() => {
      const mount = document.querySelector('[' + MOUNT_ATTR + ']') as HTMLElement
      expect(mount.style.right).toBe('386px')
      expect(mount.style.left).toBe('')
    })
    wiring.dispose()
  })

  it('enabled=false 时不挂载', () => {
    buildDom()
    const deps = fakeDeps({
      settingsScope: {
        getSnapshot: () => ({ value: { enabled: false, side: 'right' as const } }),
        subscribe: () => () => {},
      },
    })
    const wiring = createTimelineWiring(deps)
    wiring.start()
    expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeNull()
    wiring.dispose()
    expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeNull()
  })

  it('enabled 从 false 切 true 挂载、true 切 false 卸载', async () => {
    buildDom()
    let settings = { enabled: false, side: 'right' as const }
    const settingsListeners: (() => void)[] = []
    const deps = fakeDeps({
      settingsScope: {
        getSnapshot: () => ({ value: settings }),
        subscribe: (l) => {
          settingsListeners.push(l)
          return () => {}
        },
      },
    })
    const wiring = createTimelineWiring(deps)
    wiring.start()
    expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeNull()
    settings = { enabled: true, side: 'right' }
    settingsListeners.forEach((l) => l())
    await vi.waitFor(() => expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeTruthy())
    settings = { enabled: false, side: 'right' }
    settingsListeners.forEach((l) => l())
    await vi.waitFor(() => expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeNull())
    wiring.dispose()
  })

  it('start 时 ChatView 未渲染（locate 失败）后 flow 出现：看护轮询补挂载', async () => {
    // 启动时序竞态：插件 effect 先于 ChatView 渲染（启动恢复上次会话 / 首页
    // 首次点开会话）——此时 [data-chat-flow] 不在 DOM，mountRail 静默放弃；
    // 此后多轮对话中快照变化只触发 refresh（root 为 null 时跳过），rail 必须
    // 由挂载看护轮询补上，否则要等切换会话（resetForSession）才出现。
    const snapshotListeners: (() => void)[] = []
    const deps = fakeDeps({
      subscribeSnapshot: (l) => {
        snapshotListeners.push(l)
        return () => {}
      },
    })
    const wiring = createTimelineWiring(deps)
    wiring.start()
    expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeNull()
    // ChatView 渲染完成：flow 进入 DOM，随后新消息触发快照订阅
    buildDom()
    snapshotListeners.forEach((l) => l())
    await vi.waitFor(() => {
      expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeTruthy()
      expect(document.querySelectorAll('[data-tick]').length).toBe(2)
    })
    wiring.dispose()
  })

  it('快照变化（新增消息）后指示线数量更新', async () => {
    buildDom()
    let nodesList: ConversationNodeLike[] = [node('user', 1), node('user', 2)]
    const snapshotListeners: (() => void)[] = []
    const deps = fakeDeps({
      snapshot: () => ({ nodes: nodesList, chat: chatOf(nodesList) }),
      subscribeSnapshot: (l) => {
        snapshotListeners.push(l)
        return () => {}
      },
    })
    const wiring = createTimelineWiring(deps)
    wiring.start()
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[data-tick]').length).toBe(2)
    })
    nodesList = [node('user', 1), node('user', 2), node('user', 3)]
    // 手动补一行 DOM（真实场景 MutationObserver 也会触发 refresh）
    const flow = document.querySelector('[data-chat-flow]')!
    const el = document.createElement('div')
    el.setAttribute('data-chat-flow-kind', 'user')
    el.setAttribute('data-chat-flow-key', 'k3')
    stubRowRect(el, 900)
    flow.appendChild(el)
    snapshotListeners.forEach((l) => l())
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[data-tick]').length).toBe(3)
    })
    wiring.dispose()
  })

  it('投影提供时条目来自全会话索引（含未加载历史，DOM 无对应行也可见）', async () => {
    // DOM 只渲染 k2（k1 是官方分页收起的历史），投影包含两条
    buildDom([['user', 2]])
    const projectionListeners: (() => void)[] = []
    let projected = {
      messages: [
        { seq: 1, time: 1000, text: '旧消息' },
        { seq: 2, time: 2000, text: '新消息' },
      ],
    }
    const deps = fakeDeps({
      projection: {
        getSnapshot: () => projected,
        subscribe: (l) => {
          projectionListeners.push(l)
          return () => {}
        },
      },
    })
    const wiring = createTimelineWiring(deps)
    wiring.start()
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[data-tick]').length).toBe(2)
    })
    // 投影文本进入预览（第一条即未加载历史）
    const firstTitle = document.querySelector('[data-tick] .' + styles.title)
    expect(firstTitle?.textContent).toBe('旧消息')
    // 投影变化（host 推送新索引）实时刷新
    projected = {
      messages: [
        { seq: 1, time: 1000, text: '旧消息' },
        { seq: 2, time: 2000, text: '新消息' },
        { seq: 3, time: 3000, text: '第三条' },
      ],
    }
    projectionListeners.forEach((l) => l())
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[data-tick]').length).toBe(3)
    })
    wiring.dispose()
  })

  it('投影缺席/为空时回退快照节点', async () => {
    buildDom()
    const deps = fakeDeps({
      projection: { getSnapshot: () => ({ messages: [] }), subscribe: () => () => {} },
    })
    const wiring = createTimelineWiring(deps)
    wiring.start()
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[data-tick]').length).toBe(2)
    })
    wiring.dispose()
  })

  it('dispose 卸载 rail 并移除挂载点', async () => {
    buildDom()
    const wiring = createTimelineWiring(fakeDeps())
    wiring.start()
    await vi.waitFor(() => expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeTruthy())
    wiring.dispose()
    expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeNull()
  })

  it('subscribeSessions 回调触发 rail 重建（挂载点先移除再出现）', async () => {
    buildDom()
    const sessionListeners: (() => void)[] = []
    const deps = fakeDeps({
      subscribeSessions: (l) => {
        sessionListeners.push(l)
        return () => {}
      },
    })
    const wiring = createTimelineWiring(deps)
    wiring.start()
    await vi.waitFor(() => expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeTruthy())
    sessionListeners.forEach((l) => l())
    await vi.waitFor(() => {
      // 重建后挂载点仍在（flow 内重新创建）
      expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeTruthy()
    })
    wiring.dispose()
  })

  it('切换「对话/轨迹/记忆」view：flow 卸载 → rail 消失；切回后看护轮询重建', async () => {
    // 官方 ConversationSession 按 active view 条件渲染 ChatView（renderSlot
    // only:active.id）——切到「轨迹/记忆」时 [data-chat-flow] 连同挂载点
    // 一起被 React 卸载；切回「对话」时 flow 重建。挂载点跟随 flow 消失后，
    // 看护轮询须拆除旧 root/观察器并在 flow 重现时重建 rail。
    const { flow } = buildDom()
    const wiring = createTimelineWiring(fakeDeps())
    wiring.start()
    await vi.waitFor(() => {
      const mount = document.querySelector('[' + MOUNT_ATTR + ']')
      expect(mount).toBeTruthy()
      expect(mount!.querySelector('[role="navigation"]')).toBeTruthy()
    })
    // 模拟官方卸载 ChatView（切换 view）：flow 连同挂载点整体移出 DOM
    flow.remove()
    expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeNull()
    // 模拟切回「对话」：flow 重建（新元素）
    const flow2 = document.createElement('div')
    flow2.setAttribute('data-chat-flow', '')
    const row = document.createElement('div')
    row.setAttribute('data-chat-flow-kind', 'user')
    row.setAttribute('data-chat-flow-key', 'k1')
    stubRowRect(row, 300)
    flow2.appendChild(row)
    document.body.appendChild(flow2)
    // 看护轮询（500ms）检测到挂载点缺失 → 重建 rail
    await vi.waitFor(
      () => {
        const mount = document.querySelector('[' + MOUNT_ATTR + ']')
        expect(mount).toBeTruthy()
        expect(mount!.parentElement).toBe(flow2)
        expect(mount!.querySelector('[role="navigation"]')).toBeTruthy()
      },
      { timeout: 3000 },
    )
    wiring.dispose()
  })

  describe('jumpTo 补页循环', () => {
    /** 只渲染 k2 行 + 展开预览面板：返回滚动 spy、data-preview 条目与 flow。 */
    async function setupJump(
      loadOlder: () => Promise<void>,
      snapshot: () => SnapshotLike | undefined = () => ({
        nodes: [node('user', 1), node('user', 2)],
        chat: chatOf([node('user', 1), node('user', 2)]),
      }),
    ) {
      buildDom([['user', 2]])
      const scrollport = document.querySelector('[data-chat-flow]')!.parentElement as HTMLElement
      // jsdom 未实现 Element.scrollTo：先挂桩再 spy（同 timeline-dom 测试）
      scrollport.scrollTo = () => {}
      const scrollSpy = vi.spyOn(scrollport, 'scrollTo')
      const wiring = createTimelineWiring(fakeDeps({ snapshot, loadOlder }))
      wiring.start()
      // React 18 并发渲染：nav 异步挂载，先等 rail 出现
      await vi.waitFor(() => expect(document.querySelector('[role="navigation"]')).toBeTruthy())
      // 等距项即跳转按钮（官网 ScrollNav：点击消息项跳转）
      const items = document.querySelectorAll('[data-tick]')
      return { wiring, scrollSpy, items, flow: document.querySelector('[data-chat-flow]')! }
    }

    it('目标行缺失时循环 loadOlder，行出现后滚动到位', async () => {
      let nodesList = [node('user', 1), node('user', 2)]
      const loadOlder = vi.fn(async () => {
        // 模拟补页成功：目标行 k1 渲染进 DOM，且快照节点数增长（越过进度检查）
        const el = document.createElement('div')
        el.setAttribute('data-chat-flow-kind', 'user')
        el.setAttribute('data-chat-flow-key', 'k1')
        stubRowRect(el, 300)
        flow.appendChild(el)
        nodesList = [...nodesList, node('user', 3)]
      })
      const { wiring, scrollSpy, items, flow } = await setupJump(loadOlder, () => ({
        nodes: nodesList,
        chat: chatOf(nodesList),
      }))
      // entries=[1,2]：点 seq 1（DOM 中只有 k2 行，k1 缺失）
      ;(items[0] as HTMLElement).click()
      await vi.waitFor(() => {
        expect(scrollSpy).toHaveBeenCalledWith({ top: 300, behavior: 'smooth' })
      })
      expect(loadOlder).toHaveBeenCalledTimes(1)
      wiring.dispose()
    })

    it('目标行始终缺失时 loadOlder 至多 60 次后放弃且不滚动', async () => {
      let nodesList = [node('user', 1), node('user', 2)]
      const loadOlder = vi.fn(async () => {
        // 快照持续增长（进度检查通过）但目标行永不出现 → 命中循环上限
        nodesList = [...nodesList, node('user', nodesList.length + 1)]
      })
      const { wiring, scrollSpy, items } = await setupJump(loadOlder, () => ({
        nodes: nodesList,
        chat: chatOf(nodesList),
      }))
      ;(items[0] as HTMLElement).click()
      await vi.waitFor(() => expect(loadOlder).toHaveBeenCalledTimes(60))
      expect(scrollSpy).not.toHaveBeenCalled()
      wiring.dispose()
    })

    it('官方 loadingOlder 进行中时等待重试，不重复触发 loadOlder', async () => {
      buildDom([['user', 2]])
      const scrollport = document.querySelector('[data-chat-flow]')!.parentElement as HTMLElement
      scrollport.scrollTo = () => {}
      const scrollSpy = vi.spyOn(scrollport, 'scrollTo')
      const loadOlder = vi.fn(async () => {})
      const nodesList = [node('user', 1), node('user', 2)]
      const chat = chatOf(nodesList)
      // 官方正在补页中（loadingOlder=true），短暂延迟后自行完成
      let loading = true
      const wiring = createTimelineWiring(
        fakeDeps({
          snapshot: () => ({ nodes: nodesList, chat, loadingOlder: loading }),
          loadOlder,
        }),
      )
      wiring.start()
      await vi.waitFor(() => expect(document.querySelector('[role="navigation"]')).toBeTruthy())
      setTimeout(() => {
        loading = false
        // 官方完成补页：目标行 k1 渲染进 DOM
        const flow = document.querySelector('[data-chat-flow]')!
        const el = document.createElement('div')
        el.setAttribute('data-chat-flow-kind', 'user')
        el.setAttribute('data-chat-flow-key', 'k1')
        stubRowRect(el, 300)
        flow.appendChild(el)
      }, 20)
      const items = document.querySelectorAll('[data-tick]')
      ;(items[0] as HTMLElement).click()
      await vi.waitFor(() => {
        expect(scrollSpy).toHaveBeenCalledWith({ top: 300, behavior: 'smooth' })
      })
      // 官方补页期间不重复触发 loadOlder（等待而非并发加载）
      expect(loadOlder).not.toHaveBeenCalled()
      wiring.dispose()
    })

    it('loadOlder 无进展（快照节点数未增长）时停止且不滚动', async () => {
      const loadOlder = vi.fn(async () => {})
      const { wiring, scrollSpy, items } = await setupJump(loadOlder)
      ;(items[0] as HTMLElement).click()
      await vi.waitFor(() => expect(loadOlder).toHaveBeenCalledTimes(1))
      // 等微任务链走完（after<=before 分支返回），确认不再有滚动
      await new Promise((r) => setTimeout(r, 0))
      expect(scrollSpy).not.toHaveBeenCalled()
      expect(loadOlder).toHaveBeenCalledTimes(1)
      wiring.dispose()
    })
  })
})
