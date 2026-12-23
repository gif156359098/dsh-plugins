/**
 * 条件 Icon：仅当存在可同步的差异时出现。
 *
 * 差异有两级（与 host 的 SyncState 对齐）：
 * - 本会话快照 ≠ 全局列表（sessionNeedsSync）
 * - 全局列表 ≠ 模型目录（globalNeedsSync）
 *
 * 刷新时机（不轮询）：命令执行完成后（sync-bus 广播）、全局子代理配置变更
 * （configForms 订阅）、窗口重新获得焦点、组件挂载/会话切换。
 *
 * 图标用官方 IconAgentPresetOutlineRegular（子代理语义）：用户从 8 个候选里选定 ——
 * 「刷新型」图标读不出插件职责，而子代理头像一眼能对上是「子代理模型」。
 *
 * 状态角标用 CSS 伪元素 + data 属性承载：Button 的子节点恒为一个图标，属性变化不触发
 * 子节点增删，因此不会出现「角标出现/消失时图标横跳」的观感（2026-11-30 真机反馈）。
 */
import { useCallback, useEffect, useState } from 'react'
import {
  Button,
  IconAgentPresetOutlineRegular,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InputActions } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { describeSession, type SyncState } from './config-api.js'
import type { TokenSpanLike } from './index.js'
import { subscribeSync } from './sync-bus.js'
import styles from './icon.module.css'

export interface SyncIconProps {
  sessionId: string
  t: (key: string) => string
  /** 由官方 slot 自动注入：写入草稿。 */
  inputActions: InputActions
  /** 官方「子代理模型选择」配置表单（用于感知设置页的改动）。 */
  settings?: ConfigForm<unknown>
  /**
   * 打开官方 `/` 命令面板（与手敲 `/` 等价）。返回 false 表示服务未就绪，
   * 调用方退化为插入命令文本。
   */
  openCommandPanel?: (span: TokenSpanLike) => boolean
}

/** 进程内缓存：会话切换来回时先渲染旧结论，避免图标闪烁。 */
const cache = new Map<string, SyncState>()

/**
 * 把焦点交给 composer。
 *
 * **只在插入之前**调用，且仅在编辑器本来没有焦点时：对 contenteditable 调 focus()
 * 会在「元素内没有 selection」时把插入点放到开头，插入之后再 focus 会把光标从
 * 「命令之后」拉回首位，命令面板随即消失（2026-11-30 真机反馈）。
 */
function focusComposerIfIdle(): void {
  const el = document.querySelector<HTMLElement>(
    '[data-composer-seat] [contenteditable="true"], [data-composer-seat] textarea',
  )
  if (!el) return
  if (document.activeElement !== el) el.focus()
}

export function SyncIcon({
  sessionId,
  t,
  inputActions,
  settings,
  openCommandPanel,
}: SyncIconProps) {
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

  // 命令执行完毕：Host 已改写配置/投影，重新判定差异
  useEffect(() => subscribeSync(load), [load])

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
    <Tooltip label={title} side="top" delayMs={300} maxWidth={280} portal>
      <Button
        variant="toolbar"
        className={styles.trigger}
        aria-label={t('icon.label')}
        data-subagent-models-icon=""
        // 角标由 CSS 伪元素渲染：只切换这个属性，子节点结构不变。
        data-diff={state.sessionNeedsSync ? 'session' : 'global'}
        onClick={() => {
          // 目标交互：点击 = 手敲 `/` 打开官方命令面板，再用上下键选命令执行。
          // 这样官方按 trigger span 收尾，草稿里不会残留任何命令文本。
          focusComposerIfIdle()
          const span = inputActions.captureInsertion()
          if (openCommandPanel?.(span) === true) return
          // 降级：宿主没有 inputTriggers（或会话未 retain）时退回插入命令文本。
          inputActions.insertText('/subagent-models', span)
        }}
      >
        <IconAgentPresetOutlineRegular size={16} />
      </Button>
    </Tooltip>
  )
}
