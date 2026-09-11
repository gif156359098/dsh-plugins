import { useEffect, useRef, useState } from 'react'
import { formatKey, parseDays, parsePeakWindows, type PriceRule } from '../shared/price-rules'
import styles from './prices-table.module.css'

export interface PricesTableProps {
  t: (k: string) => string
  rules: PriceRule[]
  onChange(next: PriceRule[]): void
  providers: { id: string; name?: string }[]
  modelOptions: string[]
}

interface Draft {
  provider: string
  model: string
  days: string
  hours: string
  hit: string
  miss: string
  out: string
}

/**
 * days 单元格的输入建议：全部是 shared parseDays 真正接受的写法——
 * daily/weekday/weekend 别名、三日缩写区间（mon-wed）、三日缩写逗号列表（mon,wed,fri）；
 * canonicalDays 的输出同样落在这些形式内，故手输与规范化结果都能被建议命中。
 */
const DAY_OPTIONS = ['daily', 'weekday', 'weekend', 'mon-wed', 'mon,wed,fri']

const toDraft = (r: PriceRule): Draft => ({
  provider: r.provider,
  model: r.model,
  days: r.days,
  hours: r.hours,
  hit: String(r.hit),
  miss: String(r.miss),
  out: String(r.out),
})

/** 校验草稿：合法 → 规则；非法 → null 与出错字段集合。 */
function validate(draft: Draft): { rule: PriceRule | null; bad: Set<keyof Draft> } {
  const bad = new Set<keyof Draft>()
  if (draft.provider.includes('/') || /\s/.test(draft.provider)) bad.add('provider')
  if (draft.model.trim() === '' || /\s/.test(draft.model.trim())) bad.add('model')
  if (parseDays(draft.days) === null) bad.add('days')
  if (draft.hours !== '' && parsePeakWindows(draft.hours) === null) bad.add('hours')
  const nums = { hit: Number(draft.hit), miss: Number(draft.miss), out: Number(draft.out) }
  for (const key of ['hit', 'miss', 'out'] as const) {
    const n = nums[key]
    if (draft[key] === '' || !Number.isFinite(n) || n < 0) bad.add(key)
  }
  if (bad.size > 0) return { rule: null, bad }
  return {
    rule: {
      provider: draft.provider.trim(),
      model: draft.model.trim(),
      days: draft.days.trim(),
      hours: draft.hours.trim(),
      hit: nums.hit,
      miss: nums.miss,
      out: nums.out,
    },
    bad,
  }
}

function RowEditor(props: {
  t: (k: string) => string
  rule: PriceRule
  onCommit(rule: PriceRule): void
  onRemove(): void
}): JSX.Element {
  const { t, rule, onCommit, onRemove } = props
  const [draft, setDraft] = useState<Draft>(toDraft(rule))
  const [bad, setBad] = useState<Set<keyof Draft>>(() => validate(toDraft(rule)).bad)
  const external = useRef(toDraft(rule))

  useEffect(() => {
    const next = toDraft(rule)
    const previous = external.current
    if (
      next.provider !== previous.provider ||
      next.model !== previous.model ||
      next.days !== previous.days ||
      next.hours !== previous.hours ||
      next.hit !== previous.hit ||
      next.miss !== previous.miss ||
      next.out !== previous.out
    ) {
      setDraft(next)
      setBad(validate(next).bad)
      external.current = next
    }
  }, [rule])

  const commit = (): void => {
    const { rule: next, bad: invalid } = validate(draft)
    setBad(invalid)
    if (next !== null) onCommit(next)
  }

  const cell = (key: keyof Draft, listId?: string): JSX.Element => (
    <input
      className={bad.has(key) ? styles.invalid : styles.cell}
      value={draft[key]}
      type={key === 'hit' || key === 'miss' || key === 'out' ? 'number' : 'text'}
      min={key === 'hit' || key === 'miss' || key === 'out' ? 0 : undefined}
      step={key === 'hit' || key === 'miss' || key === 'out' ? 0.01 : undefined}
      list={listId}
      spellCheck={false}
      onChange={(e) => {
        // 即时校验：合法立刻提交（文本随表格同步），非法只标红、不写回
        const next = { ...draft, [key]: e.target.value }
        setDraft(next)
        const checked = validate(next)
        setBad(checked.bad)
        if (checked.rule !== null) onCommit(checked.rule)
      }}
      onBlur={() => {
        setBad(validate(draft).bad)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
      }}
    />
  )

  return (
    <tr>
      <td>{cell('provider', 'ust-providers')}</td>
      <td>{cell('model', 'ust-models')}</td>
      <td>{cell('days', 'ust-days')}</td>
      <td>{cell('hours')}</td>
      <td>{cell('hit')}</td>
      <td>{cell('miss')}</td>
      <td>{cell('out')}</td>
      <td>
        <button
          type="button"
          className={styles.remove}
          aria-label={t('prices.column.actions')}
          onClick={onRemove}
        >
          ×
        </button>
      </td>
    </tr>
  )
}

export function PricesTable(props: PricesTableProps): JSX.Element {
  const { t, rules, onChange, providers, modelOptions } = props
  const [drafts, setDrafts] = useState<PriceRule[]>([])

  const replace = (index: number, rule: PriceRule): void => {
    onChange(rules.map((r, i) => (i === index ? rule : r)))
  }

  const commitDraft = (index: number, rule: PriceRule): void => {
    setDrafts((current) => current.filter((_, i) => i !== index))
    onChange([...rules, rule])
  }

  const sortRules = (): void => {
    const sorted = [...rules].sort((a, b) => {
      const ka = formatKey(a)
      const kb = formatKey(b)
      if (ka !== kb) return ka < kb ? -1 : 1
      if (a.days !== b.days) return a.days < b.days ? -1 : 1
      return a.hours < b.hours ? -1 : a.hours > b.hours ? 1 : 0
    })
    onChange(sorted)
  }

  return (
    <div className={styles.wrap}>
      <datalist id="ust-providers">
        {providers.map((p) => (
          <option key={p.id} value={p.id} label={p.name} />
        ))}
      </datalist>
      <datalist id="ust-models">
        {modelOptions.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <datalist id="ust-days">
        {DAY_OPTIONS.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>{t('prices.column.provider')}</th>
            <th>{t('prices.column.model')}</th>
            <th>{t('prices.column.days')}</th>
            <th>{t('prices.column.hours')}</th>
            <th>{t('prices.column.hit')}</th>
            <th>{t('prices.column.miss')}</th>
            <th>{t('prices.column.out')}</th>
            <th>{t('prices.column.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {rules.map((rule, index) => (
            <RowEditor
              key={index}
              t={t}
              rule={rule}
              onCommit={(next) => replace(index, next)}
              onRemove={() => onChange(rules.filter((_, i) => i !== index))}
            />
          ))}
          {drafts.map((rule, index) => (
            <RowEditor
              key={'draft:' + index}
              t={t}
              rule={rule}
              onCommit={(next) => commitDraft(index, next)}
              onRemove={() => setDrafts((current) => current.filter((_, i) => i !== index))}
            />
          ))}
        </tbody>
      </table>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.add}
          onClick={() =>
            setDrafts((current) => [
              ...current,
              { provider: '', model: '', days: 'daily', hours: '', hit: 0, miss: 0, out: 0 },
            ])
          }
        >
          {t('prices.table.add')}
        </button>
        <button
          type="button"
          className={styles.add}
          onClick={sortRules}
          title={t('prices.sortHint')}
        >
          {t('prices.table.sort')}
        </button>
      </div>
    </div>
  )
}
