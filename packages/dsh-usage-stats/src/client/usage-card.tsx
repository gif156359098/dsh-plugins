import { memo, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ChangeEvent } from 'react'
import type { CardModel } from './card-model'
import type { PrefsStore } from './prefs-store'
import { SyncPriceDialog } from './sync-dialog'
import { catalogApi, type Catalog } from './catalog-api'
import { PricesTable } from './prices-table'
import {
  formatKey,
  matchPriceAt,
  parseKey,
  parsePriceLinesDetailed,
  serializePriceLines,
  type PriceRule,
} from '../shared/price-rules'
import { usageApi, type Range, type UsageApiResult } from './usage-api'
import styles from './usage-card.module.css'

export interface UsageCardProps {
  t: (key: string) => string
  model: CardModel
  prefs: PrefsStore
  /** 用量取数：默认走官方 summary 路由（生产行为不变），测试可注入桩。 */
  usage?: (payload: { range: Range }) => Promise<UsageApiResult>
}

/** 默认取数实现：模块级常量，避免每次渲染产生新函数引用（memo 浅比较友好）。 */
const defaultUsage = (payload: { range: Range }): Promise<UsageApiResult> =>
  usageApi().summary(payload)

// 试算：按 (provider, model) 在「当前时刻」匹配价格规则，只读展示命中层级与单价。
// 纯本地输入态 + 纯计算：不写 pricesText，也不触碰任何持久化状态。
function PriceCalc(props: {
  t: (k: string) => string
  rules: PriceRule[]
  providers: { id: string; name?: string }[]
  modelOptions: string[]
}): JSX.Element {
  const { t, rules } = props
  const [provider, setProvider] = useState('')
  const [model, setModel] = useState('')
  const [dateTime, setDateTime] = useState(() => {
    const now = new Date()
    const pad = (value: number): string => String(value).padStart(2, '0')
    return (
      now.getFullYear() +
      '-' +
      pad(now.getMonth() + 1) +
      '-' +
      pad(now.getDate()) +
      'T' +
      pad(now.getHours()) +
      ':' +
      pad(now.getMinutes())
    )
  })
  const time = useMemo(() => {
    const parsed = new Date(dateTime).getTime()
    return Number.isFinite(parsed) ? parsed : Date.now()
  }, [dateTime])
  const match = useMemo(
    () =>
      model.trim() === '' ? undefined : matchPriceAt(provider.trim(), model.trim(), time, rules),
    [provider, model, time, rules],
  )
  return (
    <div className={styles.calc}>
      <input
        className={styles.input}
        aria-label={t('prices.calc.provider')}
        placeholder={t('prices.calc.provider')}
        list="ust-providers"
        value={provider}
        onChange={(e) => setProvider(e.target.value)}
      />
      <input
        className={styles.input}
        aria-label={t('prices.calc.model')}
        placeholder={t('prices.calc.model')}
        list="ust-models"
        value={model}
        onChange={(e) => setModel(e.target.value)}
      />
      <input
        className={styles.input}
        type="datetime-local"
        aria-label={t('prices.calc.time')}
        value={dateTime}
        onChange={(e) => setDateTime(e.target.value)}
      />
      <span className={styles.calcResult}>
        {match === undefined
          ? t('prices.calc.none')
          : t('prices.calc.tier.' + String(match.tier)) +
            ' ' +
            formatKey(match.rule) +
            ' · ' +
            String(match.rule.hit) +
            ' / ' +
            String(match.rule.miss) +
            ' / ' +
            String(match.rule.out) +
            ' ¥/M' +
            ' · ' +
            t('prices.calc.reference') +
            ': ' +
            String(match.rule.miss + match.rule.out) +
            ' ¥'}
      </span>
    </div>
  )
}

// memo：props（t/model/prefs/usage）恒稳定（usage 默认值是模块级常量）→ 数据刷新时完全不重渲染
// 与仪表盘其余区块隔离：设置面板的展开/编辑状态只由自身 state 与 model 驱动
export const UsageCard = memo(function UsageCard(props: UsageCardProps): JSX.Element {
  const { t, model, prefs, usage = defaultUsage } = props
  const [open, setOpen] = useState(true)
  const [syncOpen, setSyncOpen] = useState(false)
  const snap = useSyncExternalStore(
    (l) => model.subscribe(l),
    () => model.getSnapshot(),
  )
  const prefsSnap = useSyncExternalStore(
    (l) => prefs.subscribe(l),
    () => prefs.getSnapshot(),
  )
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [ledgerModels, setLedgerModels] = useState<{ provider: string; model: string }[]>([])
  const [parseError, setParseError] = useState<{ line: number; text: string } | null>(null)
  const [calcOpen, setCalcOpen] = useState(false)
  const [backfillBusy, setBackfillBusy] = useState(false)
  const [backfillNote, setBackfillNote] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void catalogApi()
      .get()
      .then((value) => {
        if (alive) setCatalog(value)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (prefsSnap.priceView !== 'table') return
    let alive = true
    void usage({ range: 'all' })
      .then((result) => {
        if (!alive || !result.ok) return
        const models = new Map<string, { provider: string; model: string }>()
        for (const row of result.value.byModel) {
          if (row.model.trim() !== '') models.set(row.provider + '\0' + row.model, row)
        }
        for (const key of result.value.meta.unPricedModels) {
          const parsedKey = parseKey(key)
          if (parsedKey !== null && parsedKey.model !== '*') models.set(key, parsedKey)
        }
        setLedgerModels([...models.values()])
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [prefsSnap.priceView, usage])

  // 解析结果按文本缓存：useMemo 依赖字符串本体，snap.pricesText 不变时 parsed/rules
  // 及其元素引用不变，PricesTable 行级 useEffect([rule]) 不会随渲染重复执行。
  // 数字输入现在空串即非法（validate 标红、不 onCommit 写回），number input 不保留
  // '1.' 这类中间态——非法本地草稿只停留在输入框，不进入提交流程。
  const parsed = useMemo(() => parsePriceLinesDetailed(snap.pricesText), [snap.pricesText])
  const rules = parsed.errors.length > 0 ? [] : parsed.rules

  // 供应商候选：目录显示名 + 规则里出现过但目录没有的 key（name 缺失时退化为只显示 id）
  const providerOptions = useMemo(() => {
    const map = new Map<string, string | undefined>()
    for (const p of catalog?.providers ?? []) map.set(p.id, p.name)
    for (const r of rules)
      if (r.provider !== '' && !map.has(r.provider)) map.set(r.provider, undefined)
    for (const item of ledgerModels)
      if (item.provider !== '' && !map.has(item.provider)) map.set(item.provider, undefined)
    return [...map.entries()].map(([id, name]) => ({ id, name }))
  }, [catalog, rules, ledgerModels])

  const modelOptions = useMemo(() => {
    const set = new Set<string>()
    for (const p of catalog?.providers ?? []) for (const m of p.models) set.add(m.id)
    for (const r of rules) if (r.model !== '*') set.add(r.model)
    for (const item of ledgerModels) if (item.model !== '*') set.add(item.model)
    return [...set].sort()
  }, [catalog, rules, ledgerModels])

  // 切表格前置校验：文本有非法行时拒绝切换并提示行号（停留在行编辑）
  const switchView = (next: 'lines' | 'table'): void => {
    if (next === 'table') {
      if (parsed.errors.length > 0) {
        setParseError(parsed.errors[0])
        return
      }
      setParseError(null)
    }
    prefs.setPriceView(next)
  }

  // 表格 → 文本回写：与行编辑同一份状态（model.pricesText），表格是纯受控视图
  const applyRules = (next: PriceRule[]): void => {
    model.setPricesText(serializePriceLines(next))
  }

  // 「从用量补全」：把 host 报出的未定价组合（Task 5 契约：provider/model 复合标识，
  // provider 为空时退化为裸模型名）补成零价规则，只经既有 applyRules 回写文本；
  // 已在价格表里的键与 parseKey 判非法的键计为跳过，不改动其它字段、不触网之外的状态。
  const backfill = async (): Promise<void> => {
    setBackfillBusy(true)
    setBackfillNote(null)
    try {
      const result = await usage({ range: 'all' })
      if (!result.ok) {
        setBackfillNote(t('prices.backfillFailed'))
        return
      }
      // 取数期间表格仍可编辑，返回后必须从最新文本快照重新解析，避免覆盖用户改动。
      const latest = parsePriceLinesDetailed(model.getSnapshot().pricesText)
      if (latest.errors.length > 0) {
        setBackfillNote(t('prices.backfillFailed'))
        return
      }
      const currentRules = latest.rules
      const existing = new Set(currentRules.map((r) => formatKey(r)))
      const added: PriceRule[] = []
      let skipped = 0
      for (const key of result.value.meta.unPricedModels) {
        if (existing.has(key)) {
          skipped += 1
          continue
        }
        const parsedKey = parseKey(key)
        if (parsedKey === null) {
          skipped += 1
          continue
        }
        added.push({ ...parsedKey, days: 'daily', hours: '', hit: 0, miss: 0, out: 0 })
        existing.add(key)
      }
      if (added.length > 0) applyRules([...currentRules, ...added])
      setBackfillNote(
        t('prices.backfillResult')
          .replace('{added}', String(added.length))
          .replace('{skipped}', String(skipped)),
      )
    } catch {
      // 取数抛异常（生产 transport 自带 catch-all，此处兜注入桩/未来契约变化）：
      // 与 !ok 同款提示，绝不写价格表
      setBackfillNote(t('prices.backfillFailed'))
    } finally {
      // 异常安全：busy 必须归位，否则按钮永久 disabled（无卡死路径）
      setBackfillBusy(false)
    }
  }
  return (
    <ul className={styles.list}>
      <li className={`${styles.card}${open ? ' ' + styles.cardOpen : ''}`}>
        <button
          type="button"
          className={styles.cardHead}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className={styles.cardTitle}>
            <span className={styles.cardName}>{t('usage-stats.card.title')}</span>
            <span className={styles.cardDesc}>{t('usage-stats.card.description')}</span>
          </span>
          {snap.dirty && <span className={styles.unsaved}>{t('usage-stats.unsaved')}</span>}
          <svg
            className={styles.cardChevron}
            width={14}
            height={14}
            viewBox="0 0 14 14"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <path
              d="M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.44405 9.61756 6.20088 9.46883 5.98828 9.29785C5.78438 9.13382 5.55843 8.90706 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.59876 8.24849 6.74023 8.3623C6.87291 8.46904 6.92272 8.47813 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.07728 8.47813 7.12709 8.46904 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z"
              fill="currentColor"
            />
          </svg>
        </button>
        {open && (
          <div className={styles.cardBody}>
            {snap.loadFailed && (
              <div className={styles.field}>
                <span className={styles.error}>{t('usage-stats.configLoadFailed')}</span>
                <button type="button" className={styles.reset} onClick={() => model.retry()}>
                  {t('usage-stats.error.retry')}
                </button>
              </div>
            )}
            <div className={styles.field}>
              <label className={styles.checkRow}>
                <input
                  type="checkbox"
                  checked={snap.enabled}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    model.setEnabled(e.target.checked)
                  }
                />
                <span className={styles.checkLabel}>{t('usage-stats.enabled')}</span>
              </label>
            </div>
            <div className={styles.field}>
              <label className={styles.checkRow}>
                <input
                  type="checkbox"
                  checked={snap.sidebarCost}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    model.setSidebarCost(e.target.checked)
                  }
                />
                <span className={styles.checkLabel}>{t('usage-stats.card.sidebarCost')}</span>
              </label>
              <span className={styles.hint}>{t('usage-stats.card.sidebarCostHint')}</span>
            </div>
            <div className={styles.field}>
              <div className={styles.labelRow}>
                <label className={styles.label}>{t('usage-stats.prices')}</label>
                <button
                  type="button"
                  className={styles.syncButton}
                  disabled={!snap.ready}
                  onClick={() => setSyncOpen(true)}
                >
                  {t('usage-stats.card.syncPrice')}
                </button>
                <button type="button" className={styles.reset} onClick={() => model.resetPrices()}>
                  {t('usage-stats.reset')}
                </button>
                <div className={styles.seg}>
                  {(['lines', 'table'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={prefsSnap.priceView === v}
                      className={`${styles.segItem}${
                        prefsSnap.priceView === v ? ' ' + styles.segActive : ''
                      }`}
                      onClick={() => switchView(v)}
                    >
                      {t('prices.view.' + v)}
                    </button>
                  ))}
                </div>
              </div>
              {prefsSnap.priceView === 'table' ? (
                <>
                  <button
                    type="button"
                    className={styles.reset}
                    onClick={() => setCalcOpen(!calcOpen)}
                  >
                    {t('prices.calc')}
                  </button>
                  {calcOpen && (
                    <PriceCalc
                      t={t}
                      rules={rules}
                      providers={providerOptions}
                      modelOptions={modelOptions}
                    />
                  )}
                  <button
                    type="button"
                    className={styles.reset}
                    disabled={backfillBusy}
                    onClick={() => void backfill()}
                  >
                    {t('prices.backfill')}
                  </button>
                  {backfillNote !== null && <span className={styles.hint}>{backfillNote}</span>}
                  <PricesTable
                    t={t}
                    rules={rules}
                    onChange={applyRules}
                    providers={providerOptions}
                    modelOptions={modelOptions}
                  />
                </>
              ) : (
                <textarea
                  className={`${styles.textarea}${snap.pricesInvalid ? ' ' + styles.inputInvalid : ''}`}
                  value={snap.pricesText}
                  onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                    model.setPricesText(e.target.value)
                  }
                  spellCheck={false}
                />
              )}
              {parseError !== null && (
                <span className={styles.error}>
                  {t('prices.parseError')
                    .replace('{line}', String(parseError.line))
                    .replace('{text}', parseError.text)}
                </span>
              )}
              <span className={styles.hint}>{t('usage-stats.pricesHint')}</span>
            </div>
            <div className={styles.field}>
              <div className={styles.labelRow}>
                <label className={styles.label}>{t('usage-stats.retention')}</label>
                <button
                  type="button"
                  className={styles.reset}
                  onClick={() => model.resetRetention()}
                >
                  {t('usage-stats.reset')}
                </button>
              </div>
              <input
                type="number"
                className={`${styles.input}${snap.retentionInvalid ? ' ' + styles.inputInvalid : ''}`}
                value={snap.retentionText}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  model.setRetentionText(e.target.value)
                }
              />
              <span className={styles.hint}>{t('usage-stats.retentionHint')}</span>
            </div>
            <div className={styles.field}>
              <div className={styles.labelRow}>
                <label className={styles.label}>{t('usage-stats.refreshSeconds')}</label>
                <button type="button" className={styles.reset} onClick={() => model.resetRefresh()}>
                  {t('usage-stats.reset')}
                </button>
              </div>
              <input
                type="number"
                className={`${styles.input}${snap.refreshInvalid ? ' ' + styles.inputInvalid : ''}`}
                value={snap.refreshText}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  model.setRefreshText(e.target.value)
                }
              />
              <span className={styles.hint}>{t('usage-stats.refreshHint')}</span>
            </div>
            {snap.failed && <div className={styles.error}>{t('usage-stats.saveFailed')}</div>}
            <div className={styles.cardFooter}>
              <button
                type="button"
                className={styles.discard}
                disabled={!snap.dirty}
                onClick={() => model.discard()}
              >
                {t('usage-stats.discard')}
              </button>
              <button
                type="button"
                className={styles.save}
                disabled={!snap.dirty || snap.saving || !snap.ready}
                onClick={() => void model.save()}
              >
                {snap.saving ? t('usage-stats.saving') : t('usage-stats.save')}
              </button>
            </div>
          </div>
        )}
        {syncOpen && (
          <SyncPriceDialog
            t={t}
            onUse={(text) => {
              void model.replacePrices(text)
            }}
            onClose={() => setSyncOpen(false)}
          />
        )}
      </li>
    </ul>
  )
})
