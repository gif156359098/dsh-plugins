import { useMemo, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import {
  SegmentedControl,
  SettingsForm,
  SettingsValueField,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createConfigModel, type DiscoveryMode } from './config-model.js'
import { EngineSection } from './EngineSection.js'
import styles from './config.module.css'

export interface ConfigCardProps {
  /** plugins.bundle.config 只索取 page 视图；保留以对齐官方 PluginConfigViewProps 契约。 */
  view?: 'summary' | 'page'
  /** Injected by the slot registration: ctx.configForms.get('dsh-fastsh')。 */
  scope: ConfigForm<unknown>
  /** Injected by the slot registration: ctx.locale.bind(NS)。 */
  t: (key: string, params?: Record<string, string | number>) => string
}

/**
 * dsh-fastsh 配置表单：常驻开关、fastsh.exe 路径、工具发现模式、替换官方同类工具、保留官方 bash、默认超时。
 * 外壳交给官方 SettingsForm；布尔用 Switch，枚举用 SegmentedControl，
 * 文本/数字字段用 SettingsValueField；只有点保存才写入，离开页面即丢弃暂存编辑。
 */
export function ConfigCard({ view, scope, t }: ConfigCardProps) {
  const model = useMemo(() => createConfigModel(scope), [scope])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  if (view === 'summary') return null

  const saving = state.status === 'saving'
  const disabled = !state.writable || saving

  return (
    <>
      <SettingsForm
        labels={{
          unavailable: t('config.unavailable'),
          readOnly: t('config.readOnly'),
          saveFailed: t('config.saveFailed'),
          save: t('config.save'),
          saving: t('config.saving'),
        }}
        state={{
          available: state.ready,
          writable: state.writable,
          dirty: state.dirty && state.writable,
          invalid: state.invalid.timeoutMs,
          saving,
          failed: state.status === 'error',
        }}
        onSave={() => void model.save()}
        onDiscard={model.discard}
      >
        <div className={styles.form}>
          <div className={styles.field}>
            <div className={styles.head}>
              <span className={styles.label}>{t('config.persistent')}</span>
              {state.overridden.persistent && (
                <span className={styles.badges}>
                  <Tag tone="neutral">{t('config.overridden')}</Tag>
                  <button
                    type="button"
                    className={styles.reset}
                    disabled={disabled}
                    onClick={() => model.reset('persistent')}
                  >
                    {t('config.reset')}
                  </button>
                </span>
              )}
            </div>
            <div className={styles.control}>
              <Switch
                checked={state.values.persistent}
                label={t('config.persistent')}
                describedBy="dsh-fastsh-persistent-hint"
                disabled={disabled}
                onChange={model.setPersistent}
              />
            </div>
            <p className={styles.hint} id="dsh-fastsh-persistent-hint">
              {t('config.persistentHint')}
            </p>
          </div>

          <SettingsValueField
            id="dsh-fastsh-path"
            label={t('config.fastshPath')}
            hint={t('config.fastshPathHint')}
            text={state.texts.fastshPath}
            overridden={state.overridden.fastshPath}
            invalid={false}
            overriddenLabel={t('config.overridden')}
            resetLabel={t('config.reset')}
            invalidLabel={t('config.invalid')}
            disabled={disabled}
            placeholder="fastsh.exe"
            onEdit={(text) => model.setText('fastshPath', text)}
            onReset={() => model.reset('fastshPath')}
          />

          <div className={styles.field}>
            <div className={styles.head}>
              <span className={styles.label}>{t('config.discoveryMode')}</span>
              {state.overridden.discoveryMode && (
                <span className={styles.badges}>
                  <Tag tone="neutral">{t('config.overridden')}</Tag>
                  <button
                    type="button"
                    className={styles.reset}
                    disabled={disabled}
                    onClick={() => model.reset('discoveryMode')}
                  >
                    {t('config.reset')}
                  </button>
                </span>
              )}
            </div>
            <div className={styles.control}>
              <SegmentedControl
                id="dsh-fastsh-discovery-mode"
                value={state.values.discoveryMode}
                options={[
                  { value: 'on-demand', label: t('config.discoveryModeOnDemand') },
                  { value: 'eager', label: t('config.discoveryModeEager') },
                ]}
                label={t('config.discoveryMode')}
                disabled={disabled}
                onChange={(next) =>
                  model.setDiscoveryMode(
                    next === 'eager' ? 'eager' : ('on-demand' as DiscoveryMode),
                  )
                }
              />
            </div>
            <p className={styles.hint} id="dsh-fastsh-discovery-mode-hint">
              {t('config.discoveryModeHint')}
            </p>
          </div>

          <div className={styles.field}>
            <div className={styles.head}>
              <span className={styles.label}>{t('config.replaceOfficialTools')}</span>
              {state.overridden.replaceOfficialTools && (
                <span className={styles.badges}>
                  <Tag tone="neutral">{t('config.overridden')}</Tag>
                  <button
                    type="button"
                    className={styles.reset}
                    disabled={disabled}
                    onClick={() => model.reset('replaceOfficialTools')}
                  >
                    {t('config.reset')}
                  </button>
                </span>
              )}
            </div>
            <div className={styles.control}>
              <Switch
                checked={state.values.replaceOfficialTools}
                label={t('config.replaceOfficialTools')}
                describedBy="dsh-fastsh-replace-official-tools-hint"
                disabled={disabled}
                onChange={model.setReplaceOfficialTools}
              />
            </div>
            <p className={styles.hint} id="dsh-fastsh-replace-official-tools-hint">
              {t('config.replaceOfficialToolsHint')}
            </p>
          </div>

          <div className={styles.field}>
            <div className={styles.head}>
              <span className={styles.label}>{t('config.preserveOfficialBash')}</span>
              {state.overridden.preserveOfficialBash && (
                <span className={styles.badges}>
                  <Tag tone="neutral">{t('config.overridden')}</Tag>
                  <button
                    type="button"
                    className={styles.reset}
                    disabled={disabled}
                    onClick={() => model.reset('preserveOfficialBash')}
                  >
                    {t('config.reset')}
                  </button>
                </span>
              )}
            </div>
            <div className={styles.control}>
              <Switch
                checked={state.values.preserveOfficialBash}
                label={t('config.preserveOfficialBash')}
                describedBy="dsh-fastsh-preserve-official-bash-hint"
                disabled={disabled}
                onChange={model.setPreserveOfficialBash}
              />
            </div>
            <p className={styles.hint} id="dsh-fastsh-preserve-official-bash-hint">
              {t('config.preserveOfficialBashHint')}
            </p>
          </div>

          <SettingsValueField
            id="dsh-fastsh-timeout"
            label={t('config.timeoutMs')}
            hint={t('config.timeoutMsHint')}
            text={state.texts.timeoutMs}
            overridden={state.overridden.timeoutMs}
            invalid={state.invalid.timeoutMs}
            overriddenLabel={t('config.overridden')}
            resetLabel={t('config.reset')}
            invalidLabel={t('config.timeoutMsInvalid')}
            disabled={disabled}
            numeric
            onEdit={(text) => model.setText('timeoutMs', text)}
            onReset={() => model.reset('timeoutMs')}
          />
        </div>
      </SettingsForm>
      <EngineSection t={t} />
    </>
  )
}
