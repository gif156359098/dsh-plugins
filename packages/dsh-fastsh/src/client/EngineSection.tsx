import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { EngineSource, EngineStatus } from '../engine/manager.js'
import { engineApi, type EngineApi, type EngineApiResult } from './engine-api.js'
import styles from './config.module.css'

export interface EngineSectionProps {
  t: (key: string, params?: Record<string, string | number>) => string
  /** 测试可注入替身；默认走宿主 /api/dsh-fastsh/* 路由。 */
  api?: EngineApi
}

type PendingKind = 'check' | 'upgrade' | 'use' | null

const SOURCE_LABEL: Record<EngineSource, string> = {
  bundled: 'engine.sourceBundled',
  managed: 'engine.sourceManaged',
  configured: 'engine.sourceConfigured',
  env: 'engine.sourceEnv',
  path: 'engine.sourcePath',
  localappdata: 'engine.sourceLocalAppdata',
  missing: 'engine.sourceMissing',
}

const SOURCE_TONE: Record<EngineSource, 'info' | 'warning' | 'danger'> = {
  bundled: 'info',
  managed: 'info',
  configured: 'warning',
  env: 'warning',
  path: 'warning',
  localappdata: 'warning',
  missing: 'danger',
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1)
}

function operationText(t: EngineSectionProps['t'], status: EngineStatus): string {
  const operation = status.operation
  if (operation === null) return ''
  switch (operation.phase) {
    case 'checking':
      return t('engine.opChecking')
    case 'downloading': {
      const received = operation.receivedBytes ?? 0
      const total = operation.totalBytes ?? 0
      const progress =
        total > 0
          ? t('engine.opProgress', { received: formatMb(received), total: formatMb(total) })
          : t('engine.opReceived', { received: formatMb(received) })
      return `${t('engine.opDownloading')} ${progress}`
    }
    case 'verifying':
      return t('engine.opVerifying')
    case 'switching':
      return t('engine.opSwitching')
    case 'done':
      return t('engine.opDone')
  }
}

/**
 * 「FastSH 引擎」独立分区：读取 /api/dsh-fastsh/version，提供检查更新、升级、
 * 恢复内置版本与回退。这里的操作立即生效，不随上方 SettingsForm 的保存提交。
 */
export function EngineSection({ t, api = engineApi }: EngineSectionProps) {
  const [status, setStatus] = useState<EngineStatus | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingKind>(null)
  const mountedRef = useRef(true)
  const generationRef = useRef(0)
  const requestSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const generation = generationRef.current
    const seq = ++requestSeqRef.current
    void api.status().then((result) => {
      if (cancelled || generation !== generationRef.current || seq !== requestSeqRef.current) {
        return
      }
      if (result.ok) {
        setStatus(result.data)
        setLoadError(null)
      } else {
        setLoadError(result.error.message)
      }
    })
    return () => {
      cancelled = true
    }
  }, [api])

  const busy = pending !== null || status?.busy === true

  // 升级/检查进行中轮询宿主状态，展示下载与校验进度。
  useEffect(() => {
    if (!busy) return
    let cancelled = false
    const timer = setInterval(() => {
      const generation = generationRef.current
      const seq = ++requestSeqRef.current
      void api.status().then((result) => {
        if (cancelled) return
        if (generation !== generationRef.current || seq !== requestSeqRef.current) return
        if (result.ok) setStatus(result.data)
      })
    }, 700)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [busy, api])

  const runAction = useCallback(
    async (
      kind: Exclude<PendingKind, null>,
      call: () => Promise<EngineApiResult<EngineStatus>>,
    ) => {
      if (busy) return
      // 新操作作废此前发出的状态读取；完成时再递增一次，防止在途轮询覆盖操作结果。
      const generation = ++generationRef.current
      setPending(kind)
      setActionError(null)
      const result = await call()
      if (!mountedRef.current || generation !== generationRef.current) return
      generationRef.current += 1
      if (result.ok) {
        setStatus(result.data)
        setLoadError(null)
        setActionError(null)
      } else {
        setActionError(result.error.message)
      }
      setPending(null)
    },
    [busy],
  )

  const active = status?.active
  const overridden = active?.source === 'configured' || active?.source === 'env'
  const latest = status?.latest ?? null
  const latestAny = status?.latestAny ?? latest?.latestAny ?? null
  const updateAvailable = status?.updateAvailable === true && latest !== null
  const bundled = status?.bundled ?? null
  const previousVersion = status?.history?.[0] ?? null
  const canRollback =
    previousVersion !== null &&
    status?.managed.some((entry) => entry.version === previousVersion) === true
  const canUseBundled = active?.source === 'managed' && bundled?.available === true
  const requiresPluginUpgrade = status?.requiresPluginUpgrade === true
  const operation = status !== null && busy ? operationText(t, status) : ''
  const errorText = actionError ?? status?.lastError ?? loadError
  const latestLabel =
    latest !== null
      ? `v${latest.version}`
      : latestAny !== null
        ? `v${latestAny}`
        : t('engine.notChecked')
  const installedLabel =
    status !== null && status.managed.length > 0
      ? status.managed
          .map((entry) =>
            entry.active
              ? `v${entry.version}${t('engine.activeSuffix')}`
              : entry.previous
                ? `v${entry.version}${t('engine.previousSuffix')}`
                : `v${entry.version}`,
          )
          .join(' · ')
      : t('engine.none')

  return (
    <section
      className={styles.engine}
      aria-labelledby="dsh-fastsh-engine-title"
      data-engine-section=""
    >
      <div className={styles.engineHead}>
        <h3 className={styles.engineTitle} id="dsh-fastsh-engine-title">
          {t('engine.title')}
        </h3>
        <Tag tone="neutral">{t('engine.immediate')}</Tag>
      </div>
      <p className={styles.hint}>{t('engine.subtitle')}</p>

      {status === null && loadError === null && (
        <p className={styles.hint} role="status">
          {t('engine.loading')}
        </p>
      )}

      {status !== null && (
        <dl className={styles.engineFacts}>
          <div className={styles.engineFact}>
            <dt className={styles.engineFactLabel}>{t('engine.active')}</dt>
            <dd className={styles.engineFactValue}>
              <span>{active?.version ? `v${active.version}` : '—'}</span>
              {active !== undefined && (
                <Tag tone={SOURCE_TONE[active.source]}>{t(SOURCE_LABEL[active.source])}</Tag>
              )}
            </dd>
          </div>
          <div className={styles.engineFact}>
            <dt className={styles.engineFactLabel}>{t('engine.pathLabel')}</dt>
            <dd className={styles.engineFactValue}>
              <span className={styles.path}>{active?.path ?? '—'}</span>
            </dd>
          </div>
          <div className={styles.engineFact}>
            <dt className={styles.engineFactLabel}>{t('engine.bundled')}</dt>
            <dd className={styles.engineFactValue}>
              {bundled !== null && bundled.available
                ? `v${bundled.version}`
                : t('engine.bundledMissing')}
            </dd>
          </div>
          <div className={styles.engineFact}>
            <dt className={styles.engineFactLabel}>{t('engine.installed')}</dt>
            <dd className={styles.engineFactValue}>{installedLabel}</dd>
          </div>
          <div className={styles.engineFact}>
            <dt className={styles.engineFactLabel}>{t('engine.latest')}</dt>
            <dd className={styles.engineFactValue}>{latestLabel}</dd>
          </div>
        </dl>
      )}

      {requiresPluginUpgrade && latestAny !== null && (
        <p className={styles.hint} data-engine-notice="plugin-upgrade">
          {t('engine.requiresPluginUpgrade', { version: latestAny })}
        </p>
      )}
      {overridden && (
        <p className={styles.hint} data-engine-notice="override">
          {t('engine.overrideHint')}
        </p>
      )}
      {status !== null && latest !== null && !updateAvailable && !requiresPluginUpgrade && (
        <p className={styles.hint}>{t('engine.upToDate')}</p>
      )}
      {operation !== '' && (
        <p className={styles.hint} role="status" data-engine-operation="">
          {operation}
        </p>
      )}
      {errorText !== null && (
        <p className={styles.error} role="alert">
          {t('engine.error', { message: errorText })}
        </p>
      )}

      <div className={styles.engineActions}>
        <Button
          variant="outline"
          size="sm"
          data-engine-action="check"
          disabled={busy}
          onClick={() => void runAction('check', () => api.checkUpdate())}
        >
          {pending === 'check' ? t('engine.checking') : t('engine.checkUpdate')}
        </Button>
        {updateAvailable && latest !== null && (
          <Button
            variant="primary"
            size="sm"
            data-engine-action="upgrade"
            disabled={busy || overridden}
            onClick={() => void runAction('upgrade', () => api.upgrade(latest.version))}
          >
            {pending === 'upgrade'
              ? t('engine.upgrading')
              : `${t('engine.upgrade')} v${latest.version}`}
          </Button>
        )}
        {canUseBundled && bundled !== null && (
          <Button
            variant="outline"
            size="sm"
            data-engine-action="use-bundled"
            disabled={busy}
            onClick={() => void runAction('use', () => api.use('bundled'))}
          >
            {t('engine.useBundled')}
          </Button>
        )}
        {canRollback && previousVersion !== null && (
          <Button
            variant="ghost"
            size="sm"
            data-engine-action="rollback"
            disabled={busy}
            onClick={() => void runAction('use', () => api.use('previous'))}
          >
            {`${t('engine.rollback')} v${previousVersion}`}
          </Button>
        )}
      </div>
    </section>
  )
}
