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
 * SessionInput 未从 @deepseek-ai/dsh-client-runtime/client 导出（0.1.0-rc.6 实测；
 * dsh-client-ui-conversation/client 亦未导出）。按 brief 注就地声明结构类型：
 * 本插件只用 setDraft 一个动词，运行时无差异。
 */
interface SessionInputLike {
  setDraft(text: string): void
}

export const inject = ['sessions', 'conversation', 'inputTriggers', 'locale', 'slots']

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

  // ── 当前会话跟踪 ──────────────────────────────────────────────
  let current: SessionId | undefined
  ctx.effect(() => {
    const off = ctx.sessions.list.subscribe(() => {
      const id = ctx.sessions.list.getSnapshot().current
      if (id !== current) {
        current = id
        nav.reset()
      }
    })
    current = ctx.sessions.list.getSnapshot().current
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

  /** 每次按键实时派生历史条目（内存快照线性扫描；发送后自然纳入）。 */
  function freshEntries(): readonly string[] {
    try {
      if (current === undefined) return []
      const actx = ctx.sessions.scope(current)
      if (!actx) return []
      const session = ctx.sessions.sessionOf(actx)
      if (!session) return []
      // ConversationNode 并集含无 content 的节点（assistant/command/…）；
      // deriveEntries 仅对 user/steering（必有 content）解引用，结构断言安全。
      const nodes = session.getSnapshot().nodes as unknown as readonly HistoryNodeLike[]
      return deriveEntries(nodes)
    } catch {
      return []
    }
  }

  const isComposer = (el: EventTarget | null): el is HTMLTextAreaElement =>
    el instanceof HTMLTextAreaElement && el.hasAttribute('data-phase')

  // ── keydown 拦截（capture：先于 InputBar 的 bubble 处理）────────
  const onKeyDown = (e: KeyboardEvent) => {
    try {
      // 更早注册的 capture 处理器已消费该键时，不再触发本插件的 setDraft。
      if (e.defaultPrevented) return
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      if (e.isComposing || e.keyCode === 229) return
      const target = e.target
      if (!isComposer(target)) return
      if (target.readOnly || target.disabled) return
      if (!menuClosed()) return

      const dir = e.key === 'ArrowUp' ? 'up' : 'down'
      const draft = target.value
      const caret = target.selectionStart ?? draft.length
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
      // 光标移到末尾（下一帧，等官方同步 textarea value）
      const len = result.draft.length
      requestAnimationFrame(() => target.setSelectionRange(len, len))
    } catch {
      /* 插件异常绝不吞官方输入行为：放行 */
    }
  }

  // ── 编辑打断（任何输入/删除/粘贴 → 退出导航）──────────────────
  const onInput = (e: Event) => {
    try {
      if (programmatic) return
      if (!isComposer(e.target)) return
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
