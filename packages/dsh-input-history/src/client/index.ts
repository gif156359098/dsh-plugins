// src/client/index.ts（Task 5：会话跟踪 + keydown 拦截 + 守卫）
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序
// （ctx.conversation ← dsh-client-ui-conversation；ctx.inputTriggers ←
// dsh-client-ui-input-trigger；'conversation.input.left' 槽位契约 ←
// dsh-client-ui-conversation）。删除会使上述 ctx.* 属性/槽位键类型检查失败。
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
import { NS, en, zh } from './locales.js'
import { NavStore } from './navStore.js'
import { HistoryBadge } from './HistoryBadge.js'
import {
  caretAtFirstLine,
  caretAtLastLine,
  deriveEntries,
  navInterrupt,
  navStep,
  type HistoryNodeLike,
} from './history.js'

/**
 * chat 视图快照的最小视图（官方 dsh-client-ui-chat 的 ChatSnapshot.legacy）。
 * 0.1.2 起会话数据迁移到 conversation view assembly（dsh-client-ui-conversation），
 * 会话快照不再携带 nodes；用户消息节点的唯一公开命令式数据面是 chat 视图快照
 * 的 legacy.nodes 兼容投影（官方 StatsLine 组件同源）。此处只声明 deriveEntries
 * 需要的子集，不引入官方 feature 包的运行时依赖。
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
]

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-input-history: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const nav = new NavStore()
  // 自打断防护：官方 setDraft 同步触发 textarea 合成 input 事件时，
  // 本插件自己的 onInput 不得立刻 navInterrupt 掉刚完成的导航步。
  let programmatic = false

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

  // ── 当前会话跟踪 + 后台扩窗 ─────────────────────────────────
  // 会话切换（list current 变化）→ 重置导航 + 触发扩窗（窗口从 tail page 补全）。
  // 冷开窗口仅 1 页（官方窗口化裁切）：主动 loadOlder 扩窗后 chat 快照
  // legacy.nodes 含全部用户输入，freshEntries 不必依赖投影（turnOutline 在
  // 冷开时无值——其 seed 依赖 replace 窗口基线，loadOlder 走 prepend 不携带）。
  let current: SessionId | undefined

  // 扩窗上限：官方每页 ~50 条；上限防超长会话无限翻页（远超则降级窗口条目）。
  const MAX_PRELOAD_PAGES = 40
  let preloadOff: Promise<void> | undefined

  /** 当前 chat 窗口可见的用户输入条数（legacy.nodes 派生，用于扩窗停止判断）。 */
  function windowEntryCount(): number {
    try {
      if (current === undefined) return 0
      const snapshot = ctx.uiConversation.binding(current).target('chat').getSnapshot()
      return deriveEntries(snapshot?.legacy?.nodes ?? []).length
    } catch {
      return 0
    }
  }

  /**
   * 后台扩窗（锁防并发；上限 MAX_PRELOAD_PAGES 页）。冷开窗口仅 1 页时循环
   * loadOlder()（官方每页 prepend ~50 条）→ chat 快照 legacy.nodes 随窗口扩展
   * 含全部用户输入 → freshEntries 完整。
   * 停止条件：窗口条数不再增长（hasMore=false 或扩不动）或达到上限。
   */
  function schedulePreload(face: { loadOlder?: () => Promise<void> } | undefined): void {
    const loadOlder = face?.loadOlder
    if (loadOlder === undefined || preloadOff !== undefined) return
    let pages = 0
    preloadOff = (async () => {
      try {
        while (pages < MAX_PRELOAD_PAGES) {
          const before = windowEntryCount()
          await loadOlder()
          if (windowEntryCount() <= before) break // 不再增长：扩到底或失败
          pages += 1
        }
      } catch {
        /* 扩窗失败不阻断（按键仍用当前窗口条目） */
      } finally {
        preloadOff = undefined
      }
    })()
  }

  // 会话切换/首次解析：更新 current + 触发扩窗（单一 list 订阅）
  ctx.effect(() => {
    const off = ctx.sessions.list.subscribe(() => {
      const id = ctx.sessions.list.getSnapshot().current
      if (id !== current) {
        current = id
        nav.reset()
        triggerPreload()
      }
    })
    current = ctx.sessions.list.getSnapshot().current
    triggerPreload()
    return off
  }, 'dsh-input-history: session tracking')

  function triggerPreload(): void {
    try {
      if (current === undefined) return
      const actx = ctx.sessions.scope(current)
      const face = actx !== undefined ? ctx.sessions.sessionOf(actx) : undefined
      schedulePreload(face)
    } catch {
      /* 忽略 */
    }
  }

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

  /** 每次按键实时派生历史条目（chat 快照窗口；扩窗后含全部），按可加载窗口读取。 */
  function freshEntries(): readonly string[] {
    try {
      if (current === undefined) return []
      // chat 视图快照 legacy.nodes（官方 StatsLine 同源；窗口由扩窗加载器补全，
      // 覆盖全部历史后即全量）。
      const snapshot = ctx.uiConversation.binding(current).target('chat').getSnapshot()
      return deriveEntries(snapshot?.legacy?.nodes ?? [])
    } catch {
      return []
    }
  }

  /**
   * 官方 composer 输入表面：≤0.1.1-rc.2 为 <textarea>；官方后续版本已迁移为
   * Lexical contenteditable（deepseek-harness main 实测）。两种表面统一抽象为
   * 「草稿文本 + 光标偏移 + 光标定位」，keydown 拦截与编辑打断只依赖该抽象，
   * 避免 DSH 升级后插件整体静默失效（textarea 判定永远为 false）。
   */
  interface ComposerSurface {
    getDraft(): string
    getCaret(): number
    setCaretToEnd(): void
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
      const draft = surface.getDraft()
      const caret = surface.getCaret()
      if (dir === 'up' && !caretAtFirstLine(draft, caret)) return
      if (dir === 'down' && !caretAtLastLine(draft, caret)) return

      const input = currentInput()
      if (!input) return

      const result = navStep(nav.get(), dir, draft, freshEntries())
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
      // 此前在 rAF 里额外 setCaretToEnd：rAF 与官方编辑器 DOM 同步竞争，
      // 光标可能落在中间（用户实测）。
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
