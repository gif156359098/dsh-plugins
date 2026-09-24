/**
 * 2026-09-23 事故钉子（接线级）：`/api/dsh-input-history` 必须经
 * `entriesOfWithColdBuild` 冷构建，而不是「索引存在就返回」。
 *
 * 现场（官方 DSH 桌面壳，profile `desktop`）：桌面壳恢复上次会话 ⇒ 会话在
 * **本插件订阅之后**才进入 store ⇒ `session/created` 建出空索引，而官方
 * 语义是「已落盘的存量事件不在 `session/event` 上重放」（dsh-session 的
 * seed 事件不发布）⇒ 索引恒缺历史、只含 host 启动后用户发的那些输入。
 * 实测：39eddff1 真实 7 条只回 2 条、b6835b92 真实 5 条回 0 条。
 *
 * 旧实现（`entriesOf` 直接返回）下第一条用例必红：期望 3 条、实得 1 条。
 */
import { describe, expect, it } from 'vitest'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { InputIndexStore } from '../src/input-index.js'
import { entriesOfWithColdBuild } from '../src/index.js'
import { createHistoryHandler } from '../src/api.js'

/** 最小 user/message mock（append + source.kind='user'，即收录口径内的输入）。 */
function userMsg(seq: number, text: string): SessionEvent {
  return {
    type: 'user/message',
    seq: SessionSeq(seq),
    time: seq * 1000,
    data: { content: [{ type: 'text', text }], source: { kind: 'user' } },
    surfaceOp: 'append',
  } as unknown as SessionEvent
}

const url = (qs: string) => new Request(`http://test/api/dsh-input-history${qs}`)

describe('冷构建接线：恢复的会话必须返回完整历史', () => {
  it('索引已存在但只含增量 → 响应里存量 + 增量都在', async () => {
    const store = new InputIndexStore()
    store.ensure('sess-1') // session/created（host 加载/恢复该会话）
    store.apply('sess-1', userMsg(100, 'sent-after-plugin')) // 之后只有增量事件会来
    const session = {
      snapshotEvents: () => [
        userMsg(1, 'old-1'),
        userMsg(2, 'old-2'),
        userMsg(100, 'sent-after-plugin'),
      ],
    }
    const handler = createHistoryHandler({
      entriesOf: (id) =>
        entriesOfWithColdBuild(
          store,
          { get: (sid) => (sid === 'sess-1' ? session : undefined) },
          id,
        ),
    })
    const res = await handler(url('?sessionId=sess-1&limit=256'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { entries: { text: string }[]; total: number }
    expect(body.entries.map((e) => e.text)).toEqual(['old-1', 'old-2', 'sent-after-plugin'])
    expect(body.total).toBe(3)
  })

  it('host 尚未加载该会话（无索引、无 session）→ 404（客户端据此退避重试）', async () => {
    const store = new InputIndexStore()
    const handler = createHistoryHandler({
      entriesOf: (id) => entriesOfWithColdBuild(store, { get: () => undefined }, id),
    })
    expect((await handler(url('?sessionId=missing'))).status).toBe(404)
  })
})
