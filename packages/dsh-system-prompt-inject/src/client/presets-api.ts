import type { PresetInfo } from '../shared.js'

/** 预设列表接口返回值。 */
export interface PresetListResult {
  /** agentPresets 服务是否可用。 */
  available: boolean
  /** 预设列表。 */
  presets: PresetInfo[]
}

interface ApiEnvelope<T> {
  ok: boolean
  value?: T
  error?: { code?: string; message?: string }
}

/**
 * 从宿主读取预设列表；网络失败或响应异常返回 null（调用方显示降级提示）。
 * @returns 预设列表结果或 null
 */
export async function fetchPresets(): Promise<PresetListResult | null> {
  try {
    const response = await fetch('/system-prompt-inject/presets')
    if (!response.ok) return null
    const body = (await response.json()) as ApiEnvelope<PresetListResult>
    return body.ok && body.value !== undefined ? body.value : null
  } catch {
    return null // 网络/解析失败：配置页显示降级提示
  }
}
