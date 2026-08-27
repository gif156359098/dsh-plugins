import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { SettingsScope } from '@deepseek-ai/dsh-client-runtime/client'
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

/** 记忆中心设置页：项目选择 + 状态卡（CLI 检测 + 配置表单）+ 候选卡 + 文件浏览卡。 */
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

  // 环境信息（CLI 状态 + 最近项目列表）与当前所选项目
  const [env, setEnv] = useState<{ cliOk: boolean } | null>(null)
  const [projects, setProjects] = useState<string[]>([])
  const [projectDir, setProjectDir] = useState<string | null>(null)
  const [customMode, setCustomMode] = useState(false)
  const [customPath, setCustomPath] = useState('')

  const load = (): void => {
    setCandidates(null)
    api
      .listCandidates('', projectDir ?? '')
      .then(setCandidates)
      .catch(() => setCandidates([]))
  }

  useEffect(() => {
    if (!ready) return
    // 设置页为 root 作用域（无 sessionId）：env 返回默认项目 + 最近捕获的项目列表。
    api
      .env('')
      .then((data) => {
        setEnv({ cliOk: data.cliOk })
        setProjects(Array.isArray(data.projects) ? data.projects : [])
        setProjectDir((prev) => prev ?? data.dir)
      })
      .catch(() => setEnv(null))
  }, [ready, api])

  // 项目切换后重拉候选
  useEffect(() => {
    if (!ready || projectDir === null) return
    load()
  }, [ready, projectDir, api])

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

  const applyCustom = (): void => {
    const p = customPath.trim()
    if (!p) return
    setCustomMode(false)
    setProjectDir(p)
  }

  const openDir = async (): Promise<void> => {
    if (projectDir === null) return
    try {
      const r = await api.openDir('', 'memsearch', projectDir)
      if (!r.ok) throw new Error(r.error || 'failed')
    } catch (err) {
      showToast('err', t('candidates.error', { message: String((err as Error).message || err) }))
    }
  }

  return (
    <div className={styles.section}>
      <h2 className={styles.heading}>{t('nav')}</h2>
      <p className={styles.intro}>{t('page.intro')}</p>

      {/* 项目选择：最近捕获的项目 + 手动输入路径（root 作用域无会话，需显式定位项目） */}
      <div className={styles.projectRow}>
        <span className={styles.projectLabel}>{t('browser.project')}</span>
        <select
          className={styles.projectSelect}
          value={customMode ? '__custom__' : (projectDir ?? '')}
          onChange={(e) => {
            const v = e.target.value
            if (v === '__custom__') {
              setCustomMode(true)
            } else {
              setCustomMode(false)
              setProjectDir(v)
            }
          }}
        >
          {projects.map((p) => (
            <option key={p} value={p} title={p}>
              {p}
            </option>
          ))}
          <option value="__custom__">{t('browser.projectCustom')}</option>
        </select>
        {customMode && (
          <>
            <input
              className={styles.projectInput}
              value={customPath}
              placeholder={t('browser.projectPlaceholder')}
              onChange={(e) => setCustomPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyCustom()
              }}
            />
            <button type="button" className={styles.discard} onClick={applyCustom}>
              {t('browser.projectConfirm')}
            </button>
          </>
        )}
        <button
          type="button"
          className={styles.discard}
          disabled={projectDir === null}
          onClick={() => void openDir()}
        >
          {t('status.openDir')}
        </button>
      </div>
      <p className={styles.projectHint}>{t('browser.projectHint')}</p>

      {/* 状态与配置卡：settingsScope 读写（scope.set 逐字段写） */}
      <ConfigCard scope={scope} t={t} env={env} projectDir={projectDir ?? ''} />

      {/* 技能候选卡 */}
      <div className={styles.card}>
        <div className={styles.cardHead}>
          <span className={styles.cardTitle}>{t('candidates.title')}</span>
          <span className={styles.spacer} />
          <button type="button" className={styles.save} onClick={load}>
            {t('dock.refresh')}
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

      {/* 记忆文件浏览卡 */}
      <div className={styles.card}>
        <div className={styles.cardHead}>
          <span className={styles.cardTitle}>{t('browser.title')}</span>
        </div>
        <div className={styles.cardBody}>
          <MemoryBrowser api={api} sessionId="" dir={projectDir ?? ''} t={t} />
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

/** 状态与配置卡：CLI 状态徽标 + 当前项目记忆目录 + 四个配置字段（staged 编辑，保存时逐字段 scope.set）。 */
function ConfigCard({
  scope,
  t,
  env,
  projectDir,
}: {
  scope: SettingsScope<unknown>
  t: (key: string, params?: Record<string, string>) => string
  env: { cliOk: boolean } | null
  projectDir: string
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
  const [failed, setFailed] = useState(false)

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
    setFailed(false)
  }
  const save = async (): Promise<void> => {
    if (!dirty || saving) return
    setSaving(true)
    setFailed(false)
    try {
      await scope.set('captureEnabled', effective.captureEnabled)
      await scope.set('injectEnabled', effective.injectEnabled)
      await scope.set('summarizeEnabled', effective.summarizeEnabled)
      await scope.set('summarizeMode', effective.summarizeMode)
      setDraft(null)
    } catch {
      setFailed(true)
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
        {projectDir !== '' && <p className={styles.dirPath}>{projectDir}/.memsearch</p>}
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
          <div className={styles.head}>
            <span className={styles.label}>{t('config.mode')}</span>
          </div>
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
        </div>
        <div className={styles.footer}>
          {failed && (
            <p className={styles.failed} role="status">
              {t('card.saveFailed')}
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
