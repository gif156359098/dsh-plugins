// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { ConfigCard } from '../src/client/ConfigCard.js'
import type { SettingsPathOp } from '../src/client/config-model.js'
import styles from '../src/client/config.module.css'

const t = (key: string) => key

interface FakeScopeOptions {
  writable?: boolean
  status?: string
  value?: Record<string, unknown>
  user?: Record<string, unknown>
  revision?: number
}

function createFakeScope(options: FakeScopeOptions = {}) {
  const defaultValue = {
    persistent: true,
    fastshPath: '',
    discoveryMode: 'eager',
    replaceOfficialTools: false,
    preserveOfficialBash: false,
    timeoutMs: 60000,
  }
  const initialValue: Record<string, unknown> = { ...defaultValue, ...options.value }
  let snapshot = {
    status: options.status ?? 'ready',
    value: initialValue,
    user: options.user ?? {},
    base: { ...defaultValue },
    writable: options.writable ?? true,
    revision: options.revision ?? 7,
  }
  const listeners = new Set<() => void>()
  const ops: Array<{ ops: readonly SettingsPathOp[]; revision: number | undefined }> = []
  const scope = {
    ops,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async mutate(next: readonly SettingsPathOp[], revision: number | undefined): Promise<boolean> {
      ops.push({ ops: next, revision })
      const value: Record<string, unknown> = { ...snapshot.value }
      const user: Record<string, unknown> = { ...snapshot.user }
      for (const op of next) {
        if (op.op === 'set') {
          value[op.path[0]] = op.value
          user[op.path[0]] = op.value
        } else {
          delete user[op.path[0]]
          value[op.path[0]] = snapshot.base[op.path[0] as keyof typeof snapshot.base]
        }
      }
      snapshot = { ...snapshot, value, user, revision: (snapshot.revision ?? 0) + 1 }
      for (const listener of listeners) listener()
      return true
    },
  }
  return scope
}

const mounted: Array<{ root: Root; host: HTMLElement }> = []

function renderCard(
  scope: ReturnType<typeof createFakeScope>,
  view: 'page' | 'summary' = 'page',
): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  root.render(<ConfigCard view={view} scope={scope as never} t={t} />)
  return host
}

async function waitForForm(host: HTMLElement): Promise<void> {
  await vi.waitFor(() => {
    expect(host.querySelector('.' + styles.form)).toBeTruthy()
  })
}

function saveButton(host: HTMLElement): HTMLButtonElement | undefined {
  return Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) =>
    ['config.save', 'config.saving'].includes((button.textContent ?? '').trim()),
  )
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    root.unmount()
    host.remove()
  }
})

describe('ConfigCard', () => {
  it('渲染六个配置项与默认值', async () => {
    const scope = createFakeScope()
    const host = renderCard(scope)
    await waitForForm(host)
    const toggles = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="switch"]'))
    expect(toggles).toHaveLength(3)
    expect(toggles[0].getAttribute('aria-checked')).toBe('true')
    expect(toggles[1].getAttribute('aria-checked')).toBe('false')
    expect(toggles[2].getAttribute('aria-checked')).toBe('false')
    expect((host.querySelector('#dsh-fastsh-path') as HTMLInputElement).value).toBe('')
    expect((host.querySelector('#dsh-fastsh-timeout') as HTMLInputElement).value).toBe('60000')
    const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'config.discoveryModeOnDemand',
      'config.discoveryModeEager',
    ])
    expect(tabs[0].getAttribute('aria-selected')).toBe('false')
    expect(tabs[1].getAttribute('aria-selected')).toBe('true')
    expect(saveButton(host)?.disabled).toBe(true)
  })

  it('开启替换官方同类工具后保存 set 操作', async () => {
    const scope = createFakeScope({ revision: 12 })
    const host = renderCard(scope)
    await waitForForm(host)
    const toggles = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="switch"]'))
    toggles[1].click()
    await vi.waitFor(() => {
      expect(toggles[1].getAttribute('aria-checked')).toBe('true')
      expect(saveButton(host)?.disabled).toBe(false)
    })
    saveButton(host)!.click()
    await vi.waitFor(() => {
      expect(scope.ops).toHaveLength(1)
    })
    expect(scope.ops[0].revision).toBe(12)
    expect(scope.ops[0].ops).toEqual([{ op: 'set', path: ['replaceOfficialTools'], value: true }])
  })

  it('开启保留官方 bash 后保存 set 操作', async () => {
    const scope = createFakeScope({ revision: 13, value: { replaceOfficialTools: true } })
    const host = renderCard(scope)
    await waitForForm(host)
    const toggles = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="switch"]'))
    toggles[2].click()
    await vi.waitFor(() => {
      expect(toggles[2].getAttribute('aria-checked')).toBe('true')
      expect(saveButton(host)?.disabled).toBe(false)
    })
    saveButton(host)!.click()
    await vi.waitFor(() => {
      expect(scope.ops).toHaveLength(1)
    })
    expect(scope.ops[0].revision).toBe(13)
    expect(scope.ops[0].ops).toEqual([{ op: 'set', path: ['preserveOfficialBash'], value: true }])
  })

  it('replaceOfficialTools 关闭时禁用 preserveOfficialBash，开启后恢复可用', async () => {
    const scope = createFakeScope()
    const host = renderCard(scope)
    await waitForForm(host)
    const toggles = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="switch"]'))
    expect(toggles[2].disabled).toBe(true)
    toggles[1].click()
    await vi.waitFor(() => {
      expect(toggles[1].getAttribute('aria-checked')).toBe('true')
      expect(toggles[2].disabled).toBe(false)
    })
  })

  it('切换常驻开关后 dirty，保存提交单个 set 操作并带 revision', async () => {
    const scope = createFakeScope({ revision: 9 })
    const host = renderCard(scope)
    await waitForForm(host)
    const toggle = host.querySelector('[role="switch"]') as HTMLButtonElement
    toggle.click()
    await vi.waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false')
      expect(saveButton(host)?.disabled).toBe(false)
    })
    saveButton(host)!.click()
    await vi.waitFor(() => {
      expect(scope.ops).toHaveLength(1)
    })
    expect(scope.ops[0].revision).toBe(9)
    expect(scope.ops[0].ops).toEqual([{ op: 'set', path: ['persistent'], value: false }])
    await vi.waitFor(() => {
      expect(saveButton(host)?.disabled).toBe(true)
    })
  })

  it('编辑路径与切换发现模式后保存', async () => {
    const scope = createFakeScope()
    const host = renderCard(scope)
    await waitForForm(host)
    const pathInput = host.querySelector('#dsh-fastsh-path') as HTMLInputElement
    setInputValue(pathInput, 'C:\\tools\\fastsh.exe')
    await vi.waitFor(() => {
      expect(saveButton(host)?.disabled).toBe(false)
    })
    ;(host.querySelector('#dsh-fastsh-discovery-mode-on-demand') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(
        (
          host.querySelector('#dsh-fastsh-discovery-mode-on-demand') as HTMLButtonElement
        ).getAttribute('aria-selected'),
      ).toBe('true')
    })
    saveButton(host)!.click()
    await vi.waitFor(() => {
      expect(scope.ops).toHaveLength(1)
    })
    expect(scope.ops[0].ops).toEqual([
      { op: 'set', path: ['fastshPath'], value: 'C:\\tools\\fastsh.exe' },
      { op: 'set', path: ['discoveryMode'], value: 'on-demand' },
    ])
  })

  it('timeoutMs 非法时显示错误并禁用保存', async () => {
    const scope = createFakeScope()
    const host = renderCard(scope)
    await waitForForm(host)
    const input = host.querySelector('#dsh-fastsh-timeout') as HTMLInputElement
    setInputValue(input, 'abc')
    await vi.waitFor(() => {
      expect(input.getAttribute('aria-invalid')).toBe('true')
    })
    expect(host.textContent).toContain('config.timeoutMsInvalid')
    expect(saveButton(host)?.disabled).toBe(true)
    setInputValue(input, '1500')
    await vi.waitFor(() => {
      expect(input.getAttribute('aria-invalid')).toBeNull()
      expect(saveButton(host)?.disabled).toBe(false)
    })
    saveButton(host)!.click()
    await vi.waitFor(() => {
      expect(scope.ops).toHaveLength(1)
    })
    expect(scope.ops[0].ops).toEqual([{ op: 'set', path: ['timeoutMs'], value: 1500 }])
  })

  it('只读时禁用控件并显示只读文案', async () => {
    const scope = createFakeScope({ writable: false })
    const host = renderCard(scope)
    await waitForForm(host)
    expect(host.textContent).toContain('config.readOnly')
    const switches = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="switch"]'))
    expect(switches).toHaveLength(3)
    for (const toggle of switches) expect(toggle.disabled).toBe(true)
    expect((host.querySelector('#dsh-fastsh-path') as HTMLInputElement).disabled).toBe(true)
    expect(
      (host.querySelector('#dsh-fastsh-discovery-mode-on-demand') as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(saveButton(host)?.disabled).toBe(true)
  })

  it('命名空间未就绪时显示 unavailable 文案', async () => {
    const scope = createFakeScope({ status: 'loading' })
    const host = renderCard(scope)
    await vi.waitFor(() => {
      expect(host.textContent).toContain('config.unavailable')
    })
    expect(host.querySelector('.' + styles.form)).toBeNull()
  })

  it('summary 视图不渲染内容', async () => {
    const scope = createFakeScope()
    const host = renderCard(scope, 'summary')
    await vi.waitFor(() => {
      expect(host.textContent).toBe('')
    })
  })

  it('已覆盖字段显示覆盖徽标与恢复默认，恢复默认提交 unset', async () => {
    const scope = createFakeScope({ user: { persistent: false }, value: { persistent: false } })
    const host = renderCard(scope)
    await waitForForm(host)
    expect(host.textContent).toContain('config.overridden')
    const reset = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => (button.textContent ?? '').trim() === 'config.reset',
    )
    expect(reset).toBeTruthy()
    reset!.click()
    await vi.waitFor(() => {
      expect(saveButton(host)?.disabled).toBe(false)
    })
    saveButton(host)!.click()
    await vi.waitFor(() => {
      expect(scope.ops).toHaveLength(1)
    })
    expect(scope.ops[0].ops).toEqual([{ op: 'unset', path: ['persistent'] }])
  })
})
