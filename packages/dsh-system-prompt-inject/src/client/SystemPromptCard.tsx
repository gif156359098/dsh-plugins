import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import {
  SegmentedControl,
  SettingsForm,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectPosition, PresetInfo, ScopeMode } from '../shared.js'
import { createCardModel } from './card-model.js'
import { fetchPresets } from './presets-api.js'
import { presetDisplayName } from './preset-names.js'
import styles from './card.module.css'

/** 配置卡片 props（由 slots.register 的 inject 提供）。 */
export interface SystemPromptCardProps {
  /** 页面索取的视图；`plugins.bundle.config` 只请求 page 视图。 */
  view?: 'summary' | 'page'
  /** 官方设置表单实例：ctx.configForms.get(SETTINGS_NAMESPACE)。 */
  scope: ConfigForm<unknown>
  /** 本插件字典的翻译函数。 */
  t: (key: string) => string
  /** 当前界面语言（zh / en）。 */
  locale: 'zh' | 'en'
  /** 官方 settings.agentPreset 命名空间的翻译函数；不可用时为 null。 */
  presetT: ((key: string) => string) | null
}

function asPosition(value: string): InjectPosition {
  return value === 'prepend' ? 'prepend' : 'append'
}

function asScopeMode(value: string): ScopeMode {
  return value === 'only' || value === 'except' ? value : 'all'
}

/**
 * 渲染系统提示词注入的配置表单。
 * 外壳交给官方 SettingsForm；字段用官方 Switch / SegmentedControl / Tag 与同构字段行。
 * 生效范围只展示「哪些 Agent 预设会生效」，不出现底层技术术语。
 */
export function SystemPromptCard({ view, scope, t, locale, presetT }: SystemPromptCardProps) {
  const model = useMemo(() => createCardModel(scope), [scope])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [presets, setPresets] = useState<PresetInfo[] | null>(null)
  const [presetsAvailable, setPresetsAvailable] = useState(true)

  useEffect(() => {
    let alive = true
    void fetchPresets().then((result) => {
      if (!alive) return
      if (result === null) {
        setPresets([])
        setPresetsAvailable(false)
        return
      }
      setPresetsAvailable(result.available)
      setPresets(result.presets)
    })
    return () => {
      alive = false
    }
  }, [])

  if (view === 'summary') return null

  const saving = state.status === 'saving'
  const selectedPresets = state.presets

  const presetActive = (preset: PresetInfo): boolean => {
    if (preset.complete) return false
    if (state.scopeMode === 'all') return true
    const selected = selectedPresets.includes(preset.id)
    return state.scopeMode === 'only' ? selected : !selected
  }

  return (
    <SettingsForm
      labels={{
        unavailable: t('card.unavailable'),
        readOnly: t('card.readOnly'),
        saveFailed: t('card.saveFailed'),
        save: t('card.save'),
        saving: t('card.saving'),
      }}
      state={{
        available: state.ready,
        writable: state.writable,
        dirty: state.dirty && state.writable,
        invalid: false,
        saving,
        failed: state.status === 'error',
      }}
      onSave={() => void model.save()}
      onDiscard={model.discard}
    >
      <div className={styles.form}>
        <div className={styles.field}>
          <div className={styles.head}>
            <span className={styles.label}>{t('card.enabled')}</span>
          </div>
          <div className={styles.control}>
            <Switch
              checked={state.enabled}
              label={t('card.enabled')}
              disabled={!state.writable}
              onChange={model.setEnabled}
            />
          </div>
          <p className={styles.hint}>{t('card.enabledHint')}</p>
        </div>

        <div className={styles.field}>
          <div className={styles.head}>
            <label className={styles.label} htmlFor="dspi-text">
              {t('card.text')}
            </label>
          </div>
          <textarea
            id="dspi-text"
            data-dspi-text=""
            className={styles.textarea}
            aria-describedby="dspi-text-hint"
            value={state.text}
            disabled={!state.writable}
            onChange={(event) => model.setText(event.target.value)}
          />
          <p className={styles.hint} id="dspi-text-hint">
            {t('card.textHint')}
          </p>
        </div>

        <div className={styles.field}>
          <div className={styles.head}>
            <span className={styles.label}>{t('card.position')}</span>
          </div>
          <div className={styles.control}>
            <SegmentedControl
              id="dspi-position"
              label={t('card.position')}
              value={state.position}
              disabled={!state.writable}
              options={[
                { value: 'append', label: t('card.positionAppend') },
                { value: 'prepend', label: t('card.positionPrepend') },
              ]}
              onChange={(value) => model.setPosition(asPosition(value))}
            />
          </div>
          <p className={styles.hint}>{t('card.positionHint')}</p>
        </div>

        <div className={styles.field}>
          <div className={styles.head}>
            <span className={styles.label}>{t('card.scope')}</span>
          </div>
          <div className={styles.control}>
            <SegmentedControl
              id="dspi-scope"
              label={t('card.scope')}
              value={state.scopeMode}
              disabled={!state.writable}
              options={[
                { value: 'all', label: t('card.scopeAll') },
                { value: 'only', label: t('card.scopeOnly') },
                { value: 'except', label: t('card.scopeExcept') },
              ]}
              onChange={(value) => model.setScopeMode(asScopeMode(value))}
            />
          </div>
          <p className={styles.hint}>{t('card.scopeHint')}</p>
          <div className={styles.presetList} data-dspi-presets="">
            {presets === null ? (
              <p className={styles.hint} role="status">
                {t('card.scopeLoading')}
              </p>
            ) : !presetsAvailable ? (
              <p className={styles.hint} role="status">
                {t('card.scopeUnavailable')}
              </p>
            ) : presets.length === 0 ? (
              <p className={styles.hint} role="status">
                {t('card.scopeEmpty')}
              </p>
            ) : (
              presets.map((preset) => {
                const active = presetActive(preset)
                const selected = selectedPresets.includes(preset.id)
                const selectable = state.scopeMode !== 'all' && !preset.complete
                const showMeta = preset.isDefault || preset.broken === true || preset.complete
                return (
                  <div
                    key={preset.id}
                    className={styles.presetRow}
                    data-dspi-preset={preset.id}
                    data-dspi-active={active ? 'true' : 'false'}
                  >
                    <div className={styles.presetMain}>
                      <span className={styles.presetName}>
                        {presetDisplayName(preset, presetT, locale)}
                      </span>
                      {showMeta && (
                        <span className={styles.presetMeta}>
                          {preset.isDefault && <Tag tone="quiet">{t('card.presetDefault')}</Tag>}
                          {preset.broken === true && (
                            <Tag tone="warning">{t('card.presetBroken')}</Tag>
                          )}
                          {preset.complete && (
                            <span className={styles.presetNote}>{t('card.presetFixedHint')}</span>
                          )}
                        </span>
                      )}
                    </div>
                    <span className={styles.badges}>
                      {selectable && (
                        <Switch
                          checked={selected}
                          label={t('card.presetSelect')}
                          disabled={!state.writable}
                          onChange={() => model.togglePreset(preset.id)}
                        />
                      )}
                      <Tag tone={active ? 'success' : 'neutral'}>
                        {active ? t('card.presetActive') : t('card.presetInactive')}
                      </Tag>
                    </span>
                  </div>
                )
              })
            )}
          </div>
          {state.scopeMode === 'only' && selectedPresets.length === 0 && (
            <p className={styles.hint} data-dspi-none-selected="">
              {t('card.scopeNoneSelected')}
            </p>
          )}
        </div>

        <div className={styles.field}>
          <div className={styles.head}>
            <label className={styles.label} htmlFor="dspi-models">
              {t('card.models')}
            </label>
          </div>
          <textarea
            id="dspi-models"
            data-dspi-models=""
            className={`${styles.textarea} ${styles.models}`}
            placeholder={t('card.modelsPlaceholder')}
            aria-describedby="dspi-models-hint"
            value={state.modelsText}
            disabled={!state.writable}
            onChange={(event) => model.setModelsText(event.target.value)}
          />
          <p className={styles.hint} id="dspi-models-hint">
            {t('card.modelsHint')}
          </p>
        </div>
      </div>
    </SettingsForm>
  )
}
