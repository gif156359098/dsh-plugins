// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { EntryEditor } from '../src/client/EntryEditor.js'
import editorStyles from '../src/client/mcp-editor.module.css'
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

function render(
  over: Partial<McpServerEntry> | null,
  props: Partial<Parameters<typeof EntryEditor>[0]> = {},
) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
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
        onSave={onSave}
        onCancel={() => {}}
        {...props}
      />,
    )
  })
  return { host, root, onSave }
}

describe('EntryEditor', () => {
  it('stdio 模式：command 必填校验；填后保存提交完整条目', async () => {
    // 编辑一个 command 缺失的条目（预填后 command 为空），保存时必填校验拦截
    const { host, root, onSave } = render({ command: undefined })
    const save = host.querySelector('.' + editorStyles.save) as HTMLButtonElement
    save.click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + editorStyles.invalid)?.textContent).toBe(
        'form.commandRequired',
      )
    })
    // React 受控输入必须经原生 value setter 赋值再派发 input 事件（直接
    // input.value = 会被 React 的 value tracker 忽略）
    const setValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    setValue(host.querySelector('#dmm-command') as HTMLInputElement, 'npx')
    save.click()
    await vi.waitFor(() => {
      expect(onSave).toHaveBeenCalled()
    })
    const submitted = onSave.mock.calls[0][0] as McpServerEntry
    expect(submitted.command).toBe('npx')
    expect(submitted.transport).toBe('stdio')
    root.unmount()
    host.remove()
  })
  it('transport 切换 → 字段组联动（stdio ↔ streamable-http）', async () => {
    const { host, root } = render({})
    expect(host.querySelector('#dmm-command')).toBeTruthy()
    expect(host.querySelector('#dmm-url')).toBeNull()
    const httpRadio = host.querySelector('input[value="streamable-http"]') as HTMLInputElement
    httpRadio.click()
    await vi.waitFor(() => {
      expect(host.querySelector('#dmm-url')).toBeTruthy()
    })
    expect(host.querySelector('#dmm-command')).toBeNull()
    root.unmount()
    host.remove()
  })
  it('密钥值默认掩码，点击显示切换为明文', async () => {
    const { host, root } = render({ env: { API_KEY: 'secret' } })
    const value = host.querySelector('.' + editorStyles.kvValue + ' input') as HTMLInputElement
    expect(value.type).toBe('password')
    const toggle = host.querySelector('.' + editorStyles.maskToggle) as HTMLButtonElement
    toggle.click()
    await vi.waitFor(() => {
      expect(
        (host.querySelector('.' + editorStyles.kvValue + ' input') as HTMLInputElement).type,
      ).toBe('text')
    })
    root.unmount()
    host.remove()
  })
  it('serverName 非法/冲突 → 保存被拦截并提示', async () => {
    const { host, root, onSave } = render({})
    const name = host.querySelector('#dmm-serverName') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
    setter?.call(name, 'bad name')
    name.dispatchEvent(new Event('input', { bubbles: true }))
    ;(host.querySelector('.' + editorStyles.save) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + editorStyles.invalid)?.textContent).toBe(
        'form.serverNameInvalid',
      )
    })
    expect(onSave).not.toHaveBeenCalled()
    root.unmount()
    host.remove()
  })
  it('清空 id 保存被拦截（空 id 不落盘）', async () => {
    const { host, root, onSave } = render({})
    const idInput = host.querySelector('#dmm-id') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
    setter?.call(idInput, '')
    idInput.dispatchEvent(new Event('input', { bubbles: true }))
    ;(host.querySelector('.' + editorStyles.save) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + editorStyles.invalid)?.textContent).toBe('form.idRequired')
    })
    expect(onSave).not.toHaveBeenCalled()
    root.unmount()
    host.remove()
  })
  it('transport radio 同组（name=dmm-transport）', () => {
    const { host, root } = render({})
    const radios = Array.from(host.querySelectorAll('input[type="radio"]'))
    expect(radios).toHaveLength(2)
    for (const radio of radios) {
      expect((radio as HTMLInputElement).name).toBe('dmm-transport')
    }
    root.unmount()
    host.remove()
  })
  it('env 键值行可增删', async () => {
    const { host, root } = render({})
    expect(host.querySelectorAll('.' + editorStyles.kvRow)).toHaveLength(1)
    ;(host.querySelector('.' + editorStyles.addRow) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelectorAll('.' + editorStyles.kvRow)).toHaveLength(2)
    })
    ;(host.querySelector('.' + editorStyles.removeRow) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelectorAll('.' + editorStyles.kvRow)).toHaveLength(1)
    })
    root.unmount()
    host.remove()
  })
  it('onTest：校验通过后以当前表单值测试并展示结果（zh 顿号）', async () => {
    const seen: unknown[] = []
    const { host, root } = render(
      {},
      {
        onTest: async (e) => {
          seen.push(e)
          return { ok: true, tools: ['t1', 't2'] }
        },
      },
    )
    ;(host.querySelector('.' + editorStyles.testBtn) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + editorStyles.testOk)).toBeTruthy()
    })
    expect((host.querySelector('.' + editorStyles.testOk) as HTMLElement).textContent).toContain(
      't1、t2',
    )
    expect(seen).toHaveLength(1)
    expect((seen[0] as { command: string }).command).toBe('npx')
    root.unmount()
    host.remove()
  })
  it('onTest：校验不过不发起测试（command 缺失被拦截）', async () => {
    const onTest = vi.fn(async () => ({ ok: true, tools: [] }))
    const { host, root } = render({ command: undefined }, { onTest })
    ;(host.querySelector('.' + editorStyles.testBtn) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + editorStyles.invalid)?.textContent).toBe(
        'form.commandRequired',
      )
    })
    expect(onTest).not.toHaveBeenCalled()
    root.unmount()
    host.remove()
  })
  it('readOnly 模式：字段全部禁用，无保存/测试/增删行，掩码切换保留，仅「关闭」', async () => {
    const { host, root } = render({ env: { API_KEY: 'secret' } }, { readOnly: true })
    const fields = host.querySelectorAll(
      '.' + editorStyles.editor + ' input, .' + editorStyles.editor + ' textarea',
    )
    expect(fields.length).toBeGreaterThan(0)
    for (const el of Array.from(fields)) {
      expect((el as HTMLInputElement).disabled).toBe(true)
    }
    expect(host.querySelector('.' + editorStyles.save)?.textContent).toBe('modal.close')
    expect(host.querySelector('.' + editorStyles.testBtn)).toBeNull()
    expect(host.querySelector('.' + editorStyles.addRow)).toBeNull()
    expect(host.querySelector('.' + editorStyles.removeRow)).toBeNull()
    // 敏感值掩码 + 显示切换仍可用（查看场景需要主动查看）
    const toggle = host.querySelector('.' + editorStyles.maskToggle) as HTMLButtonElement
    expect(toggle).toBeTruthy()
    expect(
      (host.querySelector('.' + editorStyles.kvValue + ' input') as HTMLInputElement).type,
    ).toBe('password')
    toggle.click()
    await vi.waitFor(() => {
      expect(
        (host.querySelector('.' + editorStyles.kvValue + ' input') as HTMLInputElement).type,
      ).toBe('text')
    })
    root.unmount()
    host.remove()
  })
  it('数字字段非数字 → 保存被拦截并展开高级区显示错误', async () => {
    const { host, root, onSave } = render({})
    const setValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    setValue(host.querySelector('#dmm-timeout') as HTMLInputElement, 'abc')
    ;(host.querySelector('.' + editorStyles.save) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      // 高级区（details）被自动展开，错误可见
      const details = host.querySelector('.' + editorStyles.advanced) as HTMLDetailsElement
      expect(details.open).toBe(true)
      expect(host.querySelector('.' + editorStyles.invalid)?.textContent).toBe('form.numberInvalid')
    })
    expect(onSave).not.toHaveBeenCalled()
    // aria-invalid + aria-describedby 关联到错误文本
    const input = host.querySelector('#dmm-timeout') as HTMLInputElement
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toBe('dmm-timeout-error')
    root.unmount()
    host.remove()
  })
  it('字段可访问名称：label[for] 关联 + kvRow aria-label', async () => {
    const { host, root } = render({ env: { K: 'v' } })
    expect(host.querySelector('label[for="dmm-id"]')?.textContent).toBe('form.id')
    expect(host.querySelector('label[for="dmm-serverName"]')?.textContent).toBe('form.serverName')
    expect(host.querySelector('label[for="dmm-command"]')?.textContent).toBe('form.command')
    expect(host.querySelector('label[for="dmm-args"]')?.textContent).toBe('form.args')
    expect(host.querySelector('label[for="dmm-cwd"]')?.textContent).toBe('form.cwd')
    // kvRow 输入有 aria-label（键/值）
    const key = host.querySelector('.' + editorStyles.kvKey + ' input') as HTMLInputElement
    const value = host.querySelector('.' + editorStyles.kvValue + ' input') as HTMLInputElement
    expect(key.getAttribute('aria-label')).toBe('form.envKey')
    expect(value.getAttribute('aria-label')).toBe('form.envValue')
    root.unmount()
    host.remove()
  })
  it('errorMessage → 弹窗顶部 role=alert 错误摘要（保存失败可见）', async () => {
    const { host, root } = render(null, { errorMessage: 'disk full' })
    const alert = host.querySelector('.' + editorStyles.editor + ' [role="alert"]')
    expect(alert).toBeTruthy()
    expect(alert?.textContent).toBe('editor.saveFailed')
    // 无 errorMessage 时不渲染
    const { host: h2, root: r2 } = render(null, {})
    expect(h2.querySelector('.' + editorStyles.editor + ' [role="alert"]')).toBeNull()
    root.unmount()
    host.remove()
    r2.unmount()
    h2.remove()
  })
})
