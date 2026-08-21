import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import type { McpServerEntry } from './model.js'

export const TEST_TIMEOUT_MS = 15000

export interface TestConnection {
  connect(): Promise<void>
  listTools(): Promise<string[]>
  close(): Promise<void>
}

export type ConnectionFactory = (entry: McpServerEntry) => Promise<TestConnection>

export async function createSdkConnection(entry: McpServerEntry): Promise<TestConnection> {
  const client = new Client(
    { name: 'dsh-mcp-manager-test', version: '0.1.0' },
    { capabilities: {} },
  )
  const transport =
    entry.transport === 'stdio'
      ? new StdioClientTransport({
          command: entry.command ?? '',
          args: entry.args,
          env: entry.env,
          cwd: entry.cwd || undefined,
        })
      : new StreamableHTTPClientTransport(new URL(entry.url ?? ''), {
          requestInit: { headers: entry.headers },
        })
  return {
    connect: () => client.connect(transport),
    listTools: async () => {
      const res = await client.request({ method: 'tools/list' }, ListToolsResultSchema)
      return res.tools.map((t) => t.name)
    },
    close: () => client.close(),
  }
}

export function createTestRunner(
  factory: ConnectionFactory,
  timeoutMs: number = TEST_TIMEOUT_MS,
): (entry: McpServerEntry) => Promise<{ ok: boolean; tools?: string[]; error?: string }> {
  return async (entry) => {
    let connection: TestConnection | undefined
    try {
      connection = await factory(entry)
      const timer = new Promise<never>((_, reject) => {
        const id = setTimeout(
          () => reject(new Error(`connection test timeout after ${timeoutMs}ms`)),
          timeoutMs,
        )
        id.unref?.()
      })
      const run = (async () => {
        await connection?.connect()
        const tools = await connection?.listTools()
        return tools ?? []
      })()
      const tools = await Promise.race([run, timer])
      return { ok: true, tools }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      try {
        await connection?.close()
      } catch {
        /* close 失败不掩盖结果 */
      }
    }
  }
}
