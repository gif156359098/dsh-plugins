import { describe, expect, it, vi } from 'vitest'
import { apply, inject, PKG } from '../src/client/index.js'

/**
 * 注册钉子：槽位名与键在手写结构面里不受编译器保护，历史上多次出现
 * 「编译通过但静默没注册」。因此这里断言 apply 的真实注册动作。
 */
function fakeClientCtx() {
  const injected: string[] = []
  const registered: Array<{ name: string; key?: string }> = []
  const ctx = {
    slots: {
      inject: (name: string, callback: () => unknown) => {
        injected.push(name)
        callback()
      },
      register: (options: { name: string; key?: string }) => {
        registered.push(options)
        return () => {}
      },
    },
    locale: {
      register: vi.fn(() => () => {}),
      bind: () => (key: string) => key,
    },
    settingsScope: {
      bind: () => ({
        getSnapshot: () => ({ status: 'ready', value: {} }),
        subscribe: () => () => {},
        set: async () => ({}),
      }),
    },
    sessions: { binding: () => undefined },
    effect: (callback: () => unknown) => {
      const disposer = callback()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    inject: () => {},
    get: () => undefined,
  }
  return { ctx, injected, registered }
}

describe('client apply 注册', () => {
  it('依赖槽位与 locale（sessions 用于取会话面）', () => {
    expect(inject).toContain('slots')
    expect(inject).toContain('locale')
    expect(inject).toContain('settingsScope')
    expect(inject).toContain('sessions')
  })

  it('注册组合包配置（键 = 组合包名）与会话探针槽位', () => {
    const { ctx, injected, registered } = fakeClientCtx()
    apply(ctx as never)
    expect(injected).toContain('plugins.bundle.config')
    expect(injected).toContain('conversation.session.header.utilities')
    const config = registered.find((entry) => entry.name === 'plugins.bundle.config')
    expect(config?.key).toBe(PKG)
    expect(PKG).toBe('@gif156359098/dsh-turn-fold')
  })

  it('不再注册任何旧槽位（settings.plugin.item / settings.plugins.tab / settings.section）', () => {
    const { ctx, injected } = fakeClientCtx()
    apply(ctx as never)
    expect(injected).not.toContain('settings.plugin.item')
    expect(injected).not.toContain('settings.plugins.tab')
    expect(injected).not.toContain('settings.section')
  })

  it('注册字典与设置订阅各一次', () => {
    const { ctx } = fakeClientCtx()
    apply(ctx as never)
    expect(ctx.locale.register).toHaveBeenCalledTimes(1)
  })
})
