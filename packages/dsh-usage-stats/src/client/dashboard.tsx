import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { DailyBars, DailyLines, HourlyBars, HourlyLines, fmtTokens, formatYuan } from './charts'
import type { ChartMetric, ChartType, TokenUnit } from './charts'
import type { OpenStore } from './open-store'
import type { Range, UsageDayRow, UsageHourRow, UsageSummary } from './usage-api'
import type { Catalog } from './catalog-api'
import type { SummaryStore } from './summary-store'
import type { PrefsStore } from './prefs-store'
import { Heatmap } from './heatmap'
import { TabBar, type TabId } from './tabs/tab-bar'
import type { CardModel } from './card-model'
import styles from './dashboard.module.css'

export interface DashboardDeps {
  t: (k: string) => string
  store: OpenStore
  summaryStore: SummaryStore
  /** 热力图数据源：独立于主面板 range，固定请求 all（26 周窗口） */
  heatmap: SummaryStore
  windows: () => Array<[number, number]>
  model: CardModel
  prefs: PrefsStore
  /** 供应商/模型目录（显示名映射）；失败返回 null，UI 退化为只显示 provider id */
  catalog: () => Promise<Catalog | null>
}

const RANGES: Range[] = ['today', '7d', '30d', 'all']

// 统计卡线性图标（16 viewBox、1.5 描边，与 trigger 图标同风格）
const ICON_COST = 'M4.5 2.5L8 6.5l3.5-4 M3.5 6.5h9 M8 6.5V13'
const ICON_TOKENS = 'M3.5 3.2h9 M8 3.2v9.6'
const ICON_REQUESTS =
  'M5 3.5v9 M5 3.5 2.8 5.7 M5 3.5 7.2 5.7 M11 12.5v-9 M11 12.5l-2.2-2.2 M11 12.5l2.2-2.2'
const ICON_MODELS = 'M8 1.8l5.5 3.2v6L8 14.2 2.5 11V5z M8 1.8v6 M2.5 5l5.5 3.2L13.5 5'
// 刷新：顺时针圆箭头
const ICON_REFRESH = 'M13.5 8A5.5 5.5 0 1 1 8 2.5c1.54 0 2.94.62 3.96 1.63L13.5 5.5 M13.5 2.5v3h-3'

// ---------- memo 子组件：数据刷新时 props 不变者跳过渲染 ----------

const Header = memo(function Header(props: {
  t: (k: string) => string
  range: Range
  onRange: (r: Range) => void
  onRefresh: () => void
  onClose: () => void
}): JSX.Element {
  const { t, range, onRange, onRefresh, onClose } = props
  const [spinning, setSpinning] = useState(false)
  const spinTimer = useRef<number | undefined>(undefined)
  useEffect(
    () => () => {
      if (spinTimer.current !== undefined) window.clearTimeout(spinTimer.current)
    },
    [],
  )
  const onRefreshClick = (): void => {
    onRefresh()
    setSpinning(true)
    if (spinTimer.current !== undefined) window.clearTimeout(spinTimer.current)
    spinTimer.current = window.setTimeout(() => setSpinning(false), 650)
  }
  return (
    // data-usage-head：稳定 DOM 契约（类名是 CSS Modules 哈希），探针/测试按它定位
    <header className={styles.head} data-usage-head="">
      <h1 className={styles.title}>{t('usage-stats.title')}</h1>
      <div className={styles.seg}>
        {RANGES.map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={r === range}
            className={`${styles.segItem}${r === range ? ' ' + styles.segActive : ''}`}
            onClick={() => onRange(r)}
          >
            {t('usage-stats.range.' + r)}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={`${styles.refresh}${spinning ? ' ' + styles.refreshSpinning : ''}`}
        onClick={onRefreshClick}
      >
        <svg
          className={styles.refreshIcon}
          width={14}
          height={14}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d={ICON_REFRESH}
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {t('usage-stats.refresh')}
      </button>
      <button
        type="button"
        className={styles.close}
        aria-label={t('usage-stats.close')}
        onClick={onClose}
      >
        <svg width={16} height={16} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M4 4l8 8 M12 4l-8 8"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </header>
  )
})

const StatsCards = memo(function StatsCards(props: {
  t: (k: string) => string
  data: UsageSummary
  unit: TokenUnit
}): JSX.Element {
  const { t, data, unit } = props
  return (
    <div className={styles.cards}>
      <div className={styles.statCard}>
        <i>
          <svg width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d={ICON_COST}
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {t('usage-stats.cost.total')}
        </i>
        <b>{formatYuan(data.totals.cost)}</b>
      </div>
      <div className={styles.statCard}>
        <i>
          <svg width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d={ICON_TOKENS}
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {t('usage-stats.tokens')}
        </i>
        <b>{fmtTokens(data.totals.tokens, unit)}</b>
        <em>
          {'in ' +
            fmtTokens(data.totals.cacheRead + data.totals.input, unit) +
            ' / out ' +
            fmtTokens(data.totals.output, unit)}
        </em>
      </div>
      <div className={styles.statCard}>
        <i>
          <svg width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d={ICON_REQUESTS}
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {t('usage-stats.requests')}
        </i>
        <b>{String(data.totals.requests)}</b>
      </div>
      <div className={styles.statCard}>
        <i>
          <svg width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d={ICON_MODELS}
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {t('usage-stats.models')}
        </i>
        <b>{String(data.byModel.length)}</b>
        <em>
          {t('usage-stats.providers') +
            ' ' +
            String(new Set(data.byModel.map((m) => m.provider)).size)}
        </em>
      </div>
    </div>
  )
})

const ChartPanel = memo(function ChartPanel(props: {
  t: (k: string) => string
  range: Range
  hourly: UsageHourRow[]
  daily: UsageDayRow[]
  windows: Array<[number, number]>
  metric: ChartMetric
  unit: TokenUnit
  type: ChartType
}): JSX.Element {
  const { t, range, hourly, daily, windows, metric, unit, type } = props
  if (range === 'today') {
    return type === 'line' ? (
      <HourlyLines rows={hourly} windows={windows} t={t} metric={metric} unit={unit} />
    ) : (
      <HourlyBars rows={hourly} windows={windows} t={t} metric={metric} unit={unit} />
    )
  }
  return type === 'line' ? (
    <DailyLines rows={daily} t={t} metric={metric} unit={unit} />
  ) : (
    <DailyBars rows={daily} t={t} metric={metric} unit={unit} />
  )
})

const ModelTable = memo(function ModelTable(props: {
  t: (k: string) => string
  byModel: UsageSummary['byModel']
  unit: TokenUnit
  /** provider id → 显示名（catalog 映射，缺失时回退 id） */
  providerNames: Record<string, string>
  /** "provider/model" → 模型显示名（进模型列 tooltip） */
  modelNames: Record<string, string>
}): JSX.Element {
  const { t, byModel, unit, providerNames, modelNames } = props
  return (
    <div className={styles.tableCard}>
      <h3 className={styles.tableTitle}>{t('usage-stats.table.title')}</h3>
      <table className={styles.table}>
        <thead>
          <tr>
            {[
              'table.provider',
              'table.model',
              'table.requests',
              'table.inputHit',
              'table.inputMiss',
              'table.output',
              'table.totalTokens',
              'table.costPeak',
              'table.costOff',
              'table.cost',
            ].map((k) => (
              <th key={k}>{t('usage-stats.' + k)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {byModel.map((m) => {
            const providerLabel =
              providerNames[m.provider] ??
              (m.provider === '' ? t('usage-stats.provider.unknown') : m.provider)
            const modelTitle = modelNames[m.provider + '/' + m.model]
            // 兜底规则键按 host 给的首达顺序原样展示（spec §2.4：不排序、不再去重）
            const fallbackTip =
              m.fallback === undefined
                ? undefined
                : t('usage-stats.table.fallbackTip').replace('{rules}', m.fallback.join(', '))
            return (
              <tr key={m.provider + '/' + m.model}>
                <td>
                  <span className={styles.providerBadge}>{providerLabel}</span>
                </td>
                <td title={modelTitle}>
                  {m.model}
                  {fallbackTip !== undefined && (
                    <span
                      className={styles.fallbackMark}
                      title={fallbackTip}
                      role="img"
                      aria-label={fallbackTip}
                    >
                      !
                    </span>
                  )}
                </td>
                <td>{String(m.requests)}</td>
                <td>{fmtTokens(m.cacheRead, unit)}</td>
                <td>{fmtTokens(m.input, unit)}</td>
                <td>{fmtTokens(m.output, unit)}</td>
                <td>{fmtTokens(m.tokens, unit)}</td>
                <td>{formatYuan(m.costPeak)}</td>
                <td>{formatYuan(m.costOff)}</td>
                <td>{formatYuan(m.cost)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
})

const MetaBanners = memo(function MetaBanners(props: {
  t: (k: string) => string
  meta: UsageSummary['meta']
}): JSX.Element {
  const { t, meta } = props
  return (
    <div>
      {meta.unPricedModels.length > 0 && (
        <div className={styles.banner}>
          {t('usage-stats.meta.unPriced')
            .replace('{n}', String(meta.unPricedModels.length))
            .replace('{models}', meta.unPricedModels.join(', '))}
        </div>
      )}
      {meta.failedSessions > 0 && (
        <div className={styles.banner}>
          {t('usage-stats.meta.corrupted').replace('{n}', String(meta.failedSessions))}
        </div>
      )}
      {meta.degraded && <div className={styles.banner}>{t('usage-stats.meta.degraded')}</div>}
      {meta.since !== null && (
        <div className={styles.since}>
          {t('usage-stats.meta.since').replace('{date}', new Date(meta.since).toLocaleString())}
        </div>
      )}
    </div>
  )
})

// ---------- Dashboard：纯视图（订阅 store，不持有数据生命周期） ----------

export function Dashboard(props: DashboardDeps): JSX.Element | null {
  const { t, store, summaryStore, heatmap, windows, model, prefs } = props
  const open = useSyncExternalStore(
    (l) => store.subscribe(l),
    () => store.getSnapshot(),
  )
  const snap = useSyncExternalStore(
    (l) => summaryStore.subscribe(l),
    () => summaryStore.getSnapshot(),
  )
  const heatSnap = useSyncExternalStore(
    (l) => heatmap.subscribe(l),
    () => heatmap.getSnapshot(),
  )
  const modelSnap = useSyncExternalStore(
    (l) => model.subscribe(l),
    () => model.getSnapshot(),
  )
  const prefsSnap = useSyncExternalStore(
    (l) => props.prefs.subscribe(l),
    () => props.prefs.getSnapshot(),
  )

  const close = useCallback(() => store.set(false), [store])
  const onRange = useCallback((r: Range) => summaryStore.setRange(r), [summaryStore])
  const onRefresh = useCallback(() => {
    summaryStore.refresh()
    heatmap.refresh()
  }, [summaryStore, heatmap])
  const wins = useMemo(() => windows(), [windows])
  const [providerNames, setProviderNames] = useState<Record<string, string>>({})
  const [modelNames, setModelNames] = useState<Record<string, string>>({})
  // P3：页面内顶部 tab。四个 tab 共用一个 QueryResult，切 tab 不重新取数。
  const [tab, setTab] = useState<TabId>('overview')

  // 打开时拉一次 catalog（可选增强：失败静默，只影响显示名）
  useEffect(() => {
    if (!open) return
    let alive = true
    void props.catalog().then((cat) => {
      if (!alive || cat === null) return
      const pn: Record<string, string> = {}
      const mn: Record<string, string> = {}
      for (const p of cat.providers) {
        if (p.name !== undefined && p.name !== '') pn[p.id] = p.name
        for (const m of p.models) {
          if (m.name !== undefined && m.name !== '') mn[p.id + '/' + m.id] = m.name
        }
      }
      setProviderNames(pn)
      setModelNames(mn)
    })
    return () => {
      alive = false
    }
  }, [open, props.catalog])

  // 打开时立即拉取；关闭不拉
  useEffect(() => {
    if (!open) return
    summaryStore.refresh()
    heatmap.refresh()
  }, [open, summaryStore, heatmap])

  // 定时刷新：跟随已保存的 refreshSeconds（保存后即时生效）；关闭即停
  useEffect(() => {
    const seconds = open ? modelSnap.refreshSeconds : 0
    summaryStore.setAutoRefreshSeconds(seconds)
    heatmap.setAutoRefreshSeconds(seconds)
    return () => {
      summaryStore.setAutoRefreshSeconds(0)
      heatmap.setAutoRefreshSeconds(0)
    }
  }, [open, modelSnap.refreshSeconds, summaryStore, heatmap])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') store.set(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, store])

  if (!open) return null

  const data = snap.data
  const errorBanner = snap.error !== null && (
    <div className={`${styles.banner} ${styles.error}`}>
      <span>{t('usage-stats.error.unavailable') + ' (' + snap.error + ')'}</span>
      <button type="button" className={styles.retry} onClick={onRefresh}>
        {t('usage-stats.error.retry')}
      </button>
    </div>
  )

  return (
    // data-usage-dashboard：全屏 overlay 的稳定锚点（CSS Modules 类名带哈希，不能作契约）
    <div className={styles.dashboard} data-usage-dashboard="">
      <Header t={t} range={snap.range} onRange={onRange} onRefresh={onRefresh} onClose={close} />
      <TabBar active={tab} onChange={setTab} t={t} />
      {snap.error !== null && data === null && errorBanner}
      {tab === 'overview' && data !== null && (
        <div className={styles.body}>
          {!data.meta.enabled && (
            <div className={styles.banner}>{t('usage-stats.meta.disabled')}</div>
          )}
          {snap.error !== null && errorBanner}
          {prefsSnap.saveFailed && (
            <div className={`${styles.banner} ${styles.error}`}>
              <span>{t('usage-stats.prefs.saveFailed')}</span>
              <button type="button" className={styles.retry} onClick={() => prefs.save()}>
                {t('usage-stats.error.retry')}
              </button>
            </div>
          )}
          {/* 无数据也渲染完整 UI（数值为 0），仅保留一行轻量提示 */}
          {data.totals.requests === 0 && (
            <div className={styles.hint}>{t('usage-stats.meta.empty')}</div>
          )}
          <div className={styles.content}>
            <div className={styles.pills}>
              <span className={`${styles.pill} ${styles.pillPeak}`}>
                {t('usage-stats.cost.peak') + ' ' + formatYuan(data.totals.costPeak)}
              </span>
              <span className={`${styles.pill} ${styles.pillOff}`}>
                {t('usage-stats.cost.off') + ' ' + formatYuan(data.totals.costOff)}
              </span>
            </div>
            <StatsCards t={t} data={data} unit={prefsSnap.unit} />
            <div className={styles.toolbar}>
              <div className={styles.seg}>
                {(['cost', 'tokens'] as ChartMetric[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={m === prefsSnap.metric}
                    className={`${styles.segItem}${m === prefsSnap.metric ? ' ' + styles.segActive : ''}`}
                    onClick={() => prefs.setMetric(m)}
                  >
                    {t('usage-stats.metric.' + m)}
                  </button>
                ))}
              </div>
              <div className={styles.seg}>
                {(['bar', 'line'] as ChartType[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={c === prefsSnap.chart}
                    className={`${styles.segItem}${c === prefsSnap.chart ? ' ' + styles.segActive : ''}`}
                    onClick={() => prefs.setChart(c)}
                  >
                    {t('usage-stats.chart.' + c)}
                  </button>
                ))}
              </div>
              {/* ust-segAuto 为纯标记类（CSS 无对应规则），保持字面量 */}
              <div className={`${styles.seg} ust-segAuto`}>
                {(['km', 'cn'] as TokenUnit[]).map((u) => (
                  <button
                    key={u}
                    type="button"
                    aria-pressed={u === prefsSnap.unit}
                    className={`${styles.segItem}${u === prefsSnap.unit ? ' ' + styles.segActive : ''}`}
                    onClick={() => prefs.setUnit(u)}
                  >
                    {t('usage-stats.unit.' + u)}
                  </button>
                ))}
              </div>
            </div>
            <ChartPanel
              t={t}
              range={snap.range}
              hourly={data.hourly}
              daily={data.daily}
              windows={wins}
              metric={prefsSnap.metric}
              unit={prefsSnap.unit}
              type={prefsSnap.chart}
            />
            {/* 热力图：独立 all 数据源，不随主面板 range 切换；首载失败时轻量提示 */}
            {heatSnap.error !== null && heatSnap.data === null && (
              <div className={`${styles.banner} ${styles.error}`}>
                <span>{t('usage-stats.error.unavailable')}</span>
                <button type="button" className={styles.retry} onClick={onRefresh}>
                  {t('usage-stats.error.retry')}
                </button>
              </div>
            )}
            <Heatmap
              t={t}
              daily={heatSnap.data?.daily ?? []}
              metric={prefsSnap.metric}
              unit={prefsSnap.unit}
            />
            <ModelTable
              t={t}
              byModel={data.byModel}
              unit={prefsSnap.unit}
              providerNames={providerNames}
              modelNames={modelNames}
            />
            <MetaBanners t={t} meta={data.meta} />
          </div>
        </div>
      )}
      {/* 未实现的 tab：显式占位，不静默留白（Plan 4 补齐三个 tab） */}
      {tab !== 'overview' && (
        <div className={styles.body}>
          <p role="status" className={styles.hint} data-usage-tab-pending={tab}>
            {t('usage-stats.tab.pending')}
          </p>
        </div>
      )}
    </div>
  )
}
