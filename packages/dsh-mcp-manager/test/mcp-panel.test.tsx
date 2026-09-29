// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { McpPanel } from '../src/client/McpPanel.js'
import { createMcpApi } from '../src/client/api.js'
import rowStyles from '../src/client/mcp-row.module.css'
import sectionStyles from '../src/client/mcp-panel.module.css'
import editorStyles from '../src/client/mcp-editor.module.css'
import dialogStyles from '../src/client/mcp-dialog.module.css'
import resultStyles from '../src/client/test-result.module.css'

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

const roots: Root[] = []
const hosts: HTMLElement[] = []

afterEach(() => {
  vi.unstubAllGlobals()
  for (const root of roots.splice(0)) root.unmount()
  for (const host of hosts.splice(0)) host.remove()
  for (const dialog of Array.from(document.querySelectorAll('[role="dialog"]'))) dialog.remove()
})

// 0.1.7-alpha.1：就绪判定改看自身数据面（list 请求是否成功），不再有 settings 命名空间探针，
// 故 renderSection 不再注入 scope，也就没有 status 参数。
function renderSection(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
  locale: 'zh' | 'en' = 'zh',
) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  hosts.push(host)
  roots.push(root)
  root.render(<McpPanel t={t} locale={locale} api={createMcpApi(fetchImpl)} />)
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

/** 列表请求 + 测试请求（POST）分别应答 */
function testFetch(testValue: unknown) {
  return vi.fn(async (input: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, value: testValue }),
      } as Response
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, value: listValue }),
    } as Response
  })
}

async function waitRows(host: HTMLElement): Promise<void> {
  await vi.waitFor(() => {
    expect(host.querySelector('.' + rowStyles.row)).toBeTruthy()
  })
}

/** 弹窗用官方 primitives Modal：内容 portal 到 document.body，不在 host 子树里 */
function dialogRoot(): HTMLElement {
  return document.querySelector('[role="dialog"]') as HTMLElement
}

function inDialog<T extends Element = HTMLElement>(selector: string): T | null {
  return dialogRoot()?.querySelector<T>(selector) ?? null
}

/** 官方 Button 不保证类名：按可见文案定位（测试的 t() 返回 key 本身） */
function findByText(root: ParentNode, text: string): HTMLButtonElement {
  return Array.from(root.querySelectorAll('button')).find(
    (b) => b.textContent === text,
  ) as HTMLButtonElement
}

describe('McpPanel', () => {
  it('统一列表渲染：全部条目一行（无外部徽标/分组），状态点 + transport 胶囊', async () => {
    const { host, root } = renderSection(listFetch())
    await waitRows(host)
    const rows = host.querySelectorAll('.' + rowStyles.row)
    expect(rows).toHaveLength(2)
    const first = rows[0] as HTMLElement
    expect(first.textContent).toContain('exa')
    // transport 胶囊（不再有「外部」徽标）
    expect(first.querySelector('[data-tone="neutral"]')?.textContent).toBe('streamable-http')
    const second = rows[1] as HTMLElement
    expect(second.textContent).toContain('handmade')
    expect(second.querySelector('[data-tone="neutral"]')?.textContent).toBe('stdio')
    // 官方 StateDot 语义：online → done，offline → idle
    expect(host.querySelector('[data-state="done"]')).toBeTruthy()
    expect(host.querySelector('[data-state="idle"]')).toBeTruthy()
    // 操作区标题（官方 section-head）+ 服务器计数
    expect(host.querySelector('.' + sectionStyles.title)?.textContent).toBe('nav')
    expect(host.querySelector('.' + sectionStyles.count)?.textContent).toBe('2')
    // 手写条目同样可编辑（统一管理）：有编辑按钮 + 官方开关
    const editBtn = Array.from(second.querySelectorAll('button')).find(
      (b) => b.textContent === 'card.edit',
    )
    expect(editBtn).toBeTruthy()
    expect(second.querySelector('button[role="switch"]')).toBeTruthy()
    root.unmount()
    host.remove()
  })

  it('行内低频/破坏性动作收成 28×28 图标按钮（aria-label + title）', async () => {
    const { host, root } = renderSection(listFetch())
    await waitRows(host)
    const row = host.querySelectorAll('.' + rowStyles.row)[0] as HTMLElement
    const iconButtons = Array.from(row.querySelectorAll('.' + rowStyles.iconButton))
    expect(iconButtons).toHaveLength(2)
    for (const button of iconButtons) {
      expect(button.getAttribute('aria-label')).toBeTruthy()
      expect(button.getAttribute('title')).toBeTruthy()
    }
    // 删除是危险色
    const danger = row.querySelector('.' + rowStyles.danger)
    expect(danger?.classList.contains(rowStyles.iconButton)).toBe(true)
    root.unmount()
    host.remove()
  })

  it('行内给出端点摘要（stdio 命令行 / http URL），URL 里的内嵌凭据不上屏', async () => {
    const credEntry = {
      ...entryA,
      id: 'mcp-cred',
      serverName: 'creds',
      url: 'https://user:s3cr3t@example.com/mcp',
    }
    const { host, root } = renderSection(
      listFetch({ entries: [credEntry, entryH], statuses: {}, fileOk: true }),
    )
    await waitRows(host)
    const first = host.querySelectorAll('.' + rowStyles.row)[0] as HTMLElement
    // 端点摘要可见（列表里唯一能看出「这台跑什么」的地方），但 userinfo 被剥掉
    expect(first.querySelector('.' + rowStyles.rowDetail)?.textContent).toBe(
      'https://example.com/mcp',
    )
    expect(first.textContent).not.toContain('s3cr3t')
    // stdio 条目给命令行
    const second = host.querySelectorAll('.' + rowStyles.row)[1] as HTMLElement
    expect(second.querySelector('.' + rowStyles.rowDetail)?.textContent).toContain('npx')
    // 名称有稳定 data 钩子（探针按它量身份列宽度）
    expect(host.querySelector('[data-mcp-name]')?.textContent).toBe('creds')
    root.unmount()
    host.remove()
  })

  it('host 半不可达（list 请求失败）→ role=status 占位（不静默留白）', async () => {
    // host 插件未加载 / 路由未注册时，官方 webserver 对未注册路径回 404；
    // api.list 把它折成 ok:false（不抛异常），list-model 落 status='error' → 占位。
    const fetchImpl = vi.fn(
      async () => ({ ok: false, status: 404, json: async () => ({}) }) as Response,
    )
    const { host, root } = renderSection(fetchImpl)
    await vi.waitFor(() => {
      expect(host.querySelector('.' + sectionStyles.unavailable)?.textContent).toBe(
        'card.unavailable',
      )
    })
    expect(host.querySelector('.' + rowStyles.row)).toBeNull()
    // 已发起过请求（不再有「等命名空间就绪才请求」的门控）
    expect(fetchImpl).toHaveBeenCalled()
    root.unmount()
    host.remove()
  })

  it('fileError → 警告条 + 无添加按钮（只读）', async () => {
    const { host, root } = renderSection(
      listFetch({ ...listValue, fileOk: false, fileError: 'boom' }),
    )
    await waitRows(host)
    expect(host.querySelector('.' + sectionStyles.fileError)).toBeTruthy()
    expect(
      Array.from(host.querySelectorAll('button')).some((b) => b.textContent === 'card.add'),
    ).toBe(false)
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

  it('点击添加 → 弹窗打开（不内联在列表中），Esc 可关闭', async () => {
    const { host, root } = renderSection(listFetch())
    await waitRows(host)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    findByText(host, 'card.add').click()
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).toBeTruthy()
    })
    expect(inDialog('.' + editorStyles.editor)).toBeTruthy()
    // 弹窗是宽表单档 + 官方可滚动范式（限高 + 独立滚动区）
    expect(dialogRoot().classList.contains(dialogStyles.form)).toBe(true)
    expect(dialogRoot().classList.contains(dialogStyles.card)).toBe(true)
    expect(inDialog('.' + dialogStyles.content)).toBeTruthy()
    // 弹窗内是编辑器（含保存按钮），列表行数不变
    expect(host.querySelectorAll('.' + rowStyles.row)).toHaveLength(2)
    // Esc 关闭弹窗
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    })
    root.unmount()
    host.remove()
  })

  it('测试结果展示在弹窗中（成功，工具胶囊列表），行内无残留', async () => {
    const { host, root } = renderSection(
      testFetch({ ok: true, tools: ['web_search', 'web_fetch'] }),
    )
    await waitRows(host)
    ;(host.querySelector('.dmm-test') as HTMLButtonElement).click()
    // 弹窗出现，工具以胶囊列表展示在弹窗内（官方 Modal portal 到 body）
    await vi.waitFor(() => {
      expect(inDialog('[data-mcp-test-outcome="ok"]')).toBeTruthy()
    })
    // 结果弹窗是窄档卡片
    expect(dialogRoot().classList.contains(dialogStyles.result)).toBe(true)
    const chips = dialogRoot().querySelectorAll('.' + resultStyles.toolChip)
    expect(chips).toHaveLength(2)
    expect((chips[0] as HTMLElement).textContent).toBe('web_search')
    expect((chips[1] as HTMLElement).textContent).toBe('web_fetch')
    // 列表行内无测试结果残留
    expect(host.querySelector('.' + rowStyles.row + ' [data-mcp-test-outcome]')).toBeNull()
    // Esc 关闭弹窗
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    })
    root.unmount()
    host.remove()
  })

  it('结果弹窗可原地重测（重测期间回到进行中）', async () => {
    const fetchImpl = testFetch({ ok: true, tools: ['web_search'] })
    const { host, root } = renderSection(fetchImpl)
    await waitRows(host)
    ;(host.querySelector('.dmm-test') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(inDialog('[data-mcp-test-outcome="ok"]')).toBeTruthy()
    })
    const posts = () => fetchImpl.mock.calls.filter(([, init]) => init?.method === 'POST').length
    expect(posts()).toBe(1)
    findByText(dialogRoot(), 'test.retest').click()
    await vi.waitFor(() => {
      expect(posts()).toBe(2)
    })
    await vi.waitFor(() => {
      expect(inDialog('[data-mcp-test-outcome="ok"]')).toBeTruthy()
    })
    root.unmount()
    host.remove()
  })

  it('测试弹窗在 en locale 下同样展示工具胶囊', async () => {
    const { host, root } = renderSection(
      testFetch({ ok: true, tools: ['web_search', 'web_fetch'] }),
      'en',
    )
    await waitRows(host)
    ;(host.querySelector('.dmm-test') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(inDialog('.' + resultStyles.toolChip)).toBeTruthy()
    })
    expect(dialogRoot().querySelectorAll('.' + resultStyles.toolChip)).toHaveLength(2)
    root.unmount()
    host.remove()
  })

  it('测试失败 → 弹窗显示失败摘要与可复制的等宽错误块', async () => {
    const { host, root } = renderSection(testFetch({ ok: false, error: 'ECONNREFUSED boom' }))
    await waitRows(host)
    ;(host.querySelector('.dmm-test') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(inDialog('[data-mcp-test-outcome="fail"]')).toBeTruthy()
    })
    expect(inDialog('.' + resultStyles.errorText)?.textContent).toContain('ECONNREFUSED boom')
    expect(findByText(dialogRoot(), 'test.copyError')).toBeTruthy()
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
      expect(document.querySelector('[role="dialog"]')).toBeTruthy()
    })
    // 表单字段可编辑且值完整
    expect((inDialog('#dmm-serverName') as HTMLInputElement).value).toBe('handmade')
    expect((inDialog('#dmm-command') as HTMLInputElement).value).toBe('npx')
    const fields = dialogRoot().querySelectorAll(
      '.' + editorStyles.editor + ' input, .' + editorStyles.editor + ' textarea',
    )
    expect(fields.length).toBeGreaterThan(0)
    expect(Array.from(fields).some((el) => !(el as HTMLInputElement).disabled)).toBe(true)
    root.unmount()
    host.remove()
  })

  it('删除两段式确认：确认条另起一行（不挤占动作区），确认后才发 DELETE', async () => {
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
    const item = host.querySelectorAll('.' + rowStyles.item)[0] as HTMLElement
    // 第一次点击：只出现确认条，不发 DELETE
    ;(item.querySelector('.' + rowStyles.danger) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + rowStyles.confirmBar)).toBeTruthy()
    })
    // 确认条是主行的兄弟节点（下一行），不是动作区里的替换
    const row = item.querySelector('.' + rowStyles.row) as HTMLElement
    expect(row.contains(host.querySelector('.' + rowStyles.confirmBar))).toBe(false)
    expect(host.querySelector('.' + rowStyles.confirmTitle)?.textContent).toBe('row.confirmDelete')
    expect(host.querySelector('.' + rowStyles.confirmHint)?.textContent).toBe('row.deleteHint')
    expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
    // 确认后发 DELETE，列表刷新为剩余条目
    ;(
      host.querySelector('.' + rowStyles.confirmBar + ' .' + rowStyles.danger) as HTMLButtonElement
    ).click()
    await vi.waitFor(() => {
      expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true)
    })
    await vi.waitFor(() => {
      expect(host.querySelectorAll('.' + rowStyles.item)).toHaveLength(1)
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
    ;(host.querySelector('button[role="switch"]') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      const put = fetchImpl.mock.calls.find(([, init]) => init?.method === 'PUT')
      expect(put).toBeTruthy()
      expect(JSON.parse(String(put?.[1]?.body)).disabled).toBe(true)
    })
    root.unmount()
    host.remove()
  })

  it('弹窗打开 → 行内操作全部挂起（防弹窗叠加/输入丢失）', async () => {
    const { host, root } = renderSection(listFetch())
    await waitRows(host)
    // 打开编辑弹窗
    findByText(host.querySelectorAll('.' + rowStyles.row)[0], 'card.edit').click()
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).toBeTruthy()
    })
    const rows = host.querySelectorAll('.' + rowStyles.row)
    for (const row of Array.from(rows)) {
      const btns = Array.from(row.querySelectorAll('button'))
      for (const b of btns) {
        expect((b as HTMLButtonElement).disabled, '弹窗打开时行按钮应禁用').toBe(true)
      }
      const sw = row.querySelector('button[role="switch"]') as HTMLButtonElement
      expect(sw.disabled).toBe(true)
    }
    // 行内测试按钮同样挂起
    expect((host.querySelector('.dmm-test') as HTMLButtonElement).disabled).toBe(true)
    // Esc 关闭后恢复可操作
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    })
    await vi.waitFor(() => {
      expect((host.querySelector('.dmm-test') as HTMLButtonElement).disabled).toBe(false)
    })
    root.unmount()
    host.remove()
  })

  it('保存失败 → 错误显示在弹窗内（role=alert），关闭后无底部残留', async () => {
    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: false, error: { code: 'save', message: 'disk full' } }),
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
    const setValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    // 打开新增弹窗，填 serverName / id / command（stdio 必填）后保存（PUT 失败）
    findByText(host, 'card.add').click()
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).toBeTruthy()
    })
    setValue(inDialog('#dmm-serverName') as HTMLInputElement, 'newsvc')
    setValue(inDialog('#dmm-id') as HTMLInputElement, 'mcp-newsvc')
    setValue(inDialog('#dmm-command') as HTMLInputElement, 'npx')
    ;(inDialog('.' + editorStyles.save) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      // 错误在弹窗内（editor 顶部 role=alert），而非被遮罩遮挡的列表底部
      const alertInModal = document.querySelector('[role="dialog"] [role="alert"]')
      expect(alertInModal).toBeTruthy()
      expect(alertInModal?.textContent).toBe('editor.saveFailed')
    })
    // 弹窗仍打开（保留用户输入）
    expect(document.querySelector('[role="dialog"]')).toBeTruthy()
    // 关闭弹窗 → 错误随弹窗清除，底部无残留
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    })
    expect(host.querySelector('.' + sectionStyles.failed)).toBeNull()
    root.unmount()
    host.remove()
  })
})
