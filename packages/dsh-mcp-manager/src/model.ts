import z from '@deepseek-ai/schemastery'

export const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
export const MCP_CLIENT_NAME = '@deepseek-ai/dsh-mcp-client'
export const DEFAULT_TOOL_CALL_TIMEOUT_MS = 60000

export interface McpServerEntry {
  id: string
  serverName: string
  transport: 'stdio' | 'streamable-http'
  command?: string
  args: string[]
  env: Record<string, string>
  cwd: string
  url?: string
  headers: Record<string, string>
  toolCallTimeoutMs: number
  failOnStartupError: boolean
  reconnect: {
    enabled: boolean
    initialDelayMs: number
    maxDelayMs: number
    maxAttempts: number
  }
  disabled: boolean
}

const ReconnectSchema = z.object({
  enabled: z.boolean().default(true),
  initialDelayMs: z.number().default(500),
  maxDelayMs: z.number().default(30000),
  maxAttempts: z.number().default(10),
})

// 未知键宽容：object schema 在非 strict 调用（默认）下会保留未声明的键，
// mcp-client config 中用户手写的额外键不会导致解析失败。
// 注意：schemastery 3.18.1 的 .loose() 语义是「校验失败时返回默认值」而非宽容未知键，
// 使用它会把非法条目静默变成 {} 而绕过 normalizeEntry 的错误路径，故此处不可用。
export const McpServerSchema = z.object({
  id: z.string().required(),
  serverName: z.string().required().pattern(SERVER_NAME_PATTERN),
  transport: z.union([z.const('stdio'), z.const('streamable-http')]).required(),
  command: z.string().required(false),
  args: z.array(z.string()).default([]),
  env: z.dict(z.string()).default({}),
  cwd: z.string().default(''),
  url: z.string().required(false),
  headers: z.dict(z.string()).default({}),
  toolCallTimeoutMs: z.number().default(DEFAULT_TOOL_CALL_TIMEOUT_MS),
  failOnStartupError: z.boolean().default(false),
  reconnect: ReconnectSchema,
  disabled: z.boolean().default(false),
})

export function normalizeEntry(input: unknown): { value: McpServerEntry } | { error: string } {
  try {
    const value = McpServerSchema(input as never) as unknown as McpServerEntry
    // schemastery 的 z.string().required() 只查字段存在性，'' / '  ' 均放行；
    // 空 id 会让按 id 匹配的 disabled 标记 / 删除 / 外部条目冲突检测全部错位，必须拒绝。
    if (!value.id.trim()) return { error: 'id is required' }
    if (value.transport === 'stdio' && !value.command) {
      return { error: 'stdio transport requires a command' }
    }
    if (value.transport === 'streamable-http' && !value.url) {
      return { error: 'streamable-http transport requires a url' }
    }
    return { value }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

export function isEntryConflict(
  entry: McpServerEntry,
  existing: McpServerEntry[],
): { field: 'id' | 'serverName' } | undefined {
  for (const other of existing) {
    if (other.id === entry.id) return { field: 'id' }
    if (other.serverName === entry.serverName) return { field: 'serverName' }
  }
  return undefined
}
