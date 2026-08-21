import { describe, expect, it } from 'vitest'
import { createStatusTracker } from '../src/status-tracker.js'
import type { McpServerEntry } from '../src/model.js'

function entry(over: Partial<McpServerEntry>): McpServerEntry {
  return {
    id: 'mcp-a',
    serverName: 'a',
    transport: 'stdio',
    command: 'npx',
    args: [],
    env: {},
    headers: {},
    cwd: '',
    toolCallTimeoutMs: 60000,
    failOnStartupError: false,
    reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
    disabled: false,
    ...over,
  }
}

function make(entries: McpServerEntry[], toolNames: string[], validate = () => true) {
  const listeners: Array<() => void> = []
  const tracker = createStatusTracker({
    on: (_event, fn) => {
      listeners.push(fn)
    },
    listToolNames: () => toolNames,
    validate,
  })
  tracker.setEntries(entries)
  return { tracker, listeners }
}

describe('createStatusTracker', () => {
  it('有 mcp__<serverName>__ 前缀工具 → online', () => {
    const { tracker } = make(
      [entry({ serverName: 'exa' })],
      ['mcp__exa__web_search', 'mcp__exa__web_fetch', 'other_tool'],
    )
    expect(tracker.getStatuses()['mcp-a']).toBe('online')
  })
  it('无匹配工具 → offline', () => {
    const { tracker } = make([entry({ serverName: 'exa' })], ['mcp__other__web_search'])
    expect(tracker.getStatuses()['mcp-a']).toBe('offline')
  })
  it('validate 失败 → invalid（优先于 online）', () => {
    const { tracker } = make([entry({ serverName: 'exa' })], ['mcp__exa__web_search'], () => false)
    expect(tracker.getStatuses()['mcp-a']).toBe('invalid')
  })
  it('listToolNames 抛错 → unknown 降级不崩溃', () => {
    const listeners: Array<() => void> = []
    const tracker = createStatusTracker({
      on: (_e, fn) => {
        listeners.push(fn)
      },
      listToolNames: () => {
        throw new Error('registry unavailable')
      },
      validate: () => true,
    })
    tracker.setEntries([entry({})])
    expect(tracker.getStatuses()['mcp-a']).toBe('unknown')
  })
  it('refresh 随工具集变化更新（tools/change 后调用）', () => {
    const toolNames = ['mcp__a__t1']
    const { tracker, listeners } = make([entry({})], toolNames)
    expect(tracker.getStatuses()['mcp-a']).toBe('online')
    toolNames.length = 0
    for (const fn of listeners) fn()
    tracker.refresh()
    expect(tracker.getStatuses()['mcp-a']).toBe('offline')
  })
  it('disabled 条目不参与状态判定（absent）', () => {
    const { tracker } = make([entry({ disabled: true })], ['mcp__a__t1'])
    expect(tracker.getStatuses()).toEqual({})
  })
})
