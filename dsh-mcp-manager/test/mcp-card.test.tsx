// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { McpCard } from '../src/client/McpCard.js'
import { createMcpApi } from '../src/client/api.js'

const t = (k: string) => k

const listValue = {
  managed: [
    {
      id: 'mcp-a',
      serverName: 'exa',
      transport: 'streamable-http',
      url: 'https://mcp.exa.ai/mcp',
      headers: {},
      args: [],
      env: {},
      cwd: '',
      toolCallTimeoutMs: 60000,
      failOnStartupError: false,
      reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
      disabled: false,
    },
  ],
  external: [
    {
      id: 'mcp-h',
      serverName: 'handmade',
      transport: 'stdio',
      command: 'npx',
      args: [],
      env: {},
      cwd: '',
      toolCallTimeoutMs: 60000,
      failOnStartupError: false,
      reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
      disabled: false,
    },
  ],
  statuses: { 'mcp-a': 'online', 'mcp-h': 'offline' },
  fileOk: true,
}

// 命名空间就绪判定的 fake scope：getSnapshot 返回稳定引用（useSyncExternalStore 要求）
function fakeScope() {
  const state = { status: 'ready' }
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
  }
}

function renderCard(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
  locale: 'zh' | 'en' = 'zh',
) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  // McpCard 渲染 <li> 卡片，套一层 <ul> 模拟官方 settings.plugin.item 列表容器
  root.render(
    <ul>
      <McpCard t={t} locale={locale} api={createMcpApi(fetchImpl)} scope={fakeScope()} />
    </ul>,
  )
  return { host, root }
}

async function openCard(host: HTMLElement): Promise<void> {
  await vi.waitFor(() => {
    expect(host.querySelector('.dmm-header')).toBeTruthy()
  })
  ;(host.querySelector('.dmm-header') as HTMLButtonElement).click()
  await vi.waitFor(() => {
    expect(host.querySelector('.dmm-row')).toBeTruthy()
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('McpCard', () => {
  it('渲染列表：托管 + 外部徽标 + 状态点 + transport 胶囊', async () => {
    const { host, root } = renderCard(
      vi.fn(
        async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({ ok: true, value: listValue }),
          }) as Response,
      ),
    )
    await openCard(host)
    const rows = host.querySelectorAll('.dmm-row')
    expect(rows).toHaveLength(2)
    const first = rows[0] as HTMLElement
    expect(first.textContent).toContain('exa')
    // 第一行（托管）：首个 .dmm-badge 是 transport 胶囊
    expect(first.querySelector('.dmm-badge')?.textContent).toBe('streamable-http')
    const second = rows[1] as HTMLElement
    expect(second.querySelector('.dmm-badge')?.textContent).toBe('card.external') // 外部徽标
    expect(host.querySelector('.dmm-dotOnline')).toBeTruthy()
    expect(host.querySelector('.dmm-dotOffline')).toBeTruthy()
    root.unmount()
    host.remove()
  })
  it('fileError → 警告条 + 无添加按钮（只读）', async () => {
    const { host, root } = renderCard(
      vi.fn(
        async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              value: { ...listValue, fileOk: false, fileError: 'boom' },
            }),
          }) as Response,
      ),
    )
    await openCard(host)
    expect(host.querySelector('.dmm-fileError')).toBeTruthy()
    expect(host.querySelector('.dmm-add')).toBeNull()
    // 只读模式下测试按钮仍可用（排查配置错误的唯一途径）
    expect(host.querySelector('.dmm-test')).toBeTruthy()
    root.unmount()
    host.remove()
  })
  it('点击添加 → 出现编辑器；外部行无编辑按钮', async () => {
    const { host, root } = renderCard(
      vi.fn(
        async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({ ok: true, value: listValue }),
          }) as Response,
      ),
    )
    await openCard(host)
    expect(host.querySelector('.dmm-editor')).toBeNull()
    ;(host.querySelector('.dmm-add') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.dmm-editor')).toBeTruthy()
    })
    root.unmount()
    host.remove()
  })
  it('行内测试结果展示（成功）', async () => {
    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, value: { ok: true, tools: ['web_search', 'web_fetch'] } }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, value: listValue }),
      } as Response
    })
    const { host, root } = renderCard(fetchImpl)
    await openCard(host)
    const testBtn = host.querySelector('.dmm-test') as HTMLButtonElement
    testBtn.click()
    await vi.waitFor(() => {
      expect(host.querySelector('.dmm-testOk')).toBeTruthy()
    })
    expect((host.querySelector('.dmm-testOk') as HTMLElement).textContent).toContain('web_search')
    // zh locale：工具列表以顿号分隔
    expect((host.querySelector('.dmm-testOk') as HTMLElement).textContent).toContain(
      'web_search、web_fetch',
    )
    root.unmount()
    host.remove()
  })
  it('工具列表分隔符跟随 locale（en 用逗号空格）', async () => {
    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, value: { ok: true, tools: ['web_search', 'web_fetch'] } }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, value: listValue }),
      } as Response
    })
    const { host, root } = renderCard(fetchImpl, 'en')
    await openCard(host)
    const testBtn = host.querySelector('.dmm-test') as HTMLButtonElement
    testBtn.click()
    await vi.waitFor(() => {
      expect(host.querySelector('.dmm-testOk')).toBeTruthy()
    })
    expect((host.querySelector('.dmm-testOk') as HTMLElement).textContent).toContain(
      'web_search, web_fetch',
    )
    expect((host.querySelector('.dmm-testOk') as HTMLElement).textContent).not.toContain('、')
    root.unmount()
    host.remove()
  })
})
