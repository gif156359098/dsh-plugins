import { DEFAULT_SCHEMA, Type, load } from 'js-yaml'
import type { PresetInfo } from './shared.js'

export type { PresetInfo } from './shared.js'

/** 官方 agentPresets 服务中本插件用到的方法子集。 */
export interface PresetRegistryLike {
  readonly defaultId?: string
  presetForSession(session: unknown): string | null
  list(): Promise<
    ReadonlyArray<{ id: string; name?: string; description?: string; broken?: boolean }>
  >
  readDocument(agentPreset: string): Promise<{ content: string }>
}

const PERSONA_PLUGIN_NAME = '@deepseek-ai/dsh-persona'

// 预设声明 YAML 含 `!!js` 自定义标量（例如按平台禁用工具），
// 必须扩展 schema 才能解析；未知 tag 会直接抛错。
const jsTag = new Type('tag:yaml.org,2002:js', {
  kind: 'scalar',
  resolve: () => true,
  construct: (data: unknown) => data,
})
const PRESET_SCHEMA = DEFAULT_SCHEMA.extend([jsTag])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function walkEntries(value: unknown, visit: (entry: Record<string, unknown>) => boolean): boolean {
  if (Array.isArray(value)) {
    for (const item of value) if (walkEntries(item, visit)) return true
    return false
  }
  if (!isRecord(value)) return false
  if (typeof value.name === 'string' && visit(value)) return true
  return (
    walkEntries(value.config, visit) ||
    walkEntries(value.plugins, visit) ||
    walkEntries(value.insert, visit)
  )
}

/**
 * 从预设声明 YAML 判定该预设是否启用了 complete 系统提示词（即 persona 行 config.complete: true）。
 * 解析失败时返回 false（不阻塞展示；预设本身照常工作）。
 * @param content - readDocument 返回的预设 YAML
 * @returns 是否为固定系统提示词的预设
 */
export function detectCompletePreset(content: string): boolean {
  let doc: unknown
  try {
    doc = load(content, { schema: PRESET_SCHEMA })
  } catch {
    return false // 解析失败：按普通预设处理，避免配置页整体失败
  }
  return walkEntries(doc, (entry) => {
    if (entry.name !== PERSONA_PLUGIN_NAME) return false
    return isRecord(entry.config) && entry.config.complete === true
  })
}

/**
 * 列出全部预设并标注 complete / 默认标记。
 * @param registry - 官方 agentPresets 服务
 * @returns 预设信息列表（保持 registry.list() 的顺序）
 */
export async function listPresets(registry: PresetRegistryLike): Promise<PresetInfo[]> {
  const presets = await registry.list()
  const defaultId = registry.defaultId
  const out: PresetInfo[] = []
  for (const preset of presets) {
    let complete = false
    try {
      const doc = await registry.readDocument(preset.id)
      complete = detectCompletePreset(doc.content)
    } catch {
      complete = false // 读取失败：按普通预设展示
    }
    out.push({
      id: preset.id,
      name: preset.name,
      description: preset.description,
      complete,
      broken: preset.broken === true ? true : undefined,
      isDefault: preset.id === defaultId,
    })
  }
  return out
}
