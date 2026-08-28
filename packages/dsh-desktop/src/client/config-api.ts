// 与服务端路由同源（同一 webServer）：fetch /api/dsh-desktop/*
// 响应形状以 Task 1/3 的服务端 routes.ts 为准：
//  - /config GET/PUT → { ok, value }（value 包装）
//  - /status GET → { ok, created, paths }（顶层展开，无 value）
//  - /shortcut POST → { ok, result: { ok, error? } }（result 在顶层，无 value）
// 后两者在下面做显式归一化，保证调用方拿到的永远是 ApiResult<T> 语义。
export interface ApiResult<T> {
  ok: boolean
  value?: T
  error?: { code: string; message: string }
}

async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, init)
    const body = (await res.json()) as ApiResult<T>
    return body
  } catch {
    return { ok: false, error: { code: 'network', message: 'request failed' } }
  }
}

export function getConfig<T>() {
  return request<T>('/api/dsh-desktop/config')
}

export function putConfig<T>(config: unknown) {
  return request<T>('/api/dsh-desktop/config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(config),
  })
}

export interface ShortcutStatus {
  created: boolean
  paths: string[]
}

export async function shortcutStatus(): Promise<ApiResult<ShortcutStatus>> {
  const r = await request<ShortcutStatus>('/api/dsh-desktop/status')
  if (!r.ok) return r
  // 服务端 routeStatus 把 created/paths 展开在顶层（{ ok, created, paths }）
  const b = r as unknown as { created?: unknown; paths?: unknown }
  return {
    ok: true,
    value: {
      created: b.created === true,
      paths: Array.isArray(b.paths) ? (b.paths as string[]) : [],
    },
  }
}

export interface ShortcutActionResult {
  ok: boolean
  error?: string
}

export interface ServiceStatus {
  running: boolean
  url?: string
  port?: number
  source?: 'existing' | 'shell'
  pid?: number
}

export async function serviceStatus(): Promise<ApiResult<ServiceStatus>> {
  const r = await request<ServiceStatus>('/api/dsh-desktop/service')
  if (!r.ok) return r
  // 服务端 routeService 把状态字段展开在顶层（{ ok, running, url?, port?, source?, pid? }）
  const b = r as unknown as {
    running?: unknown
    url?: unknown
    port?: unknown
    source?: unknown
    pid?: unknown
  }
  const source = b.source === 'shell' || b.source === 'existing' ? b.source : undefined
  return {
    ok: true,
    value: {
      running: b.running === true,
      url: typeof b.url === 'string' && b.url.length > 0 ? b.url : undefined,
      port: typeof b.port === 'number' && b.port > 0 ? b.port : undefined,
      source,
      pid: typeof b.pid === 'number' && b.pid > 0 ? b.pid : undefined,
    },
  }
}

export async function shortcutAction(
  action: 'create' | 'remove',
): Promise<ApiResult<ShortcutActionResult>> {
  const r = await request<ShortcutActionResult>('/api/dsh-desktop/shortcut', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action }),
  })
  if (!r.ok) return r
  // 服务端 routeShortcut 返回 { ok, result: { ok, error? } }（result 在顶层）
  const b = r as unknown as { result?: { ok?: unknown; error?: unknown } }
  return {
    ok: true,
    value: {
      ok: b.result?.ok === true,
      error: typeof b.result?.error === 'string' ? b.result.error : undefined,
    },
  }
}
