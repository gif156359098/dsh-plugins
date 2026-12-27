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
    // 0.1.7-alpha.1：ConfigForm 的写入面。mutate 是单次 revision 栅栏的原子提交，
    // set/unset 是单字段便捷入口；三者都 resolve true 表示 host 接受
    // （false = 拒绝，reject = 传输失败）。卡片只用到 mutate。
    mutate: async () => true,
    set: async () => true,
    unset: async () => true,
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
    // 0.1.6-alpha.2：表单本体（官方 PluginConfigForm 同构）取代旧卡片外壳
    expect(host.querySelector('.' + styles.form)).toBeTruthy()
  })
}

function saveButton(host: HTMLElement): HTMLButtonElement | undefined {
  return Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) =>
    ['card.save', 'card.saving'].includes((button.textContent ?? '').trim()),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

// Task 7 教训：React 18 并发根下 commit / passive effect flush / fetch 微任务
// / 二次 commit 各落在不同事件循环相位，裸 setTimeout settle 断言异步转换
// 不可靠（shuffle 不稳）；所有（可能）异步转换一律用 vi.waitFor 驱动。
describe('StatusCard AI generate integration', () => {
  it('渲染 AI 生成按钮（只读时禁用）', async () => {
    const a = renderCard()
    await waitForCard(a.host)
    // 0.1.6-alpha.2：设置入口改为专属标签页，卡片默认展开（点击 header 会收起）
    await vi.waitFor(() => {
      expect(a.host.querySelector('[data-dts-generate]')).toBeTruthy()
    })
    const btn = a.host.querySelector('[data-dts-generate]') as HTMLButtonElement
    expect(btn.disabled).toBe(false)
    a.root.unmount()
    a.host.remove()
    const b = renderCard({ writable: false })
    await waitForCard(b.host)
    await vi.waitFor(() => {
      expect(b.host.querySelector('[data-dts-generate]')).toBeTruthy()
    })
    expect((b.host.querySelector('[data-dts-generate]') as HTMLButtonElement).disabled).toBe(true)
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
    await vi.waitFor(() => {
      expect(host.querySelector('[data-dts-generate]')).toBeTruthy()
    })
    ;(host.querySelector('[data-dts-generate]') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(document.body.querySelector('.' + dialogStyles.dialog)).toBeTruthy()
    })
    await vi.waitFor(() => {
      expect(document.body.querySelector('.dts-dialogUse')).toBeTruthy()
    })
    ;(document.body.querySelector('.dts-dialogUse') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      const textarea = host.querySelector('#dts-turn-status-phrases') as HTMLTextAreaElement
      expect(textarea.value).toBe(okValue.phrases.join('\n'))
      // 表单的 dirty 是内部 model 的状态，外部拿不到该实例；其 DOM 表现是
      // 保存按钮解除禁用（官方 blocked = !dirty || invalid || saving）——语义不变。
      const save = saveButton(host)
      expect(save).toBeTruthy()
      expect(save!.disabled).toBe(false)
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
