// @vitest-environment jsdom
// AI 同步价格表弹窗：生成结束后必须告诉用户清单里哪些模型没检索到（已跳过），
// 否则用户只会看到一个"少了几个模型"的价格表，不知道是漏了还是本来就没有。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { SyncPriceDialog } from '../src/client/sync-dialog'
import { dictionaries } from '../src/client/locales'
import styles from '../src/client/sync-dialog.module.css'

const { syncPricesApiMock } = vi.hoisted(() => ({ syncPricesApiMock: vi.fn() }))
vi.mock('../src/client/sync-api', () => ({
  syncPricesApi: syncPricesApiMock,
  syncErrorKey: (code: string) => 'sync.error.' + code,
}))

const { zh: dict, en: enDict } = dictionaries()
// 组件传相对键（'sync.*'）；带 usage-stats. 前缀的键也容错，避免测试比实现更脆。
const t = (key: string): string => dict[key] ?? dict[key.replace(/^usage-stats\./, '')] ?? key

const prices = [
  { provider: '', model: 'deepseek-flash', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
]
const sources = [{ url: 'https://example.com/a', title: 'A' }]

function mockResult(value: Record<string, unknown>): void {
  syncPricesApiMock.mockResolvedValue({ ok: true, value } as never)
}

async function renderDialog(): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  createRoot(host).render(<SyncPriceDialog t={t} onUse={() => {}} onClose={() => {}} />)
  for (let i = 0; i < 100; i++) {
    if (host.querySelector('textarea') !== null) break
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return host
}

describe('SyncPriceDialog skipped-model notice', () => {
  beforeEach(() => {
    syncPricesApiMock.mockReset()
    document.body.innerHTML = ''
  })

  it('列出未检索到价格的模型并给出覆盖率', async () => {
    mockResult({
      prices,
      sources,
      requested: ['deepseek-flash', 'qwen-max', 'gpt-5.6-terra'],
      skipped: ['qwen-max', 'gpt-5.6-terra'],
    })
    const host = await renderDialog()
    const notice = host.querySelector('.' + styles.dialogSkipped)
    expect(notice).not.toBeNull()
    const text = host.textContent ?? ''
    expect(text).toContain('已生成 1/3 个模型的价格')
    expect(text).toContain('qwen-max')
    expect(text).toContain('gpt-5.6-terra')
  })

  it('清单全部覆盖时给出确认（无跳过措辞）', async () => {
    mockResult({
      prices,
      sources,
      requested: ['deepseek-flash'],
      skipped: [],
    })
    const host = await renderDialog()
    const notice = host.querySelector('.' + styles.dialogSkipped)
    expect(notice).not.toBeNull()
    const text = host.textContent ?? ''
    expect(text).toContain('已生成 1 个模型的价格')
    expect(text).toContain('清单全部覆盖')
    expect(text).not.toContain('跳过')
  })

  it('空清单（未指定模型，扫主流组合）时不显示覆盖率行', async () => {
    mockResult({ prices, sources, requested: [], skipped: [] })
    const host = await renderDialog()
    expect(host.querySelector('.' + styles.dialogSkipped)).toBeNull()
  })

  it('旧版 host 响应（无 requested/skipped 字段）时不显示，也不崩', async () => {
    mockResult({ prices, sources })
    const host = await renderDialog()
    expect(host.querySelector('textarea')).not.toBeNull()
    expect(host.querySelector('.' + styles.dialogSkipped)).toBeNull()
  })
})

// AI 同步生成的价格一律是跨供应商通用价（provider 为空），预览区必须讲清楚这一点，
// 否则用户会以为生成的是"某代理专属价"，遇到代理加价时不知道去哪里限定。
describe('SyncPriceDialog generic price hint', () => {
  beforeEach(() => {
    syncPricesApiMock.mockReset()
    document.body.innerHTML = ''
  })

  it('预览区多一行通用价提示，并指明按供应商限定的入口', async () => {
    mockResult({ prices, sources })
    const host = await renderDialog()
    const hint = dict['sync.genericPriceHint'] ?? ''
    // 文案键必须成对落地：zh 有值（否则界面回落成裸键），en 同步存在
    expect(hint).not.toBe('')
    expect(enDict['sync.genericPriceHint'] ?? '').not.toBe('')
    expect(host.textContent ?? '').toContain(hint)
    // 用既有提示行样式承载（不新造样式），且不得回落成裸键
    const hints = Array.from(host.querySelectorAll('.' + styles.dialogHint)).map(
      (el) => el.textContent ?? '',
    )
    expect(hints).toContain(hint)
    expect(host.textContent ?? '').not.toContain('sync.genericPriceHint')
  })
})
