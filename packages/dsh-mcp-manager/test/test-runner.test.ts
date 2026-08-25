import { describe, expect, it, vi } from 'vitest'
import { createTestRunner, type TestConnection } from '../src/test-runner.js'
import type { McpServerEntry } from '../src/model.js'

function entry(over: Partial<McpServerEntry>): McpServerEntry {
  return {
    id: 'mcp-a',
    serverName: 'a',
    transport: 'stdio',
    command: 'npx',
    args: [],
    env: {},
    cwd: '',
    toolCallTimeoutMs: 60000,
    failOnStartupError: false,
    reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
    disabled: false,
    ...over,
    headers: over.headers ?? {},
  }
}

function conn(over: Partial<TestConnection> = {}): TestConnection {
  return {
    connect: async () => {},
    listTools: async () => ['web_search', 'web_fetch'],
    close: async () => {},
    ...over,
  }
}

describe('createTestRunner', () => {
  it('成功 → ok true + 工具名列表', async () => {
    const runner = createTestRunner(async () => conn())
    const r = await runner(entry({}))
    expect(r.ok).toBe(true)
    expect(r.tools).toEqual(['web_search', 'web_fetch'])
  })
  it('connect 失败 → ok false + 错误消息', async () => {
    const runner = createTestRunner(async () =>
      conn({
        connect: async () => {
          throw new Error('ECONNREFUSED 127.0.0.1:9999')
        },
      }),
    )
    const r = await runner(entry({}))
    expect(r.ok).toBe(false)
    expect(r.error).toContain('ECONNREFUSED')
  })
  it('listTools 失败同样归一化', async () => {
    const runner = createTestRunner(async () =>
      conn({
        listTools: async () => {
          throw new Error('tools/list failed')
        },
      }),
    )
    const r = await runner(entry({}))
    expect(r.ok).toBe(false)
    expect(r.error).toContain('tools/list failed')
  })
  it('超时 → ok false 且含 timeout 字样', async () => {
    vi.useFakeTimers()
    try {
      const runner = createTestRunner(async () =>
        conn({
          connect: () =>
            new Promise((_resolve, reject) => {
              // 模拟永不返回的连接，超时由 runner 兜底
              void reject
            }),
        }),
      )
      const promise = runner(entry({}))
      await vi.advanceTimersByTimeAsync(16000)
      const r = await promise
      expect(r.ok).toBe(false)
      expect(r.error?.toLowerCase()).toContain('timeout')
    } finally {
      vi.useRealTimers()
    }
  })
  it('close 抛错不掩盖结果', async () => {
    const runner = createTestRunner(async () =>
      conn({
        close: async () => {
          throw new Error('close failed')
        },
      }),
    )
    const r = await runner(entry({}))
    expect(r.ok).toBe(true)
  })
})
