// 首次弹窗状态机纯逻辑单测（brief Step 4）：promptedOnce=false 展示；
// onDone 任一路径（含创建失败）都置位 promptedOnce；成功才关闭弹窗。
import { describe, it, expect } from 'vitest'
import { createPrompt, type PromptView } from '../src/client/prompt'

describe('createPrompt', () => {
  it('promptedOnce=false 时展示；onDone 后置位并关闭', async () => {
    let prompted = false
    let rendered: PromptView | null = null
    const p = createPrompt({
      promptedOnce: () => prompted,
      setPromptedOnce: async (v) => {
        prompted = v
        return true
      },
      createShortcut: async () => ({ ok: true }),
      render: (v) => {
        rendered = v
      },
    })
    p.maybeShow()
    expect(rendered).not.toBeNull()
    rendered!.onDone({ ok: true })
    expect(prompted).toBe(true)
    p.maybeShow()
    expect(rendered).toBeNull()
  })

  it('promptedOnce=true 时不展示', () => {
    let rendered: unknown = 'sentinel'
    const p = createPrompt({
      promptedOnce: () => true,
      setPromptedOnce: async () => true,
      createShortcut: async () => ({ ok: true }),
      render: (v) => {
        rendered = v
      },
    })
    p.maybeShow()
    expect(rendered).toBe('sentinel')
  })

  it('创建失败：仍置位 promptedOnce，弹窗保留（可改选暂不/不再询问关闭）', async () => {
    let prompted = false
    let rendered: PromptView | null = null
    const p = createPrompt({
      promptedOnce: () => prompted,
      setPromptedOnce: async (v) => {
        prompted = v
        return true
      },
      createShortcut: async () => ({ ok: false, error: 'boom' }),
      render: (v) => {
        rendered = v
      },
    })
    p.maybeShow()
    const view = rendered!
    view.onDone({ ok: false, error: 'boom' })
    expect(prompted).toBe(true)
    // 失败后弹窗保留：同一视图仍可再次调用 onDone（改选 [暂不] → ok:true → 关闭）
    expect(rendered).not.toBeNull()
    rendered!.onDone({ ok: true })
    expect(rendered).toBeNull()
  })

  it('已打开时不重复渲染（重入保护）', () => {
    let renders = 0
    const p = createPrompt({
      promptedOnce: () => false,
      setPromptedOnce: async () => true,
      createShortcut: async () => ({ ok: true }),
      render: () => {
        renders += 1
      },
    })
    p.maybeShow()
    p.maybeShow()
    expect(renders).toBe(1)
  })
})
