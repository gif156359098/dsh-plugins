// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTimelineWiring, type TimelineWiringDeps } from '../src/client/wiring.js'
import { MOUNT_ATTR } from '../src/client/timeline-dom.js'
import styles from '../src/client/rail.module.css'
import type { ConversationNodeLike } from '../src/client/timeline-model.js'

function node(kind: string, seq: number): ConversationNodeLike {
  return { kind, seq, time: seq * 1000, content: [{ kind: 'text', text: `m${seq}` }] }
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
    Object.defineProperty(el, 'offsetTop', { value: seq * 300, configurable: true })
    flow.appendChild(el)
  }
  scrollport.appendChild(flow)
  root.appendChild(scrollport)
  document.body.appendChild(root)
  return { root, scrollport, flow }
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
    snapshot: () => ({ nodes: [node('user', 1), node('user', 2)] }),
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
  it('start 后挂载 rail 并渲染指示线', async () => {
    buildDom()
    const wiring = createTimelineWiring(fakeDeps())
    wiring.start()
    await vi.waitFor(() => {
      const mount = document.querySelector('[' + MOUNT_ATTR + ']')
      expect(mount).toBeTruthy()
      expect(mount!.querySelector('[role="navigation"]')).toBeTruthy()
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

  it('side 变更实时生效（rail 切换左右类名）', async () => {
    buildDom()
    let settings = { enabled: true, side: 'right' as const }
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
    await vi.waitFor(() => {
      const mount = document.querySelector('[' + MOUNT_ATTR + ']')
      expect(mount).toBeTruthy()
      expect(mount!.querySelector('[role="navigation"]')).toBeTruthy()
    })
    const nav = () =>
      document.querySelector('[' + MOUNT_ATTR + ']')!.querySelector('[role="navigation"]')!
    // 初始 side=right → railRight；切 left 后实时变 railLeft（无重挂载）
    expect(nav().classList.contains(styles.railRight)).toBe(true)
    settings = { enabled: true, side: 'left' }
    settingsListeners.forEach((l) => l())
    await vi.waitFor(() => expect(nav().classList.contains(styles.railLeft)).toBe(true))
    wiring.dispose()
  })

  it('快照变化（新增消息）后指示线数量更新', async () => {
    buildDom()
    let nodesList: ConversationNodeLike[] = [node('user', 1), node('user', 2)]
    const snapshotListeners: (() => void)[] = []
    const deps = fakeDeps({
      snapshot: () => ({ nodes: nodesList }),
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
    Object.defineProperty(el, 'offsetTop', { value: 900, configurable: true })
    flow.appendChild(el)
    snapshotListeners.forEach((l) => l())
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[data-tick]').length).toBe(3)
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
      // 重建后挂载点仍在（同会话容器内重新创建）
      expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeTruthy()
    })
    wiring.dispose()
  })
})
