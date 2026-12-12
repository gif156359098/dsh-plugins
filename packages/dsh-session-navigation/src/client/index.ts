/**
 * dsh-session-navigation client 半。
 *
 * 四个落点：
 * - sidebar.session.row.trailing：官方行尾的标签/分支徽标；
 * - sidebar.panellist：顶部全局面板列表里的会话地图入口；
 * - main 的 session-map：全屏会话地图；
 * - shell.overlay：⌘⇧K 命令面板（Mod+K 已被官方会话搜索占用）。
 * 另外在官方会话右键菜单里追加标签子菜单。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import type { ShortcutCommand, ShortcutBinding } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from './sidebar-slot.js'
import { MapPage } from './MapPage.js'
import { MapPanelIcon } from './MapPanelIcon.js'
import { Palette } from './Palette.js'
import { ConfigCard, type NavigationConfig } from './ConfigCard.js'
import { RowBadges } from './RowBadges.js'
import { installRowDecorator } from './row-decorator.js'
import { installTagTooltip } from './tag-tooltip.js'
import { installRowMenuVisibility } from './row-menu.js'
import { installSidebarFilter } from './sidebar-filter.js'
import { NS, en, zh } from './locales.js'
import { NavigationStore } from './store.js'
import './rows.css'

export const inject = [
  'sessions',
  'workspaces',
  'uiWorkspace',
  'layout',
  'locale',
  'slots',
  'contextMenus',
  'shortcuts',
  'configForms',
]

interface SessionSummaryLike {
  readonly id: string
  readonly title?: string
  readonly displayTitle?: string
  readonly cwd?: string
  readonly blank?: boolean
  readonly origin?: 'subagent'
}

interface SessionListLike {
  readonly phase?: 'pending' | 'ready'
  readonly ids: readonly string[]
  readonly byId: Readonly<Record<string, SessionSummaryLike>>
}

const MAP_SLOT = 'session-map' as MainPanelId

/** 新会话出现后多久重算谱系：等 host 把 fork 子会话的日志落盘，同时合并连续新增。 */
const LINEAGE_REFRESH_MS = 400

/** 键位冲突时退回未绑定，用户仍可在设置里自行录制。 */
function registerShortcut(ctx: ClientContext, command: ShortcutCommand): () => void {
  try {
    return ctx.shortcuts.register(command)
  } catch (error) {
    // 默认键位被占用时仍然保留命令（用户可在设置里自行录制），但把冲突写进 console 便于排查。
    try {
      const described = ctx.shortcuts.describeBinding({
        code: 'KeyK',
        modifiers: ['primary', 'shift'],
      })
      console.warn('[session-navigation] shortcut default rejected', error, described)
    } catch {
      console.warn('[session-navigation] shortcut default rejected', error)
    }
    return ctx.shortcuts.register({ ...command, defaults: {} })
  }
}

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-session-navigation: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const store = new NavigationStore()
  // 设置命名空间 = profile 插件条目 id（cordis.patch.yml 的行 id），不能从包名推导。
  const configScope: ConfigForm<NavigationConfig> =
    ctx.configForms.get<NavigationConfig>('dsh-session-navigation')
  let disposed = false

  /**
   * 官方 fork 不记录父级（只复制事件前缀），树线只能靠 host 重扫日志推断；
   * 列表里一冒出新会话就（去抖后）强制重扫一次，新建分支即出树线，不必等重启。
   */
  let seenIds: Set<string> | undefined
  let lineageTimer: number | undefined
  const refreshLineageOnGrowth = (ids: readonly string[]): void => {
    if (seenIds === undefined) {
      seenIds = new Set(ids)
      return
    }
    let grew = false
    for (const id of ids) {
      if (seenIds.has(id)) continue
      seenIds.add(id)
      grew = true
    }
    if (!grew) return
    if (lineageTimer !== undefined) window.clearTimeout(lineageTimer)
    lineageTimer = window.setTimeout(() => {
      lineageTimer = undefined
      if (disposed) return
      void store.loadLineage(true)
    }, LINEAGE_REFRESH_MS)
  }

  const syncSessions = (): void => {
    if (disposed) return
    const list = ctx.sessions.list.getSnapshot() as unknown as SessionListLike
    if (list.phase === 'pending') return
    const inputs = list.ids
      .map((id) => list.byId[id])
      .filter((session): session is SessionSummaryLike => session !== undefined)
      .filter((session) => session.blank !== true && session.origin !== 'subagent')
      .map((session) => ({
        id: session.id,
        title: session.title?.trim() || session.displayTitle || '',
        ...(session.cwd === undefined ? {} : { cwd: session.cwd }),
      }))
    store.syncSessions(inputs)
    refreshLineageOnGrowth(list.ids)
  }

  ctx.effect(() => {
    const stop = ctx.sessions.list.subscribe(syncSessions)
    void store.load().then(() => {
      syncSessions()
      void store.loadLineage()
    })
    return () => {
      disposed = true
      stop()
      if (lineageTimer !== undefined) {
        window.clearTimeout(lineageTimer)
        lineageTimer = undefined
      }
    }
  }, 'dsh-session-navigation: session tags')

  ctx.effect(
    () => installRowDecorator(store, ctx.sessions.list),
    'dsh-session-navigation: row bars',
  )
  ctx.effect(() => installTagTooltip(store, configScope, t), 'dsh-session-navigation: tag tooltip')
  ctx.effect(
    () => installRowMenuVisibility(configScope),
    'dsh-session-navigation: row menu visibility',
  )
  ctx.effect(
    () => installSidebarFilter(store, ctx.sessions.list, ctx.workspaces.list, t),
    'dsh-session-navigation: sidebar filter',
  )

  const openMap = (): void => {
    store.closePalette()
    ctx.layout.selectPanel(MAP_SLOT)
  }
  const closeMap = (): void => {
    ctx.layout.selectPanel(null)
  }
  const openSession = (sessionId: string): void => {
    store.closePalette()
    ctx.uiWorkspace.openSession(sessionId as SessionId)
  }
  const createSession = (): void => {
    store.closePalette()
    ctx.uiWorkspace.startSession()
  }

  const slots = ctx.slots

  slots.inject('sidebar.panellist', () =>
    slots.register(
      {
        name: 'sidebar.panellist',
        id: MAP_SLOT,
        order: 0,
        locale: NS,
        label: () => t('footer.map'),
      },
      MapPanelIcon,
    ),
  )

  slots.inject('sidebar.session.row.trailing', () =>
    slots.register(
      {
        name: 'sidebar.session.row.trailing',
        id: 'session-navigation-badges',
        order: 100,
        locale: NS,
        inject: () => ({
          store,
          sessions: ctx.sessions.list,
          showTags: true,
          config: configScope,
          t,
        }),
      },
      RowBadges,
    ),
  )

  slots.inject('main', () =>
    slots.register(
      {
        name: 'main',
        key: MAP_SLOT,
        locale: NS,
        inject: () => ({
          injected: {
            store,
            sessions: ctx.sessions.list,
            workspaces: ctx.workspaces.list,
            t,
            openSession,
            close: closeMap,
            createSession,
          },
        }),
      },
      MapPage,
    ),
  )

  slots.inject('shell.overlay', () =>
    slots.register(
      {
        name: 'shell.overlay',
        id: 'session-navigation-palette',
        order: 60,
        locale: NS,
        inject: () => ({
          injected: {
            store,
            sessions: ctx.sessions.list,
            workspaces: ctx.workspaces.list,
            t,
            openSession,
            openMap,
            createSession,
          },
        }),
      },
      Palette,
    ),
  )

  slots.inject('plugins.bundle.config', () =>
    slots.register(
      {
        name: 'plugins.bundle.config',
        key: '@sb156359098/dsh-session-navigation',
        locale: NS,
        inject: () => ({ scope: configScope, store, shortcuts: ctx.shortcuts, t }),
      },
      ConfigCard,
    ),
  )

  ctx.effect(
    () =>
      ctx.contextMenus.register({
        id: 'session-navigation-tags',
        target: 'session',
        order: 350,
        observe: () => [store],
        resolve: (target) => {
          const snap = store.getSnapshot()
          const current = snap.state.tags[target.sessionId]
          return [
            {
              id: 'set-tag',
              label: t('contextMenu.tag'),
              children: snap.defs.map((def) => ({
                id: `tag-${def.id}`,
                label: def.label,
                disabled: current?.tagId === def.id,
                run: () => {
                  void store.setTag(target.sessionId, def.id)
                },
              })),
            },
            ...(current === undefined
              ? []
              : [
                  {
                    id: 'clear-tag',
                    label: t('contextMenu.clear'),
                    run: () => {
                      void store.setTag(target.sessionId, null)
                    },
                  },
                ]),
            {
              id: 'show-in-map',
              label: t('contextMenu.map'),
              separatorBefore: true,
              run: () => {
                store.selectInspector(target.sessionId)
                openMap()
              },
            },
          ]
        },
      }),
    'dsh-session-navigation: context menu',
  )

  const binding: ShortcutBinding = { code: 'KeyK', modifiers: ['primary', 'shift'] }
  const command: ShortcutCommand = {
    id: 'session-navigation.palette' as ShortcutCommand['id'],
    label: () => t('shortcut.palette'),
    aliases: ['session navigation', 'session map', '会话导航', '会话地图'],
    defaults: {
      'desktop:macos': binding,
      'desktop:windows': binding,
      'desktop:linux': binding,
      'web:macos': binding,
      'web:windows': binding,
      // Web 端 Linux 只允许官方白名单里的几组键；这里不声明默认值，用户仍可在设置里录制。
    },
    regions: ['page', 'editable'],
    modals: [],
    resolve: () => ({
      status: 'handled',
      run: () => {
        store.togglePalette()
      },
    }),
  }
  ctx.effect(() => registerShortcut(ctx, command), 'dsh-session-navigation: shortcut')
}
