// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { McpSettingsSection } from '../src/client/McpSettingsSection.js'
import { createMcpApi } from '../src/client/api.js'
import rowStyles from '../src/client/mcp-row.module.css'
import sectionStyles from '../src/client/mcp-section.module.css'
import modalStyles from '../src/client/mcp-modal.module.css'
import editorStyles from '../src/client/mcp-editor.module.css'
import testStyles from '../src/client/mcp-test-dialog.module.css'

const t = (k: string) => k

const entryA = {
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
}
const entryH = {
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
}

const listValue = {
  entries: [entryA, entryH],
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
    expect(host.querySelector('.' + rowStyles.row)).toBeTruthy()
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('McpSettingsSection', () => {
  it('统一列表渲染：全部条目一行（无外部徽标/分组），状态点 + transport 胶囊', async () => {
    const { host, root } = renderSection(listFetch())
    await waitRows(host)
    const rows = host.querySelectorAll('.' + rowStyles.row)
    expect(rows).toHaveLength(2)
    const first = rows[0] as HTMLElement
    expect(first.textContent).toContain('exa')
    // transport 胶囊（不再有「外部」徽标）
    expect(first.querySelector('.' + rowStyles.badge)?.textContent).toBe('streamable-http')
    const second = rows[1] as HTMLElement
    expect(second.textContent).toContain('handmade')
    expect(second.querySelector('.' + rowStyles.badge)?.textContent).toBe('stdio')
    expect(host.querySelector('.' + rowStyles.dotOnline)).toBeTruthy()
    expect(host.querySelector('.' + rowStyles.dotOffline)).toBeTruthy()
    // 单分组标签 + 页面结构
    expect(host.querySelector('.' + sectionStyles.heading)?.textContent).toBe('nav')
    expect(host.querySelectorAll('.' + sectionStyles.groupLabel)).toHaveLength(1)
    // 手写条目同样可编辑（统一管理）：有编辑/删除/开关按钮
    expect(second.querySelector('.' + rowStyles.action)?.textContent).toBe('card.edit')
    expect(second.querySelector('.' + rowStyles.switch)).toBeTruthy()
    root.unmount()
    host.remove()
  })
  it('fileError → 警告条 + 无添加按钮（只读）', async () => {
    const { host, root } = renderSection(
      listFetch({ ...listValue, fileOk: false, fileError: 'boom' }),
    )
    await waitRows(host)
    expect(host.querySelector('.' + sectionStyles.fileError)).toBeTruthy()
    expect(host.querySelector('.' + sectionStyles.primaryBtn)).toBeNull()
    // 只读模式下测试按钮仍可用（排查配置错误的唯一途径）
    expect(host.querySelector('.dmm-test')).toBeTruthy()
    root.unmount()
    host.remove()
  })
  it('状态点旁有 sr-only 状态文本（SR 可感知在线/离线）', async () => {
    const { host, root } = renderSection(listFetch())
    await waitRows(host)
    const srs = host.querySelectorAll('.' + rowStyles.srOnly)
    expect(srs).toHaveLength(2)
    expect((srs[0] as HTMLElement).textContent).toBe('card.online')
    expect((srs[1] as HTMLElement).textContent).toBe('card.offline')
    root.unmount()
    host.remove()
  })
  it('点击添加 → 弹窗打开（不内联在列表中）', async () => {
    const { host, root } = renderSection(listFetch())
    await waitRows(host)
    expect(host.querySelector('.' + modalStyles.dialogOverlay)).toBeNull()
    ;(host.querySelector('.' + sectionStyles.primaryBtn) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + modalStyles.dialogOverlay)).toBeTruthy()
    })
    expect(host.querySelector('.' + editorStyles.editor)).toBeTruthy()
    // 弹窗内是编辑器（含保存按钮），列表行数不变
    expect(host.querySelectorAll('.' + rowStyles.row)).toHaveLength(2)
    // Esc 关闭弹窗
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.waitFor(() => {
      expect(host.querySelector('.' + modalStyles.dialogOverlay)).toBeNull()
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
      expect(host.querySelector('.' + testStyles.toolChips)).toBeTruthy()
    })
    const chips = host.querySelectorAll('.' + testStyles.toolChip)
    expect(chips).toHaveLength(2)
    expect((chips[0] as HTMLElement).textContent).toBe('web_search')
    expect((chips[1] as HTMLElement).textContent).toBe('web_fetch')
    // 列表行内无测试结果残留
    expect(host.querySelector('.' + rowStyles.row + ' .' + editorStyles.testOk)).toBeNull()
    expect(host.querySelector('.' + rowStyles.row + ' .' + editorStyles.tools)).toBeNull()
    // Esc 关闭弹窗
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.waitFor(() => {
      expect(host.querySelector('.' + modalStyles.dialogOverlay)).toBeNull()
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
      expect(host.querySelector('.' + testStyles.toolChips)).toBeTruthy()
    })
    const chips = host.querySelectorAll('.' + testStyles.toolChip)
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
      expect(host.querySelector('.' + testStyles.testSummaryError)).toBeTruthy()
    })
    expect((host.querySelector('.' + testStyles.testSummaryError) as HTMLElement).textContent).toBe(
      'test.failSummary',
    )
    expect((host.querySelector('.' + testStyles.testError) as HTMLElement).textContent).toContain(
      'ECONNREFUSED boom',
    )
    root.unmount()
    host.remove()
  })
  it('编辑手写条目 → 打开可编辑表单（不再只读）', async () => {
    const { host, root } = renderSection(listFetch())
    await waitRows(host)
    const extRow = host.querySelectorAll('.' + rowStyles.row)[1] as HTMLElement
    const editBtn = Array.from(extRow.querySelectorAll('button')).find(
      (b) => b.textContent === 'card.edit',
    ) as HTMLButtonElement
    editBtn.click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + modalStyles.dialogOverlay)).toBeTruthy()
    })
    // 表单字段可编辑且值完整
    expect((host.querySelector('#dmm-serverName') as HTMLInputElement).value).toBe('handmade')
    expect((host.querySelector('#dmm-command') as HTMLInputElement).value).toBe('npx')
    const fields = host.querySelectorAll(
      '.' + editorStyles.editor + ' input, .' + editorStyles.editor + ' textarea',
    )
    expect(fields.length).toBeGreaterThan(0)
    expect(Array.from(fields).some((el) => !(el as HTMLInputElement).disabled)).toBe(true)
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
          value: deleted ? { ...listValue, entries: [entryH] } : listValue,
        }),
      } as Response
    })
    const { host, root } = renderSection(fetchImpl)
    await waitRows(host)
    // 第一次点击：只出现确认条，不发 DELETE
    const del = host.querySelector(
      '.' + rowStyles.row + ' .' + rowStyles.danger,
    ) as HTMLButtonElement
    del.click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + rowStyles.confirmBar)).toBeTruthy()
    })
    expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
    // 确认后发 DELETE，列表刷新为剩余条目
    ;(
      host.querySelector('.' + rowStyles.confirmBar + ' .' + rowStyles.danger) as HTMLButtonElement
    ).click()
    await vi.waitFor(() => {
      expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true)
    })
    await vi.waitFor(() => {
      expect(host.querySelectorAll('.' + rowStyles.row)).toHaveLength(1)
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
              entries: [{ ...listValue.entries[0], disabled: body.disabled }, entryH],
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
    ;(host.querySelector('.' + rowStyles.switch) as HTMLInputElement).click()
    await vi.waitFor(() => {
      const put = fetchImpl.mock.calls.find(([, init]) => init?.method === 'PUT')
      expect(put).toBeTruthy()
      expect(JSON.parse(String(put?.[1]?.body)).disabled).toBe(true)
    })
    root.unmount()
    host.remove()
  })
})
