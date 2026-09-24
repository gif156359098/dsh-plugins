// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { AiRenameMenuItem } from '../src/client/AiRenameMenuItem.js'
import { apply } from '../src/client/index.js'

/**
 * 会话行菜单项的注册契约钉子。
 *
 * `sidebar.workspaces.session.menu.item` 是官方 0.1.7-alpha.1 起的正式扩展点，但注册表
 * **收 string**：槽名/order/id/locale 全都不受 TypeScript 保护，写错的表现是**静默不渲染**
 * （ctx.slots.inject 等不到声明就永不执行回调，不抛错也不报错）。故在此逐项钉死。
 */

interface RegOpts {
  name?: string
  id?: string
  order?: number
  locale?: string
  inject?: () => unknown
}

/**
 * ctx 替身。**刻意不提供 `workspaces`**：旧实现的「清空会话」靠 ctx.workspaces 批量归档，
 * 一旦该能力被加回来，apply 会在这里直接抛（读 undefined.archiveSession）而不是静默通过。
 */
function fakeCtx() {
  const registered: unknown[] = []
  const ctx = {
    registered,
    locale: {
      register: (ns: string) => {
        registered.push(['locale', ns])
      },
      bind: () => (key: string) => key,
    },
    sessions: {
      list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} },
      binding: () => undefined,
    },
    slots: {
      // 宿主语义（ui-renderer registry.inject）：声明已存在时同步执行回调，返回其 disposer。
      inject: (slot: string, fn: () => unknown) => {
        registered.push(['inject', slot])
        return fn()
      },
      register: (opts: RegOpts, component: unknown) => {
        registered.push(['register', opts, component])
        return { dispose: () => {} }
      },
    },
    // cordis ctx.effect 同步执行回调并返回 dispose
    effect: (fn: () => (() => void) | void) => fn() ?? (() => {}),
  }
  return ctx
}

function entriesOf(ctx: unknown): Array<[string, ...unknown[]]> {
  return (ctx as { registered: Array<[string, ...unknown[]]> }).registered
}

describe('client apply', () => {
  it('注册 locale 与官方会话行菜单槽（slot/id/order/locale 逐项钉死）', () => {
    const ctx = fakeCtx()
    apply(ctx as never)
    const entries = entriesOf(ctx)

    expect(entries.some(([kind, v]) => kind === 'locale' && v === 'session-tools')).toBe(true)
    expect(
      entries.some(
        ([kind, v]) => kind === 'inject' && v === 'sidebar.workspaces.session.menu.item',
      ),
    ).toBe(true)

    const regs = entries.filter(([kind]) => kind === 'register')
    expect(regs).toHaveLength(1)
    const [kind, opts, component] = regs[0] as [string, RegOpts, unknown]
    expect(kind).toBe('register')
    expect(opts.name).toBe('sidebar.workspaces.session.menu.item')
    // 包命名空间化的 id：list slot 的 cell 就是 id，不带命名空间会与官方
    // pin/rename/fork/archive 撞 cell（同 id 同 priority 注册直接抛错）。
    expect(opts.id).toBe('dsh-session-tools:ai-rename')
    // 官方自带项 order：pin 100 / rename 200 / fork 300 / archive 400。
    // 250 = 紧跟官方「重命名」之后（同属「改标题」一类交互）。
    expect(opts.order).toBe(250)
    expect(opts.locale).toBe('session-tools')
    expect(component).toBe(AiRenameMenuItem)
  })

  it('注入面同时给出会话投影源与重命名动作（菜单项据此算禁用态）', () => {
    const ctx = fakeCtx()
    apply(ctx as never)
    const opts = (entriesOf(ctx).find(([k]) => k === 'register') as [string, RegOpts, unknown])[1]
    const injected = opts.inject?.() as { hooks?: { sessions?: unknown }; rename?: unknown }
    // hooks 源必须是可订阅的 ObservableSnapshot —— 注册时冻结快照会让禁用态永不更新
    expect(injected.hooks?.sessions).toBeDefined()
    expect(typeof (injected.hooks?.sessions as { subscribe?: unknown }).subscribe).toBe('function')
    expect(typeof injected.rename).toBe('function')
  })

  it('不再依赖 ctx.workspaces，且只注册会话行菜单这一个入口', () => {
    const ctx = fakeCtx()
    // fakeCtx 不提供 ctx.workspaces：旧「清空会话」若被加回来，这里会直接抛而不是静默。
    expect(() => apply(ctx as never)).not.toThrow()
    // 官方**工作区行**菜单是写死的 items 数组、根本没有 slot —— 旧实现靠 MutationObserver
    // + 图标 path 比对往别人的菜单里插按钮，已整体删除；这条断言防它被顺手加回来。
    expect(entriesOf(ctx).filter(([k]) => k === 'register')).toHaveLength(1)
    expect(entriesOf(ctx).filter(([k]) => k === 'inject')).toEqual([
      ['inject', 'sidebar.workspaces.session.menu.item'],
    ])
  })
})
