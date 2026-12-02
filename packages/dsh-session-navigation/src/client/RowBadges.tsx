import { useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { useNavigation, useSource } from './store.js'
import type { NavigationStore } from './store.js'
import { TagChip } from './TagChip.js'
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
}

/**
 * 侧栏行尾的轻量徽标：只在 hover / 键盘聚焦时出现标签。
 *
 * 子会话计数与分支弹层已移除——行尾空间紧张，分支导航统一放在会话地图里。
 */
export function RowBadges({
  sessionId,
  store,
  sessions,
  showTags,
  config,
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
    <span className={styles.rowBadges} data-session-navigation="row-badges">
      <TagChip def={def} confidence={assignment.confidence} source={assignment.source} />
    </span>
  )
}
