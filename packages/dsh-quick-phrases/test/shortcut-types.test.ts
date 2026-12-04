/**
 * 类型钉子：0.2.2-rc.5 的 ShortcutCommand 契约仍可由本包构造。
 * 运行期只做最小断言，真正生效的是 tsc 对 satisfies 的检查。
 */
import type { ShortcutCommand } from '@deepseek-ai/dsh-client-shortcuts/client'
import { describe, expect, it } from 'vitest'

const regions: ShortcutCommand['regions'] = ['page', 'editable']

const command = {
  id: 'quick-phrases.open' as ShortcutCommand['id'],
  label: () => 'Open quick phrases',
  aliases: ['quick-phrases'],
  defaults: {},
  regions,
  modals: [],
  resolve: () => ({ status: 'pass' as const }),
} satisfies ShortcutCommand

describe('ShortcutCommand', () => {
  it('supports the fields used by the plugin', () => {
    expect(command.id).toBe('quick-phrases.open')
    // 焦点不在输入框时官方 region 是 'page'：不声明它就永远等不到快捷键。
    expect(command.regions).toContain('page')
    expect(command.regions).toContain('editable')
  })
})
