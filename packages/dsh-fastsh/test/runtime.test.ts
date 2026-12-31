import { describe, expect, it } from 'vitest'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ResolvedSettings } from '../src/config.js'
import { FastshRuntime } from '../src/runtime.js'

const settings: ResolvedSettings = {
  persistent: true,
  fastshPath: '',
  discoveryMode: 'eager',
  replaceOfficialTools: false,
  preserveOfficialBash: false,
  timeoutMs: 60000,
}

function createCtx(
  services: Record<string, unknown> = {},
  logger?: { warn(message: string): void },
) {
  return {
    get: (name: string) => services[name],
    ...(logger !== undefined ? { logger } : {}),
  } as never
}

function execFor(sessionId: string): ToolRunContext {
  return {
    agent: { id: sessionId, session: { id: sessionId, header: { cwd: 'C:/work' } } },
    callId: 'call-1',
    signal: new AbortController().signal,
  } as unknown as ToolRunContext
}

describe('FastshRuntime.execInfo sandboxPolicy fail-closed', () => {
  it('sandboxPolicy 服务缺失时回退 read-only，并按 session 去重告警', async () => {
    const warnings: string[] = []
    const rt = new FastshRuntime(
      createCtx({}, { warn: (message) => warnings.push(message) }),
      () => settings,
    )
    const first = await rt.execInfo(execFor('session-a'))
    const second = await rt.execInfo(execFor('session-a'))
    expect(first.mode).toBe('read-only')
    expect(second.mode).toBe('read-only')
    expect(first.workspaceRoot).toBe('C:/work')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('read-only')
    await rt.execInfo(execFor('session-b'))
    expect(warnings).toHaveLength(2)
    await rt.close()
  })

  it('resolve 返回 undefined 或非对象时回退 read-only 并告警', async () => {
    const warnings: string[] = []
    const rt = new FastshRuntime(
      createCtx(
        { sandboxPolicy: { resolve: () => undefined } },
        { warn: (message) => warnings.push(message) },
      ),
      () => settings,
    )
    const info = await rt.execInfo(execFor('session-undefined'))
    expect(info.mode).toBe('read-only')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('no policy')
    await rt.close()

    const warnings2: string[] = []
    const rt2 = new FastshRuntime(
      createCtx(
        { sandboxPolicy: { resolve: () => 'not-an-object' } },
        { warn: (message) => warnings2.push(message) },
      ),
      () => settings,
    )
    const info2 = await rt2.execInfo(execFor('session-string'))
    expect(info2.mode).toBe('read-only')
    expect(warnings2).toHaveLength(1)
    await rt2.close()
  })

  it('resolve 抛出异常时回退 read-only 并记录原因', async () => {
    const warnings: string[] = []
    const rt = new FastshRuntime(
      createCtx(
        {
          sandboxPolicy: {
            resolve: () => {
              throw new Error('policy backend down')
            },
          },
        },
        { warn: (message) => warnings.push(message) },
      ),
      () => settings,
    )
    const info = await rt.execInfo(execFor('session-throw'))
    expect(info.mode).toBe('read-only')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('policy backend down')
    expect(warnings[0]).toContain('read-only')
    await rt.close()
  })

  it('resolve 缺少或返回非法 mode 时回退 read-only，同时保留有效根目录', async () => {
    const warnings: string[] = []
    const rt = new FastshRuntime(
      createCtx(
        {
          sandboxPolicy: {
            resolve: () => ({
              workspaceRoot: 'C:/custom-ws',
              additionalWritableRoots: ['C:/tmp', '', 3],
            }),
          },
        },
        { warn: (message) => warnings.push(message) },
      ),
      () => settings,
    )
    const info = await rt.execInfo(execFor('session-invalid'))
    expect(info.mode).toBe('read-only')
    expect(info.workspaceRoot).toBe('C:/custom-ws')
    expect(info.additionalWritableRoots).toEqual(['C:/tmp'])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('no valid mode')
    await rt.close()
  })

  it('显式声明的三种 mode 原样保留且不告警', async () => {
    for (const mode of ['read-only', 'workspace-write', 'danger-full-access'] as const) {
      const warnings: string[] = []
      const rt = new FastshRuntime(
        createCtx(
          { sandboxPolicy: { resolve: () => ({ mode, workspaceRoot: 'C:/ws' }) } },
          { warn: (message) => warnings.push(message) },
        ),
        () => settings,
      )
      const info = await rt.execInfo(execFor('session-' + mode))
      expect(info.mode).toBe(mode)
      expect(info.workspaceRoot).toBe('C:/ws')
      expect(warnings).toEqual([])
      await rt.close()
    }
  })
})
