import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { MemsearchApi } from './api.js'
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

export type Mode = 'auto' | 'dsh-headless' | 'custom-llm'
const MODES: { value: Mode; hint: string }[] = [
  { value: 'auto', hint: 'config.mode.autoHint' },
  { value: 'dsh-headless', hint: 'config.mode.headlessHint' },
  { value: 'custom-llm', hint: 'config.mode.customHint' },
]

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
      <ConfigCard scope={scope} t={t} env={env} />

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
            <select
              className={styles.scopeSelect}
              value={globalDir ?? ''}
              onChange={(e) => setGlobalDir(e.target.value)}
            >
              {env.globalDirs.map((g) => (
                <option key={g.dir} value={g.dir} title={g.dir}>
                  {g.name} — {g.dir}
                </option>
              ))}
            </select>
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

/** 状态与配置卡：CLI 状态徽标 + 默认项目记忆目录 + 四个配置字段（staged 编辑，保存时逐字段 scope.set）。 */
function ConfigCard({
  scope,
  t,
  env,
}: {
  scope: SettingsScope<unknown>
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
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  const value = (state.value ?? {}) as {
    captureEnabled?: boolean
    injectEnabled?: boolean
    summarizeEnabled?: boolean
    summarizeMode?: Mode
  }
  const effective = draft ?? {
    captureEnabled: value.captureEnabled !== false,
    injectEnabled: value.injectEnabled !== false,
    summarizeEnabled: value.summarizeEnabled !== false,
    summarizeMode: value.summarizeMode ?? ('auto' as Mode),
  }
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
      setDraft(null)
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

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
        <div className={styles.field}>
          <fieldset className={styles.radioGroup}>
            <legend className={styles.radioLegend}>{t('config.mode')}</legend>
            {MODES.map((m) => (
              <label className={styles.radioRow} key={m.value}>
                <input
                  type="radio"
                  name="dms-mode"
                  checked={effective.summarizeMode === m.value}
                  onChange={() => set({ summarizeMode: m.value })}
                />
                <span className={styles.radioText}>
                  <span className={styles.radioLabel}>{t(`config.mode.${m.value}`)}</span>
                  <span className={styles.radioHint}>{t(m.hint)}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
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
