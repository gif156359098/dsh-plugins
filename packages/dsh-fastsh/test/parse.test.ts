import { describe, expect, it } from 'vitest'
import { parseBatchText, parseRunText, parseSessionText } from '../src/fastsh/parse.js'

describe('parseRunText', () => {
  it('解析成功输出与 built-in footer', () => {
    const parsed = parseRunText('hello\n[0ms · built-in]', false)
    expect(parsed.stdout).toBe('hello')
    expect(parsed.stderr).toBe('')
    expect(parsed.exitCode).toBe(0)
    expect(parsed.timedOut).toBe(false)
    expect(parsed.durationMs).toBe(0)
    expect(parsed.kind).toBe('built-in')
    expect(parsed.isError).toBe(false)
  })

  it('解析非零退出码与 stderr 分段', () => {
    const parsed = parseRunText('out\n[stderr]\noops\n[0ms · built-in · exit 3]', true)
    expect(parsed.stdout).toBe('out')
    expect(parsed.stderr).toBe('oops')
    expect(parsed.exitCode).toBe(3)
    expect(parsed.isError).toBe(true)
    expect(parsed.timedOut).toBe(false)
  })

  it('解析超时', () => {
    const parsed = parseRunText('partial output\n[615ms · external · timed out]', true)
    expect(parsed.timedOut).toBe(true)
    expect(parsed.durationMs).toBe(615)
    expect(parsed.kind).toBe('external')
    expect(parsed.stdout).toBe('partial output')
  })

  it('解析溢写文件并剔除 capped/spilled 行', () => {
    const raw = [
      '[capped: 71B]',
      '[spilled 531B, 10 lines → @1 · next: slice @1:1-10 · grep: rg -n PAT @1 · file: C:\\Users\\x\\Temp\\fastsh-out-17264-abc.txt]',
      '[0ms · built-in]',
    ].join('\n')
    const parsed = parseRunText(raw, false)
    expect(parsed.spill).toBeDefined()
    expect(parsed.spill?.file).toBe('C:\\Users\\x\\Temp\\fastsh-out-17264-abc.txt')
    expect(parsed.spill?.bytes).toBe(531)
    expect(parsed.spill?.lines).toBe(10)
    expect(parsed.spill?.truncated).toBe(true)
    expect(parsed.stdout).not.toContain('[capped:')
    expect(parsed.stdout).not.toContain('[spilled')
  })

  it('缺 footer 的协议错误（badargs）保留 isError', () => {
    const parsed = parseRunText('failed to deserialize parameters: missing field `cmd`', true)
    expect(parsed.isError).toBe(true)
    expect(parsed.footer).toBeNull()
    expect(parsed.durationMs).toBeNull()
  })
})

describe('parseBatchText', () => {
  it('解析多个 job、id、退出码、skipped 与汇总', () => {
    const raw = [
      '=== [1] echo a ===',
      'a',
      '[0ms · built-in]',
      '',
      '=== [2 · id] cmd ===',
      'out',
      '[0ms · built-in · exit 2]',
      '',
      '=== [3] skipped ===',
      "skipped: dependency 'a' failed",
      '[0ms · error]',
      '',
      '[5ms · 3 jobs · 2 built-in · 1 failed]',
    ].join('\n')
    const parsed = parseBatchText(raw, false)
    expect(parsed.jobs).toHaveLength(3)
    expect(parsed.jobs[0].stdout).toBe('a')
    expect(parsed.jobs[0].ok).toBe(true)
    expect(parsed.jobs[1].id).toBe('id')
    expect(parsed.jobs[1].exitCode).toBe(2)
    expect(parsed.jobs[1].ok).toBe(false)
    expect(parsed.jobs[2].skipped).toBe(true)
    expect(parsed.summary).toEqual({ total: 3, failed: 1, skipped: 1 })
    expect(parsed.durationMs).toBe(5)
  })
})

describe('parseSessionText', () => {
  it('解析 start', () => {
    const parsed = parseSessionText(
      'session s1 started (pid 5064)\n[59ms · session s1 · pid 5064]',
      false,
    )
    expect(parsed.sessionId).toBe('s1')
    expect(parsed.pid).toBe(5064)
    expect(parsed.state).toBe('running')
    expect(parsed.durationMs).toBe(59)
  })

  it('解析 read after exit', () => {
    const parsed = parseSessionText('done\n[1042ms · session s1 · exited 0]', false)
    expect(parsed.state).toBe('exited')
    expect(parsed.exitCode).toBe(0)
    expect(parsed.output).toBe('done')
  })

  it('解析 list 行', () => {
    const parsed = parseSessionText(
      's1 · pid 5064 · running · buffered 0B\n[0ms · 1 session]',
      false,
    )
    expect(parsed.sessions).toEqual([{ id: 's1', pid: 5064, state: 'running', bufferedBytes: 0 }])
  })

  it('解析 kill', () => {
    const parsed = parseSessionText('session s1 (pid 0) killed\n[0ms · session s1 killed]', false)
    expect(parsed.sessionId).toBe('s1')
    expect(parsed.state).toBe('killed')
  })

  it('解析 unknown session 错误', () => {
    const parsed = parseSessionText("unknown session 'nope'. use session list\n[0ms · error]", true)
    expect(parsed.isError).toBe(true)
  })
})
