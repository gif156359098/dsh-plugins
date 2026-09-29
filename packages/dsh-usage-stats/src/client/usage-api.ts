// 客户端不再自绘响应类型：直接复用宿主 query.ts 的 QueryResult，避免两边漂移。
// 教训（P2 Task 4）：自绘类型让"宿主换了响应体"这种事**静默通过编译** —— 字段名对不上时
// UI 只会渲染出 undefined/NaN，没有任何报错。类型同源是唯一可靠的约束。
import type { QueryResult, Range } from '../query'

export type { Range } from '../query'
export type UsageSummary = QueryResult
export type UsageTotals = QueryResult['totals']
export type UsageModelRow = QueryResult['byModel'][number]
export type UsageDayRow = QueryResult['daily'][number]
export type UsageHourRow = QueryResult['hourly'][number]

export type UsageApiResult =
  { ok: true; value: UsageSummary } | { ok: false; error: { code: string; message: string } }

export interface UsageApi {
  summary(payload: { range: Range }): Promise<UsageApiResult>
}

/**
 * Official-extension transport: the host plugin registers the exact route
 * /usage-stats/summary on the webServer service (dsh-host-webserver), so the
 * browser half talks to the plugin directly — no CLI patch involved. The wire
 * contract is the narrow { ok, value | error } envelope.
 */
export function usageApi(): UsageApi {
  return {
    summary: async (payload) => {
      try {
        const res = await fetch('/usage-stats/summary', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (!res.ok) {
          return {
            ok: false,
            error: {
              code: 'transport',
              message: 'transport failure for /usage-stats/summary: HTTP ' + res.status,
            },
          }
        }
        const body: unknown = await res.json()
        if (
          typeof body !== 'object' ||
          body === null ||
          typeof (body as { ok?: unknown }).ok !== 'boolean'
        ) {
          return {
            ok: false,
            error: { code: 'transport', message: 'unexpected /usage-stats/summary response' },
          }
        }
        const b = body as {
          ok: boolean
          value?: UsageSummary
          error?: { code?: string; message?: string }
        }
        if (b.ok) {
          if (b.value === undefined) {
            return {
              ok: false,
              error: { code: 'transport', message: 'unexpected /usage-stats/summary response' },
            }
          }
          return { ok: true, value: b.value }
        }
        return {
          ok: false,
          error: { code: b.error?.code ?? 'unknown', message: b.error?.message ?? 'unknown error' },
        }
      } catch (err) {
        return {
          ok: false,
          error: { code: 'transport', message: err instanceof Error ? err.message : String(err) },
        }
      }
    },
  }
}
