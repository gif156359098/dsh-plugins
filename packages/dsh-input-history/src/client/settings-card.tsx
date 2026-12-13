/**
 * 输入历史配置表单。
 *
 * 0.1.6-alpha.2 契约：插件自带的配置注册进侧栏「插件」页的 `plugins.bundle.config`，
 * 显示在组合包页面的描述与行之间；页面负责标题、图标与面包屑。
 *
 * 0.1.7-alpha.1 起表单本体交给官方 primitives 的
 * `SettingsForm` + `SettingsValueField` + `SettingsFormModel`
 * （官方 dsh-client-ui-settings-web-search 即此形态）：暂存、校验、覆盖标记、
 * 重置、保存与失败提示全部由官方模型负责，本插件不再自绘表单外壳与状态机，
 * 也不再逐字镜像官方配置表单的样式模块（PluginConfigForm / fields）。
 * 官方契约不变：**只有保存才写入；离开页面即丢弃全部暂存编辑**（无「放弃」控件），
 * 故模型随本组件生灭（unmount 时 dispose）。
 *
 * scope 来自 `ctx.configForms.get('dsh-input-history')`（见 settings.ts 的说明）。
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  SettingsForm,
  SettingsFormModel,
  SettingsValueField,
  settingsNumberField,
  type SettingsFormScope,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
/** 本表单编辑的字段名（host Config 的键）。 */
const FIELD = 'maxEntries'

export interface SettingsCardProps {
  /**
   * 页面索取的视图。`plugins.bundle.config` 只在 `page` 请求（表单本体）；
   * 保留该参数是为了对齐官方 `PluginConfigViewProps` 契约。
   */
  view?: 'summary' | 'page'
  /** Injected by the slot registration: ctx.configForms.get(SETTINGS_NAMESPACE) */
  scope: SettingsFormScope<unknown>
  /** Injected by the slot registration: ctx.locale.bind(NS) widened to (key: string) => string */
  t: (key: string) => string
}

export function SettingsCard({ view, scope, t }: SettingsCardProps) {
  const model = useMemo(() => new SettingsFormModel(scope, [settingsNumberField(FIELD)]), [scope])
  // 官方模型经 SnapshotStore 发布：槽组件按快照选择器读，scope 与本地草稿都在它下面变
  const store = useMemo(
    () => model.bind(() => ({ shell: model.shell(), field: model.field(FIELD) })),
    [model],
  )
  const actions = useMemo(() => model.actions(), [model])
  useEffect(() => () => model.dispose(), [model])
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)

  // 组合包配置只被索取 page 视图；summary 由页面自绘的标题承担，这里保持无输出
  if (view === 'summary') return null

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
      <SettingsValueField
        id="dih-input-history-max-entries"
        label={t('settings.maxEntries')}
        hint={t('settings.hint')}
        text={state.field.text}
        overridden={state.field.overridden}
        invalid={state.field.invalid}
        overriddenLabel={t('settings.overridden')}
        resetLabel={t('settings.reset')}
        invalidLabel={t('settings.invalid')}
        disabled={!state.shell.writable}
        numeric
        onEdit={(text) => actions.edit(FIELD, text)}
        onReset={() => actions.resetField(FIELD)}
      />
    </SettingsForm>
  )
}
