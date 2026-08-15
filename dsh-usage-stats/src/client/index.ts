// Task 14: client 装配 — trigger + dashboard + settings card + locale 接线
// 镜像 dsh-turn-status/src/client/index.ts 的 locale 接线（官方 dsh-client-locale
// 服务面：ctx.locale.register 注册字典、ctx.locale.bind(NS) 得到绑定到命名空间的
// 翻译函数）。本包组件（Tasks 9–13）调用 t 时传的是带命名空间前缀的完整键
// （"usage-stats.open"），而字典按相对键组织，故在官方 bound 外再包一层去前缀。
import { usageApi } from "./usage-api"
import { createOpenStore } from "./open-store"
import { NS } from "./locales"
import { dictionariesWithCard } from "./locales-extra"
import { createCardModel, parseWindowsText, type ScopeLike } from "./card-model"
import { ensureCardStyles } from "./card-styles"
import { UsageCard } from "./usage-card"
import { UsageTrigger } from "./trigger"
import { Dashboard } from "./dashboard"
import type { Range, UsageApiResult } from "./usage-api"

ensureCardStyles()

// module 级共享 open store（模块缓存单例，重载插件后状态保留）
const store = createOpenStore()

export const inject = ["slots", "locale", "settingsScope", "connection"]

export function apply(ctx: {
  locale: {
    register(ns: string, dict: Record<string, Record<string, string>>): void
    bind(ns: string): (key: string, params?: Record<string, unknown>) => string
  }
  slots: {
    inject(slot: string, fn: () => { dispose(): void }): void
    register(opts: unknown, component: unknown): { dispose(): void }
  }
  settingsScope: { bind(opts: { namespace: string }): ScopeLike }
  connection: { api: unknown }
}): void {
  ctx.locale.register(NS, dictionariesWithCard())

  const scope = ctx.settingsScope.bind({ namespace: "usage-stats" })
  // 官方 locale-bound translate（同 turn-status 的 ctx.locale.bind(NS) 模式）：
  // 组件传 "usage-stats.*" 完整键，字典为相对键，去前缀后再交给 bound 查询。
  const bound = ctx.locale.bind(NS)
  const t = (key: string): string => bound(key.startsWith(NS + ".") ? key.slice(NS.length + 1) : key)

  const configThunk = () => {
    const v = scope.getSnapshot().value
    return {
      refreshSeconds: v?.refreshSeconds ?? 15,
      windows: parseWindowsText(v?.peakWindows ?? "9-12,14-18") ?? [[9, 12], [14, 18]] as Array<[number, number]>,
    }
  }

  const summary = (range: Range): Promise<UsageApiResult> => usageApi(ctx.connection.api).summary({ range })
  const model = createCardModel(scope)

  ctx.slots.inject("sidebar.footer.action", () =>
    ctx.slots.register(
      { name: "sidebar.footer.action", id: "dsh-usage-stats", locale: NS, inject: () => ({ t, store }) },
      UsageTrigger,
    ),
  )
  ctx.slots.inject("shell.overlay", () =>
    ctx.slots.register(
      { name: "shell.overlay", id: "dsh-usage-stats", locale: NS, inject: () => ({ t, store, summary, refreshSeconds: () => configThunk().refreshSeconds, windows: () => configThunk().windows }) },
      Dashboard,
    ),
  )
  ctx.slots.inject("settings.plugin.item", () =>
    ctx.slots.register(
      { name: "settings.plugin.item", id: "dsh-usage-stats", order: 40, locale: NS, inject: () => ({ t, model }) },
      UsageCard,
    ),
  )
}
