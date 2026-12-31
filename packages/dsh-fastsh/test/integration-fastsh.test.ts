// @vitest-environment node
/**
 * 真实 fastsh.exe 集成测试：通过 DSH_FASTSH_PATH、PATH 或 %LOCALAPPDATA%\\fastsh\\fastsh.exe 找到
 * FastSH >= 2.0.1 时运行，找不到时整组跳过（其余测试用 mock 覆盖）。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { FastshConfig } from '../src/config.js'
import { bundledFastshInfo } from '../src/engine/paths.js'
import { resolveFastshExecutable } from '../src/fastsh/resolve.js'
import { apply } from '../src/index.js'
import type { Outcome } from '../src/types.js'
import { createFakeHostCtx, type FakeHostCtx } from './helpers/fake-ctx.js'

const exePath =
  bundledFastshInfo()?.exePath ?? resolveFastshExecutable(process.env.DSH_FASTSH_PATH ?? '')

const field = <T>(value: T) => ({ get: () => value }) as never

function configOf(options: { persistent?: boolean; fastshPath: string }): FastshConfig {
  return {
    persistent: field(options.persistent ?? true),
    fastshPath: field(options.fastshPath),
    discoveryMode: field('eager'),
    replaceOfficialTools: field(false),
    preserveOfficialBash: field(false),
    timeoutMs: field(30000),
  }
}

type AnyOutcome = Outcome<Record<string, unknown>>

async function runTool(
  tool: ToolDefinition | undefined,
  args: Record<string, unknown>,
  exec: unknown,
): Promise<AnyOutcome> {
  if (tool === undefined) throw new Error('tool not registered')
  const execute = tool.execute as unknown as (a: unknown, e: unknown) => Promise<AnyOutcome>
  return execute(args, exec)
}

function okData(outcome: AnyOutcome): Record<string, unknown> {
  if (outcome.ok !== true) throw new Error(`expected ok outcome, got ${JSON.stringify(outcome)}`)
  return outcome.data
}

describe.skipIf(exePath === undefined)('真实 fastsh.exe 集成', () => {
  let cwd: string
  let host: FakeHostCtx
  let exec: unknown

  beforeAll(() => {
    cwd = mkdtempSync(path.join(os.tmpdir(), 'dsh-fastsh-int-'))
    writeFileSync(path.join(cwd, 'sample.txt'), 'alpha\nbeta\ngamma\n')
    host = createFakeHostCtx({
      sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
    })
    apply(host.ctx, configOf({ fastshPath: exePath as string }))
    exec = {
      agent: { id: 'session-int', session: { id: 'session-int', header: { cwd } } },
      callId: 'call-1',
      signal: new AbortController().signal,
    }
  }, 30000)

  afterAll(async () => {
    host?.dispose()
    // 给 rt.close() 的异步清理一点时间，避免子进程句柄拖住退出
    await new Promise((resolve) => setTimeout(resolve, 300))
    if (cwd !== undefined) rmSync(cwd, { recursive: true, force: true })
  })

  it('fastsh_run 执行真实命令并返回结构化输出', async () => {
    const outcome = await runTool(host.global.get('fastsh_run'), { cmd: 'echo hi' }, exec)
    const data = okData(outcome)
    expect(data.stdout).toBe('hi')
    expect(data.exitCode).toBe(0)
    expect(data.timedOut).toBe(false)
  }, 30000)

  it('fastsh_run 非零退出码仍是 ok:true 的 data', async () => {
    const outcome = await runTool(host.global.get('fastsh_run'), { cmd: 'echo out; exit 3' }, exec)
    const data = okData(outcome)
    expect(data.exitCode).toBe(3)
    expect(String(data.stdout)).toContain('out')
  }, 30000)

  it('fastsh_batch 并行执行多条命令', async () => {
    const outcome = await runTool(
      host.global.get('fastsh_batch'),
      { cmds: ['echo a', 'echo b'] },
      exec,
    )
    const data = okData(outcome)
    expect(data.total).toBe(2)
    expect(data.failed).toBe(0)
    const jobs = data.jobs as Array<{ stdout: string; ok: boolean }>
    expect(jobs.map((job) => job.stdout)).toEqual(['a', 'b'])
    expect(jobs.every((job) => job.ok)).toBe(true)
  }, 30000)

  it('fastfs_read 与 fastfs_grep 走真实 FastSH 内置命令', async () => {
    const read = okData(await runTool(host.global.get('fastfs_read'), { path: 'sample.txt' }, exec))
    expect(read.totalLines).toBe(3)
    expect((read.lines as Array<{ line: number; text: string }>).map((line) => line.text)).toEqual([
      'alpha',
      'beta',
      'gamma',
    ])
    expect(String(read.etag)).toMatch(/^[0-9a-f]{64}$/)

    const grep = okData(await runTool(host.global.get('fastfs_grep'), { pattern: 'beta' }, exec))
    expect(grep.count).toBe(1)
    expect((grep.matches as Array<{ file: string; line: number; text: string }>)[0]).toMatchObject({
      line: 2,
      text: 'beta',
    })
  }, 30000)

  it('fastsh_session 启动短命会话并等待退出', async () => {
    const outcome = await runTool(
      host.global.get('fastsh_session'),
      { action: 'start', cmd: 'echo session-hello', waitFor: '@exit', timeoutMs: 10000 },
      exec,
    )
    const data = okData(outcome)
    expect(data.action).toBe('start')
    expect(data.state).toBe('exited')
    expect(data.exitCode).toBe(0)
    expect(String(data.output)).toContain('session-hello')
  }, 30000)
})

describe.skipIf(exePath === undefined)('真实 fastsh.exe 非常驻模式', () => {
  it('persistent=false 时每次调用独立进程，会话工具不可用', async () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), 'dsh-fastsh-int-short-'))
    const host = createFakeHostCtx({
      sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
    })
    try {
      apply(host.ctx, configOf({ persistent: false, fastshPath: exePath as string }))
      const exec = {
        agent: { id: 'session-short', session: { id: 'session-short', header: { cwd } } },
        callId: 'call-2',
        signal: new AbortController().signal,
      }
      const first = okData(await runTool(host.global.get('fastsh_run'), { cmd: 'echo one' }, exec))
      const second = okData(await runTool(host.global.get('fastsh_run'), { cmd: 'echo two' }, exec))
      expect(first.stdout).toBe('one')
      expect(second.stdout).toBe('two')
      const session = await runTool(host.global.get('fastsh_session'), { action: 'list' }, exec)
      expect(session.ok).toBe(false)
      if (session.ok === false) expect(session.error.code).toBe('E_WORKER_UNAVAILABLE')
    } finally {
      host.dispose()
      await new Promise((resolve) => setTimeout(resolve, 300))
      rmSync(cwd, { recursive: true, force: true })
    }
  }, 60000)
})
