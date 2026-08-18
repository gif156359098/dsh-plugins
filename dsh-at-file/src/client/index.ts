import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// ctx.locale ← dsh-client-locale；ctx.settingsScope ← dsh-client-ui-settings；
// SlotMap['settings.plugin.item'] ← dsh-client-ui-settings-plugins（slot 契约由声明方包提供）。
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { SettingsPluginItemOwnerProps } from '@deepseek-ai/dsh-client-ui-settings-plugins/client'
import { configFromScope, createFileSource } from './source.js'
import { WIDE_CHIP_FONT } from './chipFont.js'
import { AtFileSettingsCard } from './AtFileSettingsCard.js'
import { NS, en, zh } from './locales.js'

export const inject = ['inputTriggers', 'sessions', 'slots', 'locale', 'settingsScope']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-at-file: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.settingsScope.bind({ namespace: 'at-file' })
  const inputTriggers = ctx.inputTriggers
  const source = createFileSource({ sessions: ctx.sessions, getConfig: () => configFromScope(scope) })
  ctx.effect(() => inputTriggers.registerSource(source), 'dsh-at-file: @ source')
  // 加宽官方 chip 单元格（DshChipCell 同名 @font-face 后声明者生效）：
  // 本插件 client 在 conversation 之后加载，注入的 style 位于官方之后；
  // 输入/镜像/背板三层统一用加宽字体，光标与可见文本不错位。
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const id = 'dsh-at-file:chip-font'
    if (document.getElementById(id)) return () => {}
    const tag = document.createElement('style')
    tag.id = id
    tag.dataset.plugin = '@gif156359098/dsh-at-file'
    tag.textContent = `@font-face{font-family:DshChipCell;src:url(${WIDE_CHIP_FONT})format("truetype")}`
    document.head.appendChild(tag)
    return () => { document.getElementById(id)?.remove() }
  }, 'dsh-at-file: chip font override')
  ctx.slots.inject('settings.plugin.item', () => ctx.slots.register({
    name: 'settings.plugin.item',
    // rc.7 契约：keyed slot 以 settings namespace 为 key（owner 按 entryKey 派发）；
    // keyed 无 order/label（list 专属），t 由 locale seat 提供
    key: 'at-file',
    locale: NS,
    inject: () => ({ scope, t }),
  }, AtFileSettingsCard))
}
