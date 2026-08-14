// src/client/index.ts
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
// 类型级 import：把 dsh-client-ui-conversation 对 SlotMap 的 declare module 合并
// （'conversation.input.left' 槽位契约由声明方包提供）拉进本包程序；
// import type 在构建时被 esbuild 完全擦除，不引入运行时依赖。
import type { ConversationSlotProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { NS, en, zh } from './locales.js'
import { NavStore } from './navStore.js'
import { HistoryBadge } from './HistoryBadge.js'

export const inject = ['sessions', 'conversation', 'inputTriggers', 'locale', 'slots']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-input-history: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const nav = new NavStore()

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'dsh-input-history',
    order: 10,
    locale: NS,
    inject: () => ({ nav, t }),
  }, HistoryBadge))

  /* Task 5：会话跟踪 + keydown 接线 */
}
