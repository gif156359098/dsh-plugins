import type { Context as ClientContext } from '@deepseek-ai/cordis'
// 类型级 import：拉入 SlotMap（conversation.view）等声明合并
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import { NS, en, zh } from './locales.js'
import { SubagentModelsView } from './SubagentModelsView.jsx'

export const inject = ['sessions', 'locale', 'slots']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-subagent-models: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string

  ctx.slots.inject('conversation.view', () =>
    ctx.slots.register(
      {
        name: 'conversation.view',
        id: 'subagent-models',
        order: 20,
        locale: NS,
        label: () => t('view.subagent'),
        inject: (sessionId: string) => ({ sessionId: String(sessionId), t }),
      },
      SubagentModelsView,
    ),
  )
}
