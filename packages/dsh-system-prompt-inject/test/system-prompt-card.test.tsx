// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { SystemPromptCard } from '../src/client/SystemPromptCard.js'
import {
  createCardModel,
  type SettingsPathOp,
  type SettingsScopeLike,
} from '../src/client/card-model.js'
import styles from '../src/client/card.module.css'

const t = (key: string) => key

const OFFICIAL_NAMES: Record<string, string> = {
  presetPtcName: 'PTC 模式',
  presetChatName: '聊天模式',
}
const presetT = (key: string) => OFFICIAL_NAMES[key] ?? key

interface FakeScope {
  scope: SettingsScopeLike
  calls: Array<{ ops: readonly SettingsPathOp[]; revision?: number }>
}

function fakeScope(): FakeScope {
  const calls: Array<{ ops: readonly SettingsPathOp[]; revision?: number }> = []
  const state = {
    status: 'ready',
    writable: true,
    value: {
      enabled: true,
      text: '',
      position: 'append',
      scopeMode: 'all',
      presets: [] as string[],
      models: [] as string[],
    },
    revision: 1,
  }
  const scope: SettingsScopeLike = {
    getSnapshot: () => ({ ...state }),
    subscribe: () => () => {},
    mutate: async (ops, revision) => {
      calls.push({ ops, revision })
      return true
    },
  }
  return { scope, calls }
}

function stubFetch(result: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, value: result }),
    })),
  )
}

async function renderCard() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const fake = fakeScope()
  root.render(<SystemPromptCard scope={fake.scope as never} t={t} locale="zh" presetT={presetT} />)
  await vi.waitFor(() => {
    expect(host.querySelector('.' + styles.form)).toBeTruthy()
  })
  return { host, root, calls: fake.calls }
}

function rows(host: HTMLElement): HTMLElement[] {
  return Array.from(host.querySelectorAll<HTMLElement>('[data-dspi-preset]'))
}

function clickText(host: HTMLElement, text: string): void {
  const target = Array.from(host.querySelectorAll<HTMLElement>('[role="tab"], button')).find(
    (el) => (el.textContent ?? '').trim() === text,
  )
  if (target === undefined) throw new Error(`element not found: ${text}`)
  target.click()
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  setter?.call(textarea, value)
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('SystemPromptCard', () => {
  it('生效范围列出预设显示名与生效状态；固定提示词预设标注不会生效', async () => {
    stubFetch({
      available: true,
      presets: [
        { id: 'ptc', complete: false, isDefault: true },
        { id: 'chat', complete: true, isDefault: false },
      ],
    })
    const { host, root } = await renderCard()
    await vi.waitFor(() => {
      expect(rows(host)).toHaveLength(2)
    })
    const [ptc, chat] = rows(host)
    expect(ptc.textContent).toContain('PTC 模式')
    expect(ptc.textContent).toContain('card.presetDefault')
    expect(ptc.dataset.dspiActive).toBe('true')
    expect(ptc.textContent).toContain('card.presetActive')
    expect(chat.textContent).toContain('聊天模式')
    expect(chat.dataset.dspiActive).toBe('false')
    expect(chat.textContent).toContain('card.presetFixedHint')
    expect(chat.textContent).toContain('card.presetInactive')
    // 全部预设模式不显示勾选开关
    expect(host.querySelectorAll('[role="switch"]')).toHaveLength(1) // 仅总开关
    root.unmount()
  })

  it('切到仅指定预设后可勾选；保存提交变化的字段', async () => {
    stubFetch({
      available: true,
      presets: [
        { id: 'ptc', complete: false, isDefault: true },
        { id: 'chat', complete: true, isDefault: false },
      ],
    })
    const { host, root, calls } = await renderCard()
    await vi.waitFor(() => {
      expect(rows(host)).toHaveLength(2)
    })
    clickText(host, 'card.scopeOnly')
    await vi.waitFor(() => {
      const [ptc] = rows(host)
      expect(ptc.querySelector('[role="switch"]')).toBeTruthy()
      expect(host.querySelector('[data-dspi-none-selected]')).toBeTruthy()
    })
    const [ptcRow, chatRow] = rows(host)
    // 固定提示词的预设不提供开关
    expect(chatRow.querySelector('[role="switch"]')).toBeNull()
    const ptcSwitch = ptcRow.querySelector<HTMLElement>('[role="switch"]')
    ptcSwitch?.click()
    await vi.waitFor(() => {
      expect(rows(host)[0].dataset.dspiActive).toBe('true')
    })
    const textarea = host.querySelector<HTMLTextAreaElement>('[data-dspi-text]')
    if (textarea === null) throw new Error('textarea missing')
    setTextareaValue(textarea, 'Be concise.')
    await vi.waitFor(() => {
      const save = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => (button.textContent ?? '').trim() === 'card.save',
      )
      expect(save?.disabled).toBe(false)
    })
    clickText(host, 'card.save')
    await vi.waitFor(() => {
      expect(calls).toHaveLength(1)
    })
    expect(calls[0].revision).toBe(1)
    expect(calls[0].ops).toEqual([
      { op: 'set', path: ['text'], value: 'Be concise.' },
      { op: 'set', path: ['scopeMode'], value: 'only' },
      { op: 'set', path: ['presets'], value: ['ptc'] },
    ])
    root.unmount()
  })

  it('预设列表读取失败时显示降级提示，表单其余部分照常渲染', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('offline'))),
    )
    const { host, root } = await renderCard()
    await vi.waitFor(() => {
      expect(host.textContent).toContain('card.scopeUnavailable')
    })
    expect(host.querySelector('[data-dspi-text]')).toBeTruthy()
    root.unmount()
  })

  it('createCardModel 与组件同源：组件外构造的模型快照字段齐全', () => {
    const fake = fakeScope()
    const snap = createCardModel(fake.scope).getSnapshot()
    expect(snap.dirty).toBe(false)
    expect(snap.status).toBe('')
  })
})
