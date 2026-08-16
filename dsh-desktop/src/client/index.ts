// 客户端装配 — settings.plugin.item 设置卡片（同 dsh-turn-status 注册模式）：
// 快捷方式增删 + 服务/通知配置开关；数据走插件自注册的 webServer 精确路由
// （/api/dsh-desktop/config、/status、/shortcut），零 CLI 补丁。
import { createCardModel, CardView } from "./card"
import { getConfig, putConfig, shortcutStatus, shortcutAction } from "./config-api"
import { NS, dictionaries } from "./locales"
import type { DesktopConfig } from "../config-store"

// settings.plugin.item 槽位契约要求的注入集（与 dsh-turn-status 一致）
export const inject = ["slots", "locale", "settingsScope"]

export function apply(ctx: {
  locale: {
    register(ns: string, dict: Record<string, Record<string, string>>): void
    bind(ns: string): (key: string, params?: Record<string, unknown>) => string
  }
  slots: {
    inject(slot: string, fn: () => { dispose(): void }): void
    register(opts: unknown, component: unknown): { dispose(): void }
  }
}): void {
  ctx.locale.register(NS, dictionaries())
  const bound = ctx.locale.bind(NS)
  const t = (key: string): string => bound(key.startsWith(NS + ".") ? key.slice(NS.length + 1) : key)

  const model = createCardModel({
    get: async () => {
      const r = await getConfig<DesktopConfig>()
      return r.ok && r.value ? r.value : null
    },
    set: async (cfg) => {
      const r = await putConfig(cfg)
      return r.ok
    },
  })

  ctx.slots.inject("settings.plugin.item", () =>
    ctx.slots.register(
      {
        name: "settings.plugin.item",
        id: "dsh-desktop",
        order: 40,
        locale: NS,
        label: () => t("cardTitle"),
        inject: () => ({ t, model, shortcutStatus, shortcutAction }),
      },
      CardView,
    ),
  )
}
