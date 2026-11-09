/**
 * 类型钉子（任务 1.4）：0.2.2-rc.1 的 ShortcutCommand 契约仍可由本包构造。
 * 运行期只做一个最小断言，真正生效的是 tsc 对 satisfies 的检查。
 */
import type { ShortcutCommand } from '@deepseek-ai/dsh-client-shortcuts/client'
import { describe, expect, it } from 'vitest'

const command = {
  id: 'quick-phrases.open' as ShortcutCommand['id'],
  label: () => 'Open quick phrases',
  aliases: ['quick-phrases'],
  defaults: {},
  regions: ['editable'],
  modals: [],
  resolve: () => ({ status: 'pass' as const }),
} satisfies ShortcutCommand

describe('ShortcutCommand', () => {
  it('supports the fields used by the plugin', () => {
    expect(command.id).toBe('quick-phrases.open')
    expect(command.regions).toEqual(['editable'])
    expect(command.resolve()).toEqual({ status: 'pass' })
  })
})
