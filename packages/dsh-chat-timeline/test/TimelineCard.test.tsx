// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { TimelineCard } from '../src/client/TimelineCard.js'
import { createTimelineCardModel, type SettingsScopeLike } from '../src/client/card-model.js'
import styles from '../src/client/card.module.css'

const t = (k: string) => k

function fakeScope(options: { writable?: boolean; value?: Record<string, unknown> } = {}) {
  const state = {
    status: 'ready' as const,
    writable: options.writable ?? true,
    value: { enabled: true, side: 'right', ...options.value },
    user: {},
    base: undefined,
    revision: undefined,
    mode: 'host' as const,
  }
  const listeners = new Set<() => void>()
  const scope: SettingsScopeLike = {
    getSnapshot: () => ({ ...state }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set: vi.fn(async () => {}),
  }
  return { scope }
}

function renderCard(options: { writable?: boolean; value?: Record<string, unknown> } = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const scope = fakeScope(options).scope
  root.render(<TimelineCard scope={scope} t={t} />)
  const model = createTimelineCardModel(scope)
  return { host, root, model }
}

async function waitForCard(host: HTMLElement): Promise<void> {
  await vi.waitFor(() => {
    expect(host.querySelector('.' + styles.header)).toBeTruthy()
  })
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('TimelineCard', () => {
  it('折叠态渲染名称与描述', async () => {
    const { host } = renderCard()
    await waitForCard(host)
    expect(host.textContent).toContain(t('card.title'))
    expect(host.textContent).toContain(t('card.description'))
  })

  it('展开后显示 enabled checkbox 与两个 side radio', async () => {
    const { host } = renderCard()
    await waitForCard(host)
    ;(host.querySelector('.' + styles.header) as HTMLElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('#dct-chat-timeline-enabled')).toBeTruthy()
    })
    const left = host.querySelector('#dct-chat-timeline-side-left') as HTMLInputElement
    const right = host.querySelector('#dct-chat-timeline-side-right') as HTMLInputElement
    expect(left.checked).toBe(false)
    expect(right.checked).toBe(true)
  })

  it('修改字段后出现未保存徽标，保存后消失', async () => {
    const { host } = renderCard()
    await waitForCard(host)
    ;(host.querySelector('.' + styles.header) as HTMLElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('#dct-chat-timeline-enabled')).toBeTruthy()
    })
    ;(host.querySelector('#dct-chat-timeline-side-left') as HTMLElement).click()
    await vi.waitFor(() => {
      expect(host.textContent).toContain(t('card.unsaved'))
    })
    ;(host.querySelector('.' + styles.save) as HTMLElement).click()
    await vi.waitFor(() => {
      expect(host.textContent).not.toContain(t('card.unsaved'))
    })
  })

  it('只读时控件禁用', async () => {
    const { host } = renderCard({ writable: false })
    await waitForCard(host)
    ;(host.querySelector('.' + styles.header) as HTMLElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('#dct-chat-timeline-enabled')).toBeTruthy()
    })
    expect((host.querySelector('#dct-chat-timeline-enabled') as HTMLInputElement).disabled).toBe(
      true,
    )
  })
})
