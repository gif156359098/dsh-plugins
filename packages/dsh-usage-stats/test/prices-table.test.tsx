// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { PricesTable } from '../src/client/prices-table'
import styles from '../src/client/prices-table.module.css'
import type { PriceRule } from '../src/shared/price-rules'

const t = (k: string) => k
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const base: PriceRule[] = [
  { provider: '', model: 'm', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
]

function renderTable(rules: PriceRule[], onChange: (next: PriceRule[]) => void) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  root.render(
    <PricesTable t={t} rules={rules} onChange={onChange} providers={[]} modelOptions={[]} />,
  )
  return { host, root }
}

/** 原生 input 赋值 + input 事件（仓库既有模式，见 test/usage-card.test.tsx） */
function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('PricesTable', () => {
  it('改模型名后以新数组回调', async () => {
    const onChange = vi.fn()
    const { host, root } = renderTable(base, onChange)
    await settle()
    const cells = host.querySelectorAll('input')
    setInput(cells[1] as HTMLInputElement, 'm2')
    await settle()
    expect(onChange).toHaveBeenCalledWith([{ ...base[0], model: 'm2' }])
    root.unmount()
    host.remove()
  })

  it('非法星期标红且不回调', async () => {
    const onChange = vi.fn()
    const { host, root } = renderTable(base, onChange)
    await settle()
    const cells = host.querySelectorAll('input')
    setInput(cells[2] as HTMLInputElement, 'funday')
    await settle()
    expect(onChange).not.toHaveBeenCalled()
    expect((cells[2] as HTMLInputElement).className).toBe(styles.invalid)
    root.unmount()
    host.remove()
  })

  it('删除行回调剩余规则', async () => {
    const onChange = vi.fn()
    const { host, root } = renderTable(base, onChange)
    await settle()
    ;(host.querySelector('.' + styles.remove) as HTMLButtonElement).click()
    expect(onChange).toHaveBeenCalledWith([])
    root.unmount()
    host.remove()
  })

  it('添加行保留空模型草稿且不回调', async () => {
    const onChange = vi.fn()
    const { host, root } = renderTable(base, onChange)
    await settle()
    const add = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === 'prices.table.add',
    )!
    add.click()
    await settle()
    const cells = host.querySelectorAll('input')
    expect(onChange).not.toHaveBeenCalled()
    expect((cells[8] as HTMLInputElement).value).toBe('')
    expect((cells[8] as HTMLInputElement).className).toBe(styles.invalid)
    root.unmount()
    host.remove()
  })

  it('填完新增行的合法模型后才回调规则', async () => {
    const onChange = vi.fn()
    const { host, root } = renderTable(base, onChange)
    await settle()
    Array.from(host.querySelectorAll('button'))
      .find((b) => b.textContent === 'prices.table.add')!
      .click()
    await settle()
    setInput(host.querySelectorAll('input')[8] as HTMLInputElement, 'new-model')
    await settle()
    expect(onChange).toHaveBeenCalledWith([
      ...base,
      { provider: '', model: 'new-model', days: 'daily', hours: '', hit: 0, miss: 0, out: 0 },
    ])
    root.unmount()
    host.remove()
  })

  it('清空数字单元格标红且不回调', async () => {
    const onChange = vi.fn()
    const { host, root } = renderTable(base, onChange)
    await settle()
    const hit = host.querySelectorAll('input')[4] as HTMLInputElement
    setInput(hit, '')
    await settle()
    expect(onChange).not.toHaveBeenCalled()
    expect(hit.className).toBe(styles.invalid)
    expect(hit.type).toBe('number')
    expect(hit.min).toBe('0')
    root.unmount()
    host.remove()
  })

  it('提交 B 行时保留 A 行未提交草稿', async () => {
    const initial: PriceRule[] = [
      { provider: '', model: 'a', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
      { provider: '', model: 'b', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
    ]
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const ControlledTable = (): JSX.Element => {
      const [rules, setRules] = useState(initial)
      return (
        <PricesTable
          t={t}
          rules={rules}
          onChange={(next) => setRules(next.map((rule) => ({ ...rule })))}
          providers={[]}
          modelOptions={[]}
        />
      )
    }
    root.render(<ControlledTable />)
    await settle()
    const cells = host.querySelectorAll('input')
    setInput(cells[1] as HTMLInputElement, 'a half')
    await settle()
    setInput(cells[8] as HTMLInputElement, 'b2')
    await settle()
    expect((host.querySelectorAll('input')[1] as HTMLInputElement).value).toBe('a half')
    root.unmount()
    host.remove()
  })

  it('排序按钮按键→星期→时段重排后回传新数组', async () => {
    const onChange = vi.fn()
    const unsorted: PriceRule[] = [
      { provider: '', model: 'z', days: 'daily', hours: '', hit: 1, miss: 1, out: 1 },
      { provider: 'b', model: 'm', days: 'daily', hours: '', hit: 1, miss: 1, out: 1 },
      { provider: '', model: 'a', days: 'weekend', hours: '', hit: 1, miss: 1, out: 1 },
      { provider: '', model: 'a', days: 'daily', hours: '9-12', hit: 1, miss: 1, out: 1 },
      { provider: '', model: 'a', days: 'daily', hours: '14-18', hit: 1, miss: 1, out: 1 },
    ]
    const { host, root } = renderTable(unsorted, onChange)
    await settle()
    const sort = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === 'prices.table.sort',
    )!
    sort.click()
    // 排序语义：先 formatKey（'a' < 'b/m' < 'z'），同键再 days（'daily' < 'weekend'），
    // 同键同星期最后按 hours 字符串序（'14-18' < '9-12'）
    expect(onChange).toHaveBeenCalledWith([
      { provider: '', model: 'a', days: 'daily', hours: '14-18', hit: 1, miss: 1, out: 1 },
      { provider: '', model: 'a', days: 'daily', hours: '9-12', hit: 1, miss: 1, out: 1 },
      { provider: '', model: 'a', days: 'weekend', hours: '', hit: 1, miss: 1, out: 1 },
      { provider: 'b', model: 'm', days: 'daily', hours: '', hit: 1, miss: 1, out: 1 },
      { provider: '', model: 'z', days: 'daily', hours: '', hit: 1, miss: 1, out: 1 },
    ])
    root.unmount()
    host.remove()
  })

  it('Enter 提交单元格草稿（合法值即时提交之外，Enter 再走一次提交路径）', async () => {
    const onChange = vi.fn()
    const { host, root } = renderTable(base, onChange)
    await settle()
    const cells = host.querySelectorAll('input')
    setInput(cells[1] as HTMLInputElement, 'm2')
    await settle()
    // 第一次来自 input 的即时校验提交
    expect(onChange).toHaveBeenCalledTimes(1)
    ;(cells[1] as HTMLInputElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
    await settle()
    // 第二次来自 Enter 的 commit()：没有 onKeyDown 接线时这里是 1
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onChange).toHaveBeenLastCalledWith([{ ...base[0], model: 'm2' }])
    root.unmount()
    host.remove()
  })

  it('渲染星期候选 datalist 并接线到 days 单元格', async () => {
    const { host, root } = renderTable(base, vi.fn())
    await settle()
    const list = host.querySelector('datalist#ust-days')
    expect(list).toBeTruthy()
    const values = Array.from(list!.querySelectorAll('option')).map(
      (o) => (o as HTMLOptionElement).value,
    )
    // 候选必须是 parseDays 真正接受的写法（别名 / 区间 / 逗号列表）
    expect(values).toEqual(['daily', 'weekday', 'weekend', 'mon-wed', 'mon,wed,fri'])
    expect((host.querySelectorAll('input')[2] as HTMLInputElement).getAttribute('list')).toBe(
      'ust-days',
    )
    root.unmount()
    host.remove()
  })
})
