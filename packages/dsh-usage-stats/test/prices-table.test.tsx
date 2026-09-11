// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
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

  it('添加行插入通配默认行', async () => {
    const onChange = vi.fn()
    const { host, root } = renderTable(base, onChange)
    await settle()
    const add = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === 'prices.table.add',
    )!
    add.click()
    expect(onChange).toHaveBeenCalledWith([
      ...base,
      { provider: '', model: '*', days: 'daily', hours: '', hit: 0, miss: 0, out: 0 },
    ])
    root.unmount()
    host.remove()
  })
})
