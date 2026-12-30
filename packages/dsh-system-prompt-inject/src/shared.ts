/**
 * host 与 client 共用的纯逻辑（无 cordis / React 依赖，可直接单测）：
 * 配置形状、归一化、预设生效判定、模型前缀匹配。
 */

/** 注入位置：追加在官方系统提示词之后（默认）或之前。 */
export type InjectPosition = 'append' | 'prepend'

/** 生效范围模式：全部预设 / 仅指定预设 / 排除指定预设。 */
export type ScopeMode = 'all' | 'only' | 'except'

/** 插件解析后的完整配置。 */
export interface InjectConfig {
  /** 总开关。 */
  enabled: boolean
  /** 用户要注入的系统提示词文本（单段多行）。 */
  text: string
  /** 注入位置。 */
  position: InjectPosition
  /** 生效范围模式。 */
  scopeMode: ScopeMode
  /** 指定预设 id 列表（scopeMode 为 only / except 时生效）。 */
  presets: string[]
  /** 模型过滤模式（前缀匹配；空数组 = 全部模型）。 */
  models: string[]
}

/** 配置默认值（与 host Config schema 保持一致）。 */
export const DEFAULT_CONFIG: InjectConfig = {
  enabled: true,
  text: '',
  position: 'append',
  scopeMode: 'all',
  presets: [],
  models: [],
}

/** 归一化位置取值，未知值回退 append。 */
export function normalizePosition(value: unknown): InjectPosition {
  return value === 'prepend' ? 'prepend' : 'append'
}

/** 归一化生效范围模式，未知值回退 all。 */
export function normalizeScopeMode(value: unknown): ScopeMode {
  return value === 'only' || value === 'except' ? value : 'all'
}

/** 清洗预设 id 列表：去空白、去空项、去重，保持顺序。 */
export function parsePresetList(value: readonly unknown[]): string[] {
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (id !== '' && !out.includes(id)) out.push(id)
  }
  return out
}

/** 解析模型过滤文本：按换行或逗号分隔，去空白、去空项、去重，保持顺序。 */
export function parseModelList(text: string): string[] {
  const out: string[] = []
  for (const part of text.split(/[\n,]/)) {
    const item = part.trim()
    if (item !== '' && !out.includes(item)) out.push(item)
  }
  return out
}

/** 清洗模型模式数组（来自配置）。 */
export function parseModelPatterns(value: readonly unknown[]): string[] {
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const pattern = item.trim()
    if (pattern !== '' && !out.includes(pattern)) out.push(pattern)
  }
  return out
}

/** 归一化任意原始配置为完整 InjectConfig。 */
export function normalizeConfig(
  raw:
    | {
        enabled?: unknown
        text?: unknown
        position?: unknown
        scopeMode?: unknown
        presets?: unknown
        models?: unknown
      }
    | undefined,
): InjectConfig {
  const source = raw ?? {}
  return {
    enabled: typeof source.enabled === 'boolean' ? source.enabled : DEFAULT_CONFIG.enabled,
    text: typeof source.text === 'string' ? source.text : DEFAULT_CONFIG.text,
    position: normalizePosition(source.position),
    scopeMode: normalizeScopeMode(source.scopeMode),
    presets: Array.isArray(source.presets) ? parsePresetList(source.presets) : [],
    models: Array.isArray(source.models) ? parseModelPatterns(source.models) : [],
  }
}

/**
 * 判定当前会话的预设是否在生效范围内。
 * @param mode - 生效范围模式
 * @param presets - 指定预设 id 列表
 * @param presetId - 当前会话的预设 id；null 表示会话没有预设记录（如子 Agent 自选）
 * @returns 是否应注入
 */
export function presetApplies(
  mode: ScopeMode,
  presets: readonly string[],
  presetId: string | null,
): boolean {
  if (mode === 'all') return true
  const listed = presetId !== null && presets.includes(presetId)
  return mode === 'only' ? listed : !listed
}

/** 单个预设的展示与生效信息（host 路由返回给配置页）。 */
export interface PresetInfo {
  /** 预设 id。 */
  id: string
  /** 预设显示名（内置预设无 name，由客户端本地化）。 */
  name?: string
  /** 预设描述。 */
  description?: string
  /** 该预设是否把系统提示词固定为单段（其它注入会被忽略）。 */
  complete: boolean
  /** 预设声明是否损坏。 */
  broken?: boolean
  /** 是否为当前默认预设。 */
  isDefault: boolean
}
/** 模型选择信息（来自 AssembleContext.modelSelection，可能缺失）。 */
export interface ModelSelectionLike {
  provider?: string
  model?: string
}

/**
 * 判定当前模型是否命中过滤模式（前缀匹配）。
 *
 * - 模式为空 = 全部模型生效；
 * - 模式含 `/` 时匹配 `provider/model` 复合名，否则只匹配 model 名；
 * - 有过滤但拿不到当前模型选择时视为不生效（宁可不注入也不误注入）。
 * @param models - 模型前缀模式列表
 * @param selection - 当前模型选择
 * @returns 是否应注入
 */
export function modelApplies(
  models: readonly string[],
  selection: ModelSelectionLike | undefined,
): boolean {
  if (models.length === 0) return true
  const model = selection?.model
  if (typeof model !== 'string' || model === '') return false
  const provider = selection?.provider
  const composite = typeof provider === 'string' && provider !== '' ? `${provider}/${model}` : model
  return models.some((pattern) =>
    pattern.includes('/') ? composite.startsWith(pattern) : model.startsWith(pattern),
  )
}
