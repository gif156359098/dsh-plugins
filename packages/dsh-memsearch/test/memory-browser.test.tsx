// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { MemoryBrowser } from '../src/client/MemoryBrowser.js'
import type { MemsearchApi } from '../src/client/api.js'
import styles from '../src/client/memory-browser.module.css'

const t = (k: string) => k

function mockApi(): MemsearchApi {
  return {
    listDir: vi.fn(async (_sid: string, path: string) => {
      if (path === '')
        return { path: '', rel: '', dirs: ['docs'], files: ['notes.md', 'data.json'] }
      if (path === 'docs') return { path: '', rel: 'docs', dirs: [], files: ['guide.md'] }
      return { path: '', rel: path, dirs: [], files: [] }
    }),
    readFile: vi.fn(async (_sid: string, path: string) => {
      if (path === 'notes.md') return { content: '# Notes', ext: 'md' }
      if (path === 'docs/guide.md') return { content: 'Guide', ext: 'md' }
      return { content: '{}', ext: 'json' }
    }),
  } as unknown as MemsearchApi
}

function render() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const api = mockApi()
  flushSync(() => {
    root.render(<MemoryBrowser api={api} sessionId="s1" t={t} />)
  })
  return { host, root, api }
}

function tree(host: HTMLElement): HTMLElement {
  return host.querySelector('[role="tree"]') as HTMLElement
}

function rows(host: HTMLElement): HTMLElement[] {
  return Array.from(host.querySelectorAll('[role="treeitem"]')) as HTMLElement[]
}

/** 点击根目录行展开（等待 listing 到达后子项渲染）。 */
async function expandRoot(host: HTMLElement): Promise<void> {
  rows(host)[0]?.click()
  await vi.waitFor(() => {
    expect(rows(host).length).toBeGreaterThan(1)
  })
}

describe('MemoryBrowser 树', () => {
  it('初始：根目录行可见，roving tabindex 落在根行，aria 语义齐全', async () => {
    const { host, root } = render()
    await vi.waitFor(() => {
      expect(rows(host).length).toBe(1)
    })
    const rootRow = rows(host)[0]
    expect(rootRow.textContent).toBe('.memsearch/')
    expect(rootRow.getAttribute('role')).toBe('treeitem')
    expect(rootRow.getAttribute('aria-level')).toBe('1')
    expect(rootRow.getAttribute('aria-expanded')).toBe('false')
    expect(rootRow.tabIndex).toBe(0) // 唯一 tab stop
    expect(tree(host).getAttribute('aria-label')).toBe('browser.tree')
    root.unmount()
    host.remove()
  })

  it('展开根目录：aria-expanded 翻转，子文件行出现且不可 Tab（roving）', async () => {
    const { host, root } = render()
    await expandRoot(host)
    const rootRow = rows(host)[0]
    expect(rootRow.getAttribute('aria-expanded')).toBe('true')
    // 子项：目录 docs + 文件 notes.md / data.json（不可预览的 .json 也渲染）
    const names = rows(host).map((r) => r.textContent)
    expect(names).toContain('docs')
    expect(names).toContain('notes.md')
    expect(names).toContain('data.json')
    // roving tabindex：仅根行可 Tab，其余 -1
    const tabbable = rows(host).filter((r) => r.tabIndex === 0)
    expect(tabbable).toHaveLength(1)
    expect(tabbable[0].textContent).toBe('.memsearch/')
    // 文件行 aria-selected 初始 false
    const fileRow = rows(host).find((r) => r.textContent === 'notes.md') as HTMLElement
    expect(fileRow.getAttribute('aria-selected')).toBe('false')
    root.unmount()
    host.remove()
  })

  it('键盘 ↓ 移动焦点（roving tabindex 跟随）', async () => {
    const { host, root } = render()
    await expandRoot(host)
    const rootRow = rows(host)[0]
    rootRow.focus()
    tree(host).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    await vi.waitFor(() => {
      const active = rows(host).filter((r) => r.tabIndex === 0)
      expect(active).toHaveLength(1)
      expect(active[0].textContent).toBe('docs') // 下一行
      expect(document.activeElement).toBe(active[0]) // 焦点跟随
    })
    root.unmount()
    host.remove()
  })

  it('Enter 打开文件：选中态 + 预览渲染（markdown）', async () => {
    const { host, root } = render()
    await expandRoot(host)
    const fileRow = rows(host).find((r) => r.textContent === 'notes.md') as HTMLElement
    fileRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await vi.waitFor(() => {
      expect(fileRow.getAttribute('aria-selected')).toBe('true')
      expect(host.querySelector('.' + styles.md)?.textContent).toContain('Notes')
    })
    root.unmount()
    host.remove()
  })
})
