import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// 删除会使 ctx.locale/ctx.settingsScope/插槽键类型检查失败（实测 TS2339/TS2345）。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：0.1.2-alpha.2 起 ctx.slots 声明由 dsh-client-ui-renderer/client 提供（替代原 dsh-client-runtime）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 同上：ctx.sessions 声明由 dsh-api-session-controller/client 提供
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.settingsScope
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 SlotMap['settings.plugin.item']
import type { SettingsPluginItemOwnerProps } from '@deepseek-ai/dsh-client-ui-settings-plugins/client'
import { FoldCard } from './FoldCard.js'
import { FoldController } from './fold-controller.js'
import { createFoldDom } from './fold-dom.js'
import { FoldEngine } from './fold-engine.js'
import { createExpandedStore, type ExpandedStore, type StorageLike } from './persistence.js'
import { parseFoldSettings, type FoldSettings } from './settings.js'
import { NS, en, zh } from './locales.js'

export const inject = ['slots', 'locale', 'settingsScope', 'sessions']

export interface FoldWiringDeps {
  root: Document
  storage: StorageLike
  settingsScope: SettingsScope<unknown>
  t: (key: string, params?: Record<string, unknown>) => string
  sessionId(): string | undefined
  /** Subscribe to session-list changes (会话切换信号，用于主动重置回合引擎)。 */
  subscribeSessions(listener: () => void): () => void
  /** 批量处理调度器（生产默认 rAF；测试注入 microtask 保证确定性）。 */
  scheduleFlush?: (flush: () => void) => void
}

export interface FoldWiring {
  start(): void
  dispose(): void
}

/**
 * Assemble the fold engine, controller, settings subscription and persistence
 * (testable without cordis). `apply` is a thin wiring shell over this.
 */
export function createFoldWiring(deps: FoldWiringDeps): FoldWiring {
  let settings: FoldSettings = parseFoldSettings(deps.settingsScope.getSnapshot().value)
  let enabled = settings.enabled

  const store: ExpandedStore = createExpandedStore(deps.storage, 'dsh-turn-fold:expanded')
  const dom = createFoldDom(deps.root, {
    t: deps.t,
    makeLabel: (turn: number, expanded: boolean) =>
      deps.t(expanded ? 'fold.collapseAria' : 'fold.expandAria', { turn }),
  })
  const engine = new FoldEngine(dom, {
    autoFold: () => settings.autoFold,
    isRememberedExpanded: (turn) => store.load(deps.sessionId()).has(turn),
  })
  const controller = new FoldController({
    root: deps.root,
    dom,
    engine,
    isEnabled: () => settings.enabled,
    rememberExpanded: (turn, expanded) => store.remember(deps.sessionId(), turn, expanded),
    scheduleFlush: deps.scheduleFlush,
  })

  const refreshSettings = (): void => {
    const next = parseFoldSettings(deps.settingsScope.getSnapshot().value)
    // 总开关关闭：立即全部展开、移除折叠条，恢复官方原样。
    if (enabled && !next.enabled) engine.expandAll(dom.scan())
    settings = next
    enabled = next.enabled
  }
  const unsubscribeSettings = deps.settingsScope.subscribe(refreshSettings)
  // 会话切换（list 快照变更）主动重置引擎：不依赖"空流"可观测时序，
  // 覆盖渲染器原子"清空+载入新会话"的 commit。
  const unsubscribeSessions = deps.subscribeSessions(() => controller.resetTurns())

  let started = false
  return {
    start() {
      if (started) return
      started = true
      controller.start()
    },
    dispose() {
      started = false
      unsubscribeSettings()
      unsubscribeSessions()
      controller.dispose()
    },
  }
}

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-turn-fold: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.settingsScope.bind({ namespace: NS })

  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const wiring = createFoldWiring({
      root: document,
      storage: window.localStorage,
      settingsScope: scope,
      t,
      sessionId: () => ctx.sessions.list.getSnapshot().current,
      subscribeSessions: (listener) => ctx.sessions.list.subscribe(listener),
    })
    wiring.start()
    return () => wiring.dispose()
  }, 'dsh-turn-fold: fold wiring')

  ctx.slots.inject('settings.plugin.item', () =>
    ctx.slots.register(
      {
        name: 'settings.plugin.item',
        // rc.7 契约：settings.plugin.item 从 list 改为 keyed slot，注册键必须是
        // 本插件在 Host 端注册的 settings namespace（owner 按 entryKey 派发卡片）；
        // keyed 无 id/order/label（list 专属），卡片文案由 locale seat 提供。
        key: NS,
        locale: NS,
        inject: (): { scope: SettingsScope<unknown>; t: (key: string) => string } => ({
          scope,
          t,
        }),
      },
      FoldCard,
    ),
  )
}
