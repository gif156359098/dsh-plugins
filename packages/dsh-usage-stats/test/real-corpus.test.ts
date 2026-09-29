// 真机语料端到端（opt-in）。默认跳过，用 USAGE_STATS_REAL_CORPUS=1 打开。
// 这是 B′ 自读路径的发布门槛之一（spec §12.2 第 11 项），也会打印用于对照 spec §3.1 的实测数字。
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { describe, expect, it } from 'vitest'
import { extract } from '../src/source/extract'
import { discoverSessions, readSessionLog } from '../src/source/session-files'

const REAL = process.env.USAGE_STATS_REAL_CORPUS === '1'
const ROOT = resolveDshHome() + '/sessions'
const TIMEOUT = 900_000

describe.skipIf(!REAL)('真实语料端到端', () => {
  it(
    '自读全量：行数 / 代际分布 / 坏帧 / 继承前缀',
    async () => {
      const t0 = Date.now()
      const { files, unknown } = await discoverSessions(ROOT)
      const byGen = new Map<number, number>()
      let rows = 0
      let tokens = 0
      let inheritedDropped = 0
      let badFrames = 0
      let failed = 0
      let msgsWithUsage = 0
      for (const f of files) {
        byGen.set(f.generation, (byGen.get(f.generation) ?? 0) + 1)
        try {
          const log = await readSessionLog(f)
          badFrames += log.badFrames
          msgsWithUsage += log.events.filter(
            (e) => e.type === 'assistant/message' && e.data?.usage !== undefined,
          ).length
          const r = extract({
            sessionId: f.id,
            header: log.header,
            inheritedEventCount: log.inheritedEventCount,
            events: log.events,
          })
          rows += r.rows.length
          inheritedDropped += r.inheritedRows
          for (const row of r.rows)
            tokens += row.input + row.cacheRead + row.cacheWrite + row.output
        } catch {
          failed += 1
        }
      }
      console.log(
        JSON.stringify(
          {
            files: files.length,
            unknownGenerations: unknown.length,
            byGeneration: Object.fromEntries([...byGen.entries()].sort((a, b) => a[0] - b[0])),
            assistantMessagesWithUsage: msgsWithUsage,
            rows,
            inheritedDropped,
            tokens,
            badFrames,
            failed,
            elapsedMs: Date.now() - t0,
          },
          null,
          1,
        ),
      )
      expect(failed).toBe(0)
      expect(unknown.length).toBe(0)
      // spec §3.1 的裸解析基准是 42,984 行（去重 + 切继承前缀后）
      expect(rows).toBeGreaterThan(40_000)
    },
    TIMEOUT,
  )

  it(
    '官方抽样校验：v2/v3/v4 的会话两条路径 rows 数一致',
    async () => {
      const { files } = await discoverSessions(ROOT)
      const readable = files.filter((f) => f.generation !== 0).slice(0, 8)
      const Backend = (await import('@deepseek-ai/dsh-session-persistence-jsonl')).default
      const { Context } = await import('@deepseek-ai/cordis')
      const ctx = new Context()
      await ctx.plugin(Backend as never, { root: ROOT, compression: 'zstd' } as never)
      const persistence = ctx.get('sessionPersistence') as unknown as {
        open(
          id: string,
          access: 'read',
        ): Promise<{
          header: Record<string, unknown>
          inheritedEventCount?: number
          read(): Promise<{ events: readonly never[] }>
          close(): Promise<void>
        }>
      }
      const report: unknown[] = []
      for (const f of readable) {
        const mine = await readSessionLog(f)
        const mineRows = extract({
          sessionId: f.id,
          header: mine.header,
          inheritedEventCount: mine.inheritedEventCount,
          events: mine.events,
        }).rows.length
        let theirs: number | null = null
        try {
          const handle = await persistence.open(f.id, 'read')
          try {
            const read = await handle.read()
            theirs = extract({
              sessionId: f.id,
              header: handle.header as never,
              inheritedEventCount: handle.inheritedEventCount ?? 0,
              events: read.events as never,
            }).rows.length
          } finally {
            await handle.close()
          }
        } catch {
          theirs = null // 官方拒绝的会话跳过（v0 就是这一类）
        }
        report.push({ id: f.id, gen: f.generation, mine: mineRows, official: theirs })
      }
      console.log('抽样对比:', JSON.stringify(report, null, 1))
      const compared = report.filter((r) => (r as { official: number | null }).official !== null)
      expect(compared.length).toBeGreaterThan(0)
      for (const r of compared) {
        expect((r as { mine: number }).mine).toBe((r as { official: number }).official)
      }
      if (typeof (ctx as { stop?: () => Promise<void> }).stop === 'function') {
        await (ctx as unknown as { stop(): Promise<void> }).stop()
      }
    },
    TIMEOUT,
  )
})
