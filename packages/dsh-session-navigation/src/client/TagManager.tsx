import { useState, type CSSProperties, type FormEvent } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { MAX_CUSTOM_TAGS, TAG_COLORS, TAG_LABEL_MAX, type TagDef } from './model.js'
import { tagErrorText } from './tag-error.js'
import { tagColorLabel } from './tag-color-label.js'
import { useNavigation, type NavigationStore } from './store.js'
import styles from './config.module.css'

export interface TagManagerProps {
  readonly store: NavigationStore
  readonly t: (key: string) => string
}

/** 插件配置页的自定义标签管理：改名、换色、删除；新建入口在会话地图检查器里。 */
export function TagManager({ store, t }: TagManagerProps) {
  const nav = useNavigation(store)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [color, setColor] = useState<string>(TAG_COLORS[0])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const custom = nav.state.customTags
  const disabled = nav.offline || busy !== null

  const startEdit = (def: TagDef): void => {
    setEditingId(def.id)
    setLabel(def.label)
    setColor(def.color)
    setConfirmId(null)
    setError(null)
  }

  const save = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (editingId === null) return
    if (label.trim() === '') {
      setError(t('tag.invalid'))
      return
    }
    setBusy(editingId)
    setError(null)
    try {
      await store.updateTag(editingId, label, color)
      setEditingId(null)
    } catch (caught) {
      setError(tagErrorText(caught, t))
    } finally {
      setBusy(null)
    }
  }

  const remove = async (id: string): Promise<void> => {
    setBusy(id)
    setError(null)
    try {
      await store.deleteTag(id)
      setConfirmId(null)
      if (editingId === id) setEditingId(null)
    } catch (caught) {
      setError(tagErrorText(caught, t))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={styles.field} data-config-tags="">
      <div className={styles.head}>
        <span className={styles.label}>{t('tag.manageTitle')}</span>
        <span className={styles.tagCount}>
          {custom.length}/{MAX_CUSTOM_TAGS}
        </span>
      </div>
      <p className={styles.hint}>{t('tag.manageHint')}</p>
      {nav.offline && (
        <p className={styles.failed} role="status">
          {t('tag.offline')}
        </p>
      )}
      {custom.length === 0 ? (
        <p className={styles.tagEmpty}>{t('tag.empty')}</p>
      ) : (
        <div className={styles.tagList}>
          {custom.map((def) => (
            <div className={styles.tagItem} key={def.id}>
              {editingId === def.id ? (
                <form className={styles.tagEditor} onSubmit={(event) => void save(event)}>
                  <div className={styles.tagEditorRow}>
                    <span
                      className={styles.tagDot}
                      style={{ '--tag-color': color } as CSSProperties}
                      aria-hidden="true"
                    />
                    <input
                      className={styles.tagInput}
                      data-tag-edit-name=""
                      value={label}
                      maxLength={TAG_LABEL_MAX}
                      aria-label={t('tag.name')}
                      disabled={disabled}
                      onChange={(event) => setLabel(event.target.value)}
                    />
                  </div>
                  <div className={styles.palette} role="group" aria-label={t('tag.color')}>
                    {TAG_COLORS.map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={`${styles.swatch} ${item === color ? styles.swatchActive : ''}`}
                        style={{ '--tag-color': item } as CSSProperties}
                        data-tag-color={item}
                        aria-label={tagColorLabel(item, t)}
                        aria-pressed={item === color}
                        disabled={disabled}
                        onClick={() => setColor(item)}
                      />
                    ))}
                  </div>
                  <div className={styles.tagEditorActions}>
                    <Button
                      variant="primary"
                      size="sm"
                      type="submit"
                      data-tag-save=""
                      disabled={disabled}
                    >
                      {busy === def.id ? t('tag.saving') : t('tag.save')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      disabled={disabled}
                      onClick={() => setEditingId(null)}
                    >
                      {t('common.cancel')}
                    </Button>
                  </div>
                </form>
              ) : (
                <div className={styles.tagManageRow} data-config-tag-row={def.id}>
                  <span
                    className={styles.tagDot}
                    style={{ '--tag-color': def.color } as CSSProperties}
                    aria-hidden="true"
                  />
                  <span className={styles.tagName}>{def.label}</span>
                  <div className={styles.tagActions}>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      data-tag-edit=""
                      disabled={disabled}
                      onClick={() => startEdit(def)}
                    >
                      {t('tag.rename')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className={styles.danger}
                      type="button"
                      data-tag-delete=""
                      disabled={disabled}
                      onClick={() => setConfirmId(confirmId === def.id ? null : def.id)}
                    >
                      {t('tag.delete')}
                    </Button>
                  </div>
                </div>
              )}
              {confirmId === def.id && editingId !== def.id && (
                <div className={styles.confirmRow} data-tag-confirm={def.id}>
                  <span>{t('tag.deleteHint')}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={styles.danger}
                    type="button"
                    data-tag-confirm-delete=""
                    disabled={disabled}
                    onClick={() => void remove(def.id)}
                  >
                    {busy === def.id ? t('tag.deleting') : t('tag.deleteConfirm')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    disabled={disabled}
                    onClick={() => setConfirmId(null)}
                  >
                    {t('common.cancel')}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {error !== null && (
        <p className={styles.failed} role="status">
          {error}
        </p>
      )}
    </div>
  )
}
