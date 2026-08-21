import { describe, expect, it } from 'vitest'
import { isEntryConflict, normalizeEntry, SERVER_NAME_PATTERN } from '../src/model.js'
import type { McpServerEntry } from '../src/model.js'

describe('SERVER_NAME_PATTERN', () => {
  it('接受字母数字下划线连字符，1-32 位', () => {
    expect(SERVER_NAME_PATTERN.test('cherrystudio-knowledgebase')).toBe(true)
    expect(SERVER_NAME_PATTERN.test('a')).toBe(true)
  })
  it('拒绝非法字符与超长', () => {
    expect(SERVER_NAME_PATTERN.test('bad name')).toBe(false)
    expect(SERVER_NAME_PATTERN.test('bad.name')).toBe(false)
    expect(SERVER_NAME_PATTERN.test('x'.repeat(33))).toBe(false)
    expect(SERVER_NAME_PATTERN.test('')).toBe(false)
  })
})

describe('normalizeEntry', () => {
  it('stdio 完整输入回填默认值', () => {
    const r = normalizeEntry({
      id: 'mcp-test',
      serverName: 'test',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'some-server'],
      env: { KEY: 'v' },
      cwd: 'C:\\work',
    })
    expect(r).not.toHaveProperty('error')
    const e = (r as { value: unknown }).value as {
      toolCallTimeoutMs: number
      failOnStartupError: boolean
      reconnect: { enabled: boolean; maxAttempts: number }
      disabled: boolean
    }
    expect(e.toolCallTimeoutMs).toBe(60000)
    expect(e.failOnStartupError).toBe(false)
    expect(e.reconnect.enabled).toBe(true)
    expect(e.reconnect.maxAttempts).toBe(10)
    expect(e.disabled).toBe(false)
  })
  it('streamable-http 需要 url 且拒绝缺失', () => {
    const bad = normalizeEntry({ id: 'm', serverName: 's', transport: 'streamable-http' })
    expect(bad).toHaveProperty('error')
    const ok = normalizeEntry({
      id: 'm',
      serverName: 's',
      transport: 'streamable-http',
      url: 'https://example.com/mcp',
    })
    expect(ok).not.toHaveProperty('error')
  })
  it('serverName 违反约束 → error', () => {
    const r = normalizeEntry({ id: 'm', serverName: 'bad name', transport: 'stdio', command: 'x' })
    expect(r).toHaveProperty('error')
  })
  it('id 缺失 → error', () => {
    const r = normalizeEntry({ serverName: 's', transport: 'stdio', command: 'x' })
    expect(r).toHaveProperty('error')
  })
  it('空 id（空串或纯空白）→ error', () => {
    const base = { serverName: 's', transport: 'stdio', command: 'x' }
    expect(normalizeEntry({ ...base, id: '' })).toHaveProperty('error')
    expect(normalizeEntry({ ...base, id: '  ' })).toHaveProperty('error')
  })
  it('transport 缺失 → error', () => {
    const r = normalizeEntry({ id: 'm', serverName: 's' })
    expect(r).toHaveProperty('error')
  })
})

describe('isEntryConflict', () => {
  const mk = (id: string, serverName: string): McpServerEntry => {
    const r = normalizeEntry({ id, serverName, transport: 'stdio', command: 'npx' })
    if ('error' in r) throw new Error('fixture 非法: ' + r.error)
    return r.value
  }
  it('id 冲突返回 { field: "id" }', () => {
    expect(isEntryConflict(mk('a', 'a-name'), [mk('a', 'b-name')])).toEqual({ field: 'id' })
  })
  it('serverName 冲突返回 { field: "serverName" }', () => {
    expect(isEntryConflict(mk('a', 'x'), [mk('b', 'x')])).toEqual({ field: 'serverName' })
  })
  it('无冲突返回 undefined', () => {
    expect(isEntryConflict(mk('a', 'x'), [mk('b', 'y')])).toBeUndefined()
  })
})
