// 设置卡片：快捷方式状态 + [创建]/[移除] + 服务/通知配置开关。
// 组件与模型同文件（brief Step 3/4 要求：createCardModel 从 card 导出以便纯逻辑单测）。
// 注意：这里只 `import type` config-store —— 它运行时有 node:fs 依赖，绝不能被打进
// client bundle（esbuild 会擦除 type-only import）。
import { useEffect, useRef, useState } from "react"
import type { CSSProperties } from "react"
import type { DesktopConfig } from "../config-store"
import type { ApiResult, ShortcutActionResult, ShortcutStatus } from "./config-api"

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
  /** 由 slot 注册注入：ctx.locale.bind(NS) 去前缀后的翻译函数（相对键，支持 {param} 插值）。 */
  t: (key: string, params?: Record<string, unknown>) => string
  /** 由 slot 注册注入：配置 get/set 模型。 */
  model: CardModel
  /** 由 slot 注册注入：快捷方式状态查询（GET /api/dsh-desktop/status）。 */
  shortcutStatus: () => Promise<ApiResult<ShortcutStatus>>
  /** 由 slot 注册注入：快捷方式创建/移除（POST /api/dsh-desktop/shortcut）。 */
  shortcutAction: (action: "create" | "remove") => Promise<ApiResult<ShortcutActionResult>>
}

type HintKey = "" | "saved" | "saveFailed" | "actionFailed"

/** 状态提示：key 决定文案/颜色；detail 为快捷方式操作失败的具体原因（服务端错误原文）。 */
interface Hint {
  key: HintKey
  detail?: string
}

const styles: Record<string, CSSProperties> = {
  card: { listStyle: "none", margin: 0, padding: 0 },
  header: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    width: "100%",
    border: 0,
    background: "transparent",
    padding: "12px 4px",
    cursor: "pointer",
    textAlign: "left",
  },
  headText: { flex: 1, display: "flex", flexDirection: "column", gap: 2, minWidth: 0 },
  name: { fontSize: 14, fontWeight: 600, color: "var(--ds-color-text-primary, #1f2329)" },
  description: { fontSize: 12, color: "var(--ds-color-text-secondary, #6b7280)" },
  chevron: { flexShrink: 0, color: "var(--ds-color-text-secondary, #6b7280)", transition: "transform 0.15s ease" },
  body: { display: "flex", flexDirection: "column", gap: 10, padding: "4px 4px 12px" },
  row: { display: "flex", alignItems: "center", gap: 8, fontSize: 13, minHeight: 28 },
  rowLabel: { flex: 1, color: "var(--ds-color-text-primary, #1f2329)" },
  shortcutState: { color: "var(--ds-color-text-secondary, #6b7280)" },
  button: {
    border: "1px solid var(--ds-color-border, #d9dce1)",
    borderRadius: 6,
    background: "var(--ds-color-surface-2, #f5f6f8)",
    padding: "4px 10px",
    fontSize: 12,
    cursor: "pointer",
  },
  group: { fontSize: 12, fontWeight: 600, color: "var(--ds-color-text-secondary, #6b7280)", marginTop: 4 },
  select: {
    border: "1px solid var(--ds-color-border, #d9dce1)",
    borderRadius: 6,
    background: "var(--ds-color-surface-2, #f5f6f8)",
    padding: "4px 8px",
    fontSize: 12,
  },
  saved: { margin: 0, fontSize: 12, color: "var(--ds-color-success, #2f9e44)" },
  error: { margin: 0, fontSize: 12, color: "var(--ds-color-danger, #e5484d)" },
  loading: { margin: 0, fontSize: 12, color: "var(--ds-color-text-secondary, #6b7280)" },
}

function ToggleRow(props: {
  id: string
  label: string
  checked: boolean
  onChange: (value: boolean) => void
}): JSX.Element {
  return (
    <label style={styles.row} htmlFor={props.id}>
      <input
        id={props.id}
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span style={styles.rowLabel}>{props.label}</span>
    </label>
  )
}

/**
 * settings.plugin.item 设置卡片（官方 <li> 卡片外观）：折叠头 + 快捷方式行 +
 * 服务/通知两组开关（改动即保存，成功提示 t("saved")；失败等保存链排空后重读服务端快照）。
 */
export function CardView({ t, model, shortcutStatus, shortcutAction }: CardViewProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const [config, setConfig] = useState<DesktopConfig | null>(null)
  const [shortcutCreated, setShortcutCreated] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState<Hint>({ key: "" })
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

  const flash = (key: Exclude<HintKey, "">, detail?: string): void => {
    setHint({ key, detail })
    window.clearTimeout(hintTimer.current)
    hintTimer.current = window.setTimeout(() => setHint({ key: "" }), 2000)
  }

  // 保存成功不写回 config（UI 已是乐观值）；失败标记"需重同步"，等保存链排空后
  // 重读一次：成功用服务器快照刷新 UI，失败保留错误提示、不覆盖 UI
  const save = (next: DesktopConfig): void => {
    pendingRef.current += 1
    saveChain.current = saveChain.current.then(async () => {
      const ok = await model.set(next)
      if (ok) {
        flash("saved")
      } else {
        flash("saveFailed")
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

  const runShortcutAction = async (action: "create" | "remove"): Promise<void> => {
    if (busy) return
    setBusy(true)
    setHint({ key: "" })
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
    flash(r.ok && r.value?.ok === true ? "saved" : "actionFailed", detail)
  }

  const created = shortcutCreated === true

  return (
    <li style={styles.card}>
      <button
        type="button"
        style={styles.header}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span style={styles.headText}>
          <span style={styles.name}>{t("cardTitle")}</span>
          <span style={styles.description}>{t("cardDesc")}</span>
        </span>
        <svg
          style={{ ...styles.chevron, transform: open ? "rotate(180deg)" : "none" }}
          width={14}
          height={14}
          viewBox="0 0 14 14"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M11.8486 5.5L7.42429 9.92429C7.18997 10.1586 6.81003 10.1586 6.57571 9.92429L2.15142 5.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
          />
        </svg>
      </button>
      {open && (
        <div style={styles.body}>
          {config === null ? (
            <p style={styles.loading}>…</p>
          ) : (
            <>
              <div style={styles.row}>
                <span style={styles.rowLabel}>{t("shortcutStatus")}</span>
                <span style={styles.shortcutState}>
                  {shortcutCreated === null ? "…" : created ? t("shortcutCreated") : t("shortcutMissing")}
                </span>
                {created ? (
                  <button
                    type="button"
                    style={styles.button}
                    disabled={busy}
                    onClick={() => void runShortcutAction("remove")}
                  >
                    {t("btnRemove")}
                  </button>
                ) : (
                  <button
                    type="button"
                    style={styles.button}
                    disabled={busy}
                    onClick={() => void runShortcutAction("create")}
                  >
                    {t("btnCreate")}
                  </button>
                )}
              </div>

              <div style={styles.group}>{t("groupServer")}</div>
              <ToggleRow
                id="dsh-desktop-server-auto-start"
                label={t("autoStart")}
                checked={config.server.autoStart}
                onChange={(v) => patch((c) => ({ ...c, server: { ...c.server, autoStart: v } }))}
              />
              <ToggleRow
                id="dsh-desktop-server-stop-on-close"
                label={t("stopOnWindowClose")}
                checked={config.server.stopOnWindowClose}
                onChange={(v) => patch((c) => ({ ...c, server: { ...c.server, stopOnWindowClose: v } }))}
              />

              <div style={styles.group}>{t("groupNotify")}</div>
              <ToggleRow
                id="dsh-desktop-notify-enabled"
                label={t("notifyEnabled")}
                checked={config.notifications.enabled}
                onChange={(v) => patch((c) => ({ ...c, notifications: { ...c.notifications, enabled: v } }))}
              />
              <ToggleRow
                id="dsh-desktop-notify-approval"
                label={t("notifyApproval")}
                checked={config.notifications.approval}
                onChange={(v) => patch((c) => ({ ...c, notifications: { ...c.notifications, approval: v } }))}
              />
              <ToggleRow
                id="dsh-desktop-notify-question"
                label={t("notifyQuestion")}
                checked={config.notifications.question}
                onChange={(v) => patch((c) => ({ ...c, notifications: { ...c.notifications, question: v } }))}
              />
              <ToggleRow
                id="dsh-desktop-notify-task-done"
                label={t("notifyTaskDone")}
                checked={config.notifications.taskDone}
                onChange={(v) => patch((c) => ({ ...c, notifications: { ...c.notifications, taskDone: v } }))}
              />
              <ToggleRow
                id="dsh-desktop-notify-task-fail"
                label={t("notifyTaskFail")}
                checked={config.notifications.taskFail}
                onChange={(v) => patch((c) => ({ ...c, notifications: { ...c.notifications, taskFail: v } }))}
              />
              <div style={styles.row}>
                <span style={styles.rowLabel}>{t("notifyChannel")}</span>
                <select
                  style={styles.select}
                  value={config.notifications.channel}
                  onChange={(e) =>
                    patch((c) => ({
                      ...c,
                      notifications: { ...c.notifications, channel: e.target.value as "shell" | "shell+browser" },
                    }))
                  }
                >
                  <option value="shell">{t("channelShell")}</option>
                  <option value="shell+browser">{t("channelBoth")}</option>
                </select>
              </div>

              {hint.key !== "" && (
                <p role="status" style={hint.key === "saveFailed" || hint.key === "actionFailed" ? styles.error : styles.saved}>
                  {hint.key === "actionFailed" && hint.detail
                    ? t("actionFailedReason", { reason: hint.detail })
                    : t(hint.key)}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </li>
  )
}
