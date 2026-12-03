import { useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { useNavigation, useSource } from './store.js'
import type { NavigationStore } from './store.js'
import styles from './badges.module.css'

interface RawSession {
  readonly id: string
  readonly origin?: 'subagent'
  readonly blank: boolean
}

interface SessionListLike {
  readonly ids: readonly string[]
  readonly byId: Readonly<Record<string, RawSession>>
}

export interface RowBadgesInjected {
  readonly store: NavigationStore
  readonly sessions: { getSnapshot(): SessionListLike; subscribe(listener: () => void): () => void }
  readonly showTags: boolean
  readonly config: ConfigForm<{ showTags?: boolean }>
  readonly t: (key: string) => string
}

/**
 * 侧栏会话行的屏幕阅读器标签文案。
 *
 * 视觉上的标签只由左侧色条和 tag-tooltip 承载；这里保留一条视觉隐藏文本，
 * 让读屏和键盘用户仍能读到标签名与来源，不再占用行尾宽度。
 */
export function RowBadges({
  sessionId,
  store,
  sessions,
  showTags,
  config,
  t,
}: RowBadgesInjected & { sessionId: string }) {
  const list = useSource(sessions)
  const snap = useNavigation(store)
  const configSnap = useSyncExternalStore(
    (listener) => config.subscribe(listener),
    () => config.getSnapshot(),
  )
  const configValue = configSnap.status === 'ready' ? configSnap.value : undefined
  const tagsOn = showTags && configValue?.showTags !== false
  const session = list.byId[sessionId]
  if (session === undefined || session.blank || session.origin === 'subagent') return null
  const assignment = snap.state.tags[sessionId]
  const def =
    assignment === undefined ? undefined : snap.defs.find((tag) => tag.id === assignment.tagId)
  if (!tagsOn || def === undefined || assignment === undefined) return null
  return (
    <span className={styles.srOnly} data-session-navigation="row-badges">
      {def.label}，{assignment.source === 'auto' ? t('map.autoTag') : t('map.manualTag')}
    </span>
  )
}
