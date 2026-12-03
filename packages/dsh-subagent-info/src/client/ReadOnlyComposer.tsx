/**
 * 一次性 / 模式未知子会话的只读底栏：逐字复刻官方 `SubagentReadOnlyComposer` 的容器与文案，
 * 只在一行说明之外补上该子智能体的「模型名 · 推理等级」。
 *
 * 遮蔽方式：`conversation.composer` 是 chain 槽位，chain 按 priority 升序逐个尝试 `select`，
 * 先返回非 null 者当选。官方在 -10，本插件在 -20，于是同样的判据下本插件先当选。
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { NS } from './locales.js'
import { modelLineOf, type ModelLabelStore } from './model-label.js'
import css from './readonly.module.css'

/** 一条按目录地址寻址的会话为何不能接受人类输入。 */
export interface SubagentReadOnlyMatch {
  reason: 'one-shot' | 'unknown'
}

/** 只读底栏注入的业务面。 */
export interface ReadOnlyComposerInjected {
  /** 共享模型目录。 */
  readonly modelLabels: ModelLabelStore
}

/** 只读底栏的完整 props。 */
export type SubagentInfoComposerProps = PropsRuntime<'conversation.composer'> & {
  matched: SubagentReadOnlyMatch
} & InjectFace<ReadOnlyComposerInjected> &
  PropsLocale<typeof NS>

/**
 * 说明被寻址的子会话为何不能用正常输入框。
 * @param props - 选择器给出的只读原因、会话数据、模型目录与文案。
 * @returns 只读底栏替身。
 */
export function SubagentInfoComposer({
  matched,
  session,
  useSessions,
  modelLabels,
  t,
}: Pick<SubagentInfoComposerProps, 'matched' | 'session' | 'useSessions' | 'modelLabels' | 't'>) {
  const oneShot = matched.reason === 'one-shot'
  // 子会话自己就是当前会话，所以从会话列表行里直接读它的持久化模型选择。
  const childSessionId = session?.subagent?.address.childSessionId
  const projected = useSessions((state) =>
    childSessionId === undefined
      ? undefined
      : state.byId[childSessionId]?.projectionValues?.modelSelection,
  )
  const labels = useSyncExternalStore(modelLabels.subscribe, modelLabels.getSnapshot)
  useEffect(() => {
    modelLabels.ensure()
  }, [modelLabels])
  const modelLine = modelLineOf(labels, projected)
  return (
    <div className={css.frame} role="status">
      <strong>{t(oneShot ? 'readonly.oneShot.title' : 'readonly.title')}</strong>
      <span>{t(oneShot ? 'readonly.oneShot.body' : 'readonly.unknown.body')}</span>
      {modelLine !== undefined && (
        <span className={css.model}>{t('readonly.model', { model: modelLine })}</span>
      )}
    </div>
  )
}
