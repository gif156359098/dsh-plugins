// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { createCardModel } from '../src/client/card-model.js'
import { StatusCard } from '../src/client/StatusCard.js'
import styles from '../src/client/card.module.css'
import dialogStyles from '../src/client/dialog.module.css'

const t = (k: string) => k

const okValue = {
  phrases: Array.from({ length: 12 }, (_, i) => `热梗${i + 1}`),
  sources: [{ url: 'https://example.com/a', title: 't' }],
}

function fakeScope(options: { writable?: boolean; phrases?: string[] } = {}) {
  const state = {
    status: 'ready' as const,
    writable: options.writable ?? true,
    value: { enabled: true, phrases: options.phrases ?? [], refreshInterval: 30 },
    user: {},
    base: undefined,
    revision: undefined,
    mode: 'host' as const,
  }
  const listeners = new Set<() => void>()
  const scope = {
    getSnapshot: () => ({ ...state }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set: async () => {},
    unset: async () => {},
    mutate: async () => {},
  }
  return { scope }
}

function renderCard(options: { writable?: boolean; phrases?: string[] } = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const model = createCardModel(fakeScope(options).scope)
  root.render(<StatusCard scope={fakeScope(options).scope} t={t} locale="zh" />)
  return { host, root, model }
}

/** createRoot 首次挂载也是调度异步（macrotask），与 Task 7 同款 waitFor 驱动。 */
async function waitForCard(host: HTMLElement): Promise<void> {
  await vi.waitFor(() => {
    expect(host.querySelector('.' + styles.header)).toBeTruthy()
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

// Task 7 教训：React 18 并发根下 commit / passive effect flush / fetch 微任务
// / 二次 commit 各落在不同事件循环相位，裸 setTimeout settle 断言异步转换
// 不可靠（shuffle 不稳）；所有（可能）异步转换一律用 vi.waitFor 驱动。
describe('StatusCard AI generate integration', () => {
  it('渲染 ✨ AI 生成 按钮（只读时禁用）', async () => {
    const a = renderCard()
    await waitForCard(a.host)
    ;(a.host.querySelector('.' + styles.header) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(a.host.querySelector('.' + styles.gen)).toBeTruthy()
    })
    const btn = a.host.querySelector('.' + styles.gen) as HTMLButtonElement
    expect(btn.disabled).toBe(false)
    a.root.unmount()
    a.host.remove()
    const b = renderCard({ writable: false })
    await waitForCard(b.host)
    ;(b.host.querySelector('.' + styles.header) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(b.host.querySelector('.' + styles.gen)).toBeTruthy()
    })
    expect((b.host.querySelector('.' + styles.gen) as HTMLButtonElement).disabled).toBe(true)
    b.root.unmount()
    b.host.remove()
  })
  it('点击按钮 → 弹窗挂载并请求；「使用」→ textarea 填入 + dirty', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({ ok: true, status: 200, json: async () => ({ ok: true, value: okValue }) }) as Response,
      ),
    )
    const { host, root } = renderCard()
    await waitForCard(host)
    ;(host.querySelector('.' + styles.header) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.gen)).toBeTruthy()
    })
    ;(host.querySelector('.' + styles.gen) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + dialogStyles.dialog)).toBeTruthy()
    })
    await vi.waitFor(() => {
      expect(host.querySelector('.dts-dialogUse')).toBeTruthy()
    })
    ;(host.querySelector('.dts-dialogUse') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      const textarea = host.querySelector('#dts-turn-status-phrases') as HTMLTextAreaElement
      expect(textarea.value).toBe(okValue.phrases.join('\n'))
      // 卡片的 dirty 是内部 model 的状态，外部拿不到该实例；其 DOM 表现是
      // header 的「未保存」徽标（styles.pending）——断言语义不变。
      expect(host.querySelector('.' + styles.pending)).toBeTruthy()
      expect(host.querySelector('.' + dialogStyles.dialog)).toBeNull()
      expect((host.querySelector('.' + styles.hint) as HTMLElement).textContent).toBe(
        'card.phrasesHint',
      )
    })
    root.unmount()
    host.remove()
  })
  it('空配置 → hint 显示内置默认短语文案（card.phrasesBuiltinHint）', async () => {
    const { host, root } = renderCard()
    await waitForCard(host)
    ;(host.querySelector('.' + styles.header) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.hint)).toBeTruthy()
    })
    expect((host.querySelector('.' + styles.hint) as HTMLElement).textContent).toBe(
      'card.phrasesBuiltinHint',
    )
    root.unmount()
    host.remove()
  })
})
