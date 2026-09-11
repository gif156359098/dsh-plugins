// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import {
  createCardModel,
  type ConfigBackend,
  type UsageStatsConfigLike,
} from '../src/client/card-model'
import { createPrefsStore } from '../src/client/prefs-store'
import { dictionaries, NS } from '../src/client/locales'
import { UsageCard } from '../src/client/usage-card'
import styles from '../src/client/usage-card.module.css'
import tableStyles from '../src/client/prices-table.module.css'

const t = (k: string) => k

/** 真实 zh 文案（与 index.ts 的 locale-bound t 同语义：去 NS 前缀后查表）：
 *  只有它能断言「{line}/{text} 占位符代入后」的可见文案。 */
const zh = dictionaries().zh
const tZh = (k: string): string => zh[k.startsWith(NS + '.') ? k.slice(NS.length + 1) : k] ?? k

/** prefs 桩：卡片新增的 prefs prop（get/set 后端同 backend 桩的简化版）。 */
const stubPrefs = () => createPrefsStore({ get: async () => ({}), set: async () => true })

/** 原生 input/textarea 赋值 + input 事件（仓库既有模式，见 prices-table.test.tsx）。 */
function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
  Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

/** 按可见文案点击价格表标题行里的视图切换按钮。 */
function clickView(host: HTMLElement, label: string): void {
  const item = Array.from(host.querySelectorAll('.' + styles.segItem)).find(
    (b) => b.textContent === label,
  )
  expect(item, '未渲染视图切换按钮：' + label).toBeTruthy()
  ;(item as HTMLButtonElement).click()
}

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
        prices: [],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
    )
    root.render(<UsageCard t={t} model={model} prefs={stubPrefs()} />)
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
      prices: [],
      retentionDays: 0,
      refreshSeconds: 15,
    })
    const model = createCardModel(b)
    root.render(<UsageCard t={t} model={model} prefs={stubPrefs()} />)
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
      prices: [],
      retentionDays: 0,
      refreshSeconds: 15,
    })
    const model = createCardModel(b)
    root.render(<UsageCard t={t} model={model} prefs={stubPrefs()} />)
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
  it('文本非法时切表格被拒绝并提示行号', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(
      backend({
        enabled: true,
        prices: [{ provider: '', model: 'm1', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
    )
    root.render(<UsageCard t={tZh} model={model} prefs={stubPrefs()} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    // 行编辑里写坏第二行（1-based 行号 2）
    setValue(host.querySelector('textarea') as HTMLTextAreaElement, 'm1 daily 1 2 3\nbad line')
    await settle()
    clickView(host, '表格')
    await settle()
    // 仍停留在行编辑视图：文本域在、表格不在
    expect(host.querySelector('textarea')).toBeTruthy()
    expect(host.querySelector('.' + tableStyles.table)).toBeNull()
    // 拒绝提示带出错行号与该行原文（zh 文案占位符代入）
    expect(host.textContent).toContain('第 2 行无法解析：bad line')
    root.unmount()
    host.remove()
  })
  it('文本合法时切表格渲染表格', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(
      backend({
        enabled: true,
        prices: [{ provider: '', model: 'm1', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
    )
    root.render(<UsageCard t={tZh} model={model} prefs={stubPrefs()} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    clickView(host, '表格')
    await vi.waitFor(() => {
      expect(host.querySelector('.' + tableStyles.table)).toBeTruthy()
    })
    // 表格取代文本域，规则按单元格渲染（第 2 格 = 模型键）
    expect(host.querySelector('textarea')).toBeNull()
    expect(host.textContent).toContain('+ 添加规则')
    const cells = host.querySelectorAll<HTMLInputElement>('.' + tableStyles.cell)
    expect(cells.length).toBe(7)
    expect(cells[1].value).toBe('m1')
    root.unmount()
    host.remove()
  })
  it('表格内输入时草稿不因渲染被重置（真实文本变化提交仍保留他行非法草稿）', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(
      backend({
        enabled: true,
        prices: [
          { provider: '', model: 'm1', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
          { provider: '', model: 'm2', days: 'daily', hours: '', hit: 4, miss: 5, out: 6 },
        ],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
    )
    root.render(<UsageCard t={tZh} model={model} prefs={stubPrefs()} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    clickView(host, '表格')
    await vi.waitFor(() => {
      expect(host.querySelector('.' + tableStyles.table)).toBeTruthy()
    })
    const cells = host.querySelectorAll<HTMLInputElement>('.' + tableStyles.cell)
    const hit = cells[4]
    // number input 不能保留 '1.' 这类中间态；清空值制造 A2 规定的非法本地草稿。
    setValue(hit, '')
    await settle()
    // 提交另一行的合法模型变化，触发真正的 pricesText 变化。
    setValue(cells[8], 'm2-updated')
    await settle()
    await settle()
    // 若规则对象变化时无条件同步 RowEditor，A 行清空草稿会被重置为 1。
    expect(hit.value).toBe('')
    root.unmount()
    host.remove()
  })
  it('表格内改价后切回行编辑，文本同步更新', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(
      backend({
        enabled: true,
        prices: [{ provider: '', model: 'm1', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
    )
    root.render(<UsageCard t={tZh} model={model} prefs={stubPrefs()} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    clickView(host, '表格')
    await vi.waitFor(() => {
      expect(host.querySelector('.' + tableStyles.table)).toBeTruthy()
    })
    // 命中价 1 → 5：表格回写走 serializePriceLines 进同一份 pricesText
    setValue(host.querySelectorAll<HTMLInputElement>('.' + tableStyles.cell)[4], '5')
    await vi.waitFor(() => {
      expect(model.getSnapshot().pricesText).toBe('m1 daily 5 2 3')
    })
    // 切回行编辑：文本域显示表格改后的同一份文本
    clickView(host, '行编辑')
    await vi.waitFor(() => {
      expect((host.querySelector('textarea') as HTMLTextAreaElement).value).toBe('m1 daily 5 2 3')
    })
    expect(host.querySelector('.' + tableStyles.table)).toBeNull()
    root.unmount()
    host.remove()
  })
  it('试算显示命中层级与规则键', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(
      backend({
        enabled: true,
        prices: [
          {
            provider: '',
            model: 'deepseek-v4-flash',
            days: 'weekday',
            hours: '9-12',
            hit: 0.05,
            miss: 2,
            out: 3,
          },
          {
            provider: '',
            model: 'deepseek-v4-flash',
            days: 'daily',
            hours: '',
            hit: 0.01,
            miss: 5,
            out: 7,
          },
        ],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
    )
    root.render(<UsageCard t={tZh} model={model} prefs={stubPrefs()} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    clickView(host, '表格')
    await vi.waitFor(() => {
      expect(host.querySelector('.' + tableStyles.table)).toBeTruthy()
    })
    // 试算区默认收起：点表格模式工具栏的「试算」才展开
    expect(host.querySelector('.' + styles.calc)).toBeNull()
    const calcButton = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '试算',
    )
    expect(calcButton, '未渲染试算按钮').toBeTruthy()
    ;(calcButton as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.calc)).toBeTruthy()
    })
    // 输入顺序与 PriceCalc 的 JSX 一致：供应商、模型、时刻
    const inputs = host.querySelectorAll<HTMLInputElement>('.' + styles.calc + ' input')
    expect(inputs.length).toBe(3)
    expect(inputs[2].type).toBe('datetime-local')
    // 周一 10:00 命中 weekday 9-12 峰值规则
    setValue(inputs[0], 'uino')
    setValue(inputs[1], 'deepseek-v4-flash')
    setValue(inputs[2], '2026-09-14T10:00')
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.calcResult)?.textContent).toContain('跨供应商')
    })
    const result = host.querySelector('.' + styles.calcResult) as HTMLElement
    expect(result.textContent).toContain('deepseek-v4-flash')
    expect(result.textContent).toContain('0.05 / 2 / 3 ¥/M')
    expect(result.textContent).toContain('参考金额（1M 未命中输入 + 1M 输出）: 5 ¥')
    // 改到闲时规则后，命中价格和参考金额随时段变化
    setValue(inputs[2], '2026-09-14T13:00')
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.calcResult)?.textContent).toContain('0.01 / 5 / 7 ¥/M')
    })
    // 试算纯只读：不改 pricesText、不产生未保存修改
    expect(model.getSnapshot().pricesText).toBe(
      'deepseek-v4-flash weekday 9-12 0.05 2 3\ndeepseek-v4-flash daily 0.01 5 7',
    )
    expect(model.getSnapshot().dirty).toBe(false)
    // 无命中 → 提示按 0 计费
    setValue(inputs[1], 'no-such-model')
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.calcResult)?.textContent).toBe(
        '无匹配规则（按 0 计费）',
      )
    })
    // 再点一次收起试算区
    ;(calcButton as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.calc)).toBeNull()
    })
    root.unmount()
    host.remove()
  })
  it('账本摘要中的模型出现在价格候选中', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(
      backend({ enabled: true, prices: [], retentionDays: 0, refreshSeconds: 15 }),
    )
    const usage = vi.fn(async () => ({
      ok: true as const,
      value: {
        totals: {
          requests: 0,
          inputHit: 0,
          inputMiss: 0,
          output: 0,
          tokens: 0,
          costPeak: 0,
          costOff: 0,
          cost: 0,
          models: 1,
          providers: 1,
        },
        byModel: [
          {
            provider: 'ledger-provider',
            model: 'ledger-model',
            requests: 0,
            inputHit: 0,
            inputMiss: 0,
            output: 0,
            tokens: 0,
            costPeak: 0,
            costOff: 0,
            cost: 0,
          },
        ],
        daily: [],
        hourly: [],
        meta: { enabled: true, unPricedModels: [], corruptedCount: 0, since: null },
      },
    }))
    const prefs = stubPrefs()
    root.render(<UsageCard t={tZh} model={model} prefs={prefs} usage={usage} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    clickView(host, '表格')
    await vi.waitFor(() => {
      expect(
        host.querySelector('datalist#ust-providers option[value="ledger-provider"]'),
      ).toBeTruthy()
      expect(host.querySelector('datalist#ust-models option[value="ledger-model"]')).toBeTruthy()
    })
    expect(usage).toHaveBeenCalledWith({ range: 'all' })
    root.unmount()
    host.remove()
  })
  it('从用量补全把未定价组合插入为零价行并跳过重复', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(
      backend({
        enabled: true,
        prices: [{ provider: '', model: 'mm', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
    )
    const usage = vi.fn(async () => ({
      ok: true as const,
      value: {
        totals: {
          requests: 0,
          inputHit: 0,
          inputMiss: 0,
          output: 0,
          tokens: 0,
          costPeak: 0,
          costOff: 0,
          cost: 0,
          models: 0,
          providers: 0,
        },
        byModel: [],
        daily: [],
        hourly: [],
        meta: {
          enabled: true,
          unPricedModels: ['uino/new-model', 'mm'],
          corruptedCount: 0,
          since: null,
        },
      },
    }))
    root.render(<UsageCard t={tZh} model={model} prefs={stubPrefs()} usage={usage} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    clickView(host, '表格')
    await vi.waitFor(() => {
      expect(host.querySelector('.' + tableStyles.table)).toBeTruthy()
    })
    const backfillButton = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '从用量补全',
    )
    expect(backfillButton, '未渲染从用量补全按钮').toBeTruthy()
    ;(backfillButton as HTMLButtonElement).click()
    // 补全只走既有回写通道（applyRules → serializePriceLines → pricesText）：
    // 原规则原样保留、复合键（provider/model）插到末尾且三价全 0
    await vi.waitFor(() => {
      expect(model.getSnapshot().pricesText).toBe('mm daily 1 2 3\nuino/new-model daily 0 0 0')
    })
    expect(usage).toHaveBeenCalledWith({ range: 'all' })
    // 裸模型名 'mm' 已在价格表中（跨供应商兜底键）→ 计为跳过；提示代入两个计数
    expect(host.textContent).toContain('已补全 1 条，跳过 1 条')
    // 幂等：再点一次时两个键都已在价格表中 → 全部跳过、added 为空 → 不调用 applyRules（文本不变）
    ;(backfillButton as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.textContent).toContain('已补全 0 条，跳过 2 条')
    })
    expect(model.getSnapshot().pricesText).toBe('mm daily 1 2 3\nuino/new-model daily 0 0 0')
    root.unmount()
    host.remove()
  })

  it('从用量补全返回后保留取数期间的表格编辑', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(
      backend({
        enabled: true,
        prices: [{ provider: '', model: 'mm', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
    )
    const summary = {
      totals: {
        requests: 0,
        inputHit: 0,
        inputMiss: 0,
        output: 0,
        tokens: 0,
        costPeak: 0,
        costOff: 0,
        cost: 0,
        models: 0,
        providers: 0,
      },
      byModel: [],
      daily: [],
      hourly: [],
      meta: { enabled: true, unPricedModels: ['uino/new-model'], corruptedCount: 0, since: null },
    }
    let resolveBackfill: (result: { ok: true; value: typeof summary }) => void = () => {}
    let calls = 0
    const usage = vi.fn(() => {
      calls += 1
      if (calls === 1) return Promise.resolve({ ok: true as const, value: summary })
      return new Promise<{ ok: true; value: typeof summary }>((resolve) => {
        resolveBackfill = resolve
      })
    })
    root.render(<UsageCard t={tZh} model={model} prefs={stubPrefs()} usage={usage} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    clickView(host, '表格')
    await vi.waitFor(() => expect(host.querySelector('.' + tableStyles.table)).toBeTruthy())
    const backfillButton = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '从用量补全',
    )
    expect(backfillButton).toBeTruthy()
    ;(backfillButton as HTMLButtonElement).click()
    await vi.waitFor(() => expect((backfillButton as HTMLButtonElement).disabled).toBe(true))
    const hitCell = host.querySelectorAll<HTMLInputElement>('.' + tableStyles.cell)[4]
    setValue(hitCell, '9')
    await vi.waitFor(() => expect(model.getSnapshot().pricesText).toBe('mm daily 9 2 3'))
    resolveBackfill({ ok: true, value: summary })
    await vi.waitFor(() => {
      expect(model.getSnapshot().pricesText).toBe('mm daily 9 2 3\nuino/new-model daily 0 0 0')
    })
    root.unmount()
    host.remove()
  })

  it('从用量补全取数失败时提示且不改价格表', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(
      backend({
        enabled: true,
        prices: [{ provider: '', model: 'mm', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
    )
    const usage = vi.fn(async () => ({
      ok: false as const,
      error: { code: 'transport', message: 'boom' },
    }))
    root.render(<UsageCard t={tZh} model={model} prefs={stubPrefs()} usage={usage} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    clickView(host, '表格')
    await vi.waitFor(() => {
      expect(host.querySelector('.' + tableStyles.table)).toBeTruthy()
    })
    const backfillButton = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '从用量补全',
    )
    ;(backfillButton as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.textContent).toContain('未定价列表获取失败')
    })
    // 失败路径不写价格表、不产生未保存修改
    expect(model.getSnapshot().pricesText).toBe('mm daily 1 2 3')
    expect(model.getSnapshot().dirty).toBe(false)
    root.unmount()
    host.remove()
  })
  it('从用量补全取数抛异常时按钮恢复可用且不改价格表', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(
      backend({
        enabled: true,
        prices: [{ provider: '', model: 'mm', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
    )
    // 「挂起的 Promise + 手动 reject」控制时序：先确认进入 busy 态，再断言异常后归位
    // （直接 reject 的异步桩不行：waitFor 的首次轮询早于 React flush，disabled===false 会假通过）
    let rejectUsage: (err: Error) => void = () => {}
    const usage = vi.fn(
      () =>
        new Promise<never>((_resolve, reject) => {
          rejectUsage = reject
        }),
    )
    root.render(<UsageCard t={tZh} model={model} prefs={stubPrefs()} usage={usage} />)
    await settle()
    ;(host.querySelector('.' + styles.cardHead) as HTMLButtonElement).click()
    await settle()
    clickView(host, '表格')
    await vi.waitFor(() => {
      expect(host.querySelector('.' + tableStyles.table)).toBeTruthy()
    })
    const backfillButton = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '从用量补全',
    )
    ;(backfillButton as HTMLButtonElement).click()
    // 取数未返回 → 按钮确实处于 busy（disabled）态（同时证明 click 真的进了 backfill）
    await vi.waitFor(() => {
      expect((backfillButton as HTMLButtonElement).disabled).toBe(true)
    })
    // 取数 reject（而非 { ok: false }）：注入桩、未来重构或 summary 契约变化都可能走这条路
    rejectUsage(new Error('boom'))
    // 异常安全：busy 必须归位 —— 不存在「按钮永久 disabled」的卡死路径
    await vi.waitFor(() => {
      expect((backfillButton as HTMLButtonElement).disabled).toBe(false)
    })
    // 与 !ok 同款提示（复用同一文案键，不新增键）
    expect(host.textContent).toContain('未定价列表获取失败')
    expect(model.getSnapshot().pricesText).toBe('mm daily 1 2 3')
    expect(model.getSnapshot().dirty).toBe(false)
    root.unmount()
    host.remove()
  })
})
