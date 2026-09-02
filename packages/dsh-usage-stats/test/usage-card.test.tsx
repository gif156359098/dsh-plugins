// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import {
  createCardModel,
  type ConfigBackend,
  type UsageStatsConfigLike,
} from '../src/client/card-model'
import { UsageCard } from '../src/client/usage-card'
import styles from '../src/client/usage-card.module.css'

const t = (k: string) => k

function backend(initial: UsageStatsConfigLike = {}): ConfigBackend & { saved: unknown[] } {
  let value: UsageStatsConfigLike | null = initial
  const saved: unknown[] = []
  return {
    saved,
    get: async () => value,
    set: async (cfg) => {
      saved.push(cfg)
      value = cfg
      return true
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('UsageCard', () => {
  it('renders official card chrome with fields', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(
      backend({
        enabled: true,
        peakWindows: '9-12,14-18',
        prices: [],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
    )
    root.render(<UsageCard t={t} model={model} />)
    await settle()
    const card = host.querySelector('li.' + styles.card)!
    expect(card).toBeTruthy()
    // official cards are collapsed by default; expand before asserting fields
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    expect(host.querySelector('input[type=checkbox]')).toBeTruthy()
    expect(host.querySelectorAll('input[type=checkbox]').length).toBe(2)
    expect(host.querySelector('textarea')).toBeTruthy()
    expect(host.querySelectorAll('input[type=number]').length).toBe(2)
    const save = host.querySelector('.' + styles.save) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    root.unmount()
    host.remove()
  })
  it('save becomes enabled on edit and persists through the model', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const b = backend({
      enabled: true,
      peakWindows: '9-12,14-18',
      prices: [],
      retentionDays: 0,
      refreshSeconds: 15,
    })
    const model = createCardModel(b)
    root.render(<UsageCard t={t} model={model} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    const textarea = host.querySelector('textarea') as HTMLTextAreaElement
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    setter.call(textarea, 'm1 daily 1 2 3')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => {
      expect((host.querySelector('.' + styles.save) as HTMLButtonElement).disabled).toBe(false)
    })
    ;(host.querySelector('.' + styles.save) as HTMLButtonElement).click()
    await settle()
    expect(model.getSnapshot().dirty).toBe(false)
    expect(b.saved).toHaveLength(1)
    root.unmount()
    host.remove()
  })
  it('toggles the sidebar cost checkbox and persists it', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const b = backend({
      enabled: true,
      sidebarCost: true,
      peakWindows: '9-12,14-18',
      prices: [],
      retentionDays: 0,
      refreshSeconds: 15,
    })
    const model = createCardModel(b)
    root.render(<UsageCard t={t} model={model} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    const boxes = host.querySelectorAll('input[type=checkbox]')
    expect(boxes.length).toBe(2)
    const costBox = boxes[1] as HTMLInputElement
    costBox.click()
    await vi.waitFor(() => {
      expect((host.querySelector('.' + styles.save) as HTMLButtonElement).disabled).toBe(false)
    })
    ;(host.querySelector('.' + styles.save) as HTMLButtonElement).click()
    await settle()
    expect(b.saved).toHaveLength(1)
    expect((b.saved[0] as { sidebarCost: boolean }).sidebarCost).toBe(false)
    root.unmount()
    host.remove()
  })
})
