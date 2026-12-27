// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { GenerateDialog } from '../src/client/generate-dialog.js'
import dialogStyles from '../src/client/dialog.module.css'
import { zh } from '../src/client/locales.js'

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
const t = (k: string) => copy[k] ?? zh[k as keyof typeof zh] ?? k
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
    expect(document.body.querySelector('.' + dialogStyles.dialogLoading)).toBeTruthy()
    resolveFetch!(okResponse())
    await vi.waitFor(() => {
      expect(document.body.querySelectorAll('.' + dialogStyles.dialogItem).length).toBe(12)
    })
    expect(document.body.querySelector('.' + dialogStyles.dialogSources)!.textContent).toContain(
      '1',
    )
    expect(document.body.querySelector('a')?.getAttribute('href')).toBe('https://example.com/a')
    expect(document.body.querySelector('a')?.textContent).toBe('t')
    root.unmount()
    host.remove()
  })
  it('无可核对链接时标记为 AI 创作，不渲染伪来源或危险链接', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          ok: true,
          value: {
            ...okValue,
            sources: [
              { url: '' },
              { url: 'https://mcp-search.local' },
              { url: 'javascript:void(0)' },
              { url: 'https://name@example.org/path' },
            ],
          },
        }),
      })),
    )
    const { host, root } = render()
    await vi.waitFor(() => expect(document.body.textContent).toContain(zh['dialog.unsourced']))
    expect(document.body.querySelector('a')).toBeNull()
    root.unmount()
    host.remove()
  })
  it('只有主动点深度搜索才发出 deep 请求；无来源结果仍可使用', async () => {
    const requests: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, init) => {
        requests.push(JSON.parse(init.body))
        return {
          ok: true,
          json: async () =>
            requests.length === 1
              ? { ok: false, error: { code: 'deep-search-available', message: 'No results' } }
              : { ok: true, value: { ...okValue, sources: [] } },
        }
      }),
    )
    const { host, root } = render()
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(zh['dialog.error.deep-search-available']),
    )
    expect(requests).toEqual([{ locale: 'zh', count: 12 }])
    document.body.querySelector<HTMLButtonElement>('[data-dts-deep-search]')!.click()
    await vi.waitFor(() => expect(document.body.textContent).toContain(zh['dialog.unsourced']))
    expect(document.body.querySelector('.dts-dialogUse')).toBeTruthy()
    expect(requests[1]).toEqual({ locale: 'zh', count: 12, mode: 'deep' })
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
      expect(document.body.querySelector('.dts-dialogUse')).toBeTruthy()
    })
    ;(document.body.querySelector('.dts-dialogUse') as HTMLButtonElement).click()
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
      expect(document.body.querySelector('.dts-dialogRegenerate')).toBeTruthy()
    })
    ;(document.body.querySelector('.dts-dialogRegenerate') as HTMLButtonElement).click()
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
      expect(document.body.querySelector('.' + dialogStyles.dialogError)).toBeTruthy()
    })
    fail = false
    expect(document.body.querySelector('[data-dts-deep-search]')).toBeNull()
    ;(document.body.querySelector('.dts-dialogRetry') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(document.body.querySelectorAll('.' + dialogStyles.dialogItem).length).toBe(12)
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
      expect(document.body.querySelector('.dts-dialogCancel')).toBeTruthy()
    })
    ;(document.body.querySelector('.dts-dialogCancel') as HTMLButtonElement).click()
    expect(closed).toEqual([true])
    // 官方 Modal 的 useModalLayer 在 document 上接管 Esc；从 body 冒泡才能命中。
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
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
      expect(document.body.querySelector('.' + dialogStyles.dialogHint)!.textContent).toContain('5')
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
      expect(document.body.querySelector('.' + dialogStyles.dialogError)!.textContent).toContain(
        '检索失败',
      )
    })
    expect(document.body.querySelector('.' + dialogStyles.dialogError)!.textContent!).toContain(
      'boom',
    )
    root.unmount()
    host.remove()
  })
})
