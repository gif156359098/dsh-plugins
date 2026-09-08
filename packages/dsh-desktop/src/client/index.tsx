// 客户端装配 — settings.plugin.item 设置卡片（Task 4）+ 会话通知桥与首次运行
// 弹窗（Task 5）。数据走插件自注册的 webServer 精确路由
// （/api/dsh-desktop/config、/status、/shortcut），零 CLI 补丁。
//
// Task 5 槽位选择：首次弹窗用 shell.overlay 自绘 modal（brief Step 3 的兜底），
// 不用 settings.onboarding。证据（已安装 0.1.0-rc.6 + 全局 dsh 安装）：
//  - onboarding 协调器只在"空首页"事实成立时挂载步骤（dsh-client-ui-settings-general
//    lib/client.js：onboardingActive = useSessions(s => s.phase === 'ready' &&
//    (s.current === undefined || s.byId[s.current]?.blank === true))）；已用过应用
//    的用户（current 存在且非 blank，插件中途安装、promptedOnce 仍为 false）
//    永远看不到该槽位 —— 与"首次运行即询问"语义不符；
//  - 步骤完成集是 SettingsRoot 组件局部 React state（completedOnboarding Set，
//    onboardingActive 变 false 即清空），不持久化，无法承载 promptedOnce 的一次性语义；
//  - 该槽位契约要求步骤自绘全部可见 chrome（含 #root inert 所有权），不省任何 modal 工作；
//    其声明方（dsh-client-ui-settings）也非本包直接依赖。
//  shell.overlay 是 list/root 无 owner props 的帧级浮层（dsh-client-ui-layout
//  lib/types/client/index.d.ts），声明方随 web 应用内置；dsh-usage-stats 已有同款
//  注册先例（ctx.slots.inject('shell.overlay', ...)）。详见 task-5-report.md。
import { useEffect, useState } from 'react'
// 真实类型导入（非仅 declare module）：把 @deepseek-ai/dsh-client-ui-slots 载入编译
// 程序 —— locales.ts 的 LocaleNamespaceMap 增强（declare module）在目标模块不在
// 程序里时会报 TS2664（与 turn-status 的差别：它经 runtime/locale 类型传递导入）。
// 同时让 t 获得官方 Translate 签名。
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import { createCardModel, CardView } from './card'
import { getConfig, putConfig, shortcutStatus, shortcutAction, serviceStatus } from './config-api'
import { NS, zh, en } from './locales'
import { SettingsTriggerContent } from './settings-trigger'
import { getDshVersion } from './version-api'
import { createBridge } from './bridge'
import type { NotifyPayload, SessionRow } from './bridge'
import { watchOverlay } from './overlay-observer'
import { createPrompt } from './prompt'
import type { PromptResult, PromptView } from './prompt'
import type { DesktopConfig } from '../config-store'
// 官方 UI 样式（dsd-* 类 + dsw 令牌），apply 时注入一次
import { injectUiCss } from './official'

// settings.plugin.item 槽位契约要求的注入集（与 dsh-turn-status 一致）+ sessions
// （ctx.sessions 由 client-runtime 以 provide("sessions", ...) 挂载，client.js:8953；
// apply 内读取 ctx.sessions.list / binding(id).session，必须在 inject 中声明等待）。
export const inject = ['slots', 'locale', 'settingsScope', 'sessions']

// ctx.sessions 最小结构面（真实类型见 dsh-client-runtime，本包沿用现有手写结构面
// 模式，不引入真实类型导入）：
//  - ISessions.list: ObservableSnapshot<SessionListState>（contract/sessions.d.ts:22，
//    contract/store.d.ts:4-7：getSnapshot()/subscribe(fn)）
//  - binding(id): SessionBinding | undefined（:126；service.d.ts:341）
//  - binding.session: SessionFace = ISession & ObservableSnapshot<ConversationSnapshot>
//    （contract/session.d.ts:96）
interface SessionListStateView {
  ids: string[]
  byId: Record<string, SessionSummaryRow>
}
interface SessionSummaryRow {
  id: string
  /** displayTitle: 持久标题 → 项目 basename → 会话 id（service.d.ts:35）。 */
  displayTitle: string
  title?: string
  running: boolean
  pendingInteraction?: 'approval' | 'plan-review' | 'question'
  completed?: boolean
  /** fork/spawn 谱系父会话（sessions.d.ts:194；root 会话缺省）。 */
  parentId?: string
  /** 会话是否作为子代理创建（service.d.ts:45）。 */
  origin?: 'subagent'
  /** 会话自身的 todo 列表投影（SessionProjectionMap.todos；null = 尚未写过）。 */
  projectionValues?: {
    todos?: readonly { content: string; status: 'pending' | 'in_progress' | 'completed' }[] | null
  }
}
interface ConversationSnapshotView {
  pending: readonly { kind: 'approval' | 'question' }[]
  turnEnds: ReadonlyMap<number, number>
  lastAgentError: string | null
}
interface SessionsFace {
  list: { getSnapshot(): SessionListStateView; subscribe(fn: () => void): () => void }
  binding(id: string): { session: { getSnapshot(): ConversationSnapshotView } } | undefined
}

// apply 的 ctx 结构面：沿用现有手写模式（Task 4），仅扩展 effect + sessions。
interface ClientCtx {
  locale: {
    register(ns: string, dict: Record<string, Record<string, string>>): void
    bind(ns: string): Translate
  }
  slots: {
    inject(slot: string, fn: () => { dispose(): void }): void
    register(opts: unknown, component: unknown): { dispose(): void }
  }
  sessions: SessionsFace
  effect(fn: () => (() => void) | void, name?: string): void
}

/** 通知实现：壳桥优先；壳缺失时按 channel 降级浏览器 Notification（brief Step 3）。 */
function createNotifyImpl(channel: () => string): (payload: NotifyPayload) => void {
  return (payload) => {
    if (typeof window === 'undefined') return
    const shell = window.__dshDesktop
    if (shell && typeof shell.notify === 'function') {
      try {
        shell.notify(payload)
      } catch {
        // 壳侧异常不影响页面
      }
      return
    }
    if (channel() === 'shell+browser' && 'Notification' in window) {
      try {
        new Notification(payload.title, { body: payload.body })
      } catch {
        // 权限/非安全上下文等环境不支持
      }
    }
  }
}

/** 弹窗视图 store：prompt 状态机（模块级纯逻辑）与 overlay 组件（React）之间的桥。 */
export interface PromptStore {
  getSnapshot(): PromptView | null
  set(view: PromptView | null): void
  subscribe(fn: () => void): () => void
}

export function createPromptStore(): PromptStore {
  let view: PromptView | null = null
  const subs = new Set<() => void>()
  return {
    getSnapshot: () => view,
    set: (v) => {
      view = v
      for (const fn of [...subs]) fn()
    },
    subscribe: (fn) => {
      subs.add(fn)
      return () => {
        subs.delete(fn)
      }
    },
  }
}

/**
 * shell.overlay 首次运行弹窗：store 有 view 时自绘 modal，null 时渲染空（浮层常驻挂载）。
 *  视觉 = 官方 primitives Modal（official.ts dsd-* 类）：遮罩模糊 + layer-2 圆角对话框
 *  + 头部标题/关闭钮 + 底部按钮组（outline/ghost/primary 对应官方 Button 变体）。
 *  创建失败时正文显示服务端错误原因（review Finding：错误曾被吞——prompt.ts 的
 *  onDone result 已带 error 字段但此前未渲染；设计 §8"显示明确原因，含缺失文件路径"）。
 */
export function FirstRunPromptOverlay(props: {
  store: PromptStore
  t: (key: string, params?: Record<string, unknown>) => string
  createShortcut: () => Promise<PromptResult>
}): JSX.Element | null {
  const { store, t, createShortcut } = props
  const [view, setView] = useState(store.getSnapshot())
  const [error, setError] = useState<string | null>(null)
  useEffect(() => store.subscribe(() => setView(store.getSnapshot())), [store])
  // 视图切换（重新弹出/关闭）时清除上次的错误残留
  useEffect(() => setError(null), [view])
  if (!view) return null
  const act = (result: PromptResult): void => view.onDone(result)
  // 头部关闭钮 = [暂不] 语义（置位 promptedOnce；不绑定 Escape——一次性询问，
  // 避免误触后永久不再提示，行为与设计 §5.1 保持一致）
  const close = (): void => act({ ok: true })
  const onCreate = (): void => {
    void createShortcut().then((result) => {
      setError(result.ok ? null : (result.error ?? null))
      act(result)
    })
  }
  return (
    <div className="dsd-overlay">
      <div className="dsd-mask" aria-hidden="true" />
      <div className="dsd-dialog" role="dialog" aria-modal="true" aria-label={t('prompt.title')}>
        <div className="dsd-dialogHeader">
          <h2 className="dsd-dialogTitle">{t('prompt.title')}</h2>
          <button
            type="button"
            className="dsd-dialogClose"
            aria-label={t('prompt.close')}
            onClick={close}
          >
            <svg width={14} height={14} viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path
                d="M3.5 3.5L10.5 10.5M10.5 3.5L3.5 10.5"
                stroke="currentColor"
                strokeWidth={1.5}
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
        <p className="dsd-dialogBody">{t('prompt.body')}</p>
        {error === null ? null : (
          <p className="dsd-dialogError" role="alert">
            {t('card.createFailed', { reason: error })}
          </p>
        )}
        <div className="dsd-dialogFooter">
          <button
            type="button"
            className="dsd-dialogBtn dsd-dialogBtnOutline"
            onClick={() => act({ ok: true })}
          >
            {t('prompt.later')}
          </button>
          <button
            type="button"
            className="dsd-dialogBtn dsd-dialogBtnGhost"
            onClick={() => act({ ok: true })}
          >
            {t('prompt.never')}
          </button>
          <button type="button" className="dsd-dialogBtn dsd-dialogBtnPrimary" onClick={onCreate}>
            {t('card.btnCreate')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function apply(ctx: ClientCtx): void {
  // 字典必须用官方语言 ID 注册（"zh"/"en"，见 locales.ts 头注释）；0.1.0 曾注册
  // "zh-CN"/"en-US" 导致 lookup 永远 miss、所有文案显示成原始 key。
  ctx.locale.register(NS, { zh, en })
  injectUiCss()
  const bound = ctx.locale.bind(NS)
  const t = (key: string, params?: Record<string, unknown>): string =>
    bound(key.startsWith(NS + '.') ? key.slice(NS.length + 1) : key, params)

  // ---- 配置快照缓存：桥 config() / 弹窗 promptedOnce() 需要同步读面 ----
  // 服务端 PUT 回显 normalizeConfig 后的完整配置（routes.ts），GET/PUT 后刷新缓存。
  let configCache: DesktopConfig | null = null
  const refreshCache = (cfg: DesktopConfig): void => {
    configCache = cfg
  }

  const model = createCardModel({
    get: async () => {
      const r = await getConfig<DesktopConfig>()
      if (r.ok && r.value) refreshCache(r.value)
      return r.ok && r.value ? r.value : null
    },
    set: async (cfg) => {
      const r = await putConfig<DesktopConfig>(cfg)
      if (r.ok && r.value) refreshCache(r.value)
      return r.ok
    },
  })

  ctx.slots.inject('settings.plugin.item', () =>
    ctx.slots.register(
      {
        name: 'settings.plugin.item',
        // rc.7 契约：keyed slot 以 settings namespace 为 key（owner 按 entryKey 派发）；
        // keyed 无 order/label（list 专属）
        key: 'desktop',
        locale: NS,
        inject: () => ({ t, model, shortcutStatus, shortcutAction, serviceStatus }),
      },
      CardView,
    ),
  )

  // ---- 会话通知桥（Task 5）：ctx.sessions 快照 → 壳 notify ----
  // list 适配：真实快照是 SessionListState（{ ids, byId, ... }），映射为 SessionRow
  // 行数组（bridge.ts 的 BridgeDep 抽象）；标题取 displayTitle ?? title ?? id
  // （service.d.ts:33-35）。session 适配：binding(id) 可能为 undefined（service.d.ts:341
  // —— 未列出/未 scope 的会话），此时提供空快照，不报错。
  const bridge = createBridge({
    list: {
      getSnapshot: (): SessionRow[] => {
        const snap = ctx.sessions.list.getSnapshot()
        return snap.ids
          .map((id) => snap.byId[id])
          .filter((s): s is SessionSummaryRow => s !== undefined)
          .map((s) => ({
            id: s.id,
            title: s.displayTitle ?? s.title ?? s.id,
            running: s.running,
            pendingInteraction: s.pendingInteraction,
            completed: s.completed,
            // fix round 2：身份字段透传（通知桥用于排除子代理的 task-done）
            parentId: s.parentId,
            origin: s.origin,
            // todo 感知：会话自身的 todo 列表投影（SessionProjectionMap.todos；
            // null = 尚未写过；缺省 = 投影不可得）
            todos: s.projectionValues?.todos ?? null,
          }))
      },
      subscribe: (fn) => ctx.sessions.list.subscribe(fn),
    },
    session: (id) => {
      const binding = ctx.sessions.binding(id)
      return {
        getSnapshot: () => {
          const snap = binding?.session.getSnapshot()
          return {
            // 真实类型是 readonly PendingInteraction[]（kind: 'approval' | 'question'，
            // pending.d.ts:16-18），结构上满足本视图的 kind 形状，这里仅收窄类型
            pending: snap ? (snap.pending as readonly { kind: 'approval' | 'question' }[]) : [],
            turnEnds: snap?.turnEnds ?? new Map<number, number>(),
            lastAgentError: snap?.lastAgentError ?? null,
          }
        },
      }
    },
    config: () => {
      // configCache 未加载（GET 未解析）→ null：桥按保守语义全关（fix round 1），
      // 启动基线 pass 不弹任何通知；配置加载后订阅变化按真实配置工作。
      if (!configCache) return null
      const n = configCache.notifications
      return {
        enabled: n.enabled,
        approval: n.approval,
        question: n.question,
        taskDone: n.taskDone,
        taskFail: n.taskFail,
        channel: n.channel,
      }
    },
    notify: createNotifyImpl(() => configCache?.notifications.channel ?? 'shell'),
    now: () => Date.now(),
    // todo 宽限补发调度：真实 setTimeout；桥 dispose/reset 时统一清理。
    setTimer: (fn, ms) => {
      const h = setTimeout(fn, ms)
      return () => clearTimeout(h)
    },
    // 通知文案走同一套字典（locales.ts notif.*）；t 已剥掉 NS 前缀
    t: (key, params) => t(key, params),
  })
  ctx.effect(() => bridge.start(), 'dsh-desktop: notify bridge')

  // ---- shell.overlay 沉浸联动（过渡期自包含实现，见 overlay-observer.ts）----
  // 核心（harness dsh-client-ui-slots/layout）未发版聚合时，由本插件 DOM 探测
  // [data-shell-overlay] 层内全屏条目并调壳桥 setOverlay；浏览器/旧壳无桥 no-op。
  ctx.effect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    return watchOverlay(document, {
      viewport: () => ({ width: window.innerWidth, height: window.innerHeight }),
      measure: (el) => el.getBoundingClientRect(),
      setOverlay: (open) => {
        const shell = window.__dshDesktop
        if (shell && typeof shell.setOverlay === 'function') {
          try {
            shell.setOverlay(open)
          } catch {
            // 壳侧异常不影响页面
          }
        }
      },
    })
  }, 'dsh-desktop: shell.overlay 沉浸联动 → setOverlay')

  // ---- 首次运行弹窗（Task 5）：promptedOnce=false 时 maybeShow ----
  // 任何环境（浏览器或壳内）都展示（设计 §5.1 浏览器优先流程：装插件 → 打开
  // Web 版 → 弹窗 → 创建快捷方式 → 之后才用壳；浏览器里创建快捷方式同样有意义）。
  const promptStore = createPromptStore()
  const createShortcutImpl = async (): Promise<PromptResult> => {
    const r = await shortcutAction('create')
    return r.ok && r.value
      ? r.value
      : { ok: false, error: r.error?.message ?? t('card.shortcutCreateFailed') }
  }
  const prompt = createPrompt({
    promptedOnce: () => configCache?.ui.promptedOnce ?? false,
    setPromptedOnce: async (v) => {
      const base = configCache
      if (!base) return false
      const next: DesktopConfig = { ...base, ui: { ...base.ui, promptedOnce: v } }
      const r = await putConfig<DesktopConfig>(next)
      if (r.ok && r.value) refreshCache(r.value)
      return r.ok
    },
    createShortcut: createShortcutImpl,
    render: (view) => promptStore.set(view),
  })

  // ---- 设置行右侧的 DSH 安装版本徽标（覆盖官方 settings.trigger 内容）----
  // 官方 SettingsRoot（sidebar.settings）把设置行内容委托给 settings.trigger 单槽
  // （TriggerContent：图标 +「设置」label）；本插件以 priority -1 覆盖并追加版本
  // 徽标到行右端（触发按钮 flex:1，徽标 margin-left:auto 贴右），按钮点击打开设置
  // 面板/连接指示/窄轨形态全部由官方 SettingsRoot 保留。版本数据：宿主
  // /api/dsh-desktop/version（argv 解析 dsh 主包 package.json.version）。
  // 防御：settings.trigger 由官方 settings UI 声明（官方 client bundle 先于用户插件
  // apply），但声明缺席时注册会抛错——捕获后静默跳过，仅无徽标、其余功能照常。
  try {
    ctx.slots.inject('settings.trigger', () =>
      ctx.slots.register(
        {
          name: 'settings.trigger',
          priority: -1,
          locale: NS,
          inject: () => ({
            t,
            version: async () => {
              const r = await getDshVersion()
              return r.ok ? (r.value ?? null) : null
            },
          }),
        },
        SettingsTriggerContent,
      ),
    )
  } catch {
    // settings.trigger 槽未声明（官方 settings UI 未加载）：跳过版本徽标注册
  }

  ctx.slots.inject('shell.overlay', () =>
    ctx.slots.register(
      {
        name: 'shell.overlay',
        id: 'dsh-desktop',
        order: 40,
        locale: NS,
        inject: () => ({ store: promptStore, t, createShortcut: createShortcutImpl }),
      },
      FirstRunPromptOverlay,
    ),
  )

  // 配置异步到达后判定：无环境 gate（review Finding：曾被 window.__dshDesktop 条件
  // 挡住，浏览器用户永远看不到弹窗，与 README E2E 步骤 2 自相矛盾——设计 §5.1 是
  // 浏览器优先流程）。promptedOnce 状态机不变；弹窗与 notify 桥的 gate 相互独立：
  // 通知仍按 channel 配置在壳桥与浏览器 Notification 之间降级（createNotifyImpl）。
  void model.getSnapshot().then((cfg) => {
    if (cfg && !cfg.ui.promptedOnce && typeof window !== 'undefined') {
      prompt.maybeShow()
    }
  })
}
