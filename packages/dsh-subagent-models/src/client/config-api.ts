/**
 * 客户端数据面：读 Host 的同步视图（/subagent-models/session）。
 *
 * 视图结构与 host 的 state.ts 对齐；差异判定由 Host 算好（集合比较、顺序无关），
 * 客户端只负责渲染与触发。
 */
export interface AllowedModelRoute {
  provider: string
  model: string
}

export interface ProviderCatalogView {
  provider: string
  name: string
  models: string[]
}

export interface SyncState {
  sessionId: string | null
  session: AllowedModelRoute[] | null
  global: { enabled: boolean; routes: AllowedModelRoute[] }
  catalog: { providers: ProviderCatalogView[]; ok: boolean }
  sessionNeedsSync: boolean
  globalNeedsSync: boolean
  globalDiff: { added: number; removed: number }
  sessionDiff: { added: number; removed: number }
  mode: 'add' | 'full'
}

export type ApiResult<T> =
  { ok: true; value: T } | { ok: false; error: { code: string; message: string } }

async function call<T>(
  path: string,
  method: 'GET' | 'POST',
  payload?: unknown,
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      method,
      ...(payload === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }),
    })
    if (!res.ok) return { ok: false, error: { code: 'transport', message: 'HTTP ' + res.status } }
    const parsed: unknown = await res.json()
    if (typeof parsed !== 'object' || parsed === null) {
      return { ok: false, error: { code: 'transport', message: 'bad response' } }
    }
    const body = parsed as { ok?: unknown; value?: T; error?: { code?: string; message?: string } }
    if (body.ok === true && body.value !== undefined) return { ok: true, value: body.value }
    return {
      ok: false,
      error: { code: body.error?.code ?? 'unknown', message: body.error?.message ?? 'unknown' },
    }
  } catch (err) {
    return {
      ok: false,
      error: { code: 'transport', message: err instanceof Error ? err.message : String(err) },
    }
  }
}

/** 读取某个会话的同步视图。 */
export function describeSession(sessionId: string): Promise<ApiResult<SyncState>> {
  return call('/subagent-models/session?sessionId=' + encodeURIComponent(sessionId), 'GET')
}

/** 同步目标：全局列表 / 本会话快照 / 两者。 */
export type SyncTarget = 'global' | 'session' | 'both'

/** 只读诊断视图（host 的 /diag）。 */
export interface DiagView {
  settingsAvailable: boolean
  namespace: string
  found: boolean
  revision: number | null
  namespaces: string[]
  globalEnabled: boolean
  mode: 'add' | 'full'
  catalogProviders: number
}

/** 读取诊断：设置服务是否可用、官方配置条目是否存在、是否已启用。 */
export function getDiag(): Promise<ApiResult<DiagView>> {
  return call('/subagent-models/diag', 'GET')
}

/** 执行一次同步（全局按设置模式，或用 mode 覆盖）。 */
export function syncNow(
  sessionId: string | undefined,
  target: SyncTarget,
  mode?: 'add' | 'full',
): Promise<ApiResult<unknown>> {
  return call('/subagent-models/sync', 'POST', {
    ...(sessionId === undefined ? {} : { sessionId }),
    target,
    ...(mode === undefined ? {} : { mode }),
  })
}
