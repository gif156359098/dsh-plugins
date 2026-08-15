// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { jsx } from 'react/jsx-runtime'
import { GenerateDialog } from '../src/client/generate-dialog.js'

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

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => { vi.unstubAllGlobals() })

function render(props: Partial<Parameters<typeof GenerateDialog>[0]> = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const used: string[][] = []
  const closed: boolean[] = []
  root.render(jsx(GenerateDialog, {
    locale: 'zh', t, existingCount: 0,
    onUse: (p: string[]) => { used.push(p) },
    onClose: () => { closed.push(true) },
    ...props,
  }) as never)
  return { host, root, used, closed }
}

describe('GenerateDialog', () => {
  it('挂载即 loading → 结果到达进入 preview（12 条）', async () => {
    let resolveFetch: (v: unknown) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise((r) => { resolveFetch = r })))
    const { host, root } = render()
    await settle()
    await settle()
    expect(host.querySelector('.dts-dialogLoading')).toBeTruthy()
    resolveFetch!({ ok: true, status: 200, json: async () => ({ ok: true, value: okValue }) } as Response)
    await settle()
    expect(host.querySelectorAll('.dts-dialogItem').length).toBe(12)
    expect(host.querySelector('.dts-dialogSources')!.textContent).toContain('1')
    root.unmount(); host.remove()
  })
  it('「使用」→ onUse(phrases) 且 onClose', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, value: okValue }) }) as Response))
    const { host, root, used, closed } = render()
    await settle()
    await settle()
    ;(host.querySelector('.dts-dialogUse') as HTMLButtonElement).click()
    await settle()
    expect(used).toEqual([okValue.phrases])
    expect(closed).toEqual([true])
    root.unmount(); host.remove()
  })
  it('「换一批」→ 再次请求', async () => {
    const fetches: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (url, init) => { fetches.push([url, init]); return { ok: true, status: 200, json: async () => ({ ok: true, value: okValue }) } as Response }))
    const { host, root } = render()
    await settle()
    await settle()
    ;(host.querySelector('.dts-dialogRegenerate') as HTMLButtonElement).click()
    await settle()
    expect(fetches).toHaveLength(2)
    root.unmount(); host.remove()
  })
  it('请求失败 → error 态 + 重试可恢复', async () => {
    let fail = true
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (fail) throw new Error('net down')
      return { ok: true, status: 200, json: async () => ({ ok: true, value: okValue }) } as Response
    }))
    const { host, root } = render()
    await settle()
    await settle()
    expect(host.querySelector('.dts-dialogError')).toBeTruthy()
    fail = false
    ;(host.querySelector('.dts-dialogRetry') as HTMLButtonElement).click()
    await settle()
    expect(host.querySelectorAll('.dts-dialogItem').length).toBe(12)
    root.unmount(); host.remove()
  })
  it('「取消」与 Esc → onClose，无副作用', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, value: okValue }) }) as Response))
    const { host, root, closed } = render()
    await settle()
    ;(host.querySelector('.dts-dialogCancel') as HTMLButtonElement).click()
    expect(closed).toEqual([true])
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(closed).toEqual([true, true])
    root.unmount(); host.remove()
  })
  it('existingCount > 0 → 显示替换提示', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, value: okValue }) }) as Response))
    const { host, root } = render({ existingCount: 5 })
    await settle()
    await settle()
    expect(host.querySelector('.dts-dialogHint')!.textContent).toContain('5')
    root.unmount(); host.remove()
  })
  it('错误信封透传文案（search-failed 含 message 插值）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: false, error: { code: 'search-failed', message: 'boom' } }) }) as Response))
    const { host, root } = render()
    await settle()
    await settle()
    const text = host.querySelector('.dts-dialogError')!.textContent!
    expect(text).toContain('检索失败')
    expect(text).toContain('boom')
    root.unmount(); host.remove()
  })
})
