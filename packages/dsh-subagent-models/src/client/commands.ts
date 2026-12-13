/**
 * 斜杠命令「子代理模型」走**客户端贡献**（ctx.commandUi.register），不是 host 命令。
 *
 * 原因（与 dsh-model-seat 同一结论）：host 的 CommandDescriptor 只有
 * definitionId / name / description / input，**没有 icon 字段**；斜杠菜单里的图标与
 * 本地化标题是官方 dsh-client-ui-commands 按第一方 definitionId 硬编码的 6 条
 * （goal/plan/feedback/compact/permission/export）。第三方 host 命令在菜单里永远
 * 没有图标、没有中文名。只有客户端贡献能自带 icon + label()。
 *
 * 交互形态对齐官方 /model、/file：命令打开官方弹窗（popupSelect），选项即动作，
 * 每行 detail 写明当前差异，选完立刻执行。
 */
import type { ComponentType } from 'react'
import { IconAgentPresetOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { describeSession, syncNow } from './config-api.js'
import { buildOptions, targetOf, type SelectOptionLike } from './options.js'
import { notifySynced } from './sync-bus.js'

/** 官方客户端命令回调能拿到的会话上下文。 */
export interface OperationSession {
  readonly sessionId: string
}

export interface SearchLabelsLike {
  readonly placeholder: string
  readonly empty: string
  readonly noResults: string
}

export type CommandUiSpecLike = {
  readonly kind: 'popupSelect'
  readonly searchMode?: 'substring' | 'fuzzy-label'
  searchLabels?(): SearchLabelsLike
  options(session: OperationSession, signal: AbortSignal): Promise<readonly SelectOptionLike[]>
  onSelect(option: SelectOptionLike, session: OperationSession): void | Promise<void>
}

/** 官方客户端命令贡献的结构子集。 */
export interface CommandContributionLike {
  readonly name: string
  label?(): string
  description?(): string
  readonly icon?: ComponentType<IconProps>
  available(session: OperationSession): boolean
  readonly ui: CommandUiSpecLike
}

/** ctx.commandUi 的最小面。 */
export interface CommandUiLike {
  register(contribution: CommandContributionLike): () => void
}

/** 命令名（单数小写，官方约定）。 */
export const COMMAND_NAME = 'subagent-models'

/** 安装所需的依赖面。 */
export interface CommandDeps {
  readonly commandUi: CommandUiLike
  readonly t: (key: string) => string
}

/**
 * 构造命令的 `popupSelect` 规格（三动作弹层）。
 *
 * 单独导出：底部 Icon 点击时直接用它打开官方弹层，与「输入 /subagent-models 回车」
 * 落到同一个控制器、同一套样式与行为，不必先经过一级斜杠面板。
 * @param t - 文案函数。
 * @returns 官方 ui 规格。
 */
export function createCommandSpec(t: (key: string) => string): CommandUiSpecLike {
  return {
    kind: 'popupSelect',
    searchMode: 'substring',
    searchLabels: () => ({
      placeholder: t('command.search.placeholder'),
      empty: t('command.search.empty'),
      noResults: t('command.search.noResults'),
    }),
    options: async (session) => {
      const result = await describeSession(session.sessionId)
      if (!result.ok) throw new Error(result.error.message)
      return buildOptions(result.value, t)
    },
    onSelect: async (option, session) => {
      const target = targetOf(option.id)
      if (target === undefined) return
      const result = await syncNow(session.sessionId, target)
      if (!result.ok) throw new Error(result.error.message)
      // 写入完成：通知底部 Icon 重新判定差异（否则它会一直停在「有差异」）。
      notifySynced()
    },
  }
}

/**
 * 注册「子代理模型」客户端命令贡献。
 * @param deps - 命令 UI 服务与文案函数。
 * @returns 注销函数；注册失败（撞名）返回 undefined。
 */
export function installSubagentModelsCommand(deps: CommandDeps): (() => void) | undefined {
  const { commandUi, t } = deps
  try {
    return commandUi.register({
      name: COMMAND_NAME,
      label: () => t('command.label'),
      description: () => t('command.description'),
      icon: IconAgentPresetOutlineRegular,
      available: () => true,
      ui: createCommandSpec(t),
    })
  } catch (error) {
    console.warn(
      '[dsh-subagent-models] 命令注册失败：' +
        (error instanceof Error ? error.message : String(error)),
    )
    return undefined
  }
}
