import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkFastshVersion, parseFastshVersion, probeFastshVersion } from '../fastsh/resolve.js'
import { PersistentTransport, probeFastshTools } from '../fastsh/transport.js'
import { EngineError } from './errors.js'
import { formatSemver } from './semver.js'

interface ToolSchema {
  name?: unknown
  inputSchema?: { properties?: Record<string, unknown> }
}

function verifyToolSchemas(tools: readonly unknown[]): void {
  const byName = new Map<string, ToolSchema>()
  for (const tool of tools) {
    if (tool === null || typeof tool !== 'object') continue
    const record = tool as ToolSchema
    if (typeof record.name === 'string') byName.set(record.name, record)
  }
  for (const required of ['run', 'run_batch', 'session']) {
    if (!byName.has(required)) {
      throw new EngineError(
        'E_VERIFY_FAILED',
        `fastsh MCP tools/list is missing required tool: ${required}`,
      )
    }
  }
  const propertiesOf = (name: string): Record<string, unknown> => {
    const schema = byName.get(name)?.inputSchema
    return schema !== null &&
      typeof schema === 'object' &&
      schema.properties !== undefined &&
      schema.properties !== null &&
      typeof schema.properties === 'object'
      ? schema.properties
      : {}
  }
  if (!('cmd' in propertiesOf('run'))) {
    throw new EngineError('E_VERIFY_FAILED', 'fastsh run tool schema is missing cmd')
  }
  const batch = propertiesOf('run_batch')
  if (!('cmds' in batch) || !('jobs' in batch)) {
    throw new EngineError('E_VERIFY_FAILED', 'fastsh run_batch tool schema is missing cmds or jobs')
  }
  const session = propertiesOf('session')
  if (!('action' in session)) {
    throw new EngineError('E_VERIFY_FAILED', 'fastsh session tool schema is missing action')
  }
  const actionSchema = session.action
  if (actionSchema !== null && typeof actionSchema === 'object') {
    const values = (actionSchema as { enum?: unknown }).enum
    if (Array.isArray(values)) {
      for (const action of ['start', 'read', 'write', 'kill', 'list']) {
        if (!values.includes(action)) {
          throw new EngineError(
            'E_VERIFY_FAILED',
            `fastsh session tool is missing action: ${action}`,
          )
        }
      }
    }
  }
}

/** 下载后的兼容性闸门：--version、tools/list 必需工具与 schema、run/run_batch/session 冒烟。 */
export async function validateFastshBinary(
  exePath: string,
  expectedVersion: string,
): Promise<void> {
  let output: string
  try {
    output = await probeFastshVersion(exePath)
  } catch (error) {
    throw new EngineError(
      'E_VERIFY_FAILED',
      `fastsh --version failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const parsed = parseFastshVersion(output)
  if (parsed === undefined) {
    throw new EngineError(
      'E_VERIFY_FAILED',
      `unrecognized fastsh --version output: ${output.trim()}`,
    )
  }
  if (formatSemver(parsed) !== expectedVersion) {
    throw new EngineError(
      'E_VERIFY_FAILED',
      `fastsh binary reports ${formatSemver(parsed)}, expected ${expectedVersion}`,
    )
  }
  const versionCheck = checkFastshVersion(output)
  if (!versionCheck.ok) throw new EngineError('E_VERIFY_FAILED', versionCheck.message)
  let tools: unknown[]
  try {
    tools = await probeFastshTools(exePath, { timeoutMs: 15000 })
  } catch (error) {
    throw new EngineError(
      'E_VERIFY_FAILED',
      `fastsh MCP handshake failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  verifyToolSchemas(tools)
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-fastsh-verify-'))
  const transport = new PersistentTransport({ exePath, initTimeoutMs: 15000 })
  try {
    const run = await transport.callTool(
      'run',
      { cmd: 'echo dsh-fastsh-smoke', cwd: dir, timeout_ms: 15000, max_output_bytes: 4096 },
      { timeoutMs: 25000 },
    )
    if (run.isError || !run.text.includes('dsh-fastsh-smoke')) {
      throw new EngineError(
        'E_VERIFY_FAILED',
        `fastsh run smoke test failed: ${run.text.slice(0, 300)}`,
      )
    }
    const batch = await transport.callTool(
      'run_batch',
      {
        cmds: ['echo batch-a', 'echo batch-b'],
        cwd: dir,
        timeout_ms: 15000,
        max_output_bytes: 4096,
      },
      { timeoutMs: 25000 },
    )
    if (batch.isError || !batch.text.includes('batch-a') || !batch.text.includes('batch-b')) {
      throw new EngineError(
        'E_VERIFY_FAILED',
        `fastsh run_batch smoke test failed: ${batch.text.slice(0, 300)}`,
      )
    }
    const session = await transport.callTool(
      'session',
      {
        action: 'start',
        cmd: 'echo session-smoke',
        cwd: dir,
        wait_for: '@exit',
        timeout_ms: 15000,
        max_output_bytes: 4096,
      },
      { timeoutMs: 25000 },
    )
    if (session.isError || !session.text.includes('session-smoke')) {
      throw new EngineError(
        'E_VERIFY_FAILED',
        `fastsh session smoke test failed: ${session.text.slice(0, 300)}`,
      )
    }
  } catch (error) {
    if (error instanceof EngineError) throw error
    throw new EngineError(
      'E_VERIFY_FAILED',
      `fastsh smoke test failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  } finally {
    await transport.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
