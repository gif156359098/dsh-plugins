import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// ctx.locale ← dsh-client-locale；ctx.settingsScope ← dsh-client-ui-settings；
// SlotMap['settings.plugin.item'] ← dsh-client-ui-settings-plugins（slot 契约由声明方包提供）。
// import type 在构建时被 esbuild 完全擦除，不会引入运行时依赖。
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { SettingsPluginItemOwnerProps } from '@deepseek-ai/dsh-client-ui-settings-plugins/client'
import { createFileSource } from './source.js'
import { WIDE_CHIP_FONT } from './chipFont.js'
import { AtFileSettingsCard } from './AtFileSettingsCard.js'
import { NS, en, zh } from './locales.js'

export const inject = ['inputTriggers', 'sessions', 'slots', 'locale', 'settingsScope']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-at-file: dictionaries');
  // bind 返回收窄的 TranslateNS<NS>（key 域为字典键并集）；卡片按宽松的
  // (key: string) => string 声明（task 5 brief），此处放宽以匹配卡片 props。
  const t = ctx.locale.bind(NS) as (key: string) => string;
  const scope = ctx.settingsScope.bind({ namespace: "at-file" });
  const inputTriggers = ctx.inputTriggers;
  const source = createFileSource({ sessions: ctx.sessions });
  ctx.effect(() => inputTriggers.registerSource(source), 'dsh-at-file: @ source');
  // 加宽官方 chip 单元格（DshChipCell 同名 @font-face 后声明者生效）：
  // 本插件 client 在 conversation 之后加载，注入的 style 位于官方之后；
  // 输入/镜像/背板三层统一用加宽字体，光标与可见文本不错位。
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {};
    const id = 'dsh-at-file:chip-font';
    if (document.getElementById(id)) return () => {};
    const tag = document.createElement('style');
    tag.id = id;
    tag.dataset.plugin = '@dsh-plugins/dsh-at-file';
    tag.textContent = `@font-face{font-family:DshChipCell;src:url(${WIDE_CHIP_FONT})format("truetype")}`;
    document.head.appendChild(tag);
    return () => { document.getElementById(id)?.remove(); };
  }, 'dsh-at-file: chip font override');
  ctx.slots.inject('settings.plugin.item', () => ctx.slots.register({
    name: 'settings.plugin.item',
    id: "dsh-at-file",
    order: 10,
    locale: NS,
    label: () => t("card.title"),
    inject: () => ({ scope, t }),
  }, AtFileSettingsCard));
}
