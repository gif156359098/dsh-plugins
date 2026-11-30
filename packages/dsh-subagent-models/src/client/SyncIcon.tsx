/**
 * 条件 Icon：仅当存在可同步的差异时出现。
 *
 * 差异有两级（与 host 的 SyncState 对齐）：
 * - 本会话快照 ≠ 全局列表（sessionNeedsSync）
 * - 全局列表 ≠ 模型目录（globalNeedsSync）
 *
 * 数据刷新时机（不轮询）：组件挂载/会话切换、全局子代理配置变更（configForms 订阅）、
 * 窗口重新获得焦点（用户从设置页回到会话）。
 */
import { useCallback, useEffect, useState } from 'react'
import { Button, IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { describeSession, type SyncState } from './config-api.js'
import styles from './icon.module.css'

export interface SyncIconProps {
  sessionId: string
  t: (key: string) => string
  /** 由官方 slot 自动注入：订阅输入区状态。 */
  useInput: <T>(selector: (state: InputState) => T) => T
  /** 由官方 slot 自动注入：写入草稿。 */
  inputActions: InputActions
  /** 官方「子代理模型选择」配置表单（用于感知设置页的改动）。 */
  settings?: ConfigForm<unknown>
}

/** 进程内缓存：会话切换来回时先渲染旧结论，避免图标闪烁。 */
const cache = new Map<string, SyncState>()

function focusComposer(): void {
  const el = document.querySelector<HTMLElement>(
    '[data-composer-seat] [contenteditable="true"], [data-composer-seat] textarea',
  )
  el?.focus()
}

export function SyncIcon({ sessionId, t, useInput, inputActions, settings }: SyncIconProps) {
  const phase = useInput((state) => state.phase)
  const [state, setState] = useState<SyncState | undefined>(() => cache.get(sessionId))

  const load = useCallback(() => {
    void describeSession(sessionId).then((result) => {
      if (!result.ok) return
      cache.set(sessionId, result.value)
      setState(result.value)
    })
  }, [sessionId])

  // 挂载 / 会话切换
  useEffect(() => {
    setState(cache.get(sessionId))
    load()
  }, [sessionId, load])

  // 全局配置变更（用户在设置页改了子代理模型）
  useEffect(() => {
    if (settings === undefined || typeof settings.subscribe !== 'function') return
    return settings.subscribe(() => load())
  }, [settings, load])

  // 从设置页/其它标签页回到会话
  useEffect(() => {
    const onFocus = (): void => load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const diff = state !== undefined && (state.sessionNeedsSync || state.globalNeedsSync)
  if (!diff) return null

  const title =
    state.sessionNeedsSync && state.globalNeedsSync
      ? t('icon.bothDiff')
      : state.sessionNeedsSync
        ? t('icon.diff')
        : t('icon.globalDiff')

  return (
    <Button
      variant="toolbar"
      className={styles.trigger}
      aria-label={t('icon.label')}
      title={phase === 'plain' ? title : t('icon.busy')}
      disabled={phase !== 'plain'}
      data-subagent-models-icon=""
      onClick={() => {
        const span = inputActions.captureInsertion()
        if (!inputActions.insertText('/subagent-models', span)) return
        focusComposer()
      }}
    >
      <IconRefreshOutlineRegular size={16} />
      <span className={state.sessionNeedsSync ? styles.dot : styles.dotGlobal} aria-hidden="true" />
    </Button>
  )
}
