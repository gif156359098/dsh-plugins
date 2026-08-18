import type { ClientContext, SettingsScope } from '@deepseek-ai/dsh-client-runtime/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// import type 在构建时被 esbuild 完全擦除，不会引入运行时依赖。
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// SlotMap['settings.plugin.item'] 声明方（slot 契约由声明方包提供；同 dsh-at-file 模式）。
import type { SettingsPluginItemOwnerProps } from '@deepseek-ai/dsh-client-ui-settings-plugins/client'
import { FoldCard } from './FoldCard.js'
import { FoldController } from './fold-controller.js'
import { createFoldDom } from './fold-dom.js'
import { ensureFoldBarStyles } from './fold-bar.js'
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
  })

  const refreshSettings = (): void => {
    const next = parseFoldSettings(deps.settingsScope.getSnapshot().value)
    // 总开关关闭：立即全部展开、移除折叠条，恢复官方原样。
    if (enabled && !next.enabled) engine.expandAll(dom.scan())
    settings = next
    enabled = next.enabled
  }
  const unsubscribeSettings = deps.settingsScope.subscribe(refreshSettings)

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
    ensureFoldBarStyles(document)
    const wiring = createFoldWiring({
      root: document,
      storage: window.localStorage,
      settingsScope: scope,
      t,
      sessionId: () => ctx.sessions.list.getSnapshot().current,
    })
    wiring.start()
    return () => wiring.dispose()
  }, 'dsh-turn-fold: fold wiring')

  ctx.slots.inject('settings.plugin.item', () => ctx.slots.register({
    name: 'settings.plugin.item',
    id: 'dsh-turn-fold',
    order: 30,
    locale: NS,
    label: () => t('card.title'),
    inject: (): { scope: SettingsScope<unknown>; t: (key: string) => string } => ({
      scope,
      t,
    }),
  }, FoldCard))
}
