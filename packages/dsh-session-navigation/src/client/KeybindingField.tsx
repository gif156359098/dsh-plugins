import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type {
  ShortcutBinding,
  ShortcutCommandId,
  Shortcuts,
} from '@deepseek-ai/dsh-client-shortcuts/client'

type ShortcutModifier = ShortcutBinding['modifiers'][number]
import { ShortcutKeys } from '@deepseek-ai/dsh-client-ui-primitives/client'
import styles from './config.module.css'

/** 命令面板命令 id；与 client/index.ts 的 registerShortcut 保持一致。 */
const COMMAND_ID = 'session-navigation.palette'

export interface KeybindingFieldProps {
  readonly shortcuts: Shortcuts
  readonly t: (key: string) => string
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'CapsLock', 'AltGraph', 'OS'])

/** 只取物理修饰键；primary 由官方按平台展开，这里直接记录具体修饰键。 */
function modifiersOf(event: KeyboardEvent): ShortcutModifier[] {
  const list: ShortcutModifier[] = []
  if (event.ctrlKey) list.push('control')
  if (event.altKey) list.push('alt')
  if (event.shiftKey) list.push('shift')
  if (event.metaKey) list.push('meta')
  return list
}

function modifierCaps(modifiers: readonly ShortcutModifier[]): string[] {
  return modifiers.map((modifier) => {
    if (modifier === 'control') return 'Ctrl'
    if (modifier === 'meta') return 'Meta'
    if (modifier === 'alt') return 'Alt'
    if (modifier === 'shift') return 'Shift'
    return 'Ctrl'
  })
}

/** 插件配置页的快捷键录制：读写官方 shortcuts 偏好，不落插件自己的配置。 */
export function KeybindingField({ shortcuts, t }: KeybindingFieldProps) {
  const catalog = useSyncExternalStore(
    (listener) => shortcuts.catalog.subscribe(listener),
    () => shortcuts.catalog.getSnapshot(),
  )
  const entry = catalog.find((row) => row.id === COMMAND_ID)
  const [recording, setRecording] = useState(false)
  const [held, setHeld] = useState<ShortcutModifier[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const busyRef = useRef(false)

  const stop = useCallback((): void => {
    setRecording(false)
    setHeld([])
  }, [])

  const commit = useCallback(
    async (binding: ShortcutBinding): Promise<void> => {
      if (busyRef.current) return
      busyRef.current = true
      setBusy(true)
      setError(null)
      try {
        const described = shortcuts.describeBinding(binding)
        if (described.issue !== null) {
          setError(t(`keybinding.issue.${described.issue}`))
          return
        }
        if (described.conflicts.length > 0) {
          // 固定操作（如终端快捷键）没有可编辑的命令行，只报通用冲突文案。
          const labels = described.conflicts
            .map((id) => catalog.find((row) => row.id === id)?.label)
            .filter((label): label is string => label !== undefined)
          setError(
            labels.length === 0
              ? t('keybinding.save.conflict')
              : `${t('keybinding.conflict')}${labels.join('、')}`,
          )
          return
        }
        const result = await shortcuts.edit(
          { type: 'set', id: COMMAND_ID as ShortcutCommandId, binding },
          shortcuts.config.getSnapshot().revision,
        )
        if (result.status === 'saved') {
          setRecording(false)
          setHeld([])
          return
        }
        setError(t(`keybinding.save.${result.status}`))
      } catch {
        setError(t('keybinding.save.write-failed'))
      } finally {
        busyRef.current = false
        setBusy(false)
      }
    },
    [catalog, shortcuts, t],
  )

  useEffect(() => {
    if (!recording) return
    void shortcuts.recording(true).catch(() => {})
    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        stop()
        return
      }
      if (MODIFIER_KEYS.has(event.key)) {
        setHeld(modifiersOf(event))
        return
      }
      const modifiers = modifiersOf(event)
      if (modifiers.length === 0) {
        setError(t('keybinding.issue.modifier-required'))
        return
      }
      setError(null)
      void commit({ code: event.code, modifiers })
    }
    const onKeyUp = (event: KeyboardEvent): void => {
      if (recording) setHeld(modifiersOf(event))
    }
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (
        buttonRef.current !== null &&
        target instanceof Node &&
        buttonRef.current.contains(target)
      )
        return
      stop()
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      void shortcuts.recording(false).catch(() => {})
    }
  }, [recording, commit, stop, shortcuts, t])

  const reset = async (): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await shortcuts.edit(
        { type: 'reset', id: COMMAND_ID as ShortcutCommandId },
        shortcuts.config.getSnapshot().revision,
      )
      if (result.status !== 'saved') setError(t(`keybinding.save.${result.status}`))
    } catch {
      setError(t('keybinding.save.write-failed'))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  // 官方 keys 数组带 '+' 分隔符；tooltip 变体在含 '+' 时把整串并成一个胶囊。
  const rawKeys = entry?.keys ?? []
  const heldCaps = recording ? modifierCaps(held) : []

  return (
    <div className={styles.field} data-config-keybinding="">
      <div className={styles.inlineRow}>
        <div className={styles.inlineText}>
          <span className={styles.label}>{t('keybinding.title')}</span>
          <span className={styles.hint}>{t('keybinding.hint')}</span>
        </div>
        <div className={styles.inlineControl}>
          {entry?.modified === true && (
            <button
              type="button"
              className={styles.resetLink}
              data-config-keybinding-reset=""
              disabled={busy}
              onClick={() => void reset()}
            >
              {t('keybinding.reset')}
            </button>
          )}
          <button
            ref={buttonRef}
            type="button"
            className={`${styles.keyField} ${recording ? styles.keyFieldRecording : ''}`}
            data-config-keybinding-button={recording ? 'recording' : 'idle'}
            aria-label={t('keybinding.record')}
            disabled={busy}
            onClick={() => {
              if (recording || busy) return
              setError(null)
              setHeld([])
              setRecording(true)
            }}
          >
            {recording ? (
              <span className={styles.keyRecording}>{t('keybinding.press')}</span>
            ) : rawKeys.length === 0 ? (
              <span className={styles.keyPlaceholder}>{t('keybinding.unbound')}</span>
            ) : (
              <ShortcutKeys keys={rawKeys} variant="plain" />
            )}
            {heldCaps.length > 0 && <ShortcutKeys keys={heldCaps} variant="plain" />}
          </button>
        </div>
      </div>
      {error !== null && (
        <p className={styles.failed} role="status">
          {error}
        </p>
      )}
    </div>
  )
}
