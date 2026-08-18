// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createFoldWiring } from '../src/client/index.js'
import { ensureFoldBarStyles } from '../src/client/fold-bar.js'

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
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } },
    set: async (_field: string, _value: unknown) => undefined,
    unset: async (_field: string) => undefined,
    publish(s: typeof snapshot) { snapshot = s; for (const l of listeners) l() },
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

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('createFoldWiring', () => {
  it('完整装配：回合完成自动折叠；展开记忆写 localStorage', async () => {
    ensureFoldBarStyles(document)
    const scope = fakeScope()
    const wiring = createFoldWiring({
      root: document,
      storage: window.localStorage,
      settingsScope: scope,
      t,
      sessionId: () => 's1',
    })
    wiring.start()

    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    flow.append(row('user'), toolRow('web_search', 'search'), toolRow('bash', 'terminal'), row('turn-tail', { 'data-turn-tail': '1' }))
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
    expect(JSON.parse(window.localStorage.getItem('dsh-turn-fold:expanded:s1') ?? '[]')).toEqual([1])

    wiring.dispose()
    document.body.innerHTML = ''
    window.localStorage.clear()
  })

  it('enabled=false（设置发布）→ 全部展开且停止折叠', async () => {
    ensureFoldBarStyles(document)
    const scope = fakeScope({ value: { enabled: true } })
    const wiring = createFoldWiring({
      root: document,
      storage: window.localStorage,
      settingsScope: scope,
      t,
      sessionId: () => 's1',
    })
    wiring.start()

    const flow = document.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    flow.append(row('user'), toolRow('bash', 'terminal'), row('turn-tail', { 'data-turn-tail': '1' }))
    document.body.append(flow)
    await settle()
    expect((flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement).style.display).toBe('none')

    scope.publish({ status: 'ready', value: { enabled: false }, writable: true, base: undefined, user: undefined, revision: undefined, mode: 'host' })
    await settle()
    expect((flow.querySelector('[data-chat-flow-kind="tool-call"]') as HTMLElement).style.display).toBe('')
    expect(flow.querySelector('[data-turn-fold-bar="1"]')).toBeNull()

    wiring.dispose()
    document.body.innerHTML = ''
    window.localStorage.clear()
  })
})
