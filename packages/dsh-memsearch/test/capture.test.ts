import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { captureExists, memoryDirForProject, renderTurn, writeCapture } from '../src/capture.js'

const tmpDirs: string[] = []
function makeTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memsearch-test-'))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    try {
      rmSync(d, { recursive: true, force: true })
    } catch {
      /* 忽略清理失败 */
    }
  }
})

/** 构造最小 session 事件流（0.1.2-alpha.4：Session.events → snapshotEvents()）。 */
function makeSession(events: unknown[]): Parameters<typeof renderTurn>[0] {
  return { id: 'sess-1', snapshotEvents: () => events } as Parameters<typeof renderTurn>[0]
}

describe('renderTurn', () => {
  it('渲染 User/Assistant/Tool call 行', () => {
    const session = makeSession([
      { type: 'turn/start', data: { turn: 3 } },
      {
        type: 'user/message',
        data: { source: { kind: 'user' }, content: [{ type: 'text', text: '你好' }] },
      },
      { type: 'tool/call', data: { name: 'web_search' } },
      {
        type: 'assistant/message',
        // v0.1.3（Session format v2）：assistant/message 必填嵌入流字段。
        data: { message: { content: [{ type: 'text', text: '已搜索' }] }, stream: [] },
      },
      { type: 'turn/end', data: { turn: 3 } },
    ])
    const render = renderTurn(session, { data: { turn: 3 } })
    expect(render).toContain('=== Turn 3 ===')
    expect(render).toContain('[User]: 你好')
    expect(render).toContain('[Tool call]: web_search')
    expect(render).toContain('[Assistant]: 已搜索')
  })

  it('无真实用户消息返回 null', () => {
    const session = makeSession([
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'x' }] }, stream: [] } },
      { type: 'turn/end', data: { turn: 1 } },
    ])
    expect(renderTurn(session, { data: { turn: 1 } })).toBeNull()
  })

  it('非用户 source 的消息被跳过', () => {
    const session = makeSession([
      { type: 'turn/start', data: { turn: 1 } },
      {
        type: 'user/message',
        data: { source: { kind: 'plugin' }, content: [{ type: 'text', text: '注入' }] },
      },
      { type: 'turn/end', data: { turn: 1 } },
    ])
    expect(renderTurn(session, { data: { turn: 1 } })).toBeNull()
  })
})

describe('writeCapture / captureExists', () => {
  it('追加写入当日文件，anchor 幂等可查', () => {
    const memDir = makeTmp()
    const memoryDir = memoryDirForProject(memDir)
    writeCapture(memoryDir, '- 摘要内容', 'sess-1', 2, 'C:/logs/s.jsonl')
    const file = join(memoryDir, `${new Date().toISOString().slice(0, 10)}.md`)
    const content = readFileSync(file, 'utf-8')
    expect(content).toContain('<!-- session:sess-1 turn:2 db:C:/logs/s.jsonl -->')
    expect(content).toContain('- 摘要内容')
    expect(captureExists(memoryDir, 'sess-1', 2)).toBe(true)
    expect(captureExists(memoryDir, 'sess-1', 3)).toBe(false)
  })
})

describe('captureExists', () => {
  it('已有其他会话锚点不算命中', () => {
    const memDir = makeTmp()
    const memoryDir = memoryDirForProject(memDir)
    writeCapture(memoryDir, 'body', 'sess-other', 1, '')
    expect(captureExists(memoryDir, 'sess-1', 1)).toBe(false)
  })
  it('目录不存在返回 false', () => {
    expect(captureExists('C:/nope-xyz/memory', 's', 1)).toBe(false)
  })
})
