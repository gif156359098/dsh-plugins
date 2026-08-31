// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createFoldWiring } from '../src/client/index.js'

afterEach(() => {
  document.body.innerHTML = ''
  document.head.innerHTML = ''
  window.localStorage.clear()
})

/** 可编程 settings scope（字段补全到 SettingsScopeSnapshot 契约，shape 同 SettingsScopeLike）。 */
function fakeScope(initial: { status?: string; value?: unknown; writable?: boolean } = {}) {
  let snapshot = {
    status: (initial.status ?? 'ready') as 'loading' | 'ready' | 'unavailable',
    value: initial.value ?? {},
    base: undefined,
    user: undefined,
    revision: undefined,
    writable: initial.writable ?? true,
    mode: 'host' as const,
  }
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    set: async () => undefined,
    unset: async () => undefined,
    mutate: async () => undefined,
    publish(s: typeof snapshot) {
      snapshot = s
      for (const l of listeners) l()
    },
  }
}

const t = (key: string, params?: Record<string, unknown>) => {
  const map: Record<string, string> = {
    'fold.tools': '{n} 次工具调用',
    'fold.searches': '{n} 次搜索',
    'fold.sep': ' · ',
  }
  return (map[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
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

/** 官方 DOM 契约：data-turn-tail 在 flowItem 内部的 TurnTailNodeView root 上。 */
function turnTail(n: number): HTMLElement {
  const el = row('turn-tail')
  const inner = document.createElement('div')
  inner.setAttribute('data-turn-tail', String(n))
  el.append(inner)
  return el
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('createFoldWiring', () => {
  it('完整装配：回合完成自动折叠；展开记忆写 localStorage', async () => {
    const scope = fakeScope()
    const wiring = createFoldWiring({
      root: document,
      storage: window.localStorage,
      settingsScope: scope,
      t,
      sessionId: () => 's1',
      subscribeSessions: () => () => {},
      // 测试用 microtask 确定性调度（settle() 的 setTimeout 是 macrotask，microtask 先执行）
      scheduleFlush: (fn) => queueMicrotask(fn),
    })
    wiring.start()

    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    flow.append(
      row('user'),
      toolRow('web_search', 'search'),
      toolRow('bash', 'terminal'),
      turnTail(1),
    )
    document.body.append(flow)
    await settle()

    const tool = flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement
    expect(tool.style.display).toBe('none')
    const bar = flow.querySelector('[data-turn-fold-bar="1"]') as HTMLButtonElement
    expect(bar).not.toBeNull()
    expect(bar.textContent).toContain('2 次工具调用')
    expect(bar.textContent).toContain('1 次搜索')

    bar.click()
    await settle()
    expect(tool.style.display).toBe('')
    expect(JSON.parse(window.localStorage.getItem('dsh-turn-fold:expanded:s1') ?? '[]')).toEqual([
      1,
    ])

    wiring.dispose()
    document.body.innerHTML = ''
    window.localStorage.clear()
  })

  it('enabled=false（设置发布）→ 全部展开且停止折叠', async () => {
    const scope = fakeScope({ value: { enabled: true } })
    const wiring = createFoldWiring({
      root: document,
      storage: window.localStorage,
      settingsScope: scope,
      t,
      sessionId: () => 's1',
      subscribeSessions: () => () => {},
      scheduleFlush: (fn) => queueMicrotask(fn),
    })
    wiring.start()

    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    document.body.append(flow)
    await settle()
    expect(
      (flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement).style.display,
    ).toBe('none')

    scope.publish({
      status: 'ready',
      value: { enabled: false },
      writable: true,
      base: undefined,
      user: undefined,
      revision: undefined,
      mode: 'host',
    })
    await settle()
    expect(
      (flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement).style.display,
    ).toBe('')
    expect(flow.querySelector('[data-turn-fold-bar="1"]')).toBeNull()

    wiring.dispose()
    document.body.innerHTML = ''
    window.localStorage.clear()
  })

  it('会话切换（sessions 订阅重置）→ 旧会话状态清除、新会话记忆被咨询、新回合仍折叠', async () => {
    const scope = fakeScope()
    let sid = 's1'
    let sessionListener: (() => void) | null = null
    const wiring = createFoldWiring({
      root: document,
      storage: window.localStorage,
      settingsScope: scope,
      t,
      sessionId: () => sid,
      subscribeSessions: (l) => {
        sessionListener = l
        return () => {
          sessionListener = null
        }
      },
      scheduleFlush: (fn) => queueMicrotask(fn),
    })
    wiring.start()

    // 旧会话 s1：turn 1 完成并折叠
    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    document.body.append(flow)
    await settle()
    expect(flow.querySelector('[data-turn-fold-bar="1"]')).not.toBeNull()

    // 新会话 s2 的记忆：turn 1 曾被手动展开
    window.localStorage.setItem('dsh-turn-fold:expanded:s2', JSON.stringify([1]))

    // 会话切换：同一同步块内原子替换为新会话流（无空批），随后订阅回调重置引擎
    expect(sessionListener).not.toBeNull()
    sid = 's2'
    flow.innerHTML = ''
    flow.append(row('user'), toolRow('bash', 'terminal'), turnTail(1))
    sessionListener!()
    await settle()

    // 旧会话折叠态不泄漏：新会话 turn 1 按 s2 记忆展开（而非沿用 s1 的折叠态）
    const bar1 = flow.querySelector('[data-turn-fold-bar="1"]') as HTMLButtonElement
    expect(bar1).not.toBeNull()
    expect(bar1.getAttribute('aria-expanded')).toBe('true')
    expect(
      (flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement).style.display,
    ).toBe('')

    // 新会话后续回合（无记忆）仍正常折叠
    flow.append(row('user'), toolRow('read', 'read'), row('turn-tail', { 'data-turn-tail': '2' }))
    await settle()
    const tool2 = flow.querySelectorAll('[data-chat-flow-kind="tool-call"]')[1] as HTMLElement
    expect(tool2.style.display).toBe('none')
    expect(flow.querySelector('[data-turn-fold-bar="2"]')).not.toBeNull()

    wiring.dispose()
    expect(sessionListener).toBeNull()
    document.body.innerHTML = ''
    window.localStorage.clear()
  })
})
