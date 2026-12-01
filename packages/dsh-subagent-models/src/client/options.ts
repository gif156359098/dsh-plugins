/**
 * 命令弹窗的选项文案与差异摘要（纯函数，不依赖 React / 官方 primitives，便于单测）。
 */
import type { SyncState, SyncTarget } from './config-api.js'

/** 弹窗选项（官方 SelectOption 的结构子集）。 */
export interface SelectOptionLike {
  readonly id: string
  readonly label: string
  readonly badge?: string
  readonly detail?: string
  readonly active?: boolean
}

/** 目录里可用模型总数（客户端视图只给 providers，按模型累加）。 */
function catalogCount(providers: readonly { models: readonly string[] }[]): number {
  return providers.reduce((total, provider) => total + provider.models.length, 0)
}

/** 差异摘要：+N / −M（当前 → 目标）；都为零时给「已是最新」。 */
export function diffText(
  diff: { added: number; removed: number },
  t: (key: string) => string,
  counts?: { current: number; target: number },
): string {
  const scale = counts === undefined ? '' : '（' + counts.current + ' → ' + counts.target + '）'
  if (diff.added === 0 && diff.removed === 0) return t('command.diff.none') + scale
  return t('command.diff.pending') + ' +' + diff.added + ' / −' + diff.removed + scale
}

/**
 * 由同步视图构造弹窗选项。
 * @param state - host 返回的同步视图。
 * @param t - 文案函数。
 * @returns 三条动作项；全局未启用时退化为一条说明项。
 */
export function buildOptions(
  state: SyncState,
  t: (key: string) => string,
): readonly SelectOptionLike[] {
  const globalDetail = diffText(state.globalDiff, t, {
    current: state.global.routes.length,
    target: catalogCount(state.catalog.providers),
  })
  const sessionDetail =
    state.session === null
      ? t('command.option.noPolicy')
      : diffText(state.sessionDiff, t, {
          current: state.session.length,
          target: state.global.routes.length,
        })
  const bothDiffers = state.globalNeedsSync || state.sessionNeedsSync
  return [
    {
      id: 'both',
      label: t('command.option.both'),
      detail: globalDetail + ' · ' + sessionDetail,
      ...(bothDiffers ? { active: true } : {}),
    },
    { id: 'global', label: t('command.option.global'), detail: globalDetail },
    { id: 'session', label: t('command.option.session'), detail: sessionDetail },
  ]
}

/** 选项 id → 同步目标（非动作项返回 undefined）。 */
export function targetOf(id: string): SyncTarget | undefined {
  return id === 'global' || id === 'session' || id === 'both' ? id : undefined
}
