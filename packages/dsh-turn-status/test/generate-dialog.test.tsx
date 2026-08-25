// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { GenerateDialog } from '../src/client/generate-dialog.js'
import dialogStyles from '../src/client/dialog.module.css'

// 字典式 t：覆盖所有含 {count}/{message} 插值的 key，其余 key 原样返回
const copy: Record<string, string> = {
  'dialog.title': 'AI 生成提示语',
  'dialog.loading': '正在检索…',
  'dialog.sources': '参考来源 {count} 个',
  'dialog.replaceHint': '将替换现有 {count} 条',
  'dialog.use': '使用',
  'dialog.regenerate': '换一批',
  'dialog.cancel': '取消',
  'dialog.retry': '重试',
  'dialog.error.transport': '无法连接：{message}',
  'dialog.error.search-failed': '检索失败：{message}',
}
const t = (k: string) => copy[k] ?? k
const okValue = {
  phrases: Array.from({ length: 12 }, (_, i) => `短语${i + 1}`),
  sources: [{ url: 'https://example.com/a', title: 't' }],
}
const okResponse = () =>
  ({ ok: true, status: 200, json: async () => ({ ok: true, value: okValue }) }) as Response

afterEach(() => {
  vi.unstubAllGlobals()
})

function render(props: Partial<Parameters<typeof GenerateDialog>[0]> = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const used: string[][] = []
  const closed: boolean[] = []
  root.render(
    <GenerateDialog
      locale="zh"
      t={t}
      existingCount={0}
      onUse={(p: string[]) => {
        used.push(p)
      }}
      onClose={() => {
        closed.push(true)
      }}
      {...props}
    />,
  )
  return { host, root, used, closed }
}

// React 18 并发根下 commit / passive effect flush / fetch 微任务 / 二次 commit
// 各落在不同事件循环相位，settle(setTimeout 0) 不可靠；所有异步转换断言一律
// 由 vi.waitFor 轮询驱动（与 usage-card.test.tsx 同款模式）。
describe('GenerateDialog', () => {
  it('挂载即 loading → 结果到达进入 preview（12 条）', async () => {
    let resolveFetch: (v: unknown) => void
    const fetchMock = vi.fn(
      () =>
        new Promise((r) => {
          resolveFetch = r
        }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const { host, root } = render()
    // 挂载 effect 已触发首次生成（fetch 挂起中，loading 必然仍在渲染）
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
    expect(host.querySelector('.' + dialogStyles.dialogLoading)).toBeTruthy()
    resolveFetch!(okResponse())
    await vi.waitFor(() => {
      expect(host.querySelectorAll('.' + dialogStyles.dialogItem).length).toBe(12)
    })
    expect(host.querySelector('.' + dialogStyles.dialogSources)!.textContent).toContain('1')
    root.unmount()
    host.remove()
  })
  it('「使用」→ onUse(phrases) 且 onClose', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => okResponse()),
    )
    const { host, root, used, closed } = render()
    await vi.waitFor(() => {
      expect(host.querySelector('.dts-dialogUse')).toBeTruthy()
    })
    ;(host.querySelector('.dts-dialogUse') as HTMLButtonElement).click()
    expect(used).toEqual([okValue.phrases])
    expect(closed).toEqual([true])
    root.unmount()
    host.remove()
  })
  it('「换一批」→ 再次请求', async () => {
    const fetches: unknown[] = []
    const fetchMock = vi.fn(async (url, init) => {
      fetches.push([url, init])
      return okResponse()
    })
    vi.stubGlobal('fetch', fetchMock)
    const { host, root } = render()
    await vi.waitFor(() => {
      expect(fetches).toHaveLength(1)
    })
    await vi.waitFor(() => {
      expect(host.querySelector('.dts-dialogRegenerate')).toBeTruthy()
    })
    ;(host.querySelector('.dts-dialogRegenerate') as HTMLButtonElement).click()
    // 换一批：再次请求发出（含二次 commit 完成）
    await vi.waitFor(() => {
      expect(fetches).toHaveLength(2)
    })
    root.unmount()
    host.remove()
  })
  it('请求失败 → error 态 + 重试可恢复', async () => {
    let fail = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (fail) throw new Error('net down')
        return okResponse()
      }),
    )
    const { host, root } = render()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + dialogStyles.dialogError)).toBeTruthy()
    })
    fail = false
    ;(host.querySelector('.dts-dialogRetry') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelectorAll('.' + dialogStyles.dialogItem).length).toBe(12)
    })
    root.unmount()
    host.remove()
  })
  it('「取消」与 Esc → onClose，无副作用', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => okResponse()),
    )
    const { host, root, closed } = render()
    // preview 渲染完成 ⇒ keydown 监听（同一次 passive effect flush）已注册
    await vi.waitFor(() => {
      expect(host.querySelector('.dts-dialogCancel')).toBeTruthy()
    })
    ;(host.querySelector('.dts-dialogCancel') as HTMLButtonElement).click()
    expect(closed).toEqual([true])
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(closed).toEqual([true, true])
    root.unmount()
    host.remove()
  })
  it('existingCount > 0 → 显示替换提示', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => okResponse()),
    )
    const { host, root } = render({ existingCount: 5 })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + dialogStyles.dialogHint)!.textContent).toContain('5')
    })
    root.unmount()
    host.remove()
  })
  it('错误信封透传文案（search-failed 含 message 插值）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({ ok: false, error: { code: 'search-failed', message: 'boom' } }),
          }) as Response,
      ),
    )
    const { host, root } = render()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + dialogStyles.dialogError)!.textContent).toContain('检索失败')
    })
    expect(host.querySelector('.' + dialogStyles.dialogError)!.textContent!).toContain('boom')
    root.unmount()
    host.remove()
  })
})
