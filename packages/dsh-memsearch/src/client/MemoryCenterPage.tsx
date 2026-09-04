import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Menu, IconChevronDownOutline14 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { LlmProviderEntry, LlmReasoningInfo, MemsearchApi } from './api.js'
import { CandidateList } from './CandidateList.js'
import { MemoryBrowser } from './MemoryBrowser.js'
import type { Candidate } from './types.js'
import styles from './memory-center.module.css'

export interface MemoryCenterPageProps {
  /** settings.section owner share：关闭设置面板（当前页面不需要，保留类型兼容） */
  close?: () => void
  /** settingsScope（命名空间未就绪时静默不渲染） */
  scope: SettingsScope<unknown>
  api: MemsearchApi
  t: (key: string, params?: Record<string, string>) => string
  locale: 'zh' | 'en'
}

export type Mode = 'memsearch-local' | 'dsh-default' | 'dsh-model'

/** 旧值（v0.1.x）→ 新枚举归一化（与 host model.ts 的 normalizeSummarizeMode 保持一致）。 */
function normalizeMode(raw: unknown): Mode {
  if (raw === 'memsearch-local' || raw === 'dsh-default' || raw === 'dsh-model') return raw
  if (raw === 'custom-llm') return 'memsearch-local'
  return 'dsh-default'
}

/** 固定选项（不依赖 DSH 模型枚举）；已配置模型在下方平铺。labelKey/hintKey 为
 *  字典键（枚举值是 'memsearch-local'/'dsh-default' 字符串，不能直接拼成 key）。 */
const FIXED_MODES: { value: Mode; labelKey: string; hintKey: string }[] = [
  { value: 'memsearch-local', labelKey: 'config.mode.local', hintKey: 'config.mode.localHint' },
  { value: 'dsh-default', labelKey: 'config.mode.default', hintKey: 'config.mode.defaultHint' },
]

/** 下拉 hint 文案键：dsh-model 用通用提示，其余用各自 hint。 */
function modeHintKey(mode: Mode): string {
  return mode === 'dsh-model'
    ? 'config.mode.modelHint'
    : (FIXED_MODES.find((m) => m.value === mode)?.hintKey ?? 'config.mode.modelHint')
}

/**
 * 记忆中心设置页（root 作用域，无会话上下文）：
 * 状态卡（CLI 检测 + 配置表单）+ 候选卡（默认项目）+ 全局记忆文件浏览卡
 * （~/.memsearch/config.toml [[scopes]] 的可写目录）。工作区记忆文件在会话页「记忆」tab。
 */
export function MemoryCenterPage({ scope, api, t }: MemoryCenterPageProps) {
  const scopeState = useSyncExternalStore(
    (fn) => scope.subscribe(fn),
    () => scope.getSnapshot(),
  )
  const ready = scopeState.status === 'ready'

  // 候选与 toast 状态
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({})
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // 环境信息：CLI 状态 + 默认项目（候选卡用）+ 全局记忆目录列表（浏览卡用）
  const [env, setEnv] = useState<{
    cliOk: boolean
    dir: string
    globalDirs: { name: string; dir: string }[]
  } | null>(null)
  const [globalDir, setGlobalDir] = useState<string | null>(null)
  const [dirOpen, setDirOpen] = useState(false)

  const load = (): void => {
    setCandidates(null)
    api
      .listCandidates('', env?.dir ?? '')
      .then(setCandidates)
      .catch(() => setCandidates([]))
  }

  useEffect(() => {
    if (!ready) return
    // 设置页为 root 作用域（无 sessionId）：env 返回默认项目 + 全局记忆目录（[[scopes]] paths）。
    api
      .env('')
      .then((data) => {
        setEnv({ cliOk: data.cliOk, dir: data.dir, globalDirs: data.globalDirs ?? [] })
        // 默认浏览第一个全局目录（scope 可配置多个路径，取首个；用户可下拉切换）
        setGlobalDir((prev) => prev ?? data.globalDirs?.[0]?.dir ?? null)
      })
      .catch(() => setEnv(null))
  }, [ready, api])

  // env 加载完成（默认项目确定）后拉候选
  useEffect(() => {
    if (!ready || env === null) return
    load()
  }, [ready, env, api])

  useEffect(() => {
    if (toast === null) return
    toastTimer.current = setTimeout(() => setToast(null), 4000)
    return () => {
      if (toastTimer.current !== undefined) clearTimeout(toastTimer.current)
    }
  }, [toast])

  if (!ready) return null

  const visible = (candidates ?? []).filter((c) => !dismissed[c.name])

  const showToast = (kind: 'ok' | 'err', text: string): void => setToast({ kind, text })

  return (
    <div className={styles.section}>
      <h2 className={styles.heading}>{t('nav')}</h2>
      <p className={styles.intro}>{t('page.intro')}</p>

      {/* 状态与配置卡：settingsScope 读写（scope.set 逐字段写） */}
      <ConfigCard scope={scope} api={api} t={t} env={env} />

      {/* 技能候选卡（按默认项目展示；root 作用域无 live session，Review/Install 禁用） */}
      <div className={styles.card}>
        <div className={styles.cardHead}>
          <span className={styles.cardTitle}>{t('candidates.title')}</span>
          <span className={styles.spacer} />
          <button type="button" className={styles.save} onClick={load}>
            {t('candidates.refresh')}
          </button>
        </div>
        <div className={styles.cardBody}>
          <CandidateList
            api={api}
            sessionId=""
            candidates={visible}
            busy={busy}
            onBusy={setBusy}
            onToast={showToast}
            onDismiss={(name) => setDismissed((prev) => ({ ...prev, [name]: true }))}
            onInstalled={() => {
              setTimeout(load, 2500)
            }}
            // 设置页为 root 作用域（sessionId=""），skill-review 无 live agent 可排队，禁用 Review/Install
            actionsDisabled
            t={t}
          />
        </div>
      </div>

      {/* 全局记忆文件浏览卡：root 作用域无会话，浏览 [[scopes]] 可写目录（跨项目 personal/global 记忆） */}
      <div className={styles.card}>
        <div className={styles.cardHead}>
          <span className={styles.cardTitle}>{t('browser.title')}</span>
          <span className={styles.spacer} />
          {env !== null && env.globalDirs.length > 1 && (
            <Menu
              open={dirOpen}
              portal
              align="end"
              items={env.globalDirs.map((g) => ({ id: g.dir, label: `${g.name} — ${g.dir}` }))}
              selectedId={globalDir ?? undefined}
              onSelect={(id) => {
                setGlobalDir(id)
                setDirOpen(false)
              }}
              onClose={() => setDirOpen(false)}
              anchor={
                <button
                  type="button"
                  className={styles.selector}
                  data-open={dirOpen}
                  aria-haspopup="menu"
                  aria-expanded={dirOpen}
                  onClick={() => setDirOpen((v) => !v)}
                >
                  {env.globalDirs.find((g) => g.dir === globalDir)?.name ??
                    env.globalDirs[0]?.name ??
                    ''}
                  <IconChevronDownOutline14 size={14} />
                </button>
              }
            />
          )}
        </div>
        <div className={styles.cardBody}>
          {env !== null && env.globalDirs.length === 0 ? (
            <p className={styles.hint}>{t('browser.globalEmpty')}</p>
          ) : globalDir !== null ? (
            <MemoryBrowser api={api} sessionId="" dir={globalDir} t={t} />
          ) : (
            <p className={styles.hint}>{t('browser.loading')}</p>
          )}
        </div>
      </div>

      {toast !== null && (
        <div
          className={styles.toast + ' ' + (toast.kind === 'err' ? styles.toastErr : styles.toastOk)}
          role="status"
        >
          {toast.text}
        </div>
      )}
    </div>
  )
}

/** 状态与配置卡：CLI 状态徽标 + 默认项目记忆目录 + 配置字段（staged 编辑，保存时逐字段 scope.set）。 */
function ConfigCard({
  scope,
  api,
  t,
  env,
}: {
  scope: SettingsScope<unknown>
  api: MemsearchApi
  t: (key: string, params?: Record<string, string>) => string
  env: { cliOk: boolean; dir: string; globalDirs: { name: string; dir: string }[] } | null
}) {
  const state = useSyncExternalStore(
    (fn) => scope.subscribe(fn),
    () => scope.getSnapshot(),
  )
  const [draft, setDraft] = useState<{
    captureEnabled: boolean
    injectEnabled: boolean
    summarizeEnabled: boolean
    summarizeMode: Mode
    summarizeProvider: string
    summarizeModel: string
    summarizeReasoningEffort: string
    summarizeMaxAttempts: number
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [modeOpen, setModeOpen] = useState(false)
  const [effortOpen, setEffortOpen] = useState(false)
  // 思考档位元数据：null = 无声明/查询失败/未选模型；Map 缓存避免重复解析。
  const [reasoning, setReasoning] = useState<LlmReasoningInfo | null>(null)
  const reasoningCache = useRef(new Map<string, LlmReasoningInfo | null>())
  // DSH 已配置模型（host 枚举 ctx.llm；null = 加载中，[] = llm 缺席/无模型）。
  const [providers, setProviders] = useState<LlmProviderEntry[] | null>(null)

  useEffect(() => {
    let cancelled = false
    api
      .listModels()
      .then((list) => {
        if (!cancelled) setProviders(list)
      })
      .catch(() => {
        if (!cancelled) setProviders([])
      })
    return () => {
      cancelled = true
    }
  }, [api])

  const value = (state.value ?? {}) as {
    captureEnabled?: boolean
    injectEnabled?: boolean
    summarizeEnabled?: boolean
    summarizeMode?: unknown
    summarizeProvider?: string
    summarizeModel?: string
    summarizeReasoningEffort?: string
    summarizeMaxAttempts?: number
  }
  const effective = draft ?? {
    captureEnabled: value.captureEnabled !== false,
    injectEnabled: value.injectEnabled !== false,
    summarizeEnabled: value.summarizeEnabled !== false,
    summarizeMode: normalizeMode(value.summarizeMode),
    summarizeProvider: value.summarizeProvider ?? '',
    summarizeModel: value.summarizeModel ?? '',
    summarizeReasoningEffort: value.summarizeReasoningEffort ?? '',
    summarizeMaxAttempts:
      typeof value.summarizeMaxAttempts === 'number' && value.summarizeMaxAttempts >= 1
        ? Math.min(10, Math.round(value.summarizeMaxAttempts))
        : 3,
  }
  // 思考档位：选中 dsh-model 模型后懒加载其声明（切换模型重置已选档位）。
  const reasoningProvider =
    effective.summarizeMode === 'dsh-model' ? effective.summarizeProvider : ''
  const reasoningModel = effective.summarizeMode === 'dsh-model' ? effective.summarizeModel : ''
  useEffect(() => {
    if (!reasoningProvider || !reasoningModel) {
      setReasoning(null)
      return
    }
    const key = reasoningProvider + '/' + reasoningModel
    const cached = reasoningCache.current.get(key)
    if (cached !== undefined) {
      setReasoning(cached)
      return
    }
    let cancelled = false
    setReasoning(null)
    api
      .modelInfo(reasoningProvider, reasoningModel)
      .then((info) => {
        reasoningCache.current.set(key, info)
        if (!cancelled) setReasoning(info)
      })
      .catch(() => {
        reasoningCache.current.set(key, null)
        if (!cancelled) setReasoning(null)
      })
    return () => {
      cancelled = true
    }
  }, [api, reasoningProvider, reasoningModel])
  const dirty = draft !== null
  const set = (patch: Partial<typeof effective>): void => {
    setDraft((prev) => ({ ...(prev ?? effective), ...patch }))
    setFailed(null)
  }
  const save = async (): Promise<void> => {
    if (!dirty || saving) return
    setSaving(true)
    setFailed(null)
    try {
      await scope.set('captureEnabled', effective.captureEnabled)
      await scope.set('injectEnabled', effective.injectEnabled)
      await scope.set('summarizeEnabled', effective.summarizeEnabled)
      await scope.set('summarizeMode', effective.summarizeMode)
      await scope.set('summarizeProvider', effective.summarizeProvider)
      await scope.set('summarizeModel', effective.summarizeModel)
      await scope.set('summarizeReasoningEffort', effective.summarizeReasoningEffort)
      await scope.set(
        'summarizeMaxAttempts',
        Math.max(1, Math.min(10, Math.round(effective.summarizeMaxAttempts))),
      )
      setDraft(null)
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  // 下拉 value：固定选项用模式名，已配置模型用 `dsh-model:provider/model`。
  const modeValue =
    effective.summarizeMode === 'dsh-model' &&
    effective.summarizeProvider &&
    effective.summarizeModel
      ? `dsh-model:${effective.summarizeProvider}/${effective.summarizeModel}`
      : effective.summarizeMode
  const selectMode = (raw: string): void => {
    if (raw === 'memsearch-local' || raw === 'dsh-default') {
      set({
        summarizeMode: raw,
        summarizeProvider: '',
        summarizeModel: '',
        summarizeReasoningEffort: '',
      })
      return
    }
    const m = /^dsh-model:(.+)\/(.+)$/.exec(raw)
    if (m) {
      // 切换模型：不同模型的档位集合不通用，重置已选档位（重选同一模型不重置）。
      const changed = effective.summarizeProvider !== m[1] || effective.summarizeModel !== m[2]
      set({
        summarizeMode: 'dsh-model',
        summarizeProvider: m[1],
        summarizeModel: m[2],
        ...(changed ? { summarizeReasoningEffort: '' } : {}),
      })
    }
  }
  // 已保存的 dsh-model 若不在当前枚举中（provider 后删），补一个选项保证可见。
  const savedModelMissing =
    providers !== null &&
    modeValue.startsWith('dsh-model:') &&
    !providers.some((p) => p.models.some((m) => `dsh-model:${p.id}/${m.id}` === modeValue))

  // 下拉 item 列表：固定模式 + 分隔线 + 「已配置模型」分组标题 + 模型行 + 占位提示
  // （官方 primitives Menu 的 MenuEntry 支持 separator/label 行，语义同原生 optgroup 分组）。
  const modelItems: MenuEntry[] = [
    ...FIXED_MODES.map((m) => ({ id: m.value, label: t(m.labelKey) })),
  ]
  if ((providers ?? []).length > 0) {
    modelItems.push({ type: 'separator', id: 'dms-models-sep' })
    modelItems.push({ type: 'label', id: 'dms-models-label', text: t('config.mode.modelsDivider') })
    for (const p of providers ?? []) {
      for (const m of p.models) {
        modelItems.push({ id: `dsh-model:${p.id}/${m.id}`, label: `${p.name} · ${m.name}` })
      }
    }
  }
  if (providers !== null && providers.length === 0) {
    modelItems.push({ type: 'label', id: 'dms-nomodels-label', text: t('config.mode.noModels') })
  }
  if (savedModelMissing) {
    modelItems.push({
      id: modeValue,
      label: t('config.mode.savedModel', { model: modeValue.slice('dsh-model:'.length) }),
    })
  }
  // 触发器显示当前选中项的 label（与 disabled option 的文本一致）。
  const modeLabel =
    (modelItems.find((e) => !('type' in e) && e.id === modeValue) as { label?: string } | undefined)
      ?.label ?? modeValue

  // 思考档位下拉：仅当所选模型声明了 efforts 时渲染；默认项标注 adapter 配置的默认档位名。
  const defaultEffortName =
    reasoning && reasoning.defaultEffort
      ? (reasoning.efforts.find((e) => e.id === reasoning.defaultEffort)?.name ??
        reasoning.defaultEffort)
      : ''
  const effortItems: MenuEntry[] = [
    {
      id: '',
      label: defaultEffortName
        ? t('config.effortDefaultNamed', { name: defaultEffortName })
        : t('config.effortDefault'),
    },
    ...(reasoning?.efforts ?? []).map((e) => ({ id: e.id, label: e.name })),
  ]
  const effortLabel =
    effective.summarizeReasoningEffort !== ''
      ? ((
          effortItems.find((e) => !('type' in e) && e.id === effective.summarizeReasoningEffort) as
            { label?: string } | undefined
        )?.label ?? effective.summarizeReasoningEffort)
      : ((effortItems[0] as { label?: string } | undefined)?.label ?? '')

  return (
    <div className={styles.card}>
      <div className={styles.cardHead}>
        <span className={styles.cardTitle}>{t('status.title')}</span>
        {env !== null && (
          <span className={styles.badge + (env.cliOk ? '' : ' ' + styles.badgeError)}>
            {env.cliOk ? t('status.cliOk') : t('status.cliMissing')}
          </span>
        )}
        {dirty && <span className={styles.badge}>{t('card.unsaved')}</span>}
      </div>
      <div className={styles.cardBody}>
        <div className={styles.field}>
          <label className={styles.checkRow} htmlFor="dms-capture">
            <input
              id="dms-capture"
              type="checkbox"
              checked={effective.captureEnabled}
              onChange={(e) => set({ captureEnabled: e.target.checked })}
            />
            {t('config.capture')}
          </label>
          <p className={styles.hint}>{t('config.captureHint')}</p>
        </div>
        <div className={styles.field}>
          <label className={styles.checkRow} htmlFor="dms-inject">
            <input
              id="dms-inject"
              type="checkbox"
              checked={effective.injectEnabled}
              onChange={(e) => set({ injectEnabled: e.target.checked })}
            />
            {t('config.inject')}
          </label>
          <p className={styles.hint}>{t('config.injectHint')}</p>
        </div>
        <div className={styles.field}>
          <label className={styles.checkRow} htmlFor="dms-summarize">
            <input
              id="dms-summarize"
              type="checkbox"
              checked={effective.summarizeEnabled}
              onChange={(e) => set({ summarizeEnabled: e.target.checked })}
            />
            {t('config.summarize')}
          </label>
          <p className={styles.hint}>{t('config.summarizeHint')}</p>
        </div>
        {/* 摘要后端配置行：官方 GeneralSection 行（LanguageRow/FontSizeRow 同族）
            镜像——title 左列（rows 语义）、胶囊 selector 控件右列，Hint 描述行置于
            控件行下方（官方 PluginCard fields 的 hint 位）；随字段体系 border-top 分隔。
            下拉 align="end" 对齐触发器右缘（同官方 LanguageRow）。 */}
        <div className={styles.fieldRow}>
          <div className={styles.fieldRowText}>
            <span className={styles.fieldRowTitle}>{t('config.mode')}</span>
          </div>
          <Menu
            open={modeOpen}
            portal
            align="end"
            items={modelItems}
            selectedId={modeValue}
            onSelect={(id) => {
              selectMode(id)
              setModeOpen(false)
            }}
            onClose={() => setModeOpen(false)}
            anchor={
              <button
                type="button"
                className={styles.selector}
                data-open={modeOpen}
                aria-haspopup="menu"
                aria-expanded={modeOpen}
                onClick={() => setModeOpen((v) => !v)}
              >
                <span className={styles.selectorLabel}>{modeLabel}</span>
                <IconChevronDownOutline14 size={14} />
              </button>
            }
          />
        </div>
        <p className={styles.hint + ' ' + styles.modeHint}>
          {t(modeHintKey(effective.summarizeMode))}
        </p>
        {/* 思考档位行：仅所选模型声明了 reasoning efforts 时显示（无声明 = 不传参、
            跟随模型默认，规避 UNSUPPORTED_REASONING_EFFORT）。 */}
        {effective.summarizeMode === 'dsh-model' &&
          reasoning !== null &&
          reasoning.efforts.length > 0 && (
            <div className={styles.fieldRow}>
              <div className={styles.fieldRowText}>
                <span className={styles.fieldRowTitle}>{t('config.effort')}</span>
              </div>
              <Menu
                open={effortOpen}
                portal
                align="end"
                items={effortItems}
                selectedId={effective.summarizeReasoningEffort}
                onSelect={(id) => {
                  set({ summarizeReasoningEffort: id })
                  setEffortOpen(false)
                }}
                onClose={() => setEffortOpen(false)}
                anchor={
                  <button
                    type="button"
                    className={styles.selector}
                    data-open={effortOpen}
                    aria-haspopup="menu"
                    aria-expanded={effortOpen}
                    onClick={() => setEffortOpen((v) => !v)}
                  >
                    <span className={styles.selectorLabel}>{effortLabel}</span>
                    <IconChevronDownOutline14 size={14} />
                  </button>
                }
              />
            </div>
          )}
        {reasoning !== null && reasoning.efforts.length > 0 && (
          <p className={styles.hint + ' ' + styles.modeHint}>{t('config.effortHint')}</p>
        )}
        {/* 摘要尝试次数：仅 dsh-model 直连路径生效（dsh-default 由 DSH 循环内
            llm-retry 负责，默认重试 5 次）。 */}
        <div className={styles.fieldRow}>
          <div className={styles.fieldRowText}>
            <span className={styles.fieldRowTitle}>{t('config.attempts')}</span>
          </div>
          <input
            type="number"
            min={1}
            max={10}
            className={styles.numberInput}
            value={effective.summarizeMaxAttempts}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10)
              set({ summarizeMaxAttempts: Number.isFinite(v) ? Math.max(1, Math.min(10, v)) : 1 })
            }}
          />
        </div>
        <p className={styles.hint + ' ' + styles.modeHint}>{t('config.attemptsHint')}</p>
        <div className={styles.footer}>
          {failed !== null && (
            <p className={styles.failed} role="status">
              {t('card.saveFailed', { message: failed })}
            </p>
          )}
          <button
            type="button"
            className={styles.discard}
            disabled={!dirty || saving}
            onClick={() => setDraft(null)}
          >
            {t('card.discard')}
          </button>
          <button
            type="button"
            className={styles.save}
            disabled={!dirty || saving}
            onClick={() => void save()}
          >
            {saving ? t('card.saving') : t('card.save')}
          </button>
        </div>
      </div>
    </div>
  )
}
