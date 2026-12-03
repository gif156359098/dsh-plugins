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
// 同上：ctx.sessions 声明由 dsh-api-session-controller/client 提供。
// 具名引入 SessionListState（0.1.6-alpha.2 起官方列表快照已无 current，
// 当前会话判据见 session-current.ts）；具名类型 import 同时保证该包的
// declare module 增强真的进入本 tsc 程序（空绑定的 `import type {}` 会被省略）。
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
// 类型级 import：声明 Context.configForms（0.1.7-alpha.1 起取代 ctx.settingsScope）。
// 具名 import 同时保证该包的 declare module 增强真的进入本 tsc 程序
// （空绑定的 `import type {}` 会被省略）。
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']（0.1.6-alpha.2 起插件自带配置的落点，
// 由侧栏「插件」页声明；不 import 则 slot 名不在 SlotMap 里，注册处直接编译失败）
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { NS, en, zh } from './locales.js'
import { NavStore } from './navStore.js'
import { HistoryBadge } from './HistoryBadge.js'
import { SettingsCard } from './settings-card.jsx'
import { DEFAULT_MAX_ENTRIES, SETTINGS_NAMESPACE } from './settings.js'
import { InputHistoryCache, type HistoryRecord } from './cache.js'
import { currentSessionId } from './session-current.js'
import { readDraft, shouldWriteDraft, type DraftStateLike } from './draft-source.js'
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
 * dsh-client-ui-conversation/client 亦未导出）。按 brief 注就地声明结构类型。
 * `state` 是官方输入状态 store（`InputState.draft` 才是权威草稿，空输入框为 ""），
 * 声明为可选：旧运行时缺席时 readDraft 会退回 DOM 读取，功能不中断。
 */
interface SessionInputLike extends DraftStateLike {
  setDraft(text: string): void
}

/**
 * 会话引用（官方 `ISessions.retain` 返回值的最小形状）。
 *
 * 本插件只需要两件事：等 `ready`（共享的初始 `Session.open()` 尝试 settle）
 * 与 `release()`（不延长会话生命周期）。完整 `SessionReference` 依赖官方
 * client 包的一串内部类型，按最小结构面声明即可，运行时由宿主提供。
 */
interface SessionReferenceLike {
  /** settle 即 host 侧会话已加载，可以查询 /api/dsh-input-history。 */
  readonly ready: Promise<unknown>
  release(): void
}

/** 就绪门控所需的 `ctx.sessions` 最小形状（旧运行时可能没有 retain）。 */
interface SessionsReadyLike {
  retain?(
    target: SessionId,
    options: { source: 'inputHistory'; signal?: AbortSignal },
  ): SessionReferenceLike
}

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  /**
   * 本插件对会话的临时引用标签（官方 `SessionReferenceSourceMap` 的
   * declaration-merge 扩展点，见其 d.ts 注释）。只用于等 open 完成，
   * 拿到即 release。
   */
  interface SessionReferenceSourceMap {
    inputHistory: unknown
  }
}

/**
 * 首次拉取失败后的退避重试间隔（ms；列表耗尽后放弃）。
 * 竞态根因：客户端显示的会话来自列表目录，而 host 按需加载会话，
 * 两者之间查询会拿到 404 `session not found`（2026-09-23 桌面壳实测）。
 * 2026-12-03 起首次请求已由 armLoad 门控到「会话就绪」之后（官方
 * ISessions.retain 的共享 open 完成），这里的退避只剩兜底价值。
 */
const LOAD_RETRY_DELAYS = [250, 750, 2000] as const
/** 退避用尽后，按键触发自愈补拉的最小间隔（ms）。 */
const RELOAD_ON_DEMAND_MS = 3000

export const inject = [
  'sessions',
  'conversation',
  'inputTriggers',
  'locale',
  'slots',
  'uiConversation',
  'configForms',
]

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-input-history: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const nav = new NavStore()
  const cache = new InputHistoryCache()
  // 自打断防护：官方 setDraft 同步触发 textarea 合成 input 事件时，
  // 本插件自己的 onInput 不得立刻 navInterrupt 掉刚完成的导航步。
  let programmatic = false

  // ── 设置：maxEntries（schema 由 Loader 从 host 的 Config 自动收集，见 src/index.ts）──
  // 0.1.7-alpha.1：ctx.settingsScope 被 ctx.configForms 取代（SettingsScope → ConfigForm，
  // 且 namespace 由插件自报改为 profile 条目 id）；取值口径不变——读命名空间 section 的
  // resolved 值，越界/未就绪回落到 schema 默认。
  const settings = ctx.configForms.get<{ maxEntries?: unknown }>(SETTINGS_NAMESPACE)
  const currentMaxEntries = (): number => {
    try {
      const snap = settings.getSnapshot()
      const n = snap.value?.maxEntries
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
        inject: (): { scope: ConfigForm<unknown>; t: (key: string) => string } => ({
          scope: settings,
          t,
        }),
      },
      SettingsCard,
    ),
  )

  // ── 当前会话跟踪 + 数据面（v2：host 索引 fetch + chat 快照同步增量）────
  let current: SessionId | undefined
  /** 拉取世代：会话切换即 +1，作废在途/待定的重试（旧会话的重试不得打到新会话）。 */
  let loadToken = 0
  /** 待定的退避重试定时器（会话切换与 effect 卸载时清理）。 */
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  /** 会话就绪等待的中止器（会话切换/卸载时取消，避免旧会话的等待打到新会话）。 */
  let readyAbort: AbortController | undefined
  /** 最近一次拉取发起时刻（按键自愈的节流基准）。 */
  let lastLoadAt = 0

  /** 清理待定的退避重试与就绪等待，并作废在途世代（旧会话的结果不再落地）。 */
  function clearPendingRetry(): void {
    loadToken += 1
    readyAbort?.abort()
    readyAbort = undefined
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer)
      retryTimer = undefined
    }
  }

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

  /**
   * 拉取该会话历史（失败退避重试）。
   *
   * 为什么要重试：客户端显示的会话来自列表目录，而 host 是**按需加载**会话的，
   * 两者存在竞态——客户端先显示、host 后加载，期间的查询会拿到
   * 404 `session not found`（桌面壳下表现为控制台一条
   * `dsh-app://app/api/dsh-input-history… 404`）。旧实现只拉一次、
   * 失败即置 error 并永久降级到「只看得见当前窗口」的 DOM 派生，
   * 直到用户切走再切回才恢复。
   */
  function triggerLoad(): void {
    const id = current
    if (id === undefined) return
    const token = ++loadToken
    const attempt = (index: number): void => {
      if (token !== loadToken || current !== id) return
      lastLoadAt = Date.now()
      void cache
        .ensureLoaded((sessionId) => fetchHistory(sessionId))
        .catch(() => {
          /* ensureLoaded 已捕获并置 error；此 catch 为保险 */
        })
        .then(() => {
          if (token !== loadToken || current !== id) return
          const snap = cache.snapshot()
          // 只有「仍未拿到任何条目且失败」才重试；成功（哪怕是空会话）即停。
          if (!snap.error || cache.records().length > 0) return
          const delay: number | undefined = LOAD_RETRY_DELAYS[index]
          if (delay === undefined) return
          retryTimer = setTimeout(() => {
            retryTimer = undefined
            attempt(index + 1)
          }, delay)
        })
    }
    attempt(0)
  }

  /**
   * 等 host 侧会话就绪后再拉取——首次请求的正确生命周期时机。
   *
   * 竞态根因：客户端显示的会话来自**列表目录**（host 元数据），而 host 是
   * **按需加载**会话的。页面一挂载就查询，会在 host 尚未加载时拿到
   * 404 `session not found`（桌面壳下即控制台那条
   * `dsh-app://app/api/dsh-input-history… 404` 红字）。
   *
   * 官方 `ISessions.retain` 会启动/共享该会话的 `Session.open()`，
   * `reference.ready` settle 即 host 侧已加载——这才是可以查询的时刻。
   * 拿到引用后立刻 `release()`：只借用 open 结果，不延长会话生命周期。
   *
   * 降级：旧运行时没有 `retain` → 立即拉取（保持原行为，退避重试兜底）。
   */
  function armLoad(): void {
    const id = current
    if (id === undefined) return
    const token = loadToken
    const sessions = ctx.sessions as unknown as SessionsReadyLike
    if (typeof sessions.retain !== 'function') {
      triggerLoad()
      return
    }
    const controller = new AbortController()
    let reference: SessionReferenceLike
    try {
      reference = sessions.retain(id, { source: 'inputHistory', signal: controller.signal })
    } catch {
      // 引用分配失败（会话被移除等）：退回立即拉取，让退避链路兜底。
      triggerLoad()
      return
    }
    readyAbort = controller
    const settle = (): void => {
      try {
        reference.release()
      } catch {
        /* 释放失败不影响后续拉取 */
      }
      // 会话已切换 / effect 已卸载：本次等待作废（旧会话不得打到新会话）。
      if (token !== loadToken || current !== id) return
      if (readyAbort === controller) readyAbort = undefined
      // open 失败也照常拉取：退避重试 + 按键自愈仍在，功能不因门控而变哑。
      triggerLoad()
    }
    reference.ready.then(settle, settle)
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
      }
    }
    sync()
    chatOff = store.subscribe(sync)
  }

  // 会话切换/首次解析：切换数据面（nav/cache 重置 + 拉取 + 增量重绑）
  ctx.effect(() => {
    const sync = () => {
      // 0.1.6-alpha.2 起 list 快照不再有 current（导航归视图所有者），
      // 当前会话改按「被 mainView 持有的会话」解析，详见 session-current.ts。
      // ctx.sessions.list 在官方 d.ts 里退化成 any（ObservableSnapshot 的内层
      // import 解析失败 + skipLibCheck 静默），故在此显式标注官方类型。
      const state = ctx.sessions.list.getSnapshot() as SessionListState | undefined
      const id = currentSessionId(state)
      if (id !== current) {
        current = id
        clearPendingRetry()
        nav.reset()
        cache.reset(current)
        armLoad()
        rebindChatIncrement()
      }
    }
    const off = ctx.sessions.list.subscribe(sync)
    sync()
    return () => {
      clearPendingRetry()
      off()
    }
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
  function freshEntries(): readonly string[] {
    try {
      const snap = cache.snapshot()
      if (snap.sessionId !== current) return []
      const entries = cache.records()
      if (entries.length > 0) return cache.texts()
      if (snap.error) {
        // 失败态自愈：用户真要用历史时（按 ↑/↓）再补一次拉取——退避重试
        // 用尽后 host 才加载完会话的场景，不该等到切会话才恢复。
        if (Date.now() - lastLoadAt >= RELOAD_ON_DEMAND_MS) triggerLoad()
        return deriveEntries(chatWindowNodes())
      }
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
      // 自动重复（长按）不触发历史回填：按住 ↑ 让光标逐行上移时，只要经过一个空行，
      // 下一帧的 repeat 就会在"光标落在空行"的瞬间命中拦截，把整段草稿换掉。
      // 官方 composer 对 Enter 也做同样的 repeat 守卫（KEY_ENTER_COMMAND 分支）。
      if (e.repeat) return
      const surface = resolveSurface(e.target)
      if (surface === null) return
      if (!menuClosed()) return

      const dir = e.key === 'ArrowUp' ? 'up' : 'down'
      const input = currentInput()
      if (!input) return

      // 草稿以官方输入状态为准（DOM innerText 对空编辑面返回 "\n"，
      // 会把空草稿当成有内容——见 draft-source.ts 的 2026-09-20 事故说明）。
      // 先读草稿再判视觉行：判不出行号（unknown）时 arrowAllowed 只对**空草稿**放行，
      // 非空草稿一律交还官方编辑器移动光标（2026-11-30 空行误触事故）。
      const draft = readDraft(input, () => surface.getDraft())
      // 视觉行守卫（Claude Code 语义）：光标在首/末视觉行才拦截；
      // 中间行按官方默认行为移动光标（空行/多块/soft-wrap 均正确）。
      if (!arrowAllowed(dir, surface.visualLine(), draft)) return

      const result = navStep(nav.get(), dir, draft, freshEntries())
      if (result.draft === null) return

      e.preventDefault()
      nav.set(result.state)
      // 空→空不写回：官方 setDraft('') 会重建空段，无意义的写入正是空行累积的来源。
      if (shouldWriteDraft(result.draft, draft)) {
        // React 受控输入栈在 value 更新时可能同步派发合成 input 事件；
        // 置位期间 onInput 直接跳过，finally 保证按键结束即复位。
        programmatic = true
        try {
          input.setDraft(result.draft)
        } finally {
          programmatic = false
        }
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
