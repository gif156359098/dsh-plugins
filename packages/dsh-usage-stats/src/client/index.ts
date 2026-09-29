// client 装配 — trigger + dashboard（含内嵌设置面板）+ locale 接线
// 官方扩展点: sidebar.footer.action / shell.overlay slots；数据走插件自注册的
// webServer 精确路由（/usage-stats/summary、/usage-stats/config、/usage-stats/catalog），零 CLI 补丁。
// 视觉基座 token（非 module CSS：构建走 cssModules:false 的全局注入分支，
// 变量名不哈希）。P3 起统计页走自有 emerald 视觉，配置表单仍守官方 token。
import './theme.css'
import { usageApi } from './usage-api'
import { catalogApi, type Catalog } from './catalog-api'
import { getConfig, putConfig } from './config-api'
import { createOpenStore } from './open-store'
import { NS } from './locales'
import { dictionaries } from './locales'
import { createCardModel } from './card-model'
import { parsePeakWindows } from '../shared/price-rules'
import { createSummaryStore } from './summary-store'
import { createPrefsStore } from './prefs-store'
import { UsageTrigger } from './trigger'
import { Dashboard } from './dashboard'
import { UsageCard } from './usage-card'
import type { Range, UsageApiResult } from './usage-api'
// 类型级 import：声明 SlotMap['plugins.bundle.config']（0.1.6-alpha.2 起插件自带配置的落点，
// 由侧栏「插件」页声明；旧的 keyed settings.plugin.item 与 SettingsPluginItemOwnerProps 已随
// 该版移除）。**注意**：本文件的 ctx 是手写结构类型（slots.inject 收 string），slot 名不受
// 编译器保护 —— 改槽位时必须手工核对该常量（见 AGENTS.md 2026-09-17 教训记录）。
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'

// module 级共享 open store（模块缓存单例，重载插件后状态保留）
const store = createOpenStore()

// 汇总接口：trigger（侧边栏金额）与 summaryStore 共用
const summary = (range: Range): Promise<UsageApiResult> => usageApi().summary({ range })

// module 级共享 summary store（与 open-store 同款：重载插件后状态保留；
// 数据生命周期在 store 内：按 range 缓存、去重+重跑、过期丢弃、定时刷新）
const summaryStore = createSummaryStore({ summary })

// 热力图数据源：独立 store，固定 range=all（主面板 range 切换不影响它；
// 热力图窗口固定 26 周，'30d' 只有 30 天数据撑不起该窗口，故取全量历史，
// 窗口外/无记录日为 0）
const heatmapStore = createSummaryStore({ summary, range: 'all' })

// 供应商目录（显示名映射）：module 级单例，引用必须稳定 —— dashboard 的加载
// effect 以它为依赖，若每次 inject 都新建函数，目录到位后 setState → 重渲染 →
// 依赖变化 → 再 setState 会形成渲染循环（同 store/summary 的单例约定）
const catalog = (): Promise<Catalog | null> => catalogApi().get()

export const inject = ['slots', 'locale']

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

  // 官方 locale-bound translate（同 turn-status 的 ctx.locale.bind(NS) 模式）：
  // 组件传 "usage-stats.*" 完整键，字典为相对键，去前缀后再交给 bound 查询。
  const bound = ctx.locale.bind(NS)
  const t = (key: string, params?: Record<string, unknown>): string =>
    bound(key.startsWith(NS + '.') ? key.slice(NS.length + 1) : key, params)

  const model = createCardModel({
    get: async () => {
      const r = await getConfig()
      return r.ok ? r.value : null
    },
    set: async (cfg) => {
      const r = await putConfig(cfg)
      return r.ok
    },
  })

  const prefsStore = createPrefsStore({
    get: async () => {
      const r = await getConfig()
      return r.ok ? r.value : null
    },
    set: async (ui) => {
      const r = await putConfig({ ui })
      return r.ok
    },
  })

  ctx.slots.inject('sidebar.footer.action', () =>
    ctx.slots.register(
      {
        name: 'sidebar.footer.action',
        id: 'dsh-usage-stats',
        locale: NS,
        inject: () => ({
          t,
          store,
          summary,
          sidebarMetric: () => model.getSnapshot().sidebarMetric,
          tokenUnit: () => prefsStore.getSnapshot().unit,
          refreshSeconds: () => model.getSnapshot().refreshSeconds,
        }),
      },
      UsageTrigger,
    ),
  )
  ctx.slots.inject('shell.overlay', () =>
    ctx.slots.register(
      {
        name: 'shell.overlay',
        id: 'dsh-usage-stats',
        locale: NS,
        // 曾经这里写 immersive: true（注释称"客户端壳隐藏窗口按钮"）—— 该字段在
        // 0.1.7-rc.1 的官方客户端里并不存在（前端主 bundle 与 slot 注册器全无
        // "immersive" 字样），Desktop 的原生窗口控件不会因此隐藏。窗口 chrome 的
        // 避让改由 dashboard.module.css 的 [data-windows-titlebar] 规则自己负责。
        inject: () => ({
          t,
          store,
          summaryStore,
          heatmap: heatmapStore,
          catalog,
          model,
          prefs: prefsStore,
          // 24h 高峰高亮窗口从价格表规则推导（无带时段规则 = 不高亮）
          windows: () =>
            parsePeakWindows(model.getSnapshot().priceWindowsText) ??
            ([] as Array<[number, number]>),
        }),
      },
      Dashboard,
    ),
  )
  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        // 0.1.6-alpha.2 契约：插件自带的配置注册在侧栏「插件」页声明的 keyed slot，
        // 键为组合包名，渲染在该组合包页面的描述与行之间；设置里的「插件」分区
        // 只保留只读清单（官方 ui-settings-plugin-inventory）。旧 keyed
        // settings.plugin.item 与上一版误用的 settings.plugins.tab 都不再承载插件配置。
        key: '@gif156359098/dsh-usage-stats',
        locale: NS,
        inject: () => ({ t, model, prefs: prefsStore }),
      },
      UsageCard,
    ),
  )
}
