// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { McpSettingsSection } from '../src/client/McpSettingsSection.js'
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
      headers: {},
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

function renderSection(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
  locale: 'zh' | 'en' = 'zh',
) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  root.render(
    <McpSettingsSection
      close={() => {}}
      t={t}
      locale={locale}
      api={createMcpApi(fetchImpl)}
      scope={fakeScope()}
    />,
  )
  return { host, root }
}

function listFetch(value: unknown = listValue) {
  return vi.fn(
    async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, value }),
      }) as Response,
  )
}

async function waitRows(host: HTMLElement): Promise<void> {
  await vi.waitFor(() => {
    expect(host.querySelector('.dmm-row')).toBeTruthy()
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('McpSettingsSection', () => {
  it('渲染列表：托管 + 外部徽标 + 状态点 + transport 胶囊 + 分组', async () => {
    const { host, root } = renderSection(listFetch())
    await waitRows(host)
    const rows = host.querySelectorAll('.dmm-row')
    expect(rows).toHaveLength(2)
    const first = rows[0] as HTMLElement
    expect(first.textContent).toContain('exa')
    // 第一行（托管）：transport 胶囊
    expect(first.querySelector('.dmm-badge')?.textContent).toBe('streamable-http')
    const second = rows[1] as HTMLElement
    expect(second.textContent).toContain('handmade')
    expect(second.querySelector('.dmm-badge')?.textContent).toBe('card.external') // 外部徽标
    expect(host.querySelector('.dmm-dotOnline')).toBeTruthy()
    expect(host.querySelector('.dmm-dotOffline')).toBeTruthy()
    // 分组标签 + 页面结构
    expect(host.querySelector('.dmm-heading')?.textContent).toBe('nav')
    expect(host.querySelectorAll('.dmm-groupLabel')).toHaveLength(2)
    root.unmount()
    host.remove()
  })
  it('fileError → 警告条 + 无添加按钮（只读）', async () => {
    const { host, root } = renderSection(
      listFetch({ ...listValue, fileOk: false, fileError: 'boom' }),
    )
    await waitRows(host)
    expect(host.querySelector('.dmm-fileError')).toBeTruthy()
    expect(host.querySelector('.dmm-primaryBtn')).toBeNull()
    // 只读模式下测试按钮仍可用（排查配置错误的唯一途径）
    expect(host.querySelector('.dmm-test')).toBeTruthy()
    root.unmount()
    host.remove()
  })
  it('点击添加 → 弹窗打开（不内联在列表中）', async () => {
    const { host, root } = renderSection(listFetch())
    await waitRows(host)
    expect(host.querySelector('.dmm-dialogOverlay')).toBeNull()
    ;(host.querySelector('.dmm-primaryBtn') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.dmm-dialogOverlay')).toBeTruthy()
    })
    expect(host.querySelector('.dmm-editor')).toBeTruthy()
    // 弹窗内是编辑器（含保存按钮），列表行数不变
    expect(host.querySelectorAll('.dmm-row')).toHaveLength(2)
    // Esc 关闭弹窗
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.waitFor(() => {
      expect(host.querySelector('.dmm-dialogOverlay')).toBeNull()
    })
    root.unmount()
    host.remove()
  })
  it('测试结果展示在弹窗中（成功，工具胶囊列表），行内无残留', async () => {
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
    const { host, root } = renderSection(fetchImpl)
    await waitRows(host)
    const testBtn = host.querySelector('.dmm-test') as HTMLButtonElement
    testBtn.click()
    // 弹窗出现，工具以胶囊列表展示在弹窗内
    await vi.waitFor(() => {
      expect(host.querySelector('.dmm-toolChips')).toBeTruthy()
    })
    const chips = host.querySelectorAll('.dmm-toolChip')
    expect(chips).toHaveLength(2)
    expect((chips[0] as HTMLElement).textContent).toBe('web_search')
    expect((chips[1] as HTMLElement).textContent).toBe('web_fetch')
    // 列表行内无测试结果残留
    expect(host.querySelector('.dmm-row .dmm-testOk')).toBeNull()
    expect(host.querySelector('.dmm-row .dmm-tools')).toBeNull()
    // Esc 关闭弹窗
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.waitFor(() => {
      expect(host.querySelector('.dmm-dialogOverlay')).toBeNull()
    })
    root.unmount()
    host.remove()
  })
  it('测试弹窗在 en locale 下同样展示工具胶囊', async () => {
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
    const { host, root } = renderSection(fetchImpl, 'en')
    await waitRows(host)
    ;(host.querySelector('.dmm-test') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.dmm-toolChips')).toBeTruthy()
    })
    const chips = host.querySelectorAll('.dmm-toolChip')
    expect(chips).toHaveLength(2)
    expect((chips[0] as HTMLElement).textContent).toBe('web_search')
    root.unmount()
    host.remove()
  })
  it('测试失败 → 弹窗显示失败摘要与错误信息', async () => {
    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, value: { ok: false, error: 'ECONNREFUSED boom' } }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, value: listValue }),
      } as Response
    })
    const { host, root } = renderSection(fetchImpl)
    await waitRows(host)
    ;(host.querySelector('.dmm-test') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.dmm-testSummaryError')).toBeTruthy()
    })
    expect((host.querySelector('.dmm-testSummaryError') as HTMLElement).textContent).toBe(
      'test.failSummary',
    )
    expect((host.querySelector('.dmm-testError') as HTMLElement).textContent).toContain(
      'ECONNREFUSED boom',
    )
    root.unmount()
    host.remove()
  })
  it('外部条目查看 → 只读表单弹窗（字段值齐全且全部禁用）', async () => {
    const { host, root } = renderSection(listFetch())
    await waitRows(host)
    const extRow = host.querySelectorAll('.dmm-row')[1] as HTMLElement
    const viewBtn = Array.from(extRow.querySelectorAll('button')).find(
      (b) => b.textContent === 'card.view',
    ) as HTMLButtonElement
    viewBtn.click()
    await vi.waitFor(() => {
      expect(host.querySelector('.dmm-dialogOverlay')).toBeTruthy()
    })
    // 只读表单：字段值完整呈现
    expect((host.querySelector('#dmm-id') as HTMLInputElement).value).toBe('mcp-h')
    expect((host.querySelector('#dmm-serverName') as HTMLInputElement).value).toBe('handmade')
    expect((host.querySelector('#dmm-command') as HTMLInputElement).value).toBe('npx')
    // 所有输入/文本域禁用
    const fields = host.querySelectorAll('.dmm-editor input, .dmm-editor textarea')
    expect(fields.length).toBeGreaterThan(0)
    for (const el of Array.from(fields)) {
      expect((el as HTMLInputElement).disabled).toBe(true)
    }
    // 无保存/测试/增删行按钮；底部仅「关闭」
    expect(host.querySelector('.dmm-testBtn')).toBeNull()
    expect(host.querySelector('.dmm-addRow')).toBeNull()
    expect(host.querySelector('.dmm-removeRow')).toBeNull()
    expect(host.querySelector('.dmm-save')?.textContent).toBe('view.close')
    root.unmount()
    host.remove()
  })
  it('外部条目接管 → 点击「接管」发 POST，刷新后条目移至托管分组', async () => {
    let adopted = false
    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'POST' && input === '/mcp-manager/adopt') {
        const body = JSON.parse(String(init.body))
        adopted = body.id === 'mcp-h'
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, value: {} }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          value: adopted
            ? {
                ...listValue,
                managed: [...listValue.managed, { ...listValue.external[0], disabled: false }],
                external: [],
              }
            : listValue,
        }),
      } as Response
    })
    const { host, root } = renderSection(fetchImpl)
    await waitRows(host)
    const extRow = host.querySelectorAll('.dmm-row')[1] as HTMLElement
    const adoptBtn = Array.from(extRow.querySelectorAll('button')).find(
      (b) => b.textContent === 'card.adopt',
    ) as HTMLButtonElement
    expect(adoptBtn).toBeTruthy()
    adoptBtn.click()
    await vi.waitFor(() => {
      expect(adopted).toBe(true)
    })
    // 刷新后：handmade 出现在托管分组，外部组消失（只剩托管组标签）
    await vi.waitFor(() => {
      expect(host.querySelectorAll('.dmm-groupLabel')).toHaveLength(1)
    })
    const rows = host.querySelectorAll('.dmm-row')
    expect(rows).toHaveLength(2)
    // 托管列表 = [exa, handmade]；handmade 行无「外部」徽标（badge 是 transport）
    expect((rows[1] as HTMLElement).textContent).toContain('handmade')
    expect((rows[1] as HTMLElement).querySelector('.dmm-badge')?.textContent).toBe('stdio')
    root.unmount()
    host.remove()
  })
  it('删除两段式确认：先确认条，再确认才发 DELETE', async () => {
    let deleted = false
    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        deleted = true
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, value: {} }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          value: deleted ? { ...listValue, managed: [] } : listValue,
        }),
      } as Response
    })
    const { host, root } = renderSection(fetchImpl)
    await waitRows(host)
    // 第一次点击：只出现确认条，不发 DELETE
    const del = host.querySelector('.dmm-row .dmm-danger') as HTMLButtonElement
    del.click()
    await vi.waitFor(() => {
      expect(host.querySelector('.dmm-confirmBar')).toBeTruthy()
    })
    expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
    // 确认后发 DELETE，列表刷新为空
    ;(host.querySelector('.dmm-confirmBar .dmm-danger') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true)
    })
    await vi.waitFor(() => {
      expect(host.querySelectorAll('.dmm-row')).toHaveLength(1) // 只剩外部行
    })
    root.unmount()
    host.remove()
  })
  it('开关切换 → PUT 提交 disabled 翻转', async () => {
    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body))
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            value: {
              ...listValue,
              managed: [{ ...listValue.managed[0], disabled: body.disabled }],
            },
          }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, value: listValue }),
      } as Response
    })
    const { host, root } = renderSection(fetchImpl)
    await waitRows(host)
    ;(host.querySelector('.dmm-switch') as HTMLInputElement).click()
    await vi.waitFor(() => {
      const put = fetchImpl.mock.calls.find(([, init]) => init?.method === 'PUT')
      expect(put).toBeTruthy()
      expect(JSON.parse(String(put?.[1]?.body)).disabled).toBe(true)
    })
    root.unmount()
    host.remove()
  })
})
