/**
 * 短语库/提炼数据面（host 路由 /quick-phrases/*）。
 *
 * 与 dsh-usage-stats 的 config-api 同构：plain fetch 走官方认证通道，
 * 返回统一业务信封 { ok, value | error }。
 */
import type { MineCandidate, MiningData, Phrase } from '../data.js'

export interface QuickPhrasesPayload {
  phrases: Phrase[]
  mining: MiningData
  candidates: MineCandidate[]
}

export type ApiResult<T> =
  { ok: true; value: T } | { ok: false; error: { code: string; message: string } }

async function call<T>(
  path: string,
  method: 'GET' | 'POST' | 'PUT',
  body?: unknown,
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!res.ok) {
      return { ok: false, error: { code: 'transport', message: `HTTP ${res.status} from ${path}` } }
    }
    const parsed: unknown = await res.json()
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as { ok?: unknown }).ok !== 'boolean'
    ) {
      return {
        ok: false,
        error: { code: 'transport', message: `unexpected response from ${path}` },
      }
    }
    const b = parsed as { ok: boolean; value?: T; error?: { code?: string; message?: string } }
    if (b.ok && b.value !== undefined) return { ok: true, value: b.value }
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
}

export function getConfig(): Promise<ApiResult<QuickPhrasesPayload>> {
  return call('/quick-phrases/config', 'GET')
}

export function putConfig(patch: unknown): Promise<ApiResult<QuickPhrasesPayload>> {
  return call('/quick-phrases/config', 'PUT', patch)
}

export function mine(): Promise<ApiResult<QuickPhrasesPayload>> {
  return call('/quick-phrases/mine', 'POST', {})
}
