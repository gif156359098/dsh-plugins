import { formatYuan, fmtTokens, type TokenUnit } from '../format'
import { CompositionBar, type CompositionItem } from '../viz/composition-bar'
import styles from './overview.module.css'

export type Dim = 'project' | 'model' | 'depth'

export interface OverviewProps {
  data: import('../usage-api').UsageSummary
  unit: TokenUnit
  dim: Dim
  onDim: (d: Dim) => void
  t: (key: string) => string
}

/** 分类色板（按序号取用；不是语义色 —— 项目/模型之间只是"不同"，没有语义）。 */
const MODEL_COLORS = [
  '--tt-seg-1',
  '--tt-seg-2',
  '--tt-seg-3',
  '--tt-seg-4',
  '--tt-seg-5',
  '--tt-seg-6',
]

/** 把路径截成末段（项目卡与构成条共用）。 */
export function shortPath(p: string): string {
  const parts = p.split(/[\\/]/).filter((s) => s.length > 0)
  return parts.length === 0 ? p : parts[parts.length - 1]
}

export function Overview({ data, unit, dim, onDim, t }: OverviewProps): JSX.Element {
  const fmt = (v: number): string => fmtTokens(v, unit)
  const items: CompositionItem[] =
    dim === 'project'
      ? data.byProject.map((p, i) => ({
          key: p.cwd,
          label: p.cwd === '(no cwd)' ? t('usage-stats.dim.noCwd') : shortPath(p.cwd),
          value: p.tokens,
          colorVar: MODEL_COLORS[i % MODEL_COLORS.length],
        }))
      : dim === 'model'
        ? data.byModel.slice(0, 9).map((m, i) => ({
            key: m.provider + '/' + m.model,
            label: m.provider + '/' + m.model,
            value: m.tokens,
            colorVar: MODEL_COLORS[i % MODEL_COLORS.length],
          }))
        : [
            {
              key: 'main',
              label: t('usage-stats.dim.main'),
              value: data.byDepth.main.tokens,
              colorVar: '--tt-seg-1',
            },
            {
              key: 'sub',
              label: t('usage-stats.dim.sub'),
              value: data.byDepth.subagent.tokens,
              colorVar: '--tt-seg-2',
            },
          ]

  const days = data.daily.length
  const avg = days > 0 ? data.totals.tokens / days : 0
  const providers = new Set(data.byModel.map((m) => m.provider)).size
  const tiles: Array<{ key: string; label: string; value: string }> = [
    { key: 'requests', label: t('usage-stats.tile.requests'), value: String(data.totals.requests) },
    { key: 'sessions', label: t('usage-stats.tile.sessions'), value: String(data.totals.sessions) },
    { key: 'models', label: t('usage-stats.tile.models'), value: String(data.byModel.length) },
    { key: 'providers', label: t('usage-stats.tile.providers'), value: String(providers) },
    { key: 'avg', label: t('usage-stats.tile.avg'), value: fmt(avg) },
  ]

  return (
    <section className={styles.wrap}>
      {/* Hero：TokenTracker 的 TOTAL TOKENS 大号数字 + emerald 费用 */}
      <div className={styles.hero} data-usage-hero="">
        <span className={styles.heroLabel}>{t('usage-stats.hero.label')}</span>
        <strong className={styles.heroValue} title={String(data.totals.tokens)}>
          {fmt(data.totals.tokens)}
        </strong>
        <span className={styles.heroCost}>{formatYuan(data.totals.cost)}</span>
        <span className={styles.heroSplit}>
          {t('usage-stats.cost.peak') + ' ' + formatYuan(data.totals.costPeak)}
          {' · '}
          {t('usage-stats.cost.off') + ' ' + formatYuan(data.totals.costOff)}
        </span>
      </div>

      <div className={styles.dims}>
        {(['project', 'model', 'depth'] as Dim[]).map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={d === dim}
            data-usage-dim={d}
            className={styles.dim + (d === dim ? ' ' + styles.dimActive : '')}
            onClick={() => onDim(d)}
          >
            {t('usage-stats.dim.' + d)}
          </button>
        ))}
      </div>
      <CompositionBar items={items} format={fmt} />

      <div className={styles.tiles}>
        {tiles.map((x) => (
          <div key={x.key} className={styles.tile} data-usage-tile={x.key}>
            <b>{x.value}</b>
            <span>{x.label}</span>
          </div>
        ))}
      </div>
    </section>
  )
}
