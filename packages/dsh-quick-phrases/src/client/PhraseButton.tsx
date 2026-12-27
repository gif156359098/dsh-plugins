/**
 * 工具行入口：官方 Button（toolbar 形态）+ 星芒图标。
 *
 * 点击开合面板；面板本身渲染在 conversation.input.overlay（见 PhrasePanel）。
 * 运行中（phase !== 'plain'）禁用，避免与官方提交竞争。
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Button, IconSparkleRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PhrasePanelBus } from './panel-bus.js'
import styles from './phrase-button.module.css'

export interface PhraseButtonProps {
  bus: PhrasePanelBus
  sessionId: string
  t: (key: string) => string
  useInput: <T>(selector: (state: InputState) => T) => T
  inputActions: InputActions
}

export function PhraseButton({ bus, sessionId, t, useInput }: PhraseButtonProps) {
  const state = useSyncExternalStore(
    (listener) => bus.subscribe(listener),
    () => bus.get(sessionId),
  )
  const phase = useInput((input) => input.phase)
  const ref = useRef<HTMLButtonElement>(null)

  // 记录"最近获得焦点的会话"（供无锚点的全局快捷键使用）。
  useEffect(() => {
    const seat = ref.current?.closest('[data-composer-seat]')
    if (!seat) return
    const onFocus = () => bus.setActive(sessionId)
    seat.addEventListener('focusin', onFocus)
    return () => seat.removeEventListener('focusin', onFocus)
  }, [bus, sessionId])

  return (
    <Tooltip label={t('button.title')} side="top" delayMs={300} portal>
      <Button
        ref={ref}
        variant="toolbar"
        className={styles.trigger}
        aria-label={t('button.label')}
        aria-expanded={state.open}
        disabled={phase !== 'plain'}
        data-quick-phrases-trigger=""
        onClick={(event) => {
          bus.setActive(sessionId)
          bus.toggle(sessionId, event.currentTarget.getBoundingClientRect())
        }}
      >
        <IconSparkleRegular size={16} />
      </Button>
    </Tooltip>
  )
}
