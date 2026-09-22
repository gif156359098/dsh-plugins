// 设置卡片：快捷方式状态 + [创建]/[移除] + 服务/通知配置开关。
// 组件与模型同文件（brief Step 3/4 要求：createCardModel 从 card 导出以便纯逻辑单测）。
// 注意：这里只 `import type` config-store —— 它运行时有 node:fs 依赖，绝不能被打进
// client bundle（esbuild 会擦除 type-only import）。
//
// 视觉 = 官方 settings.plugin.item 卡片（PluginCard.module.css 逐条对照）：
// 边框/背景/圆角/悬停/展开态、字段行分隔线、徽标、按钮全部用官方 dsw 令牌
// （见 official.ts）。展开时卡片底色升一层（layer-3 → layer-2），与官方一致。
import { useEffect, useRef, useState } from 'react'
import { Menu, IconChevronDownOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives'
import type { DesktopConfig } from '../config-store'
import type { ApiResult, ServiceStatus, ShortcutActionResult, ShortcutStatus } from './config-api'

/** 卡片模型依赖（index.ts 装配时注入真实 HTTP 实现；测试注入 stub）。 */
export interface CardModelDeps {
  get: () => Promise<DesktopConfig | null>
  set: (cfg: DesktopConfig) => Promise<boolean>
}

export interface CardModel {
  /** 拉取服务端配置快照；失败返回 null。 */
  getSnapshot(): Promise<DesktopConfig | null>
  /** 保存配置；成功返回 true。 */
  set(cfg: DesktopConfig): Promise<boolean>
}

export function createCardModel(deps: CardModelDeps): CardModel {
  return {
    getSnapshot: () => deps.get(),
    set: async (cfg) => deps.set(cfg),
  }
}

export interface CardViewProps {
  /**
   * 页面索取的视图。`plugins.bundle.config` 只在 `page` 请求（表单本体）；
   * 保留该参数是为了对齐官方 `PluginConfigViewProps` 契约。
   */
  view?: 'summary' | 'page'
  /** 由 slot 注册注入：ctx.locale.bind(NS) 去前缀后的翻译函数（相对键，支持 {param} 插值）。 */
  t: (key: string, params?: Record<string, unknown>) => string
  /** 由 slot 注册注入：配置 get/set 模型。 */
  model: CardModel
  /** 由 slot 注册注入：快捷方式状态查询（GET /api/dsh-desktop/status）。 */
  shortcutStatus: () => Promise<ApiResult<ShortcutStatus>>
  /** 由 slot 注册注入：快捷方式创建/移除（POST /api/dsh-desktop/shortcut）。 */
  shortcutAction: (action: 'create' | 'remove') => Promise<ApiResult<ShortcutActionResult>>
  /** 由 slot 注册注入：当前服务状态查询（GET /api/dsh-desktop/service，动态端口回写）。 */
  serviceStatus: () => Promise<ApiResult<ServiceStatus>>
}

type HintKey = '' | 'card.saved' | 'card.saveFailed' | 'card.actionFailed' | 'card.copied'

/** 状态提示：key 决定文案/颜色；detail 为快捷方式操作失败的具体原因（服务端错误原文）。 */
interface Hint {
  key: HintKey
  detail?: string
}

function ToggleRow(props: {
  id: string
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
}): JSX.Element {
  return (
    <label className="dsd-row" htmlFor={props.id}>
      <span className="dsd-rowLabel">{props.label}</span>
      <input
        id={props.id}
        className="dsd-toggle"
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
    </label>
  )
}

/**
 * settings.plugin.item 设置卡片（官方 PluginCard 外观）：折叠头 + 快捷方式行 +
 * 服务/通知两组开关（改动即保存，成功提示 t("card.saved")；失败等保存链排空后重读服务端快照）。
 */
export function CardView({
  view,
  t,
  model,
  shortcutStatus,
  shortcutAction,
  serviceStatus,
}: CardViewProps): JSX.Element | null {
  const [channelOpen, setChannelOpen] = useState(false)
  const [config, setConfig] = useState<DesktopConfig | null>(null)
  const [shortcutCreated, setShortcutCreated] = useState<boolean | null>(null)
  const [service, setService] = useState<ServiceStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState<Hint>({ key: '' })
  // 改动即保存（无显式保存按钮）：PUT 串行化，避免并发请求乱序。
  // 失败时不在链内重读（重读快照早于后续排队 PUT，会把新保存的设置从 UI 覆盖掉，
  // 之后的全量 PUT 基于陈旧 UI 构造 → 服务端被静默回退，review Finding）；只标记
  // "需重同步"，等整条保存链排空后重读一次最新权威状态。
  const saveChain = useRef<Promise<void>>(Promise.resolve())
  const pendingRef = useRef(0)
  const needsResyncRef = useRef(false)
  const hintTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    let alive = true
    void model.getSnapshot().then((cfg) => {
      if (alive && cfg) setConfig(cfg)
    })
    void shortcutStatus().then((r) => {
      if (alive && r.ok) setShortcutCreated(r.value?.created ?? false)
    })
    return () => {
      alive = false
    }
  }, [model, shortcutStatus])

  // 挂载时查询当前服务状态：地址随壳动态端口变化（每次壳启动可能不同），
  // 配置表单默认展开（官方 plugins.bundle.config 页面直接显示表单），故挂载即查询。
  useEffect(() => {
    let alive = true
    void serviceStatus().then((r) => {
      if (alive && r.ok && r.value) setService(r.value)
    })
    return () => {
      alive = false
    }
  }, [serviceStatus])

  const flash = (key: Exclude<HintKey, ''>, detail?: string): void => {
    setHint({ key, detail })
    window.clearTimeout(hintTimer.current)
    hintTimer.current = window.setTimeout(() => setHint({ key: '' }), 2000)
  }

  const copyUrl = (url: string): void => {
    if (typeof navigator === 'undefined' || typeof navigator.clipboard === 'undefined') return
    void navigator.clipboard.writeText(url).then(
      () => flash('card.copied'),
      () => {
        // 剪贴板不可用（权限等）：静默忽略
      },
    )
  }

  // 保存成功不写回 config（UI 已是乐观值）；失败标记"需重同步"，等保存链排空后
  // 重读一次：成功用服务器快照刷新 UI，失败保留错误提示、不覆盖 UI
  const save = (next: DesktopConfig): void => {
    pendingRef.current += 1
    saveChain.current = saveChain.current.then(async () => {
      const ok = await model.set(next)
      if (ok) {
        flash('card.saved')
      } else {
        flash('card.saveFailed')
        needsResyncRef.current = true
      }
      pendingRef.current -= 1
      // 链尾守卫：所有排队 PUT 都已结算时才重读（重读发生在最后一次 PUT 之后）
      if (pendingRef.current === 0 && needsResyncRef.current) {
        needsResyncRef.current = false
        const fresh = await model.getSnapshot()
        // 重读期间又有新保存入队：丢弃本次结果（新链的守卫会负责重读）
        if (fresh !== null && pendingRef.current === 0) setConfig(fresh)
      }
    })
  }

  const patch = (mutate: (cfg: DesktopConfig) => DesktopConfig): void => {
    if (config === null) return
    const next = mutate(config)
    setConfig(next)
    save(next)
  }

  const runShortcutAction = async (action: 'create' | 'remove'): Promise<void> => {
    if (busy) return
    setBusy(true)
    setHint({ key: '' })
    const r = await shortcutAction(action)
    // 动作后刷新 status 与 config；remove 后若 promptedOnce 未置位不弹窗
    // （本卡片不做任何弹窗，弹窗逻辑在壳侧 Task 5）
    const st = await shortcutStatus()
    const cfg = await model.getSnapshot()
    if (st.ok) setShortcutCreated(st.value?.created ?? false)
    if (cfg) setConfig(cfg)
    setBusy(false)
    // 失败详情透出（review Finding）：服务端错误（"壳二进制未找到…"、
    // "powershell failed (code): stderr"）经 /shortcut 的 { ok, result: { ok,
    // error? } } 形状由 config-api 归一化到 value.error；顶层失败取 r.error.message。
    const detail = !r.ok ? r.error?.message : !r.value?.ok ? r.value?.error : undefined
    flash(r.ok && r.value?.ok === true ? 'card.saved' : 'card.actionFailed', detail)
  }

  const created = shortcutCreated === true
  const tone =
    hint.key === 'card.saveFailed' || hint.key === 'card.actionFailed'
      ? 'error'
      : hint.key === 'card.saved' || hint.key === 'card.copied'
        ? 'success'
        : 'muted'

  // bundle 配置只被索取 page 视图；summary 由页面自绘的标题承担
  if (view === 'summary') return null
  return (
    <div className="dsd-form">
      {config === null ? (
        <p className="dsd-status" data-tone="muted">
          …
        </p>
      ) : (
        <>
          <div className="dsd-row">
            <span className="dsd-rowLabel">{t('card.shortcutStatus')}</span>
            <span className="dsd-chip" data-state={created ? 'success' : undefined}>
              {shortcutCreated === null
                ? '…'
                : created
                  ? t('card.shortcutCreated')
                  : t('card.shortcutMissing')}
            </span>
            {created ? (
              <button
                type="button"
                className="dsd-btn dsd-btnSecondary"
                disabled={busy}
                onClick={() => void runShortcutAction('remove')}
              >
                {t('card.btnRemove')}
              </button>
            ) : (
              <button
                type="button"
                className="dsd-btn dsd-btnPrimary"
                disabled={busy}
                onClick={() => void runShortcutAction('create')}
              >
                {t('card.btnCreate')}
              </button>
            )}
          </div>

          <div className="dsd-group">
            <p className="dsd-groupTitle">{t('card.groupServer')}</p>
          </div>
          <div className="dsd-row">
            <span className="dsd-rowLabel">{t('card.serviceAddress')}</span>
            {service === null ? (
              <span className="dsd-status" data-tone="muted">
                …
              </span>
            ) : service.running && service.url !== undefined ? (
              <>
                <span className="dsd-chip" data-state="success">
                  {t('card.serviceRunning')}
                </span>
                <span className="dsd-url" title={service.url}>
                  {service.url}
                </span>
                <button
                  type="button"
                  className="dsd-btnCopy"
                  onClick={() => copyUrl(service.url as string)}
                >
                  {t('card.serviceCopy')}
                </button>
              </>
            ) : (
              <span className="dsd-status" data-tone="muted">
                {t('card.serviceNotRunning')}
              </span>
            )}
          </div>
          <ToggleRow
            id="dsh-desktop-server-auto-start"
            label={t('card.autoStart')}
            checked={config.server.autoStart}
            onChange={(v) => patch((c) => ({ ...c, server: { ...c.server, autoStart: v } }))}
          />
          <ToggleRow
            id="dsh-desktop-server-close-to-tray"
            label={t('card.closeToTray')}
            checked={config.server.closeToTray}
            onChange={(v) => patch((c) => ({ ...c, server: { ...c.server, closeToTray: v } }))}
          />

          <div className="dsd-group">
            <p className="dsd-groupTitle">{t('card.groupNotify')}</p>
          </div>
          <ToggleRow
            id="dsh-desktop-notify-enabled"
            label={t('card.notifyEnabled')}
            checked={config.notifications.enabled}
            onChange={(v) =>
              patch((c) => ({ ...c, notifications: { ...c.notifications, enabled: v } }))
            }
          />
          <ToggleRow
            id="dsh-desktop-notify-approval"
            label={t('card.notifyApproval')}
            checked={config.notifications.approval}
            onChange={(v) =>
              patch((c) => ({ ...c, notifications: { ...c.notifications, approval: v } }))
            }
          />
          <ToggleRow
            id="dsh-desktop-notify-question"
            label={t('card.notifyQuestion')}
            checked={config.notifications.question}
            onChange={(v) =>
              patch((c) => ({ ...c, notifications: { ...c.notifications, question: v } }))
            }
          />
          <ToggleRow
            id="dsh-desktop-notify-task-done"
            label={t('card.notifyTaskDone')}
            checked={config.notifications.taskDone}
            onChange={(v) =>
              patch((c) => ({ ...c, notifications: { ...c.notifications, taskDone: v } }))
            }
          />
          <ToggleRow
            id="dsh-desktop-notify-task-fail"
            label={t('card.notifyTaskFail')}
            checked={config.notifications.taskFail}
            onChange={(v) =>
              patch((c) => ({ ...c, notifications: { ...c.notifications, taskFail: v } }))
            }
          />
          <ToggleRow
            id="dsh-desktop-notify-wait-subagents"
            label={t('card.notifyWaitSubagents')}
            checked={config.notifications.waitForSubagents}
            onChange={(v) =>
              patch((c) => ({
                ...c,
                notifications: { ...c.notifications, waitForSubagents: v },
              }))
            }
          />
          <div className="dsd-row">
            <span className="dsd-rowLabel">{t('card.notifyChannel')}</span>
            <Menu
              open={channelOpen}
              portal
              align="end"
              items={[
                { id: 'shell', label: t('card.channelShell') },
                { id: 'shell+browser', label: t('card.channelBoth') },
              ]}
              selectedId={config.notifications.channel}
              onSelect={(id) => {
                patch((c) => ({
                  ...c,
                  notifications: {
                    ...c.notifications,
                    channel: id as 'shell' | 'shell+browser',
                  },
                }))
                setChannelOpen(false)
              }}
              onClose={() => setChannelOpen(false)}
              anchor={
                <button
                  type="button"
                  className="dsd-selector"
                  data-open={channelOpen}
                  aria-haspopup="menu"
                  aria-expanded={channelOpen}
                  onClick={() => setChannelOpen((v) => !v)}
                >
                  {t(
                    config.notifications.channel === 'shell'
                      ? 'card.channelShell'
                      : 'card.channelBoth',
                  )}
                  <IconChevronDownOutlineMedium size={14} />
                </button>
              }
            />
          </div>

          <div className="dsd-group">
            <p className="dsd-groupTitle">{t('card.groupSplash')}</p>
          </div>
          <ToggleRow
            id="dsh-desktop-splash-bing-wallpaper"
            label={t('card.bingWallpaper')}
            checked={config.splash.bingWallpaper}
            onChange={(v) => patch((c) => ({ ...c, splash: { ...c.splash, bingWallpaper: v } }))}
          />

          {hint.key !== '' && (
            <p role="status" className="dsd-status" data-tone={tone}>
              {hint.key === 'card.actionFailed' && hint.detail
                ? t('card.actionFailedReason', { reason: hint.detail })
                : t(hint.key)}
            </p>
          )}
        </>
      )}
    </div>
  )
}
