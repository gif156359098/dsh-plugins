// 版本 API：GET /api/dsh-desktop/version（宿主 version.ts 从进程 argv 解析 DSH 安装版本）。
// 响应形状：{ ok: true, value: string } 或 { ok: false, error }（版本不可确定 → UI 隐藏）。
export interface VersionApiResult {
  ok: boolean
  value?: string | null
  error?: { code: string; message: string }
}

export async function getDshVersion(): Promise<VersionApiResult> {
  try {
    const res = await fetch('/api/dsh-desktop/version')
    const body = (await res.json()) as VersionApiResult
    return body
  } catch {
    return { ok: false, error: { code: 'network', message: 'request failed' } }
  }
}
