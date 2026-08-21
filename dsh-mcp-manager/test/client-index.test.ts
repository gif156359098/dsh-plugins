import { describe, expect, it } from 'vitest'
import { apply } from '../src/client/index.js'

function fakeCtx() {
  const registered: unknown[] = []
  return {
    registered,
    locale: {
      register: (ns: string) => {
        registered.push(['locale', ns])
      },
      bind: () => (key: string) => key,
      getSnapshot: () => ({ active: 'zh-CN' }),
    },
    slots: {
      // 宿主语义（dsh-client-runtime slots.d.ts）：slot 声明已存在时同步执行注入回调，
      // 返回其 disposer（本例即 register 的返回）
      inject: (slot: string, fn: () => () => void) => {
        registered.push(['inject', slot])
        return fn()
      },
      register: (opts: { name: string; key?: string }) => {
        registered.push(['register', opts])
        return { dispose: () => {} }
      },
    },
    settingsScope: {
      bind: () => ({
        getSnapshot: () => ({ status: 'ready' as const }),
        subscribe: () => () => {},
      }),
    },
    // cordis ctx.effect 同步执行回调并返回 dispose
    effect: (fn: () => (() => void) | void) => fn() ?? (() => {}),
  }
}

describe('client apply', () => {
  it('注册 locale 与 settings.plugin.item keyed slot（key = mcp-manager）', () => {
    const ctx = fakeCtx() as never
    apply(ctx)
    const keys = (ctx as unknown as { registered: unknown[] }).registered as Array<
      [string, unknown]
    >
    expect(keys.some(([kind, v]) => kind === 'locale' && v === 'mcp-manager')).toBe(true)
    const reg = keys.find(([kind]) => kind === 'register')?.[1] as { key?: string }
    expect(reg.key).toBe('mcp-manager')
  })
})
