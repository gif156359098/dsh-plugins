/**
 * 快捷短语配置表单（侧栏「插件」页 plugins.bundle.config）。
 *
 * 官方契约：外壳交给 primitives 的 SettingsForm + SettingsFormModel；只有保存才写入，
 * 离开页面即丢弃暂存编辑（模型随组件生灭）。官方控件只有文本/数字/密钥，
 * 故默认动作与提炼开关用自绘字段行承载官方 SegmentedControl / Switch。
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  SegmentedControl,
  SettingsForm,
  SettingsFormModel,
  SettingsValueField,
  Switch,
  settingsNumberField,
  type SettingsFieldSpec,
  type SettingsFormScope,
} from '@deepseek-ai/dsh-client-ui-primitives'
import styles from './settings-card.module.css'

const DEFAULT_ACTION = 'defaultAction'
const MINING_ENABLED = 'miningEnabled'
const MAX_PHRASE_LENGTH = 'maxPhraseLength'
const MIN_OCCURRENCES = 'minOccurrences'
const MINING_LIMIT = 'miningLimit'

const defaultActionSpec: SettingsFieldSpec = {
  field: DEFAULT_ACTION,
  format: (value) => (value === 'send' ? 'send' : 'insert'),
  parse: (text) =>
    text === 'insert' || text === 'send' ? { kind: 'set', value: text } : undefined,
}

const miningEnabledSpec: SettingsFieldSpec = {
  field: MINING_ENABLED,
  format: (value) => (value === false ? 'false' : 'true'),
  parse: (text) =>
    text === 'true'
      ? { kind: 'set', value: true }
      : text === 'false'
        ? { kind: 'set', value: false }
        : undefined,
}

export interface SettingsCardProps {
  view?: 'summary' | 'page'
  scope: SettingsFormScope<unknown>
  t: (key: string) => string
}

export function SettingsCard({ view, scope, t }: SettingsCardProps) {
  const specs = useMemo<SettingsFieldSpec[]>(
    () => [
      defaultActionSpec,
      miningEnabledSpec,
      settingsNumberField(MAX_PHRASE_LENGTH),
      settingsNumberField(MIN_OCCURRENCES),
      settingsNumberField(MINING_LIMIT),
    ],
    [],
  )
  const model = useMemo(() => new SettingsFormModel(scope, specs), [scope, specs])
  const store = useMemo(
    () =>
      model.bind(() => ({
        shell: model.shell(),
        defaultAction: model.field(DEFAULT_ACTION),
        miningEnabled: model.field(MINING_ENABLED),
        maxPhraseLength: model.field(MAX_PHRASE_LENGTH),
        minOccurrences: model.field(MIN_OCCURRENCES),
        miningLimit: model.field(MINING_LIMIT),
      })),
    [model],
  )
  const actions = useMemo(() => model.actions(), [model])
  useEffect(() => () => model.dispose(), [model])
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)

  if (view === 'summary') return null

  const writable = state.shell.writable
  const defaultAction = state.defaultAction.text === 'send' ? 'send' : 'insert'
  const miningEnabled = state.miningEnabled.text !== 'false'

  return (
    <SettingsForm
      labels={{
        unavailable: t('settings.unavailable'),
        readOnly: t('settings.readOnly'),
        saveFailed: t('settings.saveFailed'),
        save: t('settings.save'),
        saving: t('settings.saving'),
      }}
      state={state.shell}
      onSave={actions.save}
      onDiscard={actions.discard}
    >
      <div className={styles.form}>
        <div className={styles.field}>
          <span className={styles.label}>{t('settings.defaultAction')}</span>
          <SegmentedControl
            id="dsh-quick-phrases-settings-default-action"
            value={defaultAction}
            options={[
              { value: 'insert', label: t('dialog.defaultAction.insert') },
              { value: 'send', label: t('dialog.defaultAction.send') },
            ]}
            label={t('settings.defaultAction')}
            disabled={!writable}
            onChange={(next) => actions.edit(DEFAULT_ACTION, next)}
          />
          <span className={styles.hint}>{t('settings.defaultAction.hint')}</span>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>{t('settings.miningEnabled')}</span>
          <div className={styles.control}>
            <Switch
              checked={miningEnabled}
              label={t('settings.miningEnabled')}
              disabled={!writable}
              onChange={(next) => actions.edit(MINING_ENABLED, next ? 'true' : 'false')}
            />
          </div>
          <span className={styles.hint}>{t('settings.miningEnabled.hint')}</span>
        </div>

        <SettingsValueField
          id="dsh-quick-phrases-max-phrase-length"
          label={t('settings.maxPhraseLength')}
          hint={t('settings.maxPhraseLength.hint')}
          text={state.maxPhraseLength.text}
          overridden={state.maxPhraseLength.overridden}
          invalid={state.maxPhraseLength.invalid}
          overriddenLabel={t('settings.overridden')}
          resetLabel={t('settings.reset')}
          invalidLabel={t('settings.invalid')}
          disabled={!writable}
          numeric
          onEdit={(text) => actions.edit(MAX_PHRASE_LENGTH, text)}
          onReset={() => actions.resetField(MAX_PHRASE_LENGTH)}
        />
        <SettingsValueField
          id="dsh-quick-phrases-min-occurrences"
          label={t('settings.minOccurrences')}
          hint={t('settings.minOccurrences.hint')}
          text={state.minOccurrences.text}
          overridden={state.minOccurrences.overridden}
          invalid={state.minOccurrences.invalid}
          overriddenLabel={t('settings.overridden')}
          resetLabel={t('settings.reset')}
          invalidLabel={t('settings.invalid')}
          disabled={!writable}
          numeric
          onEdit={(text) => actions.edit(MIN_OCCURRENCES, text)}
          onReset={() => actions.resetField(MIN_OCCURRENCES)}
        />
        <SettingsValueField
          id="dsh-quick-phrases-mining-limit"
          label={t('settings.miningLimit')}
          hint={t('settings.miningLimit.hint')}
          text={state.miningLimit.text}
          overridden={state.miningLimit.overridden}
          invalid={state.miningLimit.invalid}
          overriddenLabel={t('settings.overridden')}
          resetLabel={t('settings.reset')}
          invalidLabel={t('settings.invalid')}
          disabled={!writable}
          numeric
          onEdit={(text) => actions.edit(MINING_LIMIT, text)}
          onReset={() => actions.resetField(MINING_LIMIT)}
        />
      </div>
    </SettingsForm>
  )
}
