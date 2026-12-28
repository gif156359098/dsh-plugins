import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconDragHandleOutlineRegular,
  LinkIconMedium,
  SegmentedControl,
  SettingsForm,
  SettingsSecretField,
  SettingsValueField,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { QUOTA_PERIODS, SIGNUP_TIPS, kindLabel } from '../shared.js'
import type {
  BackendKind,
  BackendStatus,
  ProviderStatus,
  QuotaPeriod,
  QuotaView,
} from '../types.js'
import {
  BACKEND_TIMEOUT_RANGE,
  COOLDOWN_RANGE,
  TOTAL_TIMEOUT_RANGE,
  createWebSearchModel,
  type BackendOrderItem,
  type BackendRowSnapshot,
  type NewBackendSnapshot,
  type RowEdit,
} from './form-model.js'
import { fetchProviderStatus, refreshProviderStatus } from './status-api.js'
import styles from './card.module.css'

export interface WebSearchCardProps {
  /** `plugins.bundle.config` only requests the page view; kept for contract parity. */
  view?: 'summary' | 'page'
  /** Injected by the slot registration: ctx.configForms.get('dsh-web-search'). */
  scope: ConfigForm<unknown>
  /** Injected by the slot registration: ctx.locale.bind(NS). */
  t: (key: string) => string
  /** Active UI locale. */
  locale: string
}

const STATUS_POLL_MS = 15000

interface DragState {
  from: number
  over: number
}

function itemKey(item: BackendOrderItem): string {
  return item.source === 'row' ? `row:${String(item.index)}` : `add:${item.key}`
}

function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = vars[key]
    return value === undefined ? match : String(value)
  })
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100)
}

function formatTime(timestamp: number, locale: string): string {
  try {
    return new Date(timestamp).toLocaleTimeString(locale.startsWith('zh') ? 'zh-CN' : 'en-US', {
      hour12: false,
    })
  } catch {
    return new Date(timestamp).toISOString()
  }
}

function periodLabel(period: QuotaPeriod, t: (key: string) => string): string {
  switch (period) {
    case 'day':
      return t('form.quotaPeriodDay')
    case 'month':
      return t('form.quotaPeriodMonth')
    case 'once':
      return t('form.quotaPeriodOnce')
    default:
      return t('form.quotaPeriodNone')
  }
}

function quotaText(quota: QuotaView, t: (key: string) => string): string | null {
  if (quota.limit > 0) {
    const remaining = quota.remaining ?? Math.max(0, quota.limit - quota.used)
    return fmt(t('status.quotaLocalRemaining'), {
      remaining: formatNumber(remaining),
      limit: formatNumber(quota.limit),
    })
  }
  if (quota.remote !== undefined) {
    if (typeof quota.remote.remaining === 'number') {
      return fmt(t('status.quotaRemote'), { remaining: formatNumber(quota.remote.remaining) })
    }
    if (quota.remote.error !== undefined && quota.remote.error !== '') {
      return fmt(t('status.quotaRemoteError'), { message: quota.remote.error })
    }
  }
  return null
}

function cooldownText(
  until: number | undefined,
  now: number,
  t: (key: string) => string,
): string | null {
  if (until === undefined || until <= now) return null
  return fmt(t('status.cooldown'), { seconds: Math.max(1, Math.ceil((until - now) / 1000)) })
}

function StatusChips({
  remote,
  now,
  t,
}: {
  remote: BackendStatus | undefined
  now: number
  t: (key: string) => string
}) {
  if (remote === undefined) return null
  const quota = quotaText(remote.quota, t)
  const cooldown = cooldownText(remote.cooldownUntil, now, t)
  const error = remote.lastError !== undefined && remote.lastError !== ''
  if (quota === null && cooldown === null && !error) return null
  return (
    <div className={styles.chips}>
      {quota !== null && <span className={styles.statusText}>{quota}</span>}
      {cooldown !== null && <Tag tone="warning">{cooldown}</Tag>}
      {error && (
        <span className={styles.errorText}>
          {fmt(t('status.lastError'), { message: remote.lastError ?? '' })}
        </span>
      )}
    </div>
  )
}

interface BackendEditorProps {
  idPrefix: string
  kind: BackendKind
  row: BackendRowSnapshot | NewBackendSnapshot
  t: (key: string) => string
  disabled: boolean
  expanded: boolean
  rank: number
  dragging: boolean
  lineAbove: boolean
  lineBelow: boolean
  hasKey: boolean
  clearKey: boolean
  remote?: BackendStatus
  now: number
  onToggle: () => void
  onPatch: (patch: Partial<RowEdit>) => void
  onRemove: () => void
  onToggleClearKey?: () => void
  onHandlePointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onHandlePointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onHandlePointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onHandleKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void
}

function BackendEditor({
  idPrefix,
  kind,
  row,
  t,
  disabled,
  expanded,
  rank,
  dragging,
  lineAbove,
  lineBelow,
  hasKey,
  clearKey,
  remote,
  now,
  onToggle,
  onPatch,
  onRemove,
  onToggleClearKey,
  onHandlePointerDown,
  onHandlePointerMove,
  onHandlePointerUp,
  onHandleKeyDown,
}: BackendEditorProps) {
  const name = row.label === '' ? kindLabel(kind) : row.label
  const effectiveHasKey = hasKey && !clearKey
  const keyHint = clearKey
    ? t('form.apiKeyClearHint')
    : hasKey
      ? t('form.apiKeyKeepHint')
      : t('form.apiKeyNewHint')
  const periodOptions = QUOTA_PERIODS.map((period) => ({
    value: period,
    label: periodLabel(period, t),
  }))
  const itemClass = [
    styles.backend,
    dragging ? styles.dragging : '',
    lineAbove ? styles.lineAbove : '',
    lineBelow ? styles.lineBelow : '',
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <div
      className={itemClass}
      data-ws-backend={idPrefix}
      data-ws-expanded={expanded ? 'true' : 'false'}
    >
      <div className={styles.backendCard}>
        <div className={styles.backendHead}>
          <Button
            variant="ghost"
            size="sm"
            className={styles.handle}
            aria-label={fmt(t('form.dragHandle'), { name })}
            data-ws-handle=""
            disabled={disabled}
            icon={<IconDragHandleOutlineRegular size={16} />}
            onPointerDown={onHandlePointerDown}
            onPointerMove={onHandlePointerMove}
            onPointerUp={onHandlePointerUp}
            onPointerCancel={onHandlePointerUp}
            onKeyDown={onHandleKeyDown}
          />
          <button
            type="button"
            className={styles.backendSummary}
            aria-expanded={expanded}
            data-ws-summary=""
            onClick={onToggle}
          >
            <span className={styles.summaryText}>
              <span className={styles.backendTitle}>{name}</span>
              <span className={styles.summaryMeta}>
                <Tag tone="neutral">{kindLabel(kind)}</Tag>
                <span className={styles.priority}>{fmt(t('form.priorityRank'), { rank })}</span>
                {row.search && <Tag tone="neutral">{t('form.search')}</Tag>}
                {row.fetch && <Tag tone="neutral">{t('form.fetch')}</Tag>}
              </span>
            </span>
            <span className={styles.summaryEnd}>
              <IconChevronDownOutlineRegular className={styles.chevron} aria-hidden="true" />
            </span>
          </button>
        </div>
        {expanded && (
          <div className={styles.backendBody}>
            <StatusChips remote={remote} now={now} t={t} />
            <div className={styles.field}>
              <div className={styles.head}>
                <span className={styles.label}>{t('form.backendEnabled')}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className={styles.danger}
                  disabled={disabled}
                  onClick={onRemove}
                >
                  {t('form.remove')}
                </Button>
              </div>
              <div className={styles.control}>
                <Switch
                  checked={row.enabled}
                  label={t('form.backendEnabled')}
                  disabled={disabled}
                  onChange={(checked) => onPatch({ enabled: checked })}
                />
              </div>
              <p className={styles.hint}>{t('form.backendEnabledHint')}</p>
            </div>
            <div className={styles.rowFields}>
              <SettingsValueField
                id={`${idPrefix}-label`}
                label={t('form.label')}
                text={row.label}
                overridden={false}
                invalid={false}
                overriddenLabel={t('form.overridden')}
                resetLabel={t('form.reset')}
                invalidLabel=""
                disabled={disabled}
                onEdit={(text) => onPatch({ label: text })}
                onReset={() => onPatch({ label: kindLabel(kind) })}
              />
              <div className={styles.secretBlock}>
                <SettingsSecretField
                  id={`${idPrefix}-key`}
                  label={t('form.apiKey')}
                  hint={keyHint}
                  text={row.apiKeyDraft}
                  disabled={disabled || clearKey}
                  configured={effectiveHasKey}
                  stateLabel={effectiveHasKey ? t('status.key') : t('status.noKey')}
                  onEdit={(text) => onPatch({ apiKeyDraft: text })}
                />
                {hasKey && onToggleClearKey !== undefined && (
                  <div className={styles.keyActions}>
                    <Button
                      variant="ghost"
                      size="sm"
                      className={styles.danger}
                      disabled={disabled}
                      onClick={onToggleClearKey}
                    >
                      {clearKey ? t('form.apiKeyCancelClear') : t('form.apiKeyClear')}
                    </Button>
                  </div>
                )}
              </div>
              <div className={styles.field}>
                <span className={styles.label}>{t('form.search')}</span>
                <div className={styles.control}>
                  <Switch
                    checked={row.search}
                    label={t('form.search')}
                    disabled={disabled}
                    onChange={(checked) => onPatch({ search: checked })}
                  />
                </div>
                <p className={styles.hint}>{t('form.searchHint')}</p>
              </div>
              <div className={styles.field}>
                <span className={styles.label}>{t('form.fetch')}</span>
                <div className={styles.control}>
                  <Switch
                    checked={row.fetch}
                    label={t('form.fetch')}
                    disabled={disabled}
                    onChange={(checked) => onPatch({ fetch: checked })}
                  />
                </div>
                <p className={styles.hint}>{t('form.fetchHint')}</p>
              </div>
              <div className={styles.field}>
                <span className={styles.label}>{t('form.quotaPeriod')}</span>
                <div className={styles.control}>
                  <SegmentedControl
                    id={`${idPrefix}-period`}
                    label={t('form.quotaPeriod')}
                    value={row.quotaPeriod}
                    options={periodOptions}
                    disabled={disabled}
                    onChange={(value) => onPatch({ quotaPeriod: value })}
                  />
                </div>
              </div>
              <SettingsValueField
                id={`${idPrefix}-quota-limit`}
                label={t('form.quotaLimit')}
                hint={t('form.quotaLimitHint')}
                text={row.quotaLimitText}
                overridden={false}
                invalid={row.invalid.quotaLimit}
                overriddenLabel={t('form.overridden')}
                resetLabel={t('form.reset')}
                invalidLabel={t('form.invalid.nonNegative')}
                disabled={disabled}
                numeric
                onEdit={(text) => onPatch({ quotaLimitText: text })}
                onReset={() => onPatch({ quotaLimitText: '0' })}
              />
              <SettingsValueField
                id={`${idPrefix}-search-cost`}
                label={t('form.searchCost')}
                hint={t('form.searchCostHint')}
                text={row.searchCostText}
                overridden={false}
                invalid={row.invalid.searchCost}
                overriddenLabel={t('form.overridden')}
                resetLabel={t('form.reset')}
                invalidLabel={t('form.invalid.nonNegative')}
                disabled={disabled}
                numeric
                onEdit={(text) => onPatch({ searchCostText: text })}
                onReset={() => onPatch({ searchCostText: '1' })}
              />
              <SettingsValueField
                id={`${idPrefix}-fetch-cost`}
                label={t('form.fetchCost')}
                hint={t('form.fetchCostHint')}
                text={row.fetchCostText}
                overridden={false}
                invalid={row.invalid.fetchCost}
                overriddenLabel={t('form.overridden')}
                resetLabel={t('form.reset')}
                invalidLabel={t('form.invalid.nonNegative')}
                disabled={disabled}
                numeric
                onEdit={(text) => onPatch({ fetchCostText: text })}
                onReset={() => onPatch({ fetchCostText: '1' })}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function WebSearchCard({ view, scope, t, locale }: WebSearchCardProps) {
  const model = useMemo(() => createWebSearchModel(scope), [scope])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [provider, setProvider] = useState<ProviderStatus | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const rowsRef = useRef<HTMLDivElement | null>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [expandedKey, setExpandedKey] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const load = async (): Promise<void> => {
      const next = await fetchProviderStatus()
      if (!alive) return
      setProvider(next)
      setNow(Date.now())
    }
    void load()
    const timer = window.setInterval(() => void load(), STATUS_POLL_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [state.savedCount])

  useEffect(() => {
    const invalidKeys: string[] = []
    for (const row of state.rows) {
      if (row.invalid.quotaLimit || row.invalid.searchCost || row.invalid.fetchCost) {
        invalidKeys.push(`row:${String(row.index)}`)
      }
    }
    for (const row of state.added) {
      if (row.invalid.quotaLimit || row.invalid.searchCost || row.invalid.fetchCost) {
        invalidKeys.push(`add:${row.key}`)
      }
    }
    if (invalidKeys.length === 0) return
    if (expandedKey === null || !invalidKeys.includes(expandedKey)) {
      setExpandedKey(invalidKeys[0])
    }
  }, [state.rows, state.added, expandedKey])

  if (view === 'summary') return null

  const saving = state.status === 'saving'
  const disabled = !state.writable || saving
  const statusById = new Map<string, BackendStatus>()
  for (const item of provider?.backends ?? []) statusById.set(item.id, item)

  const onRefresh = (): void => {
    setRefreshing(true)
    void refreshProviderStatus()
      .then((next) => {
        setProvider(next)
        setNow(Date.now())
      })
      .finally(() => setRefreshing(false))
  }

  const itemRects = (): DOMRect[] =>
    Array.from(rowsRef.current?.children ?? []).map((child) => child.getBoundingClientRect())

  const indexAt = (clientY: number): number => {
    const rects = itemRects()
    if (rects.length === 0) return 0
    for (let index = 0; index < rects.length; index += 1) {
      if (clientY < rects[index].bottom) return index
    }
    return rects.length - 1
  }

  const startDrag = (event: ReactPointerEvent<HTMLButtonElement>, from: number): void => {
    if (disabled) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ from, over: from })
  }

  const moveDrag = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (drag === null) return
    const over = indexAt(event.clientY)
    if (over !== drag.over) setDrag({ from: drag.from, over })
  }

  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (drag === null) return
    const { from, over } = drag
    setDrag(null)
    if (from !== over) model.reorder(from, over)
  }

  const onHandleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (disabled) return
    if (event.key === 'ArrowUp' && index > 0) {
      event.preventDefault()
      model.reorder(index, index - 1)
    } else if (event.key === 'ArrowDown' && index < state.order.length - 1) {
      event.preventDefault()
      model.reorder(index, index + 1)
    }
  }

  const onSave = (): void => {
    void model.save().then(() => {
      if (model.getSnapshot().status === 'saved') setExpandedKey(null)
    })
  }

  const onDiscard = (): void => {
    model.discard()
    setExpandedKey(null)
  }

  const rowByKey = new Map<string, BackendRowSnapshot>()
  for (const row of state.rows) rowByKey.set(`row:${String(row.index)}`, row)
  const addedByKey = new Map<string, NewBackendSnapshot>()
  for (const row of state.added) addedByKey.set(`add:${row.key}`, row)

  return (
    <>
      <SettingsForm
        labels={{
          unavailable: t('card.unavailable'),
          readOnly: t('card.readOnly'),
          saveFailed: t('card.saveFailed'),
          save: t('card.save'),
          saving: t('card.saving'),
        }}
        state={{
          available: state.ready,
          writable: state.writable,
          dirty: state.dirty && state.writable,
          invalid: state.invalid,
          saving,
          failed: state.status === 'error',
        }}
        onSave={onSave}
        onDiscard={onDiscard}
      >
        <div className={styles.form}>
          <div className={styles.field}>
            <div className={styles.head}>
              <span className={styles.label}>{t('form.enabled')}</span>
              {state.enabledOverridden && (
                <span className={styles.badges}>
                  <Tag tone="neutral">{t('form.overridden')}</Tag>
                  <button
                    type="button"
                    className={styles.reset}
                    disabled={disabled}
                    onClick={model.resetEnabled}
                  >
                    {t('form.reset')}
                  </button>
                </span>
              )}
            </div>
            <div className={styles.control}>
              <Switch
                checked={state.enabled}
                label={t('form.enabled')}
                disabled={disabled}
                onChange={model.setEnabled}
              />
            </div>
            <p className={styles.hint}>{t('form.enabledHint')}</p>
          </div>
          <SettingsValueField
            id="ws-backend-timeout"
            label={t('form.backendTimeout')}
            hint={t('form.backendTimeoutHint')}
            text={state.backendTimeoutText}
            overridden={state.backendTimeoutOverridden}
            invalid={state.backendTimeoutInvalid}
            overriddenLabel={t('form.overridden')}
            resetLabel={t('form.reset')}
            invalidLabel={fmt(t('form.rangeInvalid'), {
              min: BACKEND_TIMEOUT_RANGE.min,
              max: BACKEND_TIMEOUT_RANGE.max,
            })}
            disabled={disabled}
            numeric
            onEdit={(text) => model.setGlobalNumber('backendTimeoutMs', text)}
            onReset={() => model.resetGlobalNumber('backendTimeoutMs')}
          />
          <SettingsValueField
            id="ws-total-timeout"
            label={t('form.totalTimeout')}
            hint={t('form.totalTimeoutHint')}
            text={state.totalTimeoutText}
            overridden={state.totalTimeoutOverridden}
            invalid={state.totalTimeoutInvalid}
            overriddenLabel={t('form.overridden')}
            resetLabel={t('form.reset')}
            invalidLabel={fmt(t('form.rangeInvalid'), {
              min: TOTAL_TIMEOUT_RANGE.min,
              max: TOTAL_TIMEOUT_RANGE.max,
            })}
            disabled={disabled}
            numeric
            onEdit={(text) => model.setGlobalNumber('totalTimeoutMs', text)}
            onReset={() => model.resetGlobalNumber('totalTimeoutMs')}
          />
          <SettingsValueField
            id="ws-cooldown"
            label={t('form.cooldown')}
            hint={t('form.cooldownHint')}
            text={state.cooldownText}
            overridden={state.cooldownOverridden}
            invalid={state.cooldownInvalid}
            overriddenLabel={t('form.overridden')}
            resetLabel={t('form.reset')}
            invalidLabel={fmt(t('form.rangeInvalid'), {
              min: COOLDOWN_RANGE.min,
              max: COOLDOWN_RANGE.max,
            })}
            disabled={disabled}
            numeric
            onEdit={(text) => model.setGlobalNumber('cooldownMs', text)}
            onReset={() => model.resetGlobalNumber('cooldownMs')}
          />
          <div className={styles.field}>
            <div className={styles.head}>
              <span className={styles.label}>{t('form.backends')}</span>
            </div>
            <p className={styles.hint}>{t('form.backendsHint')}</p>
            {state.rows.length === 0 && state.added.length === 0 && (
              <p className={styles.hint}>{t('form.noBackends')}</p>
            )}
            <div className={styles.backends} ref={rowsRef} data-ws-backends="">
              {state.order.map((item, index) => {
                const key = itemKey(item)
                const dragging = drag !== null && drag.from === index
                const lineAbove = drag !== null && drag.over < drag.from && index === drag.over
                const lineBelow = drag !== null && drag.over > drag.from && index === drag.over
                if (item.source === 'row') {
                  const row = rowByKey.get(key)
                  if (row === undefined) return null
                  const remote = statusById.get(row.id)
                  const expanded = expandedKey === key
                  return (
                    <BackendEditor
                      key={key}
                      idPrefix={`ws-row-${row.id}`}
                      kind={row.kind}
                      row={row}
                      t={t}
                      disabled={disabled}
                      expanded={expanded}
                      rank={index + 1}
                      dragging={dragging}
                      lineAbove={lineAbove}
                      lineBelow={lineBelow}
                      hasKey={remote?.hasKey ?? false}
                      clearKey={row.clearKey}
                      remote={remote}
                      now={now}
                      onToggle={() => setExpandedKey(expanded ? null : key)}
                      onPatch={(patch) => model.updateRow(row.index, patch)}
                      onRemove={() => {
                        if (expanded) setExpandedKey(null)
                        model.removeRow(row.index)
                      }}
                      onToggleClearKey={() =>
                        model.updateRow(row.index, { clearKey: !row.clearKey })
                      }
                      onHandlePointerDown={(event) => startDrag(event, index)}
                      onHandlePointerMove={moveDrag}
                      onHandlePointerUp={endDrag}
                      onHandleKeyDown={(event) => onHandleKeyDown(event, index)}
                    />
                  )
                }
                const row = addedByKey.get(key)
                if (row === undefined) return null
                const expanded = expandedKey === key
                return (
                  <BackendEditor
                    key={key}
                    idPrefix={`ws-add-${row.key}`}
                    kind={row.kind}
                    row={row}
                    t={t}
                    disabled={disabled}
                    expanded={expanded}
                    rank={index + 1}
                    dragging={dragging}
                    lineAbove={lineAbove}
                    lineBelow={lineBelow}
                    hasKey={row.apiKeyDraft.trim() !== ''}
                    clearKey={false}
                    now={now}
                    onToggle={() => setExpandedKey(expanded ? null : key)}
                    onPatch={(patch) => model.updateAdded(row.key, patch)}
                    onRemove={() => {
                      if (expanded) setExpandedKey(null)
                      model.removeAdded(row.key)
                    }}
                    onHandlePointerDown={(event) => startDrag(event, index)}
                    onHandlePointerMove={moveDrag}
                    onHandlePointerUp={endDrag}
                    onHandleKeyDown={(event) => onHandleKeyDown(event, index)}
                  />
                )
              })}
            </div>
          </div>
        </div>
      </SettingsForm>

      <section className={styles.section} aria-labelledby="ws-status-title">
        <div className={styles.sectionHead}>
          <div className={styles.sectionTitleRow}>
            <h3 className={styles.sectionTitle} id="ws-status-title">
              {t('status.title')}
            </h3>
            <Button
              variant="outline"
              size="sm"
              data-ws-refresh=""
              disabled={refreshing}
              onClick={onRefresh}
            >
              {refreshing ? t('status.refreshing') : t('status.refresh')}
            </Button>
          </div>
          {provider !== null ? (
            <div className={styles.statusSummary}>
              <span className={styles.statusItem}>
                <span className={styles.statusName}>{t('status.search')}</span>
                <Tag tone={provider.available.search ? 'success' : 'danger'}>
                  {provider.available.search ? t('status.available') : t('status.unavailable')}
                </Tag>
              </span>
              <span className={styles.statusItem}>
                <span className={styles.statusName}>{t('status.fetch')}</span>
                <Tag tone={provider.available.fetch ? 'success' : 'danger'}>
                  {provider.available.fetch ? t('status.available') : t('status.unavailable')}
                </Tag>
              </span>
              <span className={styles.hint}>
                {fmt(t('status.updatedAt'), { time: formatTime(provider.updatedAt, locale) })}
              </span>
            </div>
          ) : (
            <p className={styles.hint} role="status">
              {t('status.noData')}
            </p>
          )}
        </div>
        {provider !== null && provider.backends.length > 0 && (
          <ul className={styles.statusList}>
            {provider.backends.map((item) => {
              const quota = quotaText(item.quota, t)
              const cooldown = cooldownText(item.cooldownUntil, now, t)
              return (
                <li key={item.id} className={styles.statusRow}>
                  <span className={styles.statusName}>{item.label}</span>
                  <Tag tone={item.hasKey ? 'success' : 'neutral'}>
                    {item.hasKey ? t('status.key') : t('status.noKey')}
                  </Tag>
                  {quota !== null && <span className={styles.statusText}>{quota}</span>}
                  {cooldown !== null && <Tag tone="warning">{cooldown}</Tag>}
                  {item.lastSuccessAt !== undefined && (
                    <span className={styles.hint}>
                      {fmt(t('status.lastSuccess'), {
                        time: formatTime(item.lastSuccessAt, locale),
                      })}
                    </span>
                  )}
                  {item.lastError !== undefined && item.lastError !== '' && (
                    <span className={styles.errorText}>
                      {fmt(t('status.lastError'), { message: item.lastError })}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className={styles.section} aria-labelledby="ws-tips-title">
        <div className={styles.sectionHead}>
          <h3 className={styles.sectionTitle} id="ws-tips-title">
            {t('tips.title')}
          </h3>
          <p className={styles.hint}>{t('tips.intro')}</p>
          <p className={styles.hint}>{t('tips.keyless')}</p>
        </div>
        <div className={styles.tips}>
          {SIGNUP_TIPS.map((tip) => (
            <div key={tip.kind} className={styles.tip}>
              <div className={styles.tipMain}>
                <span className={styles.tipTitle}>{kindLabel(tip.kind)}</span>
                <span className={styles.hint}>{t(`tips.free.${tip.kind}`)}</span>
              </div>
              <div className={styles.tipActions}>
                <a className={styles.tipLink} href={tip.url} target="_blank" rel="noreferrer">
                  <LinkIconMedium kind="url" href={tip.url} size={14} />
                  {t('tips.getKey')}
                </a>
                <Button
                  variant="outline"
                  size="sm"
                  data-ws-add={tip.kind}
                  disabled={disabled}
                  onClick={() => {
                    const key = model.addRow(tip.kind)
                    setExpandedKey(`add:${key}`)
                  }}
                >
                  {t('tips.add')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  )
}
