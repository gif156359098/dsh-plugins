import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  markVolatile,
  readArrayField,
  readBooleanField,
  readStringField,
} from './volatile-field.js'
import {
  DEFAULT_CONFIG,
  normalizeConfig,
  normalizePosition,
  normalizeScopeMode,
  parseModelPatterns,
  parsePresetList,
  type InjectConfig,
} from './shared.js'

export type { InjectConfig } from './shared.js'

/**
 * 配置 schema：字段全部标 volatile（官方设置只收集带该标记的字段），
 * host 侧通过 readConfig 在每次组装系统提示词时读取实时值。
 */
export const Config = z.object({
  enabled: markVolatile(z.boolean().default(DEFAULT_CONFIG.enabled)),
  text: markVolatile(z.string().default(DEFAULT_CONFIG.text)),
  position: markVolatile(z.union(['append', 'prepend']).default(DEFAULT_CONFIG.position)),
  scopeMode: markVolatile(z.union(['all', 'only', 'except']).default(DEFAULT_CONFIG.scopeMode)),
  presets: markVolatile(z.array(z.string()).default([])),
  models: markVolatile(z.array(z.string()).default([])),
})

/** apply() 收到的 volatile 配置包装类型。 */
export interface InjectConfigInput {
  enabled: Volatile<boolean | undefined>
  text: Volatile<string | undefined>
  position: Volatile<string | undefined>
  scopeMode: Volatile<string | undefined>
  presets: Volatile<string[] | undefined>
  models: Volatile<string[] | undefined>
}

/**
 * 读取并归一化 volatile 配置；任何缺失或非法字段回退默认值。
 * @param config - apply() 收到的配置（可能是 undefined，测试场景）
 * @returns 完整 InjectConfig
 */
export function readConfig(config: InjectConfigInput | undefined): InjectConfig {
  const raw = {
    enabled: readBooleanField(config?.enabled, DEFAULT_CONFIG.enabled),
    text: readStringField(config?.text, DEFAULT_CONFIG.text),
    position: normalizePosition(readStringField(config?.position, DEFAULT_CONFIG.position)),
    scopeMode: normalizeScopeMode(readStringField(config?.scopeMode, DEFAULT_CONFIG.scopeMode)),
    presets: parsePresetList(readArrayField<string>(config?.presets, [])),
    models: parseModelPatterns(readArrayField<string>(config?.models, [])),
  }
  return normalizeConfig(raw)
}
