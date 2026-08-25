import type { UsageStatsConfigLike } from './card-model'

export type ConfigApiResult =
  | { ok: true; value: UsageStatsConfigLike }
  | { ok: false; error: { code: string; message: string } }

async function call(method: 'GET' | 'PUT', body?: unknown): Promise<ConfigApiResult> {
  try {
    const res = await fetch('/usage-stats/config', {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!res.ok) {
      return {
        ok: false,
        error: {
          code: 'transport',
          message: 'transport failure for /usage-stats/config: HTTP ' + res.status,
        },
      }
    }
    const parsed: unknown = await res.json()
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as { ok?: unknown }).ok !== 'boolean'
    ) {
      return {
        ok: false,
        error: { code: 'transport', message: 'unexpected /usage-stats/config response' },
      }
    }
    const b = parsed as {
      ok: boolean
      value?: UsageStatsConfigLike
      error?: { code?: string; message?: string }
    }
    if (b.ok) {
      if (b.value === undefined)
        return {
          ok: false,
          error: { code: 'transport', message: 'unexpected /usage-stats/config response' },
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
}

export function getConfig(): Promise<ConfigApiResult> {
  return call('GET')
}

export function putConfig(config: UsageStatsConfigLike): Promise<ConfigApiResult> {
  return call('PUT', config)
}
