import { existsSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { Outcome } from '../src/types.js'
import { createShellTools } from '../src/tools/shell.js'
import { createMockRuntime, fakeExec, makeTempDir } from './helpers/mock-runtime.js'

type AnyOutcome = Outcome<Record<string, unknown>>

function toolOf(tools: ToolDefinition[], name: string): ToolDefinition {
  const tool = tools.find((item) => item.name === name)
  if (tool === undefined) throw new Error(`tool not found: ${name}`)
  return tool
}

async function run(
  tool: ToolDefinition,
  args: Record<string, unknown>,
  exec: unknown = fakeExec(),
): Promise<AnyOutcome> {
  const execute = tool.execute as unknown as (a: unknown, e: unknown) => Promise<AnyOutcome>
  return execute(args, exec)
}

function okData(outcome: AnyOutcome): Record<string, unknown> {
  if (outcome.ok !== true) throw new Error(`expected ok outcome, got ${JSON.stringify(outcome)}`)
  return outcome.data
}

function errorCode(outcome: AnyOutcome): string {
  if (outcome.ok !== false)
    throw new Error(`expected failed outcome, got ${JSON.stringify(outcome)}`)
  return outcome.error.code
}

describe('fastsh_run', () => {
  it('成功命令返回结构化 stdout/exitCode', async () => {
    const rt = createMockRuntime({ cwd: makeTempDir('dsh-fastsh-run-') })
    rt.setHandler(() => ({ text: 'hi\n[0ms · built-in]', isError: false, raw: '' }))
    const tool = toolOf(createShellTools(rt), 'fastsh_run')
    const data = okData(await run(tool, { cmd: 'echo hi' }))
    expect(data.stdout).toBe('hi')
    expect(data.exitCode).toBe(0)
    expect(data.timedOut).toBe(false)
    expect(data.resultRef).toBeNull()
    expect(rt.calls[0].name).toBe('run')
    expect(rt.calls[0].args.max_output_bytes).toBe(16384)
  })

  it('非零退出码是 ok:true 的 data', async () => {
    const rt = createMockRuntime({ cwd: makeTempDir('dsh-fastsh-run-') })
    rt.setHandler(() => ({
      text: 'out\n[stderr]\noops\n[0ms · built-in · exit 3]',
      isError: true,
      raw: '',
    }))
    const tool = toolOf(createShellTools(rt), 'fastsh_run')
    const data = okData(await run(tool, { cmd: 'exit 3' }))
    expect(data.exitCode).toBe(3)
    expect(data.stdout).toBe('out')
    expect(data.stderr).toBe('oops')
  })

  it('超时返回 E_TIMEOUT 并带部分输出', async () => {
    const rt = createMockRuntime({ cwd: makeTempDir('dsh-fastsh-run-') })
    rt.setHandler(() => ({
      text: 'partial\n[615ms · external · timed out]',
      isError: true,
      raw: '',
    }))
    const tool = toolOf(createShellTools(rt), 'fastsh_run')
    const outcome = await run(tool, { cmd: 'sleep 10', timeoutMs: 100 })
    expect(errorCode(outcome)).toBe('E_TIMEOUT')
    if (outcome.ok === false)
      expect((outcome.error.details as Record<string, unknown>).stdout).toBe('partial')
  })

  it('read-only 拦截写命令；高危命令走审批 fail-closed', async () => {
    const rt = createMockRuntime({ cwd: makeTempDir('dsh-fastsh-run-'), mode: 'read-only' })
    const tool = toolOf(createShellTools(rt), 'fastsh_run')
    expect(errorCode(await run(tool, { cmd: 'echo hi > out.txt' }))).toBe('E_SANDBOX_READ_ONLY')
    expect(errorCode(await run(tool, { cmd: 'rm -rf build' }))).toBe('E_SANDBOX_READ_ONLY')
    rt.setMode('workspace-write')
    rt.setHandler(() => ({ text: 'ok\n[0ms · built-in]', isError: false, raw: '' }))
    expect(errorCode(await run(tool, { cmd: 'rm -rf build' }))).toBe('E_APPROVAL_UNAVAILABLE')
    expect(rt.approvals).toHaveLength(1)
    expect(rt.calls).toHaveLength(0)
  })

  it('read-only 模式即使用户可批准高危命令也不得绕过', async () => {
    const rt = createMockRuntime({
      cwd: makeTempDir('dsh-fastsh-run-'),
      mode: 'read-only',
      approval: 'allowed-once',
    })
    const tool = toolOf(createShellTools(rt), 'fastsh_run')
    expect(errorCode(await run(tool, { cmd: 'rm -rf build' }))).toBe('E_SANDBOX_READ_ONLY')
    expect(errorCode(await run(tool, { cmd: 'echo x>a.txt' }))).toBe('E_SANDBOX_READ_ONLY')
    expect(errorCode(await run(tool, { cmd: 'sort -o out in' }))).toBe('E_SANDBOX_READ_ONLY')
    expect(rt.approvals).toHaveLength(0)
    expect(rt.calls).toHaveLength(0)
  })

  it('审批通过后允许执行高危命令；拒绝返回 E_APPROVAL_REJECTED', async () => {
    const cwd = makeTempDir('dsh-fastsh-run-')
    const allowed = createMockRuntime({ cwd, approval: 'allowed-once' })
    allowed.setHandler(() => ({ text: 'ok\n[0ms · built-in]', isError: false, raw: '' }))
    expect(
      okData(await run(toolOf(createShellTools(allowed), 'fastsh_run'), { cmd: 'rm -rf build' }))
        .stdout,
    ).toBe('ok')
    const rejected = createMockRuntime({ cwd, approval: 'rejected' })
    expect(
      errorCode(
        await run(toolOf(createShellTools(rejected), 'fastsh_run'), { cmd: 'rm -rf build' }),
      ),
    ).toBe('E_APPROVAL_REJECTED')
  })

  it('溢写文件被 ResultStore 接管并删除，stdout 不暴露路径', async () => {
    const cwd = makeTempDir('dsh-fastsh-run-')
    const resultsRoot = makeTempDir('dsh-fastsh-results-')
    const rt = createMockRuntime({ cwd, resultsRoot })
    const spillFile = path.join(
      os.tmpdir(),
      `fastsh-out-${Date.now()}-${Math.floor(Math.random() * 1e6)}.txt`,
    )
    writeFileSync(spillFile, 'spilled line 1\nspilled line 2')
    rt.setHandler(() => ({
      text: `[capped: 10B]\n[spilled 32B, 2 lines → @1 · next: slice @1:1-2 · grep: rg -n PAT @1 · file: ${spillFile}]\n[0ms · built-in]`,
      isError: false,
      raw: '',
    }))
    const data = okData(
      await run(toolOf(createShellTools(rt), 'fastsh_run'), { cmd: 'cat big.txt' }),
    )
    expect(typeof data.resultRef).toBe('string')
    expect(String(data.resultRef)).toMatch(/^res_[0-9a-f]{16}$/)
    expect(existsSync(spillFile)).toBe(false)
    expect(JSON.stringify(data)).not.toContain(spillFile)
    const page = rt.results.page('session-1', String(data.resultRef))
    expect(page.text).toBe('spilled line 1\nspilled line 2')
  })
})

describe('fastsh_batch', () => {
  const batchText = [
    '=== [1] echo a ===',
    'a',
    '[0ms · built-in]',
    '',
    '=== [2 · id] cmd ===',
    'out',
    '[0ms · built-in · exit 2]',
    '',
    '[5ms · 2 jobs · 2 built-in · 1 failed]',
  ].join('\n')

  it('校验 cmds/jobs 互斥与依赖合法性', async () => {
    const rt = createMockRuntime({ cwd: makeTempDir('dsh-fastsh-batch-') })
    const tool = toolOf(createShellTools(rt), 'fastsh_batch')
    expect(errorCode(await run(tool, {}))).toBe('E_INVALID_ARGS')
    expect(errorCode(await run(tool, { cmds: ['a'], jobs: [{ cmd: 'b' }] }))).toBe('E_INVALID_ARGS')
    expect(errorCode(await run(tool, { jobs: [{ id: 'a', cmd: 'x', after: ['missing'] }] }))).toBe(
      'E_INVALID_ARGS',
    )
    expect(
      errorCode(
        await run(tool, {
          jobs: [
            { id: 'a', cmd: 'x', after: ['b'] },
            { id: 'b', cmd: 'y', after: ['a'] },
          ],
        }),
      ),
    ).toBe('E_INVALID_ARGS')
    expect(
      errorCode(
        await run(tool, {
          jobs: [
            { id: 'a', cmd: 'x' },
            { id: 'a', cmd: 'y' },
          ],
        }),
      ),
    ).toBe('E_INVALID_ARGS')
  })

  it('执行批量并解析 job 列表', async () => {
    const rt = createMockRuntime({ cwd: makeTempDir('dsh-fastsh-batch-') })
    rt.setHandler(() => ({ text: batchText, isError: false, raw: '' }))
    const data = okData(
      await run(toolOf(createShellTools(rt), 'fastsh_batch'), {
        jobs: [
          { id: 'a', cmd: 'echo a' },
          { id: 'id', cmd: 'cmd', after: ['a'] },
        ],
      }),
    )
    const jobs = data.jobs as Array<Record<string, unknown>>
    expect(jobs).toHaveLength(2)
    expect(jobs[0].stdout).toBe('a')
    expect(jobs[1].id).toBe('id')
    expect(jobs[1].exitCode).toBe(2)
    expect(jobs[1].ok).toBe(false)
    expect(data.total).toBe(2)
    expect(data.failed).toBe(1)
    expect(rt.calls[0].args.max_output_bytes).toBe(0)
  })
})

describe('fastsh_session', () => {
  it('persistent=false 时返回 E_WORKER_UNAVAILABLE', async () => {
    const rt = createMockRuntime({ cwd: makeTempDir('dsh-fastsh-sess-'), persistent: false })
    const tool = toolOf(createShellTools(rt), 'fastsh_session')
    expect(errorCode(await run(tool, { action: 'list' }))).toBe('E_WORKER_UNAVAILABLE')
  })

  it('start 解析 sessionId/pid，read 返回输出与退出状态', async () => {
    const rt = createMockRuntime({ cwd: makeTempDir('dsh-fastsh-sess-') })
    const tool = toolOf(createShellTools(rt), 'fastsh_session')
    rt.setHandler((_name, args) => {
      const action = String(args.action)
      if (args.id === 'nope')
        return {
          text: "unknown session 'nope'. use session list\n[0ms · error]",
          isError: true,
          raw: '',
        }
      if (action === 'start')
        return {
          text: 'session s1 started (pid 5064)\n[59ms · session s1 · pid 5064]',
          isError: false,
          raw: '',
        }
      if (action === 'read')
        return { text: 'hello\n[10ms · session s1 · exited 0]', isError: false, raw: '' }
      if (action === 'list')
        return {
          text: 's1 · pid 5064 · running · buffered 0B\n[0ms · 1 session]',
          isError: false,
          raw: '',
        }
      return {
        text: "unknown session 'nope'. use session list\n[0ms · error]",
        isError: true,
        raw: '',
      }
    })
    const started = okData(await run(tool, { action: 'start', cmd: 'node' }))
    expect(started.sessionId).toBe('s1')
    expect(started.pid).toBe(5064)
    expect(started.state).toBe('running')
    expect(started.output).toBe('')
    const read = okData(await run(tool, { action: 'read', sessionId: 's1' }))
    expect(read.output).toBe('hello')
    expect(read.state).toBe('exited')
    expect(read.exitCode).toBe(0)
    const list = okData(await run(tool, { action: 'list' }))
    expect(list.sessions).toEqual([
      { id: 's1', pid: 5064, state: 'running', exitCode: null, bufferedBytes: 0 },
    ])
    expect(errorCode(await run(tool, { action: 'read', sessionId: 'nope' }))).toBe('E_NOT_FOUND')
  })

  it('read-only 下 start 写命令被拒绝，write 动作被拒绝', async () => {
    const rt = createMockRuntime({ cwd: makeTempDir('dsh-fastsh-sess-'), mode: 'read-only' })
    const tool = toolOf(createShellTools(rt), 'fastsh_session')
    expect(errorCode(await run(tool, { action: 'start', cmd: 'node app.js' }))).toBe(
      'E_SANDBOX_READ_ONLY',
    )
    expect(errorCode(await run(tool, { action: 'write', sessionId: 's1', input: 'x' }))).toBe(
      'E_SANDBOX_READ_ONLY',
    )
  })

  it('非只读模式下 write 的高危 input 仍走审批，普通文本不触发审批', async () => {
    const cwd = makeTempDir('dsh-fastsh-sess-')
    const denied = createMockRuntime({ cwd })
    expect(
      errorCode(
        await run(toolOf(createShellTools(denied), 'fastsh_session'), {
          action: 'write',
          sessionId: 's1',
          input: 'rm -rf build\n',
        }),
      ),
    ).toBe('E_APPROVAL_UNAVAILABLE')
    expect(denied.approvals).toHaveLength(1)
    expect(denied.calls).toHaveLength(0)

    const allowed = createMockRuntime({ cwd, approval: 'allowed-once' })
    allowed.setHandler(() => ({
      text: 'ok\n[0ms · session s1 · wrote 13 bytes]',
      isError: false,
      raw: '',
    }))
    const data = okData(
      await run(toolOf(createShellTools(allowed), 'fastsh_session'), {
        action: 'write',
        sessionId: 's1',
        input: 'rm -rf build\n',
      }),
    )
    expect(data.action).toBe('write')
    expect(allowed.approvals).toHaveLength(1)
    expect(allowed.calls[0].args.input).toBe('rm -rf build\n')

    const plain = createMockRuntime({ cwd })
    plain.setHandler(() => ({
      text: 'ok\n[0ms · session s1 · wrote 6 bytes]',
      isError: false,
      raw: '',
    }))
    await run(toolOf(createShellTools(plain), 'fastsh_session'), {
      action: 'write',
      sessionId: 's1',
      input: 'hello\n',
    })
    expect(plain.approvals).toHaveLength(0)
    expect(plain.calls).toHaveLength(1)
  })
})
