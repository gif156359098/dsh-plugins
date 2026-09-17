// src/client/index.ts（v2：host 索引 + client 缓存数据面 + 视觉行守卫）
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { ConversationSlotProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.inputTriggers
import type { InputTriggerServiceContract } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.locale
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：0.1.2-alpha.2 起 ctx.slots 声明由 dsh-client-ui-renderer/client 提供（替代原 dsh-client-runtime）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 同上：ctx.sessions 声明由 dsh-api-session-controller/client 提供
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
// 类型级 import：Context.settingsScope + SettingsScope 类型
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.settingsScope
import type { SettingsScopeBinder, SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']（0.1.6-alpha.2 起插件自带配置的落点，
// 由侧栏「插件」页声明；不 import 则 slot 名不在 SlotMap 里，注册处直接编译失败）
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { NS, en, zh } from './locales.js'
import { NavStore } from './navStore.js'
import { HistoryBadge } from './HistoryBadge.js'
import { SettingsCard } from './settings-card.jsx'
import { DEFAULT_MAX_ENTRIES } from './settings-model.js'
import { InputHistoryCache, type HistoryRecord } from './cache.js'
import { arrowAllowed, resolveVisualLine, type VisualLine } from './visual-line.js'
import {
  deriveEntries,
  navInterrupt,
  navStep,
  nodeText,
  visualLineFromText,
  type HistoryNodeLike,
} from './history.js'

/**
 * chat 视图快照的最小视图（官方 dsh-client-ui-chat 的 ChatSnapshot.legacy）。
 * 0.1.2 起会话数据迁移到 conversation view assembly（dsh-client-ui-conversation），
 * 会话快照不再携带 nodes；用户消息节点的唯一公开命令式数据面是 chat 视图快照
 * 的 legacy.nodes 兼容投影（官方 StatsLine 组件同源）。此处只声明
 * 增量子集（kind/content/seq），不引入官方 feature 包的运行时依赖。
 */
interface ChatSnapshotLike {
  readonly legacy?: {
    readonly nodes?: readonly HistoryNodeLike[]
  }
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationViewSnapshotMap {
    chat: ChatSnapshotLike
  }
}

/**
 * SessionInput 未从 @deepseek-ai/dsh-client-runtime/client 导出（0.1.0-rc.6 实测；
 * dsh-client-ui-conversation/client 亦未导出）。按 brief 注就地声明结构类型：
 * 本插件只用 setDraft 一个动词，运行时无差异。
 */
interface SessionInputLike {
  setDraft(text: string): void
}

export const inject = [
  'sessions',
  'conversation',
  'inputTriggers',
  'locale',
  'slots',
  'uiConversation',
  'settingsScope',
]

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-input-history: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const nav = new NavStore()
  const cache = new InputHistoryCache()
  // 自打断防护：官方 setDraft 同步触发 textarea 合成 input 事件时，
  // 本插件自己的 onInput 不得立刻 navInterrupt 掉刚完成的导航步。
  let programmatic = false

  // ── 设置：maxEntries（host installSection 已注册；client 读取 resolved）──
  const settings = ctx.settingsScope.bind({ namespace: 'input-history' })
  const currentMaxEntries = (): number => {
    try {
      const snap = settings.getSnapshot()
      const value = snap.value as { maxEntries?: unknown } | undefined
      const n = value?.maxEntries
      if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 1024) return n
    } catch {
      /* 设置未就绪/读取失败 → 默认 */
    }
    return DEFAULT_MAX_ENTRIES
  }

  ctx.slots.inject('conversation.input.left', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.left',
        id: 'dsh-input-history',
        order: 10,
        locale: NS,
        inject: () => ({ nav, t }),
      },
      HistoryBadge,
    ),
  )

  // ── 配置页（官方 plugins.bundle.config 槽位，0.1.6-alpha.2 起）────
  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        // keyed slot：键为组合包名（本包在 profile 的 dsh.profile.bundles 里，patch 行 id
        // 即包名），渲染在该组合包页面的描述与行之间；设置里的「插件」分区只保留只读
        // 清单（官方 ui-settings-plugin-inventory）。旧 keyed settings.plugin.item 与
        // 上一版误用的 settings.plugins.tab 都不再承载插件配置。
        key: '@gif156359098/dsh-input-history',
        locale: NS,
        inject: (): { scope: SettingsScope<unknown>; t: (key: string) => string } => ({
          scope: settings,
          t,
        }),
      },
      SettingsCard,
    ),
  )

  // ── 当前会话跟踪 + 数据面（v2：host 索引 fetch + chat 快照同步增量）────
  let current: SessionId | undefined

  /** host 查询：/api/dsh-input-history?sessionId=..&limit=..（官方认证通道）。 */
  function fetchHistory(
    sessionId: string,
  ): Promise<{ entries: readonly HistoryRecord[]; total: number; hasMore: boolean }> {
    const limit = currentMaxEntries()
    const url = `/api/dsh-input-history?sessionId=${encodeURIComponent(sessionId)}&limit=${limit}`
    return fetch(url).then(async (res) => {
      if (!res.ok) throw new Error(`dsh-input-history query failed: ${res.status}`)
      const data = (await res.json()) as unknown
      const body = data as { entries?: unknown; total?: unknown; hasMore?: unknown }
      const entries = Array.isArray(body.entries) ? body.entries : []
      return {
        entries: entries as readonly HistoryRecord[],
        total: typeof body.total === 'number' ? body.total : entries.length,
        hasMore: body.hasMore === true,
      }
    })
  }

  function triggerLoad(): void {
    const id = current
    if (id === undefined) return
    void cache
      .ensureLoaded((sessionId) => fetchHistory(sessionId))
      .catch(() => {
        /* ensureLoaded 已捕获并置 error；此 catch 为保险 */
      })
  }

  // chat 快照增量：新发送消息必在窗口尾部（同步可见）——seq 单调追加缓存
  let chatOff: (() => void) | undefined
  function rebindChatIncrement(): void {
    chatOff?.()
    chatOff = undefined
    if (current === undefined) return
    let store: {
      getSnapshot(): { legacy?: { nodes?: readonly HistoryNodeLike[] } } | undefined
      subscribe(fn: () => void): () => void
    }
    try {
      store = ctx.uiConversation.binding(current).target('chat') as unknown as typeof store
    } catch {
      return
    }
    const sync = () => {
      if (cache.snapshot().sessionId !== current) return
      const snap = store.getSnapshot()
      const nodes = snap?.legacy?.nodes ?? []
      const recs: HistoryRecord[] = []
      for (const node of nodes) {
        if (node.kind !== 'user' && node.kind !== 'steering') continue
        if (typeof node.seq !== 'number') continue
        const text = nodeText(node)
        if (text.trim() === '') continue
        recs.push({ seq: node.seq, time: 0, turn: 0, text })
      }
      if (recs.length > 0) {
        recs.sort((a, b) => a.seq - b.seq)
        cache.applyTail(recs)
        // console.log('[dih] incr', recs.map((r) => r.seq + ':' + r.text.slice(0, 12)).join(','), '-> total', cache.records().length)
      }
    }
    sync()
    chatOff = store.subscribe(sync)
  }

  // 会话切换/首次解析：切换数据面（nav/cache 重置 + 拉取 + 增量重绑）
  ctx.effect(() => {
    const off = ctx.sessions.list.subscribe(() => {
      const id = ctx.sessions.list.getSnapshot().current
      if (id !== current) {
        current = id
        nav.reset()
        cache.reset(current)
        triggerLoad()
        rebindChatIncrement()
      }
    })
    current = ctx.sessions.list.getSnapshot().current
    nav.reset()
    cache.reset(current)
    triggerLoad()
    rebindChatIncrement()
    return off
  }, 'dsh-input-history: session tracking')

  // ── 服务解析（每次按键现取，容错）──────────────────────────────
  function currentInput(): SessionInputLike | undefined {
    if (current === undefined) return undefined
    try {
      const actx = ctx.sessions.scope(current)
      if (!actx) return undefined
      return ctx.conversation.input.for(actx)
    } catch {
      return undefined
    }
  }

  /** 菜单开合守卫：解析失败按"开着"保守放行（不抢 @ 菜单的键）。 */
  function menuClosed(): boolean {
    if (current === undefined) return false
    try {
      const actx = ctx.sessions.scope(current)
      if (!actx) return false
      return !ctx.inputTriggers.sessionOf(actx).menu.getSnapshot().open
    } catch {
      return false
    }
  }

  /** chat 窗口节点（降级面：数据通道失败时用窗口内完整文本）。 */
  function chatWindowNodes(): readonly HistoryNodeLike[] {
    try {
      const snapshot = ctx.uiConversation.binding(current!).target('chat').getSnapshot()
      return snapshot?.legacy?.nodes ?? []
    } catch {
      return []
    }
  }

  /**
   * 每次按键实时派生历史条目（旧→新）。
   * 主数据面：host 索引查询结果缓存（complete 文本、窗口无关、有限容量）。
   * 降级面：查询失败且缓存无数据 → chat 窗口节点派生（现状行为兜底）。
   */
  // function debugNav(tag: string): void {
  //   const snap = cache.snapshot()
  //   console.log(
  //     '[dih] ' + tag,
  //     JSON.stringify({
  //       nav: { cursor: nav.get().cursor, len: nav.get().entries.length },
  //       cache: {
  //         session: String(snap.sessionId),
  //         total: snap.total,
  //         entries: snap.loading ? 'loading' : cache.records().length,
  //         error: snap.error,
  //       },
  //       texts: (() => {
  //         try {
  //           return cache.texts().length
  //         } catch {
  //           return -1
  //         }
  //       })(),
  //       navEntries: nav.get().entries.slice(0, 5),
  //     }),
  //   )
  // }
  function freshEntries(): readonly string[] {
    try {
      const snap = cache.snapshot()
      if (snap.sessionId !== current) return []
      const entries = cache.records()
      if (entries.length > 0) return cache.texts()
      if (snap.error) return deriveEntries(chatWindowNodes())
      return cache.texts() // 加载中：无历史（空）——加载完成即出现
    } catch {
      return []
    }
  }

  /**
   * 官方 composer 输入表面：≤0.1.1-rc.2 为 <textarea>；官方后续版本已迁移为
   * Lexical contenteditable。两种表面统一抽象为「草稿文本 + 光标偏移 +
   * 视觉行判定」，keydown 拦截与编辑打断只依赖该抽象。
   */
  interface ComposerSurface {
    getDraft(): string
    getCaret(): number
    setCaretToEnd(): void
    /** 视觉行（Claude Code 语义）：边界行才拦截。 */
    visualLine(): VisualLine
  }

  /** contenteditable 中光标相对表面的字符偏移（块级换行与 innerText 同构）。 */
  function caretOffsetIn(editable: HTMLElement): number {
    const sel = window.getSelection()
    if (sel === null || sel.rangeCount === 0) return editable.innerText.length
    const anchor = sel.anchorNode
    if (anchor === null || !editable.contains(anchor)) return editable.innerText.length
    const range = sel.getRangeAt(0).cloneRange()
    range.selectNodeContents(editable)
    range.setEnd(anchor, sel.anchorOffset)
    return range.toString().length
  }

  /** contenteditable 光标定位到末尾。 */
  function setCaretToEndIn(editable: HTMLElement): void {
    const sel = window.getSelection()
    if (sel === null) return
    const range = document.createRange()
    range.selectNodeContents(editable)
    range.collapse(false)
    sel.removeAllRanges()
    sel.addRange(range)
  }

  /** 解析事件目标为官方 composer 表面；非官方表面返回 null。 */
  function resolveSurface(target: EventTarget | null): ComposerSurface | null {
    if (!(target instanceof HTMLElement)) return null
    // textarea 表面（官方 rc.x）：直接命中；readOnly/disabled（官方
    // machineBusy 等阶段置 readOnly）时不参与导航，也不打断。
    if (target instanceof HTMLTextAreaElement && target.hasAttribute('data-phase')) {
      if (target.readOnly || target.disabled) return null
      return {
        getDraft: () => target.value,
        getCaret: () => target.selectionStart ?? target.value.length,
        setCaretToEnd: () => target.setSelectionRange(target.value.length, target.value.length),
        // textarea 无块模型：字符串换行近似（soft-wrap 为已知近似）
        visualLine: () =>
          visualLineFromText(target.value, target.selectionStart ?? target.value.length),
      }
    }
    // contenteditable 表面（官方后续版本）：keydown/input 的 target 可能是
    // 内部子元素（Lexical 的 <p>/<span>），向上找带 data-phase 的编辑面。
    const editable = target.closest('[contenteditable][data-phase]')
    if (!(editable instanceof HTMLElement)) return null
    if (editable.getAttribute('contenteditable') === 'false') return null
    if (editable.getAttribute('aria-disabled') === 'true') return null
    return {
      getDraft: () => editable.innerText,
      getCaret: () => caretOffsetIn(editable),
      setCaretToEnd: () => setCaretToEndIn(editable),
      // 视觉行：caret rect vs 首/末块 band（空行/多块/soft-wrap 正确）
      visualLine: () => resolveVisualLine(editable),
    }
  }

  // ── keydown 拦截（capture：先于 InputBar 的 bubble 处理）────────
  const onKeyDown = (e: KeyboardEvent) => {
    try {
      // 更早注册的 capture 处理器已消费该键时，不再触发本插件的 setDraft。
      if (e.defaultPrevented) return
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      // 修饰键一律放行：Shift+↑/↓ 是标准"扩展选区"手势（首行扩展选区到行首、
      // 末行扩展到行尾），Alt/Ctrl/Meta 属于系统快捷键或官方手势，绝不劫持。
      if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return
      if (e.isComposing || e.keyCode === 229) return
      const surface = resolveSurface(e.target)
      if (surface === null) return
      if (!menuClosed()) return

      const dir = e.key === 'ArrowUp' ? 'up' : 'down'
      // 视觉行守卫（Claude Code 语义）：光标在首/末视觉行才拦截；
      // 中间行按官方默认行为移动光标（空行/多块/soft-wrap 均正确）。
      const allowed = arrowAllowed(dir, surface.visualLine())
      if (!allowed) return

      const input = currentInput()
      if (!input) return
      // debugNav('pre-' + dir)

      const result = navStep(nav.get(), dir, surface.getDraft(), freshEntries())
      // debugNav(
      //   'post-' + dir + ' draft=' + (result.draft === null ? 'null' : JSON.stringify(result.draft)),
      // )
      if (result.draft === null) return

      e.preventDefault()
      nav.set(result.state)
      // React 受控输入栈在 value 更新时可能同步派发合成 input 事件；
      // 置位期间 onInput 直接跳过，finally 保证按键结束即复位。
      programmatic = true
      try {
        input.setDraft(result.draft)
      } finally {
        programmatic = false
      }
      // 光标定位交给官方 setDraft 自带语义（Lexical root.selectEnd()——
      // "the caret lands at the end"；textarea 表面同理 setSelectionRange 末尾）。
    } catch {
      /* 插件异常绝不吞官方输入行为：放行 */
    }
  }

  // ── 编辑打断（任何输入/删除/粘贴 → 退出导航）──────────────────
  const onInput = (e: Event) => {
    try {
      if (programmatic) return
      if (resolveSurface(e.target) === null) return
      if (nav.get().cursor !== null) nav.set(navInterrupt(nav.get()))
    } catch {
      /* ignore */
    }
  }

  ctx.effect(() => {
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('input', onInput, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('input', onInput, true)
    }
  }, 'dsh-input-history: listeners')
}
