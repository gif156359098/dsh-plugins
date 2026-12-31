// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildEnv, ShortLivedTransport } from '../src/fastsh/transport.js'

afterEach(() => {
  vi.unstubAllEnvs()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('buildEnv', () => {
  it('removes sensitive variables and FASTSH_ROOT while keeping visible variables', () => {
    vi.stubEnv('DSH_TEST_API_KEY', 'secret')
    vi.stubEnv('DSH_TEST_client_secret', 'secret')
    vi.stubEnv('DSH_TEST_TOKEN', 'secret')
    vi.stubEnv('DSH_TEST_PASSWORD', 'secret')
    vi.stubEnv('DSH_TEST_VISIBLE', 'ok')
    vi.stubEnv('FASTSH_ROOT', 'C:/root')
    const env = buildEnv({ EXTRA_TOKEN: 'x', EXTRA_VISIBLE: 'yes' })
    expect(env.DSH_TEST_API_KEY).toBeUndefined()
    expect(env.DSH_TEST_client_secret).toBeUndefined()
    expect(env.DSH_TEST_TOKEN).toBeUndefined()
    expect(env.DSH_TEST_PASSWORD).toBeUndefined()
    expect(env.DSH_TEST_VISIBLE).toBe('ok')
    expect(env.EXTRA_TOKEN).toBeUndefined()
    expect(env.EXTRA_VISIBLE).toBe('yes')
    expect(env.FASTSH_ROOT).toBeUndefined()
    expect(env.FASTSH_NO_METRICS).toBe('1')
    expect(env.FASTSH_ANTIGRAVITY_CALL_LIMIT_MS).toBe('0')
  })
})

function createFakeProcess(id: number) {
  const gate = deferred<void>()
  const proc = {
    alive: true,
    pid: id,
    ensureStarted: vi.fn(async () => {
      await gate.promise
    }),
    request: vi.fn(async () => ({ content: [{ type: 'text', text: `ok-${id}` }] })),
    close: vi.fn(async () => {
      proc.alive = false
    }),
    release: () => gate.resolve(undefined),
  }
  return proc
}

describe('ShortLivedTransport', () => {
  it('close terminates every concurrent short-lived process', async () => {
    const first = createFakeProcess(101)
    const second = createFakeProcess(202)
    const procs = [first, second]
    const createProcess = vi.fn(() => procs.shift()!)
    const transport = new ShortLivedTransport({ exePath: 'fastsh.exe' }, createProcess)
    const callA = transport.callTool('fastsh_run', { cmd: 'a' })
    const callB = transport.callTool('fastsh_run', { cmd: 'b' })
    expect(transport.alive).toBe(true)
    expect(createProcess).toHaveBeenCalledTimes(2)
    await transport.close()
    expect(first.close).toHaveBeenCalledTimes(1)
    expect(second.close).toHaveBeenCalledTimes(1)
    expect(transport.alive).toBe(false)
    first.release()
    second.release()
    const [resultA, resultB] = await Promise.all([callA, callB])
    expect(resultA.text).toBe('ok-101')
    expect(resultB.text).toBe('ok-202')
  })
})
