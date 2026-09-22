// 客户端装配 — plugins.bundle.config 配置表单（Task 4）+ 会话通知桥与首次运行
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
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createNotifyBridge } from './notify/bridge'
import type { NotifyPayload } from './notify/bridge'
import { buildListState, type JobRows } from './notify/signals'
import type { NotifyConfig } from './notify/policy'
import { watchOverlay } from './overlay-observer'
import { createPrompt } from './prompt'
import type { PromptResult, PromptView } from './prompt'
import type { DesktopConfig } from '../config-store'
// 官方 UI 样式（dsd-* 类 + dsw 令牌），apply 时注入一次
import { injectUiCss } from './official'
// 官方会话 UI 状态类型（type-only；0.1.6-alpha.2 起 pendingInteractions 移除，
// 会话的 running / pendingInteraction / completionUnread 统一由 sessionStatus 提供）
import type { UiSession } from '@deepseek-ai/dsh-client-ui-session/client'

// plugins.bundle.config 槽位契约要求的注入集 + sessions（ctx.sessions 由 client-runtime
// 以 provide("sessions", ...) 挂载；apply 内读取 ctx.sessions.list / binding(id).session，
// 必须在 inject 中声明等待）。
// 0.1.7-alpha.1：settingsScope 服务已随官方 settings 服务重写消失（SettingsScope →
// ConfigForm / ctx.configForms）。本插件的配置自管（插件数据目录 config.json +
// /desktop/* 路由），本来就没读过该服务 —— 旧版写在 inject 里只是历史残留，
// 而 inject 声明一个不存在的服务会让整个插件 fiber 不激活，故必须删掉。
export const inject = ['slots', 'locale', 'sessions']

// ctx.sessions 直接使用官方类型（type-only import，运行时不引入依赖）：
// 官方字段改名/消失会变成编译错误 —— 教训：0.1.5 起客户端会话行已无 pendingInteraction
// （迁到 uiSession.pendingInteractions），0.1.6-alpha.2 起该 observable 又被移除、行字段
// completed 也被移除（两者合并进 uiSession.sessionStatus），手写结构面会让「权限申请/
// 提问/完成」通知静默失效 —— 故 uiSession 侧同样以官方 UiSession 类型断言。
type SessionsFace = ISessions

/** 官方转发事件通道（@deepseek-ai/dsh-api-gateway 提供 remote 服务）。 */
interface RemoteFace {
  $on(event: string, fn: (...args: never[]) => void): () => void
}

/**
 * 官方会话 UI 状态源（dsh-client-ui-session 的 ctx.uiSession.sessionStatus）。
 * 类型直接取自官方 UiSession，字段改名即编译错误。0.1.6-alpha.2 起取代
 * pendingInteractions（待用户交互）与会话行的 completed（完成未读）。
 */
type StatusFace = UiSession['sessionStatus']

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
  /** cordis 动态注入：回调在依赖服务就绪时执行（未就绪则等待，不阻塞插件加载）。 */
  inject(deps: string[], callback: (injected: unknown) => void): void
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

  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        // 0.1.6-alpha.2 契约：插件自带的配置注册在侧栏「插件」页声明的 keyed slot，键为
        // 组合包名（本包在 profile 的 dsh.profile.bundles 里，patch 行 id 即包名）；
        // 旧的 keyed settings.plugin.item（键为 settings namespace）随该版删除，
        // 设置里的「插件」分区只保留只读清单。**注意**：本文件的 ClientCtx 是手写结构
        // 类型，slot 名不受编译器保护 —— 改槽位时必须手工核对该常量。
        key: '@gif156359098/dsh-desktop',
        locale: NS,
        inject: () => ({ t, model, shortcutStatus, shortcutAction, serviceStatus }),
      },
      CardView,
    ),
  )

  // ---- 会话通知桥：官方信号 → 判定（notify/policy）→ 壳系统通知 ----
  // 服务捕获：remote（官方转发的 api-session/activity|status|error）与 uiSession
  // （待处理交互）走 ctx.inject 动态注入 —— 服务缺席时通知降级（仍凭列表边沿 +
  // 子代理家族聚合工作），且插件其余功能（设置卡片 / 首启弹窗 / 沉浸联动）不受影响。
  // 桥必须在注入回调【内部】创建。ctx.inject 的回调是延迟执行的（实测 dsh
  // 0.1.5-rc.2：remote / uiSession 比插件 apply 晚 4~6ms 才到达），在回调外同步
  // 读取只能永久拿到「服务缺席」的兜底值 —— 2026-09-11 重构引入的「权限申请 /
  // AI 提问通知静默失效」正源于此（旧版从同步的会话列表行直读，不受此时序影响）。
  const startNotify = (remote: RemoteFace, status: StatusFace): void => {
    // 官方 job 花名册（可选服务，ctx.get 而非硬 inject：缺席不应阻断通知桥）。
    // 0.1.7-alpha.1 起 IJobs.state 是 JobsSource，rows 只覆盖**被观察**的会话
    // （官方 job 流按会话引用计数，见 notify/signals.ts 文件头），故这里按尽力而为读。
    const jobs = (():
      { getSnapshot(): { rows: JobRows }; subscribe(fn: () => void): () => void } | undefined => {
      try {
        // cordis Context.get(name) 不在本插件声明的 ClientCtx 面上（本地最小接口），
        // 故经 unknown 取；服务缺席时 get 返回 undefined。
        const service = (ctx as unknown as { get(name: string): unknown }).get('jobs')
        return (service as { state?: unknown } | undefined)?.state as
          { getSnapshot(): { rows: JobRows }; subscribe(fn: () => void): () => void } | undefined
      } catch {
        return undefined
      }
    })()
    const jobsRows = (): JobRows => {
      try {
        return jobs?.getSnapshot().rows ?? {}
      } catch {
        return {}
      }
    }
    const bridge = createNotifyBridge({
      // 列表适配：官方 SessionListState + job 花名册 → 判定事实（buildListState 归一化）
      list: {
        // 行事实 + 官方会话 UI 状态（完成未读 completionUnread 由 sessionStatus 提供）
        getSnapshot: () =>
          buildListState(ctx.sessions.list.getSnapshot(), status.getSnapshot(), jobsRows()),
        // 会话列表与 job 花名册是两条独立流，任一变化都要重新判定
        subscribe: (fn) => {
          const offList = ctx.sessions.list.subscribe(fn)
          const offJobs = jobs?.subscribe(fn)
          return () => {
            offList()
            offJobs?.()
          }
        },
      },
      // 官方转发事件通道（api-gateway 的 remote.$on，事件名见 session-controller 客户端）
      remote: { on: (event, handler) => remote.$on(event, handler) },
      // 官方会话 UI 状态源（ctx.uiSession.sessionStatus）
      status,
      session: (id) => {
        // binding 可能为 undefined（未列出 / 未 scope 的会话）→ 视为无失败信息
        const binding = ctx.sessions.binding(id as SessionId)
        return {
          getSnapshot: () => ({
            lastAgentError: binding?.session.getSnapshot().lastAgentError ?? null,
          }),
        }
      },
      config: (): NotifyConfig | null => {
        // configCache 未加载（GET 未解析）→ null：桥按保守语义静默，且不消费纪元；
        // 配置加载后订阅变化按真实配置工作。
        if (!configCache) return null
        const n = configCache.notifications
        return {
          enabled: n.enabled,
          approval: n.approval,
          question: n.question,
          taskDone: n.taskDone,
          taskFail: n.taskFail,
          waitForSubagents: n.waitForSubagents,
        }
      },
      notify: createNotifyImpl(() => configCache?.notifications.channel ?? 'shell'),
      now: () => Date.now(),
      // 判定复查调度（settle 去抖 / stuck 兜底）：真实 setTimeout；dispose 时统一清理。
      setTimer: (fn, ms) => {
        const h = setTimeout(fn, ms)
        return () => clearTimeout(h)
      },
      // 通知文案走同一套字典（locales.ts notif.*）；t 已剥掉 NS 前缀
      t: (key, params) => t(key, params),
    })
    ctx.effect(() => bridge.start(), 'dsh-desktop: notify bridge')
  }
  // 注入回调内创建 = 服务就绪后才建桥；服务永久缺席时通知不可用，但插件其余功能
  // （设置卡片 / 首启弹窗 / 沉浸联动）照常 —— 与官方 ui-approval 的 inject 语义一致。
  ctx.inject(['remote', 'uiSession'], (injected) => {
    const ui = (injected as { uiSession: UiSession }).uiSession
    startNotify((injected as { remote: RemoteFace }).remote, ui.sessionStatus)
  })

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
