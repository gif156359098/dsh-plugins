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
      register: (opts: { name: string; id?: string; order?: number }) => {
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
  it('注册 locale 与 settings.section 侧边栏条目（id=mcp-manager, order=16）', () => {
    const ctx = fakeCtx() as never
    apply(ctx)
    const keys = (ctx as unknown as { registered: unknown[] }).registered as Array<
      [string, unknown]
    >
    expect(keys.some(([kind, v]) => kind === 'locale' && v === 'mcp-manager')).toBe(true)
    const reg = keys.find(([kind]) => kind === 'register')?.[1] as {
      name?: string
      id?: string
      order?: number
    }
    expect(reg.name).toBe('settings.section')
    expect(reg.id).toBe('mcp-manager')
    expect(reg.order).toBe(16)
  })
})
