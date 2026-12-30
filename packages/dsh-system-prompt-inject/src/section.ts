import type { AssembleContext, SystemPrompt } from '@deepseek-ai/dsh-system-prompt'
import {
  modelApplies,
  presetApplies,
  type InjectConfig,
  type InjectPosition,
  type ModelSelectionLike,
} from './shared.js'

/** 本插件在系统提示词里注册的 section 名（独立命名，不占用官方 deployment:persona-*）。 */
export const SECTION_NAME = 'plugin:system-prompt-inject'

/** 组装上下文里本插件额外读取的字段（由 dsh-agent 声明合并追加，可能缺失）。 */
export interface AssembleContextExtras {
  /** 当前 Agent（子 Agent 场景下用于取会话）。 */
  agent?: { session?: unknown }
  /** 当前模型选择。 */
  modelSelection?: ModelSelectionLike
}

/**
 * 计算 section order：append 排在官方 persona 后缀之后，prepend 排在 harness 身份之前。
 * @param systemPrompt - 官方系统提示词服务
 * @param position - 注入位置
 * @returns 排序值
 */
export function sectionOrder(systemPrompt: SystemPrompt, position: InjectPosition): number {
  if (position === 'prepend') return systemPrompt.getSectionOrder('HARNESS_IDENTITY') - 1
  return systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') + 1
}

/** 从组装上下文读取当前会话的预设 id；无会话或无预设记录时返回 null。 */
export type PresetIdReader = (context: AssembleContext) => string | null

/**
 * 构造 section 的 text 回调：每次组装时读取最新配置并判定开关、文本、预设范围、模型范围。
 * 不满足条件返回空字符串（该 section 不贡献任何文本）。
 * @param read - 读取当前归一化配置
 * @param readPresetId - 读取当前会话预设 id
 * @returns section text 回调
 */
export function createSectionText(
  read: () => InjectConfig,
  readPresetId: PresetIdReader,
): (context: AssembleContext) => string {
  return (context) => {
    const config = read()
    if (!config.enabled) return ''
    const text = config.text.trim()
    if (text === '') return ''
    if (!presetApplies(config.scopeMode, config.presets, readPresetId(context))) return ''
    const selection = (context as AssembleContext & AssembleContextExtras).modelSelection
    if (!modelApplies(config.models, selection)) return ''
    return text
  }
}
