// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { EntryEditor } from '../src/client/EntryEditor.js'
import editorStyles from '../src/client/mcp-editor.module.css'
import dialogStyles from '../src/client/mcp-dialog.module.css'
import resultStyles from '../src/client/test-result.module.css'
import type { McpServerEntry } from '../src/model.js'

const t = (k: string) => k

function entry(over: Partial<McpServerEntry> = {}): McpServerEntry {
  return {
    id: 'mcp-a',
    serverName: 'a',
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
    ...over,
  }
}

// EntryEditor 自带 McpDialog（portal 到 body），故查询一律对着 document，
// 而不是渲染容器；每个用例结束统一卸载，避免上一个弹窗残留在 body 里。
const roots: Root[] = []
const hosts: HTMLElement[] = []

/** 卸载全部渲染并清掉残留弹窗（portal 到 body，不会随容器一起消失） */
function reset(): void {
  for (const root of roots.splice(0)) root.unmount()
  for (const host of hosts.splice(0)) host.remove()
  for (const dialog of Array.from(document.querySelectorAll('[role="dialog"]'))) dialog.remove()
}

afterEach(reset)

/** 弹窗内容（portal 到 document.body，不在渲染容器里） */
function dialog(): HTMLElement {
  return document.querySelector('[role="dialog"]') as HTMLElement
}

function render(
  over: Partial<McpServerEntry> | null,
  props: Partial<Parameters<typeof EntryEditor>[0]> = {},
) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  hosts.push(host)
  roots.push(root)
  const onSave = vi.fn()
  // createRoot 渲染是异步调度的，flushSync 同步提交，测试才能立即查询 DOM
  flushSync(() => {
    root.render(
      <EntryEditor
        entry={over === null ? null : entry(over)}
        existingIds={[]}
        existingServerNames={[]}
        t={t}
        busy={false}
        closeLabel="modal.close"
        onSave={onSave}
        onCancel={() => {}}
        {...props}
      />,
    )
  })
  return { host, root, onSave, dialog }
}

/** React 受控输入必须经原生 value setter 赋值再派发 input 事件（直接赋值会被 value tracker 忽略） */
function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement : window.HTMLInputElement
  Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

const q = <T extends Element = HTMLElement>(selector: string): T | null =>
  dialog()?.querySelector<T>(selector) ?? null

/** 键值行的值输入（按键位 aria-label 取，不能按 type 取——revealed 正是被切换的那个属性） */
function kvValueInputs(): HTMLInputElement[] {
  return Array.from(
    dialog().querySelectorAll<HTMLInputElement>('input[aria-label="form.envValue"]'),
  )
}

describe('EntryEditor', () => {
  it('用官方 Modal 的可滚动消费者范式：限宽 + 限高的卡片，滚动区与动作条分离', () => {
    render(null)
    const card = dialog()
    // 卡片：官方 .dialog + 本插件的限高类与限宽档
    expect(card.className).toContain(dialogStyles.card)
    expect(card.className).toContain(dialogStyles.form)
    // 滚动区（contentClassName）：官方 Modal 的 content 槽
    const content = card.querySelector('.' + dialogStyles.content)
    expect(content).toBeTruthy()
    // 动作条在滚动区**之外**：内容再长也够得着保存按钮（旧版把它塞进 children，随内容滚走/被裁）
    const save = q('.' + editorStyles.save) as HTMLButtonElement
    expect(save).toBeTruthy()
    expect(content?.contains(save)).toBe(false)
    // 官方 header（标题 + 关闭）与 description 仍由官方绘制，本插件不重画
    expect(card.querySelector('h2')?.textContent).toBe('editor.new')
    expect(card.textContent).toContain('editor.newHint')
  })

  it('stdio 模式：command 必填校验；填后保存提交完整条目', async () => {
    // 编辑一个 command 缺失的条目（预填后 command 为空），保存时必填校验拦截
    const { onSave } = render({ command: undefined })
    ;(q('.' + editorStyles.save) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(q('.' + editorStyles.invalid)?.textContent).toBe('form.commandRequired')
    })
    setValue(q('#dmm-command') as HTMLInputElement, 'npx')
    ;(q('.' + editorStyles.save) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(onSave).toHaveBeenCalled()
    })
    const submitted = onSave.mock.calls[0][0] as McpServerEntry
    expect(submitted.command).toBe('npx')
    expect(submitted.transport).toBe('stdio')
  })

  it('transport 切换 → 字段组联动（stdio ↔ streamable-http）', async () => {
    render({})
    expect(q('#dmm-command')).toBeTruthy()
    expect(q('#dmm-url')).toBeNull()
    ;(q('#dmm-transport-streamable-http') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(q('#dmm-url')).toBeTruthy()
    })
    expect(q('#dmm-command')).toBeNull()
  })

  it('传输方式是官方 SegmentedControl（tablist + 两个 tab + 选中态）', () => {
    render({})
    const tablist = q('[role="tablist"]')
    expect(tablist?.getAttribute('aria-label')).toBe('form.transport')
    const tabs = Array.from(dialog().querySelectorAll('[role="tab"]'))
    expect(tabs).toHaveLength(2)
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')
    expect(tabs[0].textContent).toBe('form.transportStdio')
    expect(tabs[1].getAttribute('aria-selected')).toBe('false')
  })

  it('密钥值默认掩码，逐行显示切换（查看一行不会连带暴露其他行）', async () => {
    render({ env: { A: 'one', B: 'two' } })
    const values = kvValueInputs()
    expect(values).toHaveLength(2)
    expect(values[0].type).toBe('password')
    expect(values[1].type).toBe('password')
    const toggles = dialog().querySelectorAll('[data-mcp-reveal]')
    expect(toggles).toHaveLength(2)
    ;(toggles[0] as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(kvValueInputs()[0].type).toBe('text')
    })
    // 第二行仍是掩码
    expect(kvValueInputs()[1].type).toBe('password')
  })

  it('serverName 非法/冲突 → 保存被拦截并提示', async () => {
    const { onSave } = render({})
    setValue(q('#dmm-serverName') as HTMLInputElement, 'bad name')
    ;(q('.' + editorStyles.save) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(q('.' + editorStyles.invalid)?.textContent).toBe('form.serverNameInvalid')
    })
    expect(onSave).not.toHaveBeenCalled()
  })

  it('清空 id 保存被拦截（空 id 不落盘）', async () => {
    const { onSave } = render({})
    setValue(q('#dmm-id') as HTMLInputElement, '')
    ;(q('.' + editorStyles.save) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(q('.' + editorStyles.invalid)?.textContent).toBe('form.idRequired')
    })
    expect(onSave).not.toHaveBeenCalled()
  })

  it('env 键值行默认为空态，可增可删', async () => {
    render({})
    expect(dialog().querySelectorAll('.' + editorStyles.kvRow)).toHaveLength(0)
    expect(q('.' + editorStyles.kvEmpty)?.textContent).toBe('form.envEmpty')
    ;(q('.' + editorStyles.addRow) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(dialog().querySelectorAll('.' + editorStyles.kvRow)).toHaveLength(1)
    })
    ;(q('[data-mcp-remove-row]') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(dialog().querySelectorAll('.' + editorStyles.kvRow)).toHaveLength(0)
    })
  })

  it('onTest：校验通过后以当前表单值测试并展示结果（工具清单）', async () => {
    const seen: unknown[] = []
    render(
      {},
      {
        onTest: async (e) => {
          seen.push(e)
          return { ok: true, tools: ['t1', 't2'] }
        },
      },
    )
    ;(q('.' + editorStyles.testBtn) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(q('[data-mcp-test-outcome="ok"]')).toBeTruthy()
    })
    const chips = dialog().querySelectorAll('.' + resultStyles.toolChip)
    expect(Array.from(chips).map((c) => c.textContent)).toEqual(['t1', 't2'])
    expect(seen).toHaveLength(1)
    expect((seen[0] as { command: string }).command).toBe('npx')
    // 结果在动作条里（滚动区之外），不会随表单滚走
    const content = dialog().querySelector('.' + dialogStyles.content)
    expect(content?.contains(q('[data-mcp-test-outcome="ok"]'))).toBe(false)
  })

  it('onTest：失败结果渲染等宽错误块（保留原文，可复制）', async () => {
    render({}, { onTest: async () => ({ ok: false, error: 'ECONNREFUSED 127.0.0.1:1' }) })
    ;(q('.' + editorStyles.testBtn) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(q('[data-mcp-test-outcome="fail"]')).toBeTruthy()
    })
    expect(q('.' + resultStyles.errorText)?.textContent).toBe('ECONNREFUSED 127.0.0.1:1')
  })

  it('onTest：校验不过不发起测试（command 缺失被拦截）', async () => {
    const onTest = vi.fn(async () => ({ ok: true, tools: [] }))
    render({ command: undefined }, { onTest })
    ;(q('.' + editorStyles.testBtn) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(q('.' + editorStyles.invalid)?.textContent).toBe('form.commandRequired')
    })
    expect(onTest).not.toHaveBeenCalled()
  })

  it('readOnly 模式：字段全部禁用，无保存/测试/增删行，掩码切换保留，仅「关闭」', async () => {
    render({ env: { API_KEY: 'secret' } }, { readOnly: true })
    const fields = dialog().querySelectorAll(
      '.' + editorStyles.editor + ' input, .' + editorStyles.editor + ' textarea',
    )
    expect(fields.length).toBeGreaterThan(0)
    for (const el of Array.from(fields)) {
      expect((el as HTMLInputElement).disabled).toBe(true)
    }
    expect(q('.' + editorStyles.save)?.textContent).toBe('modal.close')
    expect(q('.' + editorStyles.testBtn)).toBeNull()
    expect(q('.' + editorStyles.addRow)).toBeNull()
    expect(q('[data-mcp-remove-row]')).toBeNull()
    // 敏感值掩码 + 显示切换仍可用（查看场景需要主动查看）
    expect(kvValueInputs()[0].type).toBe('password')
    ;(q('[data-mcp-reveal]') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(kvValueInputs()[0].type).toBe('text')
    })
  })

  it('高级区里的数字字段非法 → 保存被拦截并自动展开高级区、关联错误', async () => {
    // 折叠着的高级区里已经带着一个非法值（'NaN'）；保存后错误不能藏在看不见的地方
    render({ toolCallTimeoutMs: Number.NaN })
    expect(q('#dmm-timeout')).toBeNull()
    expect(q('button[aria-controls="dmm-advanced"]')?.getAttribute('aria-expanded')).toBe('false')
    ;(q('.' + editorStyles.save) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(q('#dmm-timeout')).toBeTruthy()
    })
    const input = q('#dmm-timeout') as HTMLInputElement
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toBe('dmm-timeout-error')
    expect(q('#dmm-timeout-error')?.textContent).toBe('form.numberInvalid')
  })

  it('校验失败 → 顶部错误摘要（role=alert、可聚焦、条目可跳转到出错字段）', async () => {
    render({ command: undefined, serverName: 'bad name' })
    expect(q('.' + editorStyles.errorSummary)).toBeNull()
    ;(q('.' + editorStyles.save) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(q('.' + editorStyles.errorSummary)?.getAttribute('role')).toBe('alert')
    })
    // 摘要标题给出错误条数，正文逐条列出
    expect(q('#dmm-error-title')?.textContent).toBe('form.errorTitle')
    const links = dialog().querySelectorAll('.' + editorStyles.errorLink)
    expect(links).toHaveLength(2)
    expect(Array.from(links).map((l) => l.textContent)).toEqual([
      'form.serverNameInvalid',
      'form.commandRequired',
    ])
    // 点条目 → 焦点落到出错字段（第一条是 serverName）
    ;(links[0] as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(q('#dmm-serverName'))
    })
  })

  it('字段可访问名称：label[for] 关联 + 键值行 aria-label', () => {
    render({ env: { K: 'v' } })
    expect(q('label[for="dmm-id"]')?.textContent).toBe('form.id')
    expect(q('label[for="dmm-serverName"]')?.textContent).toBe('form.serverName')
    expect(q('label[for="dmm-command"]')?.textContent).toBe('form.command')
    expect(q('label[for="dmm-args"]')?.textContent).toBe('form.args')
    expect(q('label[for="dmm-cwd"]')?.textContent).toBe('form.cwd')
    const inputs = Array.from(dialog().querySelectorAll('.' + editorStyles.kvFields + ' input'))
    expect(inputs[0].getAttribute('aria-label')).toBe('form.envKey')
    expect(inputs[1].getAttribute('aria-label')).toBe('form.envValue')
  })

  it('errorMessage → 弹窗顶部 role=alert 错误摘要（保存失败可见）', () => {
    render(null, { errorMessage: 'disk full' })
    const alert = q('.' + editorStyles.editor + ' [role="alert"]')
    expect(alert).toBeTruthy()
    expect(alert?.textContent).toBe('editor.saveFailed')
    // 无 errorMessage 时不渲染
    reset()
    render(null, {})
    expect(q('.' + editorStyles.editor + ' [role="alert"]')).toBeNull()
  })

  it('表单按分区组织（标识 / 传输方式 / 连接配置 / 高级设置）', () => {
    render({})
    const sections = Array.from(dialog().querySelectorAll('[data-mcp-section]'))
    expect(sections.map((s) => s.getAttribute('data-mcp-section'))).toEqual([
      'identity',
      'transport',
      'connection',
      'advanced',
    ])
    // 每个分区都有可见标题：前三个是 h3，高级区是受控折叠的按钮
    for (const section of sections) {
      const heading = section.querySelector('h3') ?? section.querySelector('button')
      expect(heading?.textContent).toBeTruthy()
    }
    expect(q('button[aria-controls="dmm-advanced"]')?.textContent).toBe('form.sectionAdvanced')
  })
})
