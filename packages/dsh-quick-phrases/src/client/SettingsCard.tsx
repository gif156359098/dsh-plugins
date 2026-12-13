/**
 * 快捷短语配置表单（侧栏「插件」页 plugins.bundle.config）。
 *
 * 官方契约：外壳交给 primitives 的 SettingsForm + SettingsFormModel；只有保存才写入，
 * 离开页面即丢弃暂存编辑（模型随组件生灭）。官方控件只有文本/数字/密钥，
 * 故默认动作与提炼开关用自绘字段行承载官方 SegmentedControl / Switch。
 * 「短语管理」按钮复用 ManageDialog；「全局快捷键」按钮深链官方快捷键设置。
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  Button,
  SegmentedControl,
  SettingsForm,
  SettingsFormModel,
  SettingsValueField,
  Switch,
  settingsNumberField,
  type SettingsFieldSpec,
  type SettingsFormScope,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { ManageDialog } from './ManageDialog.jsx'
import styles from './settings-card.module.css'

const DEFAULT_ACTION = 'defaultAction'
const MINING_ENABLED = 'miningEnabled'
const MAX_PHRASE_LENGTH = 'maxPhraseLength'
const MIN_OCCURRENCES = 'minOccurrences'
const MINING_LIMIT = 'miningLimit'

/** 官方设置页的导航文案（中文/英文二选一命中即可，避免依赖哈希类名）。 */
const SETTINGS_LABELS = ['设置', 'Settings']
const GENERAL_LABELS = ['通用设置', 'General']
const SHORTCUT_EDIT_LABELS = ['编辑快捷键', 'Edit shortcuts']

function textOf(element: Element): string {
  return (element.textContent ?? '').trim()
}

function hasLabel(element: Element, labels: readonly string[]): boolean {
  if (labels.includes(textOf(element))) return true
  if (labels.includes(element.getAttribute('aria-label') ?? '')) return true
  // 官方菜单项的可读文本在子 span 里，外层 textContent 还会拼上快捷键（“设置Ctrl+Alt+,”），
  // 所以再按内部的 span 文本做一次精确匹配。
  return Array.from(element.querySelectorAll('span')).some((span) => labels.includes(textOf(span)))
}

function findButton(root: ParentNode, labels: readonly string[]): HTMLButtonElement | null {
  return (
    Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((button) =>
      hasLabel(button, labels),
    ) ?? null
  )
}

function waitForElement(
  read: () => HTMLElement | null,
  timeoutMs = 1800,
): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const start = Date.now()
    const tick = (): void => {
      const element = read()
      if (element !== null) {
        resolve(element)
        return
      }
      if (Date.now() - start >= timeoutMs) {
        resolve(null)
        return
      }
      window.setTimeout(tick, 50)
    }
    tick()
  })
}

/**
 * 深链到官方 设置 → 通用设置 → 快捷键。
 * 官方没有任何“打开设置页”的公开 API，只能沿用真实用户路径点几次：
 * 账号菜单 → 设置 → 通用设置 → 编辑快捷键。任何一步失败都停在已打开的设置弹窗，
 * 不会误关其他界面；文案同时匹配中英文，避免语言切换失效。
 */
async function openShortcutSettings(): Promise<void> {
  const launcher =
    document.querySelector<HTMLButtonElement>('[data-slot="settings.launcher"] button') ??
    findButton(document, SETTINGS_LABELS)
  if (launcher === null) return
  launcher.click()

  const menuItem = await waitForElement(() => {
    return (
      Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((item) =>
        hasLabel(item, SETTINGS_LABELS),
      ) ?? null
    )
  })
  if (menuItem === null) return
  menuItem.click()

  const dialog = await waitForElement(() => document.querySelector<HTMLElement>('[role="dialog"]'))
  if (dialog === null) return
  const general = await waitForElement(() => findButton(dialog, GENERAL_LABELS))
  if (general === null) return
  general.click()

  const edit = await waitForElement(() => findButton(dialog, SHORTCUT_EDIT_LABELS))
  edit?.click()
}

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
  settings: ConfigForm<unknown>
  t: (key: string) => string
}

export function SettingsCard({ view, scope, settings, t }: SettingsCardProps) {
  const [manageOpen, setManageOpen] = useState(false)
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
    <>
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
            <span className={styles.label}>{t('settings.manage')}</span>
            <div className={styles.control}>
              <Button
                variant="outline"
                onClick={() => setManageOpen(true)}
                data-quick-phrases-open-manage=""
              >
                {t('settings.manage.button')}
              </Button>
            </div>
            <span className={styles.hint}>{t('settings.manage.hint')}</span>
          </div>

          <div className={styles.field}>
            <span className={styles.label}>{t('settings.shortcut')}</span>
            <div className={styles.control}>
              <Button variant="outline" onClick={() => void openShortcutSettings()}>
                {t('settings.shortcut.button')}
              </Button>
            </div>
            <span className={styles.hint}>{t('settings.shortcut.hint')}</span>
          </div>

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
      <ManageDialog
        open={manageOpen}
        onClose={() => setManageOpen(false)}
        t={t}
        settings={settings}
      />
    </>
  )
}
