import { describe, expect, it } from 'vitest'
import { apply } from '../src/client/index.js'

/**
 * 组合包名钉子：profile 的 `dsh.profile.bundles` 与 cordis.patch.yml 的行 id 都是它，
 * 而 `plugins.bundle.config` 是 keyed slot —— key 写错不会编译失败，只会静默不渲染。
 * 本包此前没有注册面测试（0.1.6-alpha.2 迁移时正是这类"手写结构面不受编译器保护"
 * 的坑让 dsh-desktop 静默失效过），故补上。
 */
const PKG = '@gif156359098/dsh-settings-sync'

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
      // 宿主语义（dsh-client-ui-slots）：slot 声明已存在时同步执行注入回调，
      // 返回其 disposer（本例即 register 的返回）
      inject: (slot: string, fn: () => () => void) => {
        registered.push(['inject', slot])
        return fn()
      },
      register: (opts: { name: string; key?: string; id?: string; order?: number }) => {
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
  it('注册 locale 与 plugins.bundle.config（key = 组合包名），且不再注册 settings.section', () => {
    const ctx = fakeCtx() as never
    apply(ctx)
    const entries = (ctx as unknown as { registered: unknown[] }).registered as Array<
      [string, unknown]
    >
    expect(entries.some(([kind, v]) => kind === 'locale' && v === 'settings-sync')).toBe(true)

    // 0.1.6-alpha.2：管理台落在侧栏「插件」页的组合包详情页（plugins.bundle.config），
    // slot 名与 key 都不受 TypeScript 保护（注册表收 string），故在此钉死。
    expect(entries.some(([kind, v]) => kind === 'inject' && v === 'plugins.bundle.config')).toBe(
      true,
    )
    const regs = entries
      .filter(([kind]) => kind === 'register')
      .map(([, v]) => v as { name?: string; key?: string; id?: string; order?: number })
    expect(regs).toHaveLength(1)
    expect(regs[0]?.name).toBe('plugins.bundle.config')
    expect(regs[0]?.key).toBe(PKG)
    expect(regs.some((r) => r.name === 'settings.section')).toBe(false)
  })
})
